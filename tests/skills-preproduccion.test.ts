import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { ENGINE_CAPABILITIES } from '../src/server/capacidades.ts';
import { catalog, type CatalogSource } from '../src/server/catalogo.ts';
import type { Context } from '../src/server/context.ts';
import type { Item, ItemView, SkillCategory, SkillChoice, SkillProposal } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { resolveSkills, type SkillLevels } from '../src/server/seleccion.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, approveWithMusic, copies, login, reelProposal, setup } from './support.ts';

/** Un PNG de un píxel: el ejemplo local de cada entrada. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

type Fields = Record<string, string>;
const skillFile = (fields: Fields, instructions: string) =>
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

/**
 * El catálogo de prueba: dos subtítulos, gráficos y música que el motor ejecuta, y un zoom que pide una capacidad
 * que el motor todavía no tiene (no es ejecutable en ningún formato).
 */
const ENTRIES: Record<string, Fields> = {
  karaoke: entry('karaoke', 'subtitulos', 'subtitulos-karaoke', { formatos: 'reel, story' }),
  bloques: entry('bloques', 'subtitulos', 'subtitulos-karaoke', { formatos: 'reel, story' }),
  cifras: entry('cifras', 'graficos', 'graficos-de-biblioteca'),
  'cama-suave': entry('cama-suave', 'musica', 'musica-de-fondo', { 'parametros.mezcla.cama-db': '-20' }),
  'zoom-suave': entry('zoom-suave', 'camara', 'zoom-3d'),
};

function putEntry(ctx: Context, folder: string, fields: Fields, instructions = `Instrucciones de ${fields.name}.`) {
  const dir = join(ctx.workspace.root, 'catalogo', folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), skillFile(fields, instructions));
  writeFileSync(join(dir, 'ejemplo.png'), PNG);
}

const keys = (input: ExecutorInput) => (input.schema as { properties?: object }).properties ?? {};
const choosingSkills = (input: ExecutorInput) => 'skills' in keys(input);
const placing = (input: ExecutorInput) => 'boxes' in keys(input) && !('learning' in keys(input));
const editing = (input: ExecutorInput) => 'graphics' in keys(input);

/** Lo que elige el productor según la idea, con su motivo. */
const CHOSEN = {
  subtitulos: { option: 'karaoke', reason: 'La idea se entiende mejor palabra a palabra.' },
  graficos: { option: 'cifras', reason: 'Hay una cifra que conviene mostrar.' },
  musica: { option: 'cama-suave', reason: 'Acompaña sin tapar la voz.' },
};

const edit = {
  copies: copies('Copy del plan.'),
  rules: [],
  cta_word: '',
  template: 'componentes.html',
  script: '',
  trim: { start: 0.5, end: 15 },
  fixes: [],
  graphics: [{ kind: 'chip', text: 'Un agente [[decide]] solo', from: 0, to: 2, x: 540, y: 500 }],
  learning: '',
};
const placed = { seen: true, boxes: [{ element: 'grafico-1', x: 160, y: 300, w: 760, h: 240 }], problems: '' };

/** Un mundo con el catálogo de prueba, la biblioteca de sonidos y un productor que cuenta lo que se le pide. */
function world(planner?: () => unknown) {
  const skillAsks: string[] = [];
  const prompts: { agent: string; prompt: string; kind: string }[] = [];
  const result = setup(async (input) => {
    if (choosingSkills(input)) {
      skillAsks.push(input.prompt);
      return { skills: structuredClone(CHOSEN) };
    }
    if (placing(input)) return placed;
    if (input.agent === 'planner' && planner) return planner();
    prompts.push({ agent: input.agent, prompt: input.prompt, kind: editing(input) ? 'edicion' : 'guion' });
    if (!editing(input)) return structuredClone(reelProposal);
    const schema = keys(input) as { graphics: { maxItems?: number } };
    return structuredClone(schema.graphics.maxItems === 0 ? { ...edit, graphics: [] } : edit);
  });
  applyWorkspaceUpdates(result.ctx, WORKSPACE_UPDATES.filter((update) => [120, 122].includes(update.number)));
  activate(result.ctx);
  for (const [folder, fields] of Object.entries(ENTRIES)) putEntry(result.ctx, folder, fields);
  return { ...result, skillAsks, prompts };
}

