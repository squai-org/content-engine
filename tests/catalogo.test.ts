import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { ENGINE_CAPABILITIES } from '../src/server/capacidades.ts';
import { catalog, type CatalogSource, choiceProblems } from '../src/server/catalogo.ts';
import { type CapabilityAdapter, type CatalogOption, SKILL_CATEGORIES, SQUAI } from '../src/server/domain.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { skillsAbiertas } from '../src/server/workspace-updates/142-skills-abiertas.ts';
import { activate, login, produceNew, proposal, reelProposal, setup } from './support.ts';

/** Un PNG de un píxel: el ejemplo local de las entradas. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

type Fields = Record<string, string>;

/** La declaración de una entrada con sus instrucciones creativas. */
const skill = (fields: Fields, instructions = `Instrucciones de ${fields.name}.`) =>
  `---\n${Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n\n${instructions}\n`;

const entry = (name: string, categoria: string, capacidades: string, extra: Fields = {}): Fields => ({
  name,
  description: `La opción ${name}.`,
  version: '1.0.0',
  categoria,
  formatos: 'reel, motion, story',
  capacidades,
  origen: 'propia',
  licencia: 'MIT',
  ejemplo: 'ejemplo.png',
  ...extra,
});

/** Una fuente en memoria: entra al catálogo por su puerto, sin disco. */
function memory(entries: Record<string, string>, files: Record<string, Buffer> = {}): CatalogSource {
  return {
    entries: () => Object.entries(entries).map(([path, text]) => ({ path, text })),
    file: (path, name) => files[`${path.replace(/SKILL\.md$/, '')}${name}`] ?? null,
  };
}

/** App con un executor que cuenta sus llamadas; `put` deja una entrada con su ejemplo en el catálogo del workspace. */
async function harness(ports: Parameters<typeof setup>[2] = {}) {
  const inputs: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    inputs.push(input);
    const answer = input.prompt.includes('"formato": "motion"') ? structuredClone(reelProposal) : structuredClone(proposal);
    return input.agent === 'revisor' ? { ...answer, learning: '' } : answer;
  }, {}, ports);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const put = (folder: string, fields: Fields, instructions?: string) => {
    const dir = join(ctx.workspace.root, 'catalogo', folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), skill(fields, instructions));
    writeFileSync(join(dir, 'ejemplo.png'), PNG);
  };
  const list = async () =>
    (await (await app.request('/api/catalogo', { headers })).json()) as {
      categories: { id: string; label: string }[];
      capabilities: { id: string; formats: string[] }[];
      options: CatalogOption[];
    };
  const option = async (id: string) => (await list()).options.find((candidate) => candidate.id === id) as CatalogOption;
  return { ctx, app, headers, inputs, put, list, option };
}

