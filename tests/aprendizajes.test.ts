import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { createStore } from '../src/server/db.ts';
import { forTarget } from '../src/server/learnings.ts';
import { createContext } from '../src/server/wiring.ts';
import type { Learning } from '../src/server/domain.ts';
import { activate, login, proposal, setup } from './support.ts';

/**
 * App con un revisor falso que propone `learning` (y su alcance) en cada ajuste. Guarda los
 * prompts que recibe cada agente.
 */
async function harness(learning = 'Evitar la palabra revolución.', scope = 'formato', env: Record<string, string> = {}) {
  const inputs: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    inputs.push(input);
    if (input.agent === 'planner') return { items: [], research: '' };
    return 'learning' in (input.schema as { properties: object }).properties ? { ...proposal, learning, learning_scope: scope } : structuredClone(proposal);
  }, env);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const call = (path: string, method = 'GET', body?: unknown) =>
    app.request(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const produce = async (format = 'carrusel', service = 'Grow') => {
    activate(ctx);
    const created = await call('/items', 'POST', { profile_id: 'squai', title: `Pieza ${format}`, format, service });
    const { id } = (await created.json()) as { id: string };
    await ctx.queue.work();
    return id;
  };
  /** Produce una pieza y le pide ajustes: el revisor propone el aprendizaje. */
  const adjust = async (format = 'carrusel', service = 'Grow') => {
    const id = await produce(format, service);
    await call(`/items/${id}`, 'PATCH', { status: 'ajustes', notes: 'Quita revolución.' });
    await ctx.queue.work();
    return id;
  };
  const learnings = async () => ((await (await call('/aprendizajes?profile=squai')).json()) as { learnings: Learning[] }).learnings;
  const pending = async () => (await learnings()).filter((entry) => entry.status === 'pendiente');
  return { ctx, app, call, produce, adjust, learnings, pending, inputs };
}

test('un ajuste con aprendizaje deja un pendiente ligado a la pieza y no modifica ninguna base', async () => {
  const { call, adjust, pending } = await harness();
  const readBases = async () => {
    const names = (await (await call('/files/bases?profile=squai')).json()) as string[];
    return Promise.all(
      names.map(async (name) => [name, ((await (await call(`/files/bases/${name}?profile=squai`)).json()) as { content: string }).content]),
    );
  };
  const bases = await readBases();
  const id = await adjust();
  const [entry] = await pending();
  assert.equal(entry.text, 'Evitar la palabra revolución.');
  assert.equal(entry.item_id, id);
  assert.deepEqual(entry.scope, { kind: 'formato', value: 'carrusel' });
  assert.deepEqual(await readBases(), bases);
});

test('aprobado con alcance "formato carrusel" llega solo a las piezas carrusel', async () => {
  const { call, adjust, produce, pending, inputs } = await harness('Cerrar cada lámina con una pregunta corta.');
  await adjust('carrusel');
  const [entry] = await pending();
  const approved = await call(`/aprendizajes/${entry.id}/aprobar`, 'POST', { scope: 'formato', value: 'carrusel' });
  assert.equal(approved.status, 200);
  assert.equal(((await approved.json()) as Learning).status, 'aprobado');

  inputs.length = 0;
  await produce('carrusel');
  await produce('post');
  await call('/hooks/parrilla-semanal/fire', 'POST');
  const [carrusel, post] = inputs;
  assert.match(carrusel.prompt, /<base nombre="aprendizajes.md">[\s\S]*Cerrar cada lámina con una pregunta corta/);
  assert.doesNotMatch(post.prompt, /Cerrar cada lámina/);
});

test('un aprobado por servicio llega solo a las piezas de ese servicio; uno global, a todas y al planner', async () => {
  const { ctx, call, adjust, produce, pending, inputs } = await harness('Hablar de equipos, no de personas sueltas.', 'servicio');
  await adjust('carrusel', 'Grow');
  const [byService] = await pending();
  assert.deepEqual(byService.scope, { kind: 'servicio', value: 'Grow' });
  await call(`/aprendizajes/${byService.id}/aprobar`, 'POST', { scope: 'servicio', value: 'Grow' });
  const global = ctx.store.addLearning({ text: 'Nunca prometer resultados garantizados.', scope: { kind: 'global', value: '' }, profile_id: 'squai', status: 'pendiente', item_id: null });
  await call(`/aprendizajes/${global.id}/aprobar`, 'POST', { scope: 'global' });

  inputs.length = 0;
  await produce('carrusel', 'Grow');
  await produce('carrusel', 'Learn');
  await call('/hooks/parrilla-semanal/fire', 'POST');
  await ctx.queue.work();
  const [grow, learn, planner] = inputs;
  assert.match(grow.prompt, /Hablar de equipos/);
  assert.doesNotMatch(learn.prompt, /Hablar de equipos/);
  for (const input of [grow, learn, planner]) assert.match(input.prompt, /Nunca prometer resultados garantizados/);
  assert.doesNotMatch(planner.prompt, /Hablar de equipos/);
});