const byCategory = (choices: SkillChoice[] | null | undefined) =>
  Object.fromEntries((choices ?? []).map((choice) => [choice.category, choice])) as Record<SkillCategory, SkillChoice>;

function upload(ctx: Context, id: string) {
  const media = mediaFolder(ctx.config);
  return lifecycle.replaceFootage(ctx, id, () => media.saveFootage(id, '.mov', new Blob(['video']).stream() as ReadableStream));
}

/** Una story de video creada a mano y preproducida: guion para grabar y elección de skills del productor. */
async function preproducedStory(ctx: Context, title = 'Detrás de cámara') {
  const story = lifecycle.create(ctx, { title, format: 'story', story_material: 'video', service: 'One' });
  lifecycle.requestRun(ctx, 'produce', story.id);
  await ctx.queue.work();
  return ctx.store.getItem(story.id) as Item;
}

// ——— La resolución, sin servidor ———

const OPTIONS = catalog(
  [{
    entries: () => Object.entries(ENTRIES).map(([folder, fields]) => ({ path: `catalogo/${folder}/SKILL.md`, text: skillFile(fields, `Instrucciones de ${fields.name}.`) })),
    file: () => PNG,
  } satisfies CatalogSource],
  ENGINE_CAPABILITIES,
);
const NONE: SkillLevels = { piece: {}, networks: {}, profile: {} };
const resolve = (levels: Partial<SkillLevels>, proposals: Partial<Record<SkillCategory, SkillProposal>> = CHOSEN, format: 'reel' | 'motion' | 'story' = 'reel') =>
  byCategory(resolveSkills({ format, options: OPTIONS, levels: { ...NONE, ...levels }, proposals }));

test('la prioridad es pieza, red y formato, perfil y productor; un desactivado explícito no se pierde al heredar', () => {
  // Nadie decide: el productor elige según la idea, con su motivo.
  const free = resolve({});
  assert.equal(free.subtitulos.source, 'productor');
  assert.equal(free.subtitulos.option, 'karaoke');
  assert.match(free.subtitulos.reason, /palabra a palabra/);

  const profile = { subtitulos: 'fijo:bloques', graficos: 'desactivado' } as const;
  const fromProfile = resolve({ profile });
  assert.equal(fromProfile.subtitulos.source, 'perfil');
  assert.equal(fromProfile.subtitulos.option, 'bloques');
  // El desactivado del perfil llega a la pieza aunque la red y la pieza no digan nada.
  assert.equal(fromProfile.graficos.mode, 'desactivado');
  assert.equal(fromProfile.graficos.option, null);
  assert.match(fromProfile.graficos.reason, /Desactivada en el perfil/);

  // La red y formato gana al perfil; un desactivado de la red gana a un fijo del perfil.
  const fromNetwork = resolve({ profile, networks: { instagram: { subtitulos: 'desactivado', graficos: 'automatico' } } });
  assert.equal(fromNetwork.subtitulos.source, 'red');
  assert.equal(fromNetwork.subtitulos.option, null);
  assert.equal(fromNetwork.graficos.option, 'cifras');
  assert.match(fromNetwork.graficos.reason, /Automático en Instagram/);
  // Lo que la red no dice lo hereda del perfil: el fijo del perfil sigue.
  assert.equal(resolve({ profile, networks: { instagram: { musica: 'automatico' } } }).subtitulos.option, 'bloques');

  // La excepción de la pieza gana a todo, también para volver a automático.
  const fromPiece = resolve({ profile, networks: { instagram: { subtitulos: 'desactivado' } }, piece: { subtitulos: 'automatico', musica: 'desactivado' } });
  assert.equal(fromPiece.subtitulos.source, 'pieza');
  assert.equal(fromPiece.subtitulos.option, 'karaoke');
  assert.equal(fromPiece.musica.option, null);
  assert.match(fromPiece.musica.reason, /Desactivada en la pieza/);
  assert.equal(fromPiece.graficos.mode, 'desactivado', 'la pieza no tocó gráficos: sigue el desactivado del perfil');

  // Dos redes que piden distinto no se resuelven solas: la pieza decide.
  const split = resolve({ networks: { instagram: { subtitulos: 'desactivado' }, linkedin: { subtitulos: 'fijo:bloques' } } });
  assert.match(split.subtitulos.problem ?? '', /Instagram pide desactivado y LinkedIn pide bloques/);
  assert.equal(resolve({ networks: { instagram: { subtitulos: 'desactivado' }, linkedin: {} }, profile: { subtitulos: 'desactivado' } }).subtitulos.problem, null);
});