test('las ocho adaptaciones abiertas se exploran con video local y sin ejecuciones de Claude', async () => {
  const { ctx, app, headers, inputs, list } = await harness();
  applyWorkspaceUpdates(ctx, [skillsAbiertas]);
  const { options } = await list();
  assert.deepEqual(options.map(option => option.category).sort(), Object.keys(SKILL_CATEGORIES).sort());
  const videos = new Set<string>();
  for (const option of options) {
    assert.deepEqual(option.reasons, []);
    assert.ok(option.executable.length && option.description && option.instructions);
    assert.match(option.origin, /[a-f0-9]{40}/);
    assert.match(option.license, /^(MIT|Apache-2\.0)$/);
    const response = await app.request('/api/catalogo/' + option.id + '/ejemplo', { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'video/mp4');
    const video = Buffer.from(await response.arrayBuffer());
    assert.equal(video.toString('ascii', 4, 8), 'ftyp');
    assert.ok(video.includes('avc1') && video.includes('mdat'), option.id);
    videos.add(video.toString('base64'));
  }
  assert.equal(videos.size, options.length);
  assert.equal(inputs.length, 0);
  revertWorkspaceUpdate(ctx, skillsAbiertas.number);
  assert.deepEqual((await list()).options, []);
});

test('el catálogo trae una tarjeta por categoría y su ejemplo local, sin llamar a Claude', async () => {
  const { app, headers, inputs, put, list } = await harness();
  put('karaoke', entry('karaoke', 'subtitulos', 'subtitulos-karaoke', { formatos: 'reel, story' }));
  put('pantalla-partida', entry('pantalla-partida', 'composicion', 'composicion-gsap', { formatos: 'motion' }));
  put('corte-swipe', entry('corte-swipe', 'transiciones', 'transicion-swipe'));
  put('zoom-suave', entry('zoom-suave', 'camara', 'zoom-de-camara'));
  put('cifras', entry('cifras', 'graficos', 'graficos-de-biblioteca'));
  put('whoosh', entry('whoosh', 'sonido', 'efectos-sonoros'));
  put('cama-suave', entry('cama-suave', 'musica', 'musica-de-fondo'));
  put('tipografia-cinetica', entry('tipografia-cinetica', 'animaciones', 'composicion-gsap', { formatos: 'motion' }));

  const { categories, capabilities, options } = await list();
  assert.deepEqual(categories, Object.entries(SKILL_CATEGORIES).map(([id, label]) => ({ id, label })));
  assert.deepEqual(categories.map((category) => category.label), [
    'Subtítulos', 'Composición', 'Transiciones', 'Cámara y zoom', 'Gráficos', 'Efectos sonoros', 'Música', 'Animaciones',
  ]);
  assert.deepEqual(
    categories.map(({ id }) => options.filter((option) => option.category === id).map((option) => option.id)),
    [['karaoke'], ['pantalla-partida'], ['corte-swipe'], ['zoom-suave'], ['cifras'], ['whoosh'], ['cama-suave'], ['tipografia-cinetica']],
  );
  assert.deepEqual(capabilities.map((capability) => capability.id), ENGINE_CAPABILITIES.map((capability) => capability.id));

  const example = await app.request('/api/catalogo/zoom-suave/ejemplo', { headers });
  assert.equal(example.status, 200);
  assert.equal(example.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await example.arrayBuffer()), PNG);
  assert.equal((await app.request('/api/catalogo/no-existe/ejemplo', { headers })).status, 404);
  assert.equal((await app.request('/api/catalogo')).status, 401);
  assert.equal(inputs.length, 0);
});

test('una entrada separa instrucciones de capacidades; la incompatible dice por qué y no se ofrece', async () => {
  const { put, option, list } = await harness();
  put('zoom-suave', entry('zoom-suave', 'camara', 'zoom-de-camara'), 'Acerca la cámara al rostro en cada énfasis.');
  put('corte-swipe', entry('corte-swipe', 'transiciones', 'transicion-swipe'), 'Cambia de plano con un barrido.');
  put('karaoke', entry('karaoke', 'subtitulos', 'subtitulos-karaoke', { formatos: 'reel, motion', 'parametros.subtitulos.palabras': '3' }));
  put('animada', entry('animada', 'composicion', 'composicion-gsap', { formatos: 'reel, motion' }));
  put('sin-rebote', entry('sin-rebote', 'graficos', 'graficos-de-biblioteca', { 'parametros.ubicacion.rebote': '0' }));
  assert.deepEqual((await option('sin-rebote')).executable, []);
  assert.match((await option('sin-rebote')).reasons.join(' '), /ubicacion.rebote/);
  put('karaoke-raro', entry('karaoke-raro', 'subtitulos', 'subtitulos-karaoke', { 'parametros.subtitulos.palabras': 'tres' }));
  put('karaoke-zoom', entry('karaoke-zoom', 'subtitulos', 'subtitulos-karaoke', { 'parametros.zoom.escala': '1,2' }));

  const swipe = await option('corte-swipe');
  assert.equal(swipe.instructions, 'Cambia de plano con un barrido.');
  assert.deepEqual(swipe.capabilities, ['transicion-swipe']);
  assert.deepEqual(swipe.executable, []);
  assert.deepEqual(swipe.reasons, [
    'En reel: el motor no tiene la capacidad transicion-swipe.',
    'En motion: el motor no tiene la capacidad transicion-swipe.',
    'En story: el motor no tiene la capacidad transicion-swipe.',
  ]);
  // El zoom acerca el video grabado: en motion no hay video y escalar la composición recortaría lo protegido.
  const zoom = await option('zoom-suave');
  assert.equal(zoom.instructions, 'Acerca la cámara al rostro en cada énfasis.');
  assert.deepEqual(zoom.executable, ['reel', 'story']);
  assert.deepEqual(zoom.reasons, ['En motion: zoom-de-camara solo está para reel, story.']);

  const karaoke = await option('karaoke');
  assert.deepEqual(karaoke.parameters, { 'subtitulos.palabras': '3' });
  assert.deepEqual(karaoke.executable, ['reel', 'motion']);
  assert.deepEqual(karaoke.reasons, []);
  assert.deepEqual((await option('animada')).executable, ['motion']);
  assert.deepEqual((await option('animada')).reasons, ['En reel: composicion-gsap solo está para motion.']);

  assert.deepEqual((await option('karaoke-raro')).executable, []);
  assert.deepEqual((await option('karaoke-raro')).reasons, ['parametros.subtitulos.palabras es un número, como 1,5; dice «tres».']);
  assert.deepEqual((await option('karaoke-zoom')).reasons, ['parametros.zoom.escala no es un parámetro de subtitulos-karaoke.']);

  // El plan de una pieza solo usa lo que el motor ejecuta en su formato.
  const { options } = await list();
  assert.deepEqual(choiceProblems(options, 'motion', ['karaoke', 'animada']), []);
  assert.deepEqual(choiceProblems(options, 'reel', ['animada']), [
    'animada no se ejecuta en reel. En reel: composicion-gsap solo está para motion.',
  ]);
  assert.deepEqual(choiceProblems(options, 'reel', ['corte-swipe', 'sin-entrada']), [
    'corte-swipe no se ejecuta en reel. En reel: el motor no tiene la capacidad transicion-swipe.',
    'sin-entrada no está en el catálogo.',
  ]);
});

