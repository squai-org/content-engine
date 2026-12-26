import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { type Card, type ConversationView, type Item, resourceKey } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { activate, login, proposal, setup, useTool } from './support.ts';

const voice = (text: string) => `# Voz y tono\n\n${text}\n\nEscribe en español.\n`;
const voicePath = '/files/bases/voz-y-tono.md';
type Edit = { fuente: string; anterior?: string; seccion?: string; instruccion?: string };
const brand = (campo: string, alcance: string, cambios: Edit[], conflicto = '') => ({
  campo, alcance, conflicto, cambios: cambios.map((edit) => ({ anterior: '', seccion: '', instruccion: '', ...edit })),
});
const change = brand('tono', 'todo el perfil', [{ fuente: 'voz-y-tono.md', anterior: 'Tono formal.', instruccion: 'Tono directo.' }]);
const orange = { fuente: 'tokens.css', anterior: '--acento: #7c8cff;', instruccion: '--acento: #ff5500;' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
type Proposal = Extract<Card, { type: 'propuesta' }>;
type Call = [tool: string, args: Record<string, unknown>];

async function scene() {
  /** Lo que hará el coordinador, una llamada por turno, y lo que le contestó cada herramienta. */
  const calls: Call[] = [];
  const results: string[] = [];
  const { ctx, rendered } = setup(async (input: ExecutorInput) => {
    if (input.agent !== 'coordinador') return structuredClone(proposal);
    const [tool, args] = calls.shift() ?? assert.fail('Turno de más');
    results.push(JSON.stringify(await useTool(input, tool, args).catch((error: Error) => error.message)));
    return { respuesta: 'Listo.', piezas: [] };
  });
  activate(ctx);
  ctx.store.updateHook('aprobar-preproduccion', { enabled: false });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana', 'squai');
  ctx.workspace.profile('squai').write('bases', 'voz-y-tono.md', voice('Tono formal.'), 'archivos');
  ctx.workspace.profile('ana').write('bases', 'voz-y-tono.md', voice('Tono alegre.'), 'archivos');
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = async (method: string, path: string, data?: unknown, bytes?: Uint8Array | FormData) => {
    const result = await app.request(`/api${path}`, {
      method,
      headers: { cookie, ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
      body: (bytes as BodyInit | undefined) ?? (data === undefined ? undefined : JSON.stringify(data)),
    });
    return { status: result.status, body: await result.json() };
  };
  const cards = async (path: string) =>
    ((await call('GET', path)).body as ConversationView).messages.flatMap(({ cards }) => cards) as Proposal[];
  /** Un hilo nuevo en el que el coordinador hace esa llamada. */
  const say = async (text: string, next: Call, attachments: { id: string; use: string }[] = []) => {
    calls.push(next);
    const sent = await call('POST', '/profiles/squai/conversations', { key: crypto.randomUUID(), text, refs: [], attachments });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    await ctx.queue.work('chat');
    return `/profiles/squai/conversations/${(sent.body as ConversationView).id}`;
  };
  const decide = (id: string, action: 'confirm' | 'discard', profile = 'squai') =>
    call('POST', `/profiles/${profile}/proposals/${id}/${action}`);
  const agree = async (text: string, next: Call, attachments?: { id: string; use: string }[]) => {
    const path = await say(text, next, attachments);
    const [card] = await cards(path);
    assert.ok(card, results.at(-1));
    await decide(card.id, 'confirm');
    assert.equal((await cards(path))[0].status, 'confirmada', JSON.stringify((await cards(path))[0]));
    return card;
  };
  const read = async (profile = 'squai') => (await call('GET', `${voicePath}?profile=${profile}`)).body.content;
  /** Una pieza con su preproducción escrita, lista para aprobar. */
  const piece = async (title: string): Promise<Item> => {
    const { id } = lifecycle.create(ctx, { title, format: 'carrusel' });
    await ctx.queue.work();
    const item = ctx.store.getItem(id) as Item;
    assert.equal(item.status, 'preproduccion', item.error ?? '');
    return item;
  };
  return { ctx, rendered, results, call, say, cards, decide, agree, read, piece };
}

test('cambiar el tono exige confirmación en el hilo y solo cambia el fragmento del perfil', async () => {
  const { say, cards, decide, read } = await scene();
  const abandoned = await say('En adelante, usa un tono directo.', ['proponer_marca', change]);
  const [draft] = await cards(abandoned);
  assert.equal(draft.status, 'propuesta');
  assert.match(draft.summary.title, /Squai/);
  assert.match(draft.summary.detail, /Tono formal.*Tono directo/s);
  assert.match(draft.summary.detail, /nuevas piezas/i);
  assert.equal(await read(), voice('Tono formal.'));
  assert.equal((await decide(draft.id, 'confirm', 'ana')).status, 404);
  await decide(draft.id, 'discard');
  assert.equal((await cards(abandoned))[0].status, 'descartada');
  assert.equal(await read(), voice('Tono formal.'));

  const active = await say('Cambia la marca a un tono directo.', ['proponer_marca', change]);
  const [pending] = await cards(active);
  await Promise.all([decide(pending.id, 'confirm'), decide(pending.id, 'confirm')]);
  assert.equal((await cards(active))[0].status, 'confirmada');
  assert.equal(await read(), voice('Tono directo.'));
  assert.equal(await read('ana'), voice('Tono alegre.'));
});

test('una propuesta sobre una versión anterior caduca y no pisa el cambio que llegó antes', async () => {
  const { say, cards, decide, agree, read } = await scene();
  const first = await say('Tono directo', ['proponer_marca', change]);
  const neutral = { fuente: 'voz-y-tono.md', anterior: 'Escribe en español.', instruccion: 'Escribe en español neutro.' };
  await agree('Español neutro', ['proponer_marca', brand('voz', 'todo el perfil', [neutral])]);
  await decide((await cards(first))[0].id, 'confirm');
  assert.equal((await cards(first))[0].status, 'vencida');
  assert.equal(await read(), '# Voz y tono\n\nTono formal.\n\nEscribe en español neutro.\n');
});

test('un cambio de paleta actualiza juntas las fuentes de imagen y de video, o ninguna', async () => {
  const { ctx, results, call, say, cards, agree } = await scene();
  ctx.workspace.profile('squai').write('bases', 'DESIGN.md', '---\ncolors:\n  accent: "#7c8cff"\ntypography:\n  family: "Inter"\n---\n\nMarca de video.\n', 'archivos');
  const missing = { fuente: 'DESIGN.md', anterior: 'no está', instruccion: '#ff5500' };
  assert.deepEqual(await cards(await say('Acento naranja', ['proponer_marca', brand('paleta', 'todas las piezas', [orange, missing])])), []);
  assert.match(results[0], /no dice eso ahora/);
  const video = { fuente: 'DESIGN.md', anterior: 'accent: "#7c8cff"', instruccion: 'accent: "#ff5500"' };
  const card = await agree('Acento naranja en todo', ['proponer_marca', brand('paleta', 'todas las piezas', [orange, video], 'La guía pedía azul.')]);
  assert.match(card.summary.detail, /Choca con la guía: La guía pedía azul/);
  const { body } = await call('GET', '/profiles/squai/brand');
  assert.deepEqual(body.colors.filter(({ name }: { name: string }) => ['acento', 'accent'].includes(name)), [
    { name: 'acento', value: '#ff5500', use: 'imagen' },
    { name: 'accent', value: '#ff5500', use: 'video' },
  ]);
  assert.ok(body.fonts.some(({ value, use }: { value: string; use: string }) => value === 'Inter' && use === 'video'));
  assert.equal((await call('GET', '/profiles/nadie/brand')).status, 404);
});

test('las piezas en marcha conservan la marca con la que empezaron y las nuevas usan la confirmada', async () => {
  const { ctx, rendered, agree, piece } = await scene();
  const [approved, waiting] = [await piece('Aprobada'), await piece('Por aprobar')];
  lifecycle.approve(ctx, approved.id);
  await agree('Acento naranja', ['proponer_marca', brand('paleta', 'todas las piezas', [orange])]);
  const produced = async (id: string) => {
    const from = rendered.length;
    await ctx.queue.work();
    const item = ctx.store.getItem(id) as Item;
    assert.equal(item.status, 'revision', item.error ?? '');
    return rendered.slice(from).map(({ html }) => html).join('');
  };
  const before = await produced(approved.id);
  assert.ok(before.includes('#7c8cff') && !before.includes('#ff5500'), 'la aprobada conserva su marca');
  lifecycle.approve(ctx, waiting.id);
  const started = await produced(waiting.id);
  assert.ok(started.includes('#7c8cff') && !started.includes('#ff5500'), 'la que ya tenía preproducción conserva la suya');
  const fresh = await piece('Nueva');
  lifecycle.approve(ctx, fresh.id);
  assert.ok((await produced(fresh.id)).includes('#ff5500'), 'la nueva usa la marca confirmada');
});

test('«solo en este» ajusta la pieza y «en próximos» propone una preferencia con referencia, ejemplo y alcance', async () => {
  const { ctx, results, say, cards, decide, agree, read, piece } = await scene();
  const [fondo] = ctx.workspace.profile('squai').resources.save([{ kind: 'imagen', name: 'Aula clara', mime: 'image/png', bytes: PNG }]);
  const [ajeno] = ctx.workspace.profile('ana').resources.save([{ kind: 'imagen', name: 'Estudio', mime: 'image/png', bytes: PNG }]);
  const ref = `recurso:${resourceKey(fondo)}`;
  const item = await piece('Educativa');
  const guide = () => ctx.workspace.profile('squai').read('bases', 'sistema-de-diseno.md')?.replaceAll('\r\n', '\n') ?? '';
  const original = guide();

  const [exception] = await cards(await say('Solo en esta usa otro fondo', ['proponer_ajuste', { pieza: item.id, indicacion: `Usa ${ref} de fondo.` }]));
  assert.match(exception.summary.detail, /«Aula clara»[\s\S]*Solo cambia esta pieza/);
  assert.ok(!ctx.store.getItem(item.id)?.message.includes(ref), 'espera la confirmación');
  await decide(exception.id, 'confirm');
  assert.ok(ctx.store.getItem(item.id)?.message.includes(ref));
  assert.equal(guide(), original);

  const rule = `En videos educativos prefiere el fondo ${ref}. Ejemplo: detrás del presentador.`;
  const preference = await agree('En próximos videos educativos prefiere este fondo', [
    'proponer_marca', brand('composicion', 'videos educativos', [{ fuente: 'sistema-de-diseno.md', instruccion: rule }]),
  ]);
  assert.match(preference.summary.detail, /«Aula clara»[\s\S]*Ejemplo[\s\S]*Alcance: videos educativos/);
  assert.equal(guide(), `${original.trimEnd()}\n\n${rule}\n`);

  const next = await piece('Otra educativa');
  await agree('En esta no uses el fondo', ['proponer_ajuste', { pieza: next.id, indicacion: 'Sin ese fondo.' }]);
  assert.ok(guide().includes(rule), 'la excepción no toca la preferencia');

  const refused: [Call, RegExp][] = [
    [['proponer_marca', brand('voz', 'todas', [{ fuente: 'voz-y-tono.md', instruccion: rule }])], /ya está en «Guía de diseño»/],
    [['proponer_marca', brand('composicion', 'todas', [{ fuente: 'sistema-de-diseno.md', instruccion: `Usa recurso:${resourceKey(ajeno)}.` }])], /no encontrad[oa]|no existe/i],
    [['proponer_ajuste', { pieza: 'no-existe', indicacion: 'x' }], /No existe esa pieza/],
  ];
  for (const [attempt, message] of refused) {
    assert.deepEqual(await cards(await say('Otra cosa', attempt)), []);
    assert.match(results.at(-1) ?? '', message);
  }
  assert.equal(await read(), voice('Tono formal.'));
});

test('un ajuste sobre una versión en revisión la manda a rehacer con su marca', async () => {
  const { ctx, agree, piece } = await scene();
  const { id } = await piece('En revisión');
  lifecycle.approve(ctx, id);
  await ctx.queue.work();
  const { insumos } = ctx.store.getItem(id) as Item;
  await agree('Solo este post, más cercano', ['proponer_ajuste', { pieza: id, indicacion: 'Un tono más cercano.' }]);
  const item = ctx.store.getItem(id) as Item;
  assert.equal(item.status, 'ajustes');
  assert.deepEqual(item.annotations, [{ target: 'general', text: 'Un tono más cercano.' }]);
  assert.equal(item.insumos, insumos);
});

test('el logo adjunto se confirma en el hilo, pasa a los documentos que lo citan y no llega a lo que está en marcha', async () => {
  const { ctx, call, agree, piece } = await scene();
  const files = ctx.workspace.profile('squai');
  const logos = () => files.resources.list().filter(({ kind, scope }) => kind === 'logo' && scope === 'perfil');
  for (const old of logos()) files.resources.retire(old.id);
  const [logo] = files.resources.save([{ kind: 'logo', name: 'Marca', mime: 'image/svg+xml', bytes: Buffer.from(SVG) }]);
  const tokens = () => files.read('templates', 'tokens.css') ?? '';
  files.write('templates', 'tokens.css', tokens().replace(/}\s*$/, `  --logo: url(recurso:${resourceKey(logo)});\n}\n`), 'archivos');
  const item = await piece('En marcha');
  const id = crypto.randomUUID();
  const upload = await call('PUT', `/profiles/squai/attachments/${id}?name=nuevo.png`, undefined, PNG);
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  const card = await agree('Este es el nuevo logo', ['proponer_logo', { adjunto: id }], [{ id, use: 'referencia' }]);
  assert.match(card.summary.detail, /Sustituye a «Marca»/);
  const [current, ...others] = logos();
  assert.deepEqual(others, []);
  assert.equal(current.id, logo.id);
  assert.notEqual(resourceKey(current), resourceKey(logo));
  assert.ok(tokens().includes(`recurso:${resourceKey(current)}`));
  const { body } = await call('GET', '/profiles/squai/brand');
  assert.deepEqual(body.logos.map(({ url }: { url: string }) => url), [`/profiles/squai/resources/${resourceKey(current)}`]);
  assert.ok(ctx.store.getItem(item.id)?.insumos, 'la pieza en marcha queda con el logo anterior');
});

test('la marca no se edita, restaura ni borra desde los archivos', async () => {
  const { ctx, call, read } = await scene();
  ctx.workspace.profile('squai').write('bases', 'voz-y-tono.md', voice('Otra.'), 'archivos');
  const [, previous] = (await call('GET', `${voicePath}/versions?profile=squai`)).body;
  const attempts = [
    ['PUT', voicePath], ['DELETE', voicePath], ['POST', `${voicePath}/versions/${previous.id}/restore`],
    ['PUT', '/files/bases/ficha.md'], ['PUT', '/files/templates/tokens.css'], ['PUT', '/files/bases/DESIGN.md'],
  ];
  for (const [method, path] of attempts) {
    const { status, body } = await call(method, `${path}?profile=squai`, method === 'PUT' ? { content: 'x' } : undefined);
    assert.equal(status, 403, `${method} ${path}`);
    assert.match(body.error, /chat/);
  }
  assert.equal(await read(), voice('Otra.'));
  assert.equal((await call('PUT', '/files/bases/estrategia.md?profile=squai', { content: 'Estrategia' })).status, 200);
});

test('el logo del perfil no se añade, sustituye, restaura ni retira desde los recursos', async () => {
  const { ctx, call } = await scene();
  const { resources } = ctx.workspace.profile('squai');
  const saved = (name: string, id?: string) =>
    resources.save([{ kind: 'logo', name, mime: 'image/svg+xml', bytes: Buffer.from(SVG) }], id)[0];
  const current = saved('Vigente');
  saved('Vigente', current.id);
  const old = saved('Retirado');
  resources.retire(old.id);
  const upload = (kind: string) => {
    const form = new FormData();
    form.set('kind', kind);
    form.set('files', new File([SVG], 'nuevo.svg', { type: 'image/svg+xml' }));
    return form;
  };
  const brand = async () => (await call('GET', '/profiles/squai/brand')).body.logos;
  const before = await brand();
  const library = '/profiles/squai/resources';
  const attempts: [name: string, method: string, path: string, data?: unknown, form?: FormData][] = [
    ['añadir', 'POST', library, undefined, upload('logo')],
    ['sustituir', 'POST', `${library}?replace=${current.id}`, undefined, upload('logo')],
    ['restaurar una versión', 'POST', `${library}/${current.id}/restore`, { version: 1 }],
    ['recuperar un retirado', 'POST', `${library}/${old.id}/restore`, {}],
    ['retirar', 'DELETE', `${library}/${current.id}?confirm=true`],
  ];
  const seen: [name: string, status: number, brandKept: boolean][] = [];
  for (const [name, method, path, data, form] of attempts) {
    const previous = JSON.stringify(await brand());
    const { status, body } = await call(method, path, data, form);
    seen.push([name, status, JSON.stringify(await brand()) === previous]);
    if (status === 403) assert.match(body.error, /chat/);
  }
  assert.deepEqual(seen, attempts.map(([name]) => [name, 403, true]));
  assert.deepEqual(await brand(), before);

  // Lo que no es la marca del perfil se sigue gestionando desde los recursos.
  assert.equal((await call('POST', library, undefined, upload('imagen'))).status, 201);
  const shared = await call('POST', '/resources', undefined, upload('logo'));
  assert.equal(shared.status, 201);
  assert.equal((await call('DELETE', `${library}/${shared.body[0].id}`)).status, 404, 'lo General no se retira desde un perfil');
  assert.equal((await call('DELETE', `/resources/${shared.body[0].id}`)).status, 200);
});