test('aprobar un texto con cifras se rechaza con el motivo y sigue pendiente', async () => {
  const { call, adjust, pending } = await harness('Prometer un ahorro del 30% en cada cierre.');
  await adjust();
  const [entry] = await pending();
  const rejected = await call(`/aprendizajes/${entry.id}/aprobar`, 'POST', { scope: 'global' });
  assert.equal(rejected.status, 400);
  assert.match(((await rejected.json()) as { error: string }).error, /cifras \("30%"\)/);
  assert.equal((await pending()).length, 1);

  const edited = await call(`/aprendizajes/${entry.id}/aprobar`, 'POST', { scope: 'global', text: 'No prometer ahorros.' });
  assert.equal(edited.status, 200);
  assert.equal(((await edited.json()) as Learning).text, 'No prometer ahorros.');
});

test('un duplicado se detecta al aprobar y se puede fusionar con el aprobado', async () => {
  const { ctx, call, learnings } = await harness();
  const add = (text: string) =>
    ctx.store.addLearning({ text, scope: { kind: 'global', value: '' }, profile_id: 'squai', status: 'pendiente', item_id: null });
  const first = add('Evitar la palabra revolución en los títulos.');
  await call(`/aprendizajes/${first.id}/aprobar`, 'POST', { scope: 'global' });
  const second = add('En los títulos, evitar la palabra revolución.');

  const conflict = await call(`/aprendizajes/${second.id}/aprobar`, 'POST', { scope: 'global' });
  assert.equal(conflict.status, 409);
  const body = (await conflict.json()) as { reason: string; duplicate: Learning };
  assert.equal(body.reason, 'duplicado');
  assert.equal(body.duplicate.id, first.id);

  const merged = await call(`/aprendizajes/${second.id}/aprobar`, 'POST', {
    merge: first.id,
    text: 'Evitar la palabra revolución en títulos y copy.',
  });
  assert.equal(merged.status, 200);
  const all = await learnings();
  const byId = (id: number) => all.find((entry) => entry.id === id);
  assert.equal(byId(second.id)?.status, 'fusionado');
  assert.equal(byId(second.id)?.merged_into, first.id);
  assert.equal(byId(first.id)?.text, 'Evitar la palabra revolución en títulos y copy.');
  assert.equal(all.filter((entry) => entry.status === 'aprobado').length, 1);
});

test('al llegar al tope de activos se pide promover o archivar uno', async () => {
  const { ctx, call } = await harness('x', 'global', { APRENDIZAJES_ACTIVOS: '2' });
  const texts = ['Abrir con una situación concreta.', 'Cerrar con la palabra de CTA.', 'Hablar de tú, nunca de usted.'];
  const ids = texts.map(
    (text) => ctx.store.addLearning({ text, scope: { kind: 'global', value: '' }, profile_id: 'squai', status: 'pendiente', item_id: null }).id,
  );
  for (const id of ids.slice(0, 2)) {
    assert.equal((await call(`/aprendizajes/${id}/aprobar`, 'POST', { scope: 'global' })).status, 200);
  }
  const full = await call(`/aprendizajes/${ids[2]}/aprobar`, 'POST', { scope: 'global' });
  assert.equal(full.status, 409);
  const body = (await full.json()) as { reason: string; error: string };
  assert.equal(body.reason, 'tope');
  assert.match(body.error, /promueve o archiva/);

  assert.equal((await call(`/aprendizajes/${ids[0]}/archivar`, 'POST')).status, 200);
  assert.equal((await call(`/aprendizajes/${ids[2]}/aprobar`, 'POST', { scope: 'global' })).status, 200);
});