const DESTELLO: CapabilityAdapter = { id: 'destello', description: 'Un destello de prueba.', formats: ['motion'], parameters: { 'destello.veces': 'numero' } };
const prueba = memory(
  { 'prueba/destello/SKILL.md': skill(entry('destello', 'animaciones', 'destello', { formatos: 'motion', 'parametros.destello.veces': '2' }), 'Marca de la opción de prueba.') },
  { 'prueba/destello/ejemplo.png': PNG },
);

test('una opción de prueba entra por el puerto del catálogo con su adaptador, sin cambiar al productor', async () => {
  const without = await harness({ catalog: [prueba] });
  assert.deepEqual((await without.option('destello')).executable, []);
  assert.deepEqual((await without.option('destello')).reasons, ['En motion: el motor no tiene la capacidad destello.']);

  const { app, headers, ctx, inputs, option } = await harness({ catalog: [prueba], capabilities: [...ENGINE_CAPABILITIES, DESTELLO] });
  const destello = await option('destello');
  assert.deepEqual(destello.executable, ['motion']);
  assert.deepEqual(destello.reasons, []);
  assert.equal(destello.path, 'prueba/destello/SKILL.md');
  assert.equal((await app.request('/api/catalogo/destello/ejemplo', { headers })).status, 200);

  // El productor y el animador siguen igual: una opción del catálogo no llega a su prompt si nadie la elige.
  activate(ctx);
  const created = await app.request('/api/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profile_id: SQUAI.id, title: 'Pieza motion', format: 'motion', service: 'Grow' }),
  });
  await produceNew(ctx, ((await created.json()) as { id: string }).id);
  assert.ok(inputs.some((input) => input.agent === 'productor'));
  assert.ok(inputs.every((input) => !input.prompt.includes('Marca de la opción de prueba.')));
});