test('automático solo toma opciones ejecutables; fijo conserva la elegida; una fija incompatible dice por qué', () => {
  // En motion no hay subtítulos karaoke: aunque el productor los proponga, automático no los toma.
  const motion = resolve({}, CHOSEN, 'motion');
  assert.equal(motion.subtitulos.option, null);
  assert.match(motion.subtitulos.reason, /Ninguna opción de subtítulos se ejecuta en motion/);
  // El zoom pide una capacidad que el motor no tiene: en automático la función queda fuera, sin frenar.
  assert.equal(resolve({}).camara.option, null);
  assert.equal(resolve({}).camara.problem, null);
  // Una propuesta que no es del menú no se toma.
  assert.match(resolve({}, { subtitulos: { option: 'zoom-suave', reason: 'x' } }).subtitulos.reason, /Claude no eligió entre karaoke, bloques/);

  const fixed = resolve({ piece: { subtitulos: 'fijo:bloques', musica: 'fijo:cama-suave' } });
  assert.equal(fixed.subtitulos.option, 'bloques');
  assert.equal(fixed.subtitulos.version, '1.0.0');
  assert.deepEqual(fixed.musica.parameters, { 'mezcla.cama-db': '-20' });
  assert.equal(fixed.musica.instructions, 'Instrucciones de cama-suave.');

  const incompatible = resolve({ piece: { camara: 'fijo:zoom-suave' } });
  assert.equal(incompatible.camara.option, 'zoom-suave');
  assert.match(incompatible.camara.problem ?? '', /zoom-suave no se ejecuta en reel.*zoom-3d/);
  assert.match(resolve({ piece: { subtitulos: 'fijo:karaoke' } }, CHOSEN, 'motion').subtitulos.problem ?? '', /karaoke no se ejecuta en motion/);
});

// ——— La pieza real, de la preproducción a la producción ———