test('promover lo agrega a la base, lo marca promovido y deja de inyectarse', async () => {
  const { ctx, call, produce, inputs } = await harness();
  const learning = ctx.store.addLearning({
    text: 'Hablar de tú, nunca de usted.',
    scope: { kind: 'global', value: '' },
    profile_id: 'squai',
    status: 'pendiente',
    item_id: null,
  });
  await call(`/aprendizajes/${learning.id}/aprobar`, 'POST', { scope: 'global' });
  const promoted = await call(`/aprendizajes/${learning.id}/promover`, 'POST', { kind: 'bases', name: 'voz-y-tono.md' });
  assert.equal(promoted.status, 200);
  const body = (await promoted.json()) as Learning;
  assert.equal(body.status, 'promovido');
  assert.equal(body.promoted_to, 'bases/voz-y-tono.md');
  const base = (await (await call('/files/bases/voz-y-tono.md?profile=squai')).json()) as { content: string };
  assert.match(base.content, /- Hablar de tú, nunca de usted\.\n$/);
  const versions = (await (await call('/files/bases/voz-y-tono.md/versions?profile=squai')).json()) as { origin: string }[];
  assert.equal(versions[0].origin, 'aprendizaje');

  inputs.length = 0;
  await produce();
  const [input] = inputs;
  assert.doesNotMatch(input.prompt, /<base nombre="aprendizajes.md">/);
  assert.match(input.prompt, /<base nombre="voz-y-tono.md">[^]*Hablar de tú, nunca de usted\.[^]*<\/base>/);
});

test('descartar un pendiente lo saca de los pendientes sin aprobarlo', async () => {
  const { call, adjust, pending, learnings } = await harness();
  await adjust();
  const [entry] = await pending();
  const edited = await call(`/aprendizajes/${entry.id}`, 'PATCH', { text: 'Evitar revolución.' });
  assert.equal(((await edited.json()) as Learning).text, 'Evitar revolución.');
  assert.equal((await call(`/aprendizajes/${entry.id}/descartar`, 'POST')).status, 200);
  assert.deepEqual(await pending(), []);
  assert.equal((await learnings())[0].status, 'descartado');
  assert.equal((await call(`/aprendizajes/${entry.id}/aprobar`, 'POST', { scope: 'global' })).status, 409);
});

test('los aprendizajes de la base de antes se importan al arrancar como aprobados globales, una sola vez', async () => {
  const { ctx, learnings } = await harness();
  ctx.workspace.profile('squai').write(
    'bases',
    'aprendizajes.md',
    '# Aprendizajes\n\nReglas derivadas de las correcciones del revisor humano.\n\n- Evitar la palabra revolución.\n- El hook no pregunta.\n',
    'aprendizaje',
  );
  // Un servidor que ya corría antes de esta versión: el arranque importa lo que haya.
  const restart = () => createContext({ ...ctx });
  // El setup ya arrancó una vez sin base de aprendizajes: se borra la marca para simular la versión anterior.
  ctx.store.setSetting('aprendizajes.importados', false);
  restart();
  restart();
  const imported = await learnings();
  assert.deepEqual(
    imported.map((entry) => [entry.text, entry.status, entry.scope.kind]).sort(),
    [
      ['El hook no pregunta.', 'aprobado', 'global'],
      ['Evitar la palabra revolución.', 'aprobado', 'global'],
    ],
  );
});

test('un aprendizaje es de un solo perfil: el de la pieza, y no llega a los demás', async () => {
  const { ctx, call, adjust, pending } = await harness('Cerrar cada lámina con una pregunta corta.', 'global');
  await call('/profiles', 'POST', { name: 'José', type: 'persona' });
  await adjust('carrusel');
  const [entry] = await pending();
  assert.equal(entry.profile_id, 'squai');
  const approved = await call(`/aprendizajes/${entry.id}/aprobar`, 'POST', { scope: 'global' });
  assert.equal(((await approved.json()) as Learning).profile_id, 'squai');
  assert.deepEqual(forTarget(ctx.store, { profile_id: 'squai' }), ['Cerrar cada lámina con una pregunta corta.']);
  assert.deepEqual(forTarget(ctx.store, { profile_id: 'jose', format: 'carrusel' }), []);
});

test('la lista, los parecidos y el tope son de cada perfil', async () => {
  const { ctx, call } = await harness('x', 'global', { APRENDIZAJES_ACTIVOS: '1' });
  await call('/profiles', 'POST', { name: 'José', type: 'persona' });
  const add = (text: string, profile_id: string) =>
    ctx.store.addLearning({ text, scope: { kind: 'global', value: '' }, profile_id, status: 'pendiente', item_id: null });
  const approve = (id: number, body: object = { scope: 'global' }) => call(`/aprendizajes/${id}/aprobar`, 'POST', body);
  const squai = add('Evitar la palabra revolución en los títulos.', 'squai');
  const jose = add('Evitar la palabra revolución en los títulos.', 'jose');
  const texts = async (profile: string) =>
    ((await (await call(`/aprendizajes?profile=${profile}`)).json()) as { learnings: Learning[] }).learnings.map((entry) => entry.id);
  assert.deepEqual([await texts('squai'), await texts('jose')], [[squai.id], [jose.id]]);
  assert.equal((await call('/aprendizajes')).status, 400);
  assert.equal((await call('/aprendizajes?profile=nadie')).status, 404);

  assert.equal((await approve(squai.id)).status, 200);
  // Ni se parece a uno de otro perfil ni gasta su tope, y no se fusiona con él.
  assert.equal((await approve(jose.id, { merge: squai.id })).status, 400);
  assert.equal((await approve(jose.id)).status, 200);
  // El servicio del alcance es uno de los de su perfil: José no ofrece ninguno.
  assert.equal((await approve(add('Otra regla distinta.', 'jose').id, { scope: 'servicio', value: 'Grow' })).status, 400);
});