test('skills de orígenes distintos conviven; un identificador repetido o sin versión no se ofrece', async () => {
  const hyperframes = memory(
    {
      'hyperframes/cama-lofi/SKILL.md': skill(entry('cama-lofi', 'musica', 'musica-de-fondo', { origen: 'https://github.com/heygen-com/hyperframes@0.9.38', licencia: 'Apache-2.0' })),
      'hyperframes/karaoke/SKILL.md': skill(entry('karaoke', 'subtitulos', 'subtitulos-karaoke', { formatos: 'reel', origen: 'hyperframes' })),
    },
    { 'hyperframes/cama-lofi/ejemplo.png': PNG, 'hyperframes/karaoke/ejemplo.png': PNG },
  );
  const { app, headers, put, list } = await harness({ catalog: [hyperframes] });
  put('cifras', entry('cifras', 'graficos', 'graficos-de-biblioteca'));
  put('karaoke', entry('karaoke', 'subtitulos', 'subtitulos-karaoke', { formatos: 'reel' }));
  const { version: _, ...unversioned } = entry('sin-version', 'graficos', 'graficos-de-biblioteca');
  put('sin-version', unversioned);
  put('sin-ejemplo', entry('sin-ejemplo', 'graficos', 'graficos-de-biblioteca', { ejemplo: 'otro.png' }));
  put('mal-declarada', entry('mal-declarada', 'color', 'graficos-de-biblioteca', { version: 'v1', formatos: 'reel, tiktok', ejemplo: '../secreto.png' }));

  const options = (await list()).options;
  const byPath = (path: string) => options.find((option) => option.path === path) as CatalogOption;
  // Distintos orígenes: la propia del workspace y la adaptada de otra fuente se ofrecen juntas.
  assert.deepEqual(byPath('catalogo/cifras/SKILL.md').executable, ['reel', 'motion', 'story']);
  assert.equal(byPath('catalogo/cifras/SKILL.md').origin, 'propia');
  assert.deepEqual(byPath('hyperframes/cama-lofi/SKILL.md').executable, ['reel', 'motion', 'story']);
  assert.equal(byPath('hyperframes/cama-lofi/SKILL.md').license, 'Apache-2.0');
  assert.deepEqual(choiceProblems(options, 'reel', ['cifras', 'cama-lofi']), []);

  // El mismo identificador en dos fuentes: ninguna copia se ofrece y su ejemplo no se sirve.
  const repeated = 'El identificador karaoke se repite en catalogo/karaoke/SKILL.md y hyperframes/karaoke/SKILL.md: ninguna se ofrece hasta que quede una.';
  for (const path of ['catalogo/karaoke/SKILL.md', 'hyperframes/karaoke/SKILL.md']) {
    assert.deepEqual(byPath(path).executable, []);
    assert.deepEqual(byPath(path).reasons, [repeated]);
  }
  assert.equal((await app.request('/api/catalogo/karaoke/ejemplo', { headers })).status, 404);

  assert.deepEqual(byPath('catalogo/sin-version/SKILL.md').reasons, ['Falta version.']);
  assert.deepEqual(byPath('catalogo/sin-version/SKILL.md').executable, []);
  assert.deepEqual(byPath('catalogo/sin-ejemplo/SKILL.md').reasons, ['No está el ejemplo otro.png junto a la entrada.']);
  assert.deepEqual(byPath('catalogo/mal-declarada/SKILL.md').reasons, [
    'version es un número de versión, como 1.2.0; dice «v1».',
    'categoria es una de subtitulos, composicion, transiciones, camara, graficos, sonido, musica, animaciones; dice «color».',
    'Formatos que no existen: tiktok.',
    'ejemplo es un video .mp4 o una imagen .png, .jpg o .webp junto a la entrada; dice «../secreto.png».',
  ]);
  assert.deepEqual(catalog([memory({ 'x/SKILL.md': 'Solo instrucciones.' })], ENGINE_CAPABILITIES)[0].reasons, [
    'No empieza con el bloque de la entrada (--- … ---).',
  ]);
});

test('el manifiesto actual y las skills precargadas no cambian ni inyectan opciones del catálogo', async () => {
  const { ctx, app, headers, put } = await harness();
  const files = ctx.workspace.profile(SQUAI.id);
  const before = { context: files.agentContext('productor', 'reel-grabado'), skills: files.list('skills') };

  // Una opción con el mismo nombre que la skill del manifiesto y otra que el manifiesto nombra sin existir como skill.
  put('graficos-sobre-video', entry('graficos-sobre-video', 'graficos', 'graficos-de-biblioteca'), 'Instrucciones rivales.');
  put('karaoke', entry('karaoke', 'subtitulos', 'subtitulos-karaoke'), 'Karaoke del catálogo.');
  const manifest = files.read('manifiesto', 'manifiesto.md') as string;
  const response = await app.request('/api/files/manifiesto/manifiesto.md', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: manifest.replace('- reel-grabado: sistema-de-video.md, graficos-sobre-video', '- reel-grabado: sistema-de-video.md, graficos-sobre-video, karaoke') }),
  });
  assert.equal(response.status, 200);

  const after = files.agentContext('productor', 'reel-grabado');
  assert.deepEqual(after, before.context);
  // La skill del manifiesto y la precargada del frontmatter siguen; el karaoke del catálogo no llega.
  assert.deepEqual(after.skills.map((skill) => skill.name), ['graficos-sobre-video', 'post-foto-squai']);
  assert.ok(after.skills.every((skill) => !skill.text.includes('Instrucciones rivales.') && !skill.text.includes('Karaoke del catálogo.')));
  // Claude Code solo descubre `.claude/skills`: el catálogo no aparece ahí.
  assert.deepEqual(files.list('skills'), before.skills);
});