test('una story de video a mano: la selección se ve en preproducción, la fija incompatible frena y al aprobar queda congelada para producir, bocetar y revisar', async () => {
  const { ctx, skillAsks, prompts } = world();
  // Una preferencia del reel no toca la story, aunque se produzca por la ruta del reel grabado.
  ctx.workspace.remove('templates', 'componentes.html');
  ctx.workspace.remove('templates', 'video-hyperframes.html');
  ctx.store.setSkillPreferences('squai', { formats: { reel: { subtitulos: 'desactivado', graficos: 'desactivado' } }, networks: {} });
  const story = await preproducedStory(ctx);
  assert.equal(story.status, 'preproduccion');
  assert.equal(skillAsks.length, 1, 'la elección sale de la misma preproducción');
  assert.match(skillAsks[0], /Subtítulos \(subtitulos\):\n- bloques: La opción bloques\.\n- karaoke: La opción karaoke\./);
  assert.doesNotMatch(skillAsks[0], /Instrucciones de/, 'el productor ve las opciones, no sus instrucciones');
  assert.doesNotMatch(skillAsks[0], /zoom-suave/, 'una opción que el motor no ejecuta no se ofrece');

  const shown = byCategory(lifecycle.view(ctx, story).skills);
  assert.equal(shown.subtitulos.option, 'karaoke', 'la preferencia del reel no llegó a la story');
  assert.equal(shown.graficos.option, 'cifras');
  assert.match(shown.graficos.reason, /Claude la eligió según la idea\. Hay una cifra/);
  assert.equal(lifecycle.view(ctx, story).allowed.skills, true);

  // La persona fija un zoom que el motor no ejecuta: la pieza explica por qué y no se aprueba.
  lifecycle.chooseSkill(ctx, story.id, 'camara', 'fijo:zoom-suave');
  lifecycle.chooseSkill(ctx, story.id, 'graficos', 'desactivado');
  const blocked = byCategory(lifecycle.view(ctx, ctx.store.getItem(story.id) as Item).skills);
  assert.match(blocked.camara.problem ?? '', /no se ejecuta en story/);
  await assert.rejects(approveWithMusic(ctx, story.id), /Revisa las skills antes de aprobar\. Cámara y zoom: zoom-suave no se ejecuta en story/);
  // Volver a heredar quita el bloqueo.
  lifecycle.chooseSkill(ctx, story.id, 'camara', null);
  lifecycle.approve(ctx, story.id);
  const approved = ctx.store.getItem(story.id) as Item;
  assert.equal(approved.status, 'esperando-material');
  const frozen = byCategory(approved.spec?.skills);
  assert.equal(frozen.subtitulos.option, 'karaoke');
  assert.equal(frozen.subtitulos.version, '1.0.0');
  assert.equal(frozen.subtitulos.instructions, 'Instrucciones de karaoke.');
  assert.deepEqual(frozen.musica.parameters, { 'mezcla.cama-db': '-20' });
  assert.equal(frozen.graficos.option, null);
  assert.equal(frozen.graficos.source, 'pieza');
  assert.ok(ctx.store.listEvents(story.id).some((event) => event.kind === 'skills' && event.detail === 'Gráficos: desactivado en la pieza'));

  // El catálogo cambia después de aprobar: lo aprobado no cambia en silencio.
  putEntry(ctx, 'karaoke', { ...ENTRIES.karaoke, version: '2.0.0' }, 'Instrucciones nuevas de karaoke.');
  assert.equal(byCategory(lifecycle.view(ctx, approved).skills).subtitulos.version, '1.0.0');

  // Producción: el plan de edición recibe lo aprobado, sin volver a elegir.
  await upload(ctx, story.id);
  await ctx.queue.work();
  const sketch = ctx.store.getItem(story.id)?.spec?.sketch;
  assert.ok(sketch, ctx.store.getItem(story.id)?.error ?? 'espera en el boceto');
  const production = prompts.filter((entry) => entry.kind === 'edicion');
  assert.equal(production.length, 1);
  assert.match(production[0].prompt, /<skill nombre="karaoke" funcion="subtitulos" version="1\.0\.0">\nInstrucciones de karaoke\./);
  assert.match(production[0].prompt, /Parámetros: mezcla\.cama-db: -20/);
  assert.match(production[0].prompt, /Funciones fuera de esta pieza: Composición, Transiciones, Cámara y zoom, Gráficos, Efectos sonoros, Animaciones\./);
  assert.doesNotMatch(production[0].prompt, /Instrucciones nuevas de karaoke|bloques/);

  // Boceto: anotar una escena rehace el plan con la misma selección.
  lifecycle.reviewSketch(ctx, story.id, { id: sketch.id, annotations: [{ target: 1, text: 'Más grande' }] });
  await ctx.queue.work();
  const sketched = prompts.filter((entry) => entry.kind === 'edicion');
  assert.equal(sketched.length, 2);
  assert.match(sketched[1].prompt, /<skill nombre="karaoke" funcion="subtitulos" version="1\.0\.0">/);
  const next = ctx.store.getItem(story.id)?.spec?.sketch;
  lifecycle.reviewSketch(ctx, story.id, { id: next?.id, approve: true });
  await ctx.queue.work();
  const produced = ctx.store.getItem(story.id) as Item;
  assert.equal(produced.status, 'revision', produced.error ?? '');
  assert.deepEqual(produced.spec?.skills, approved.spec?.skills, 'la versión conserva la selección aprobada');

  // Revisión: los ajustes también parten de la selección aprobada.
  lifecycle.edit(ctx, story.id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Otro título' }] });
  await ctx.queue.work();
  const revised = prompts.filter((entry) => entry.kind === 'edicion' && entry.prompt.includes('Aplica las anotaciones del revisor humano a la edición'));
  assert.equal(revised.length, 2, 'la hoja anotada y los ajustes');
  assert.ok(revised.some((entry) => entry.prompt.includes('Otro título')), 'el revisor recibió las anotaciones de los ajustes');
  assert.ok(revised.every((entry) => entry.prompt.includes('<skill nombre="karaoke" funcion="subtitulos" version="1.0.0">')));
  assert.equal(skillAsks.length, 1, 'producir, bocetar y revisar no vuelven a pedir la elección');

  // La excepción fue de esa pieza: la siguiente story vuelve a heredar.
  const other = await preproducedStory(ctx, 'Otra');
  assert.deepEqual(other.skill_overrides, {});
  assert.equal(byCategory(lifecycle.view(ctx, other).skills).graficos.option, 'cifras');
});

test('una idea del planner pasa por la misma elección y produce con la selección aprobada', async () => {
  const idea = { message: 'm', pillar: '', format: 'reel', service: 'One', funnel: '', cta: '', hook: '', situation: '', channels: [] };
  const { ctx, skillAsks, prompts } = world(() => ({ research: '', items: [{ ...idea, title: 'Del planner', scheduled_at: '2026-11-17T12:00:00-05:00' }] }));
  ctx.store.setSkillPreferences('squai', { formats: { reel: { musica: 'desactivado' } }, networks: { instagram: { reel: { subtitulos: 'fijo:bloques' } } } });
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  const planned = ctx.store.listItems({}).find((item) => item.title === 'Del planner') as Item;
  lifecycle.requestRun(ctx, 'produce', planned.id);
  await ctx.queue.work();
  assert.equal(skillAsks.length, 1);

  const shown = byCategory(lifecycle.view(ctx, ctx.store.getItem(planned.id) as Item).skills);
  assert.equal(shown.subtitulos.option, 'bloques');
  assert.match(shown.subtitulos.reason, /Fijada en Instagram/);
  assert.equal(shown.musica.option, null);
  assert.match(shown.musica.reason, /Desactivada en el perfil/);
  assert.equal(lifecycle.view(ctx, ctx.store.getItem(planned.id) as Item).allowed.music, false);
  lifecycle.approve(ctx, planned.id);
  await upload(ctx, planned.id);
  await ctx.queue.work();
  const production = prompts.filter((entry) => entry.kind === 'edicion');
  assert.equal(production.length, 1);
  assert.match(production[0].prompt, /<skill nombre="bloques" funcion="subtitulos" version="1\.0\.0">/);
  assert.match(production[0].prompt, /Funciones fuera de esta pieza: Composición, Transiciones, Cámara y zoom, Efectos sonoros, Música, Animaciones\./);
  assert.equal(skillAsks.length, 1);
});

test('por HTTP: preferencias del perfil por formato y red, excepción de la pieza y aprobación frenada con el motivo', async () => {
  const { ctx } = world();
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = (path: string, method: string, body?: unknown) =>
    app.request(path, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  assert.deepEqual(await (await call('/api/profiles/squai/skills', 'GET')).json(), { formats: {}, networks: {} });
  assert.equal((await call('/api/profiles/squai/skills', 'PUT', { formats: { carrusel: {} } })).status, 400);
  assert.equal((await call('/api/profiles/squai/skills', 'PUT', { formats: { story: { subtitulos: 'fijo:cifras' } } })).status, 400);
  assert.equal((await call('/api/profiles/squai/skills', 'PUT', { formats: { story: { subtitulos: 'fijo:nada' } } })).status, 400);
  const saved = await call('/api/profiles/squai/skills', 'PUT', {
    formats: { story: { subtitulos: 'desactivado' } },
    networks: { instagram: { story: { camara: 'fijo:zoom-suave' } } },
  });
  assert.equal(saved.status, 200);

  const story = await preproducedStory(ctx);
  const view = (await (await call(`/api/items/${story.id}`, 'GET')).json()) as ItemView;
  const shown = byCategory(view.skills);
  assert.equal(shown.subtitulos.option, null);
  assert.match(shown.camara.problem ?? '', /zoom-suave no se ejecuta en story/);

  await lifecycle.uploadMusic(ctx, story.id, 'Tema.mp3', new Response(Buffer.from('ID3' + '\u0001'.repeat(64))).body as ReadableStream);
  lifecycle.chooseMusic(ctx, story.id, (ctx.store.getItem(story.id) as Item).music_options[0]);
  const refused = await call(`/api/items/${story.id}/approve`, 'POST');
  assert.equal(refused.status, 409);
  assert.match(((await refused.json()) as { error: string }).error, /Cámara y zoom: zoom-suave no se ejecuta en story/);

  assert.equal((await call(`/api/items/${story.id}/skills`, 'PUT', { category: 'camara', mode: 'fijo:karaoke' })).status, 400);
  const excepted = await call(`/api/items/${story.id}/skills`, 'PUT', { category: 'camara', mode: 'automatico' });
  assert.equal(excepted.status, 200);
  assert.equal(byCategory(((await excepted.json()) as ItemView).skills).camara.problem, null);
  assert.equal((await call(`/api/items/${story.id}/approve`, 'POST')).status, 200);
  // Aprobada, la selección ya no se cambia.
  assert.equal((await call(`/api/items/${story.id}/skills`, 'PUT', { category: 'camara', mode: 'desactivado' })).status, 409);
});