test('promover escribe en los archivos del perfil del aprendizaje, nunca en los de otro ni en lo General', async () => {
  const { ctx, call } = await harness();
  await call('/profiles', 'POST', { name: 'Ana', type: 'empresa', copyFrom: 'squai' });
  const { id } = ctx.store.addLearning({ text: 'Hablar de usted.', scope: { kind: 'global', value: '' }, profile_id: 'ana', status: 'aprobado', item_id: null });
  const before = ctx.workspace.profile('squai').read('bases', 'voz-y-tono.md');
  const generic = await call(`/aprendizajes/${id}/promover`, 'POST', { kind: 'skills', name: 'copy-instagram' });
  assert.equal(generic.status, 400);
  assert.match(((await generic.json()) as { error: string }).error, /General/);
  assert.doesNotMatch(ctx.workspace.files(null).read('skills', 'copy-instagram') ?? '', /Hablar de usted/);
  assert.equal((await call(`/aprendizajes/${id}/promover`, 'POST', { kind: 'bases', name: 'voz-y-tono.md' })).status, 200);
  assert.match(ctx.workspace.profile('ana').read('bases', 'voz-y-tono.md') ?? '', /- Hablar de usted\.\n$/);
  assert.equal(ctx.workspace.profile('squai').read('bases', 'voz-y-tono.md'), before);
});

test('los aprendizajes de antes que valían para varios o para todos quedan copiados en cada perfil, con su origen', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-aprendizajes-')), 'content.db');
  const before = createStore(path);
  for (const id of ['ana', 'bruno']) before.createProfile({ id, name: id, type: 'empresa' });
  const piece = before.createItem({ title: 'De Ana', format: 'post', profile_id: 'ana' }).id;
  before.close();
  // La tabla como la dejaba la versión anterior: una lista de perfiles, vacía para todos.
  const old = new DatabaseSync(path);
  old.exec("ALTER TABLE learnings DROP COLUMN profile_id; ALTER TABLE learnings DROP COLUMN copied_from; ALTER TABLE learnings ADD COLUMN profiles TEXT NOT NULL DEFAULT '[]'");
  const insert = old.prepare("INSERT INTO learnings (text, scope, scope_value, status, profiles, item_id, merged_into, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '2026-10-01', '2026-10-02')");
  insert.run('Para todos.', 'formato', 'carrusel', 'aprobado', '[]', piece, null);
  insert.run('Para dos.', 'global', '', 'aprobado', '["bruno","squai"]', null, null);
  insert.run('Solo de Bruno.', 'global', '', 'aprobado', '["bruno"]', null, null);
  insert.run('Por decidir.', 'global', '', 'pendiente', '["ana","bruno"]', piece, null);
  insert.run('Fusionado.', 'global', '', 'fusionado', '[]', null, 1);
  old.close();

  for (let start = 0; start < 2; start++) {
    const store = createStore(path);
    const all = store.listLearnings().reverse();
    assert.deepEqual(all.map(({ text, profile_id, copied_from }) => [text, profile_id, copied_from]), [
      ['Para todos.', 'ana', null],
      ['Para dos.', 'squai', null],
      ['Solo de Bruno.', 'bruno', null],
      ['Por decidir.', 'ana', null],
      ['Fusionado.', 'squai', null],
      ['Para todos.', 'bruno', 1],
      ['Para todos.', 'squai', 1],
      ['Para dos.', 'bruno', 2],
      ['Por decidir.', 'bruno', 4],
    ], 'lo cerrado no se copia: ya no vale para nadie');
    const [first, copy] = [all[0], all[5]];
    assert.deepEqual({ ...copy, id: first.id, profile_id: first.profile_id, copied_from: null }, first, 'la copia conserva alcance, estado, pieza y fechas');
    assert.equal(all[4].merged_into, 1);
    assert.deepEqual(forTarget(store, { profile_id: 'bruno', format: 'carrusel' }).sort(), ['Para dos.', 'Para todos.', 'Solo de Bruno.']);
    store.close();
  }
});
