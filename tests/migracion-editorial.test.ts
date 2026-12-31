import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import { type EditorialBalance, type LibraryEntry, type ProfileIdentity, SQUAI, type Taxonomy } from '../src/server/domain.ts';
import { createStore } from '../src/server/db.ts';
import * as editorial from '../src/server/editorial.ts';
import { createLogger } from '../src/server/logger.ts';
import { createContext } from '../src/server/wiring.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { SQUAI_TAXONOMY } from '../src/server/workspace-updates/117-planificacion-y-taxonomia.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { lists, listsPath, restart, saveLists } from './listas-editoriales.ts';
import { login, produceNew, proposal, setup } from './support.ts';

const ACME: ProfileIdentity = { id: 'acme', name: 'Acme', type: 'empresa' };
const OTRA: ProfileIdentity = { id: 'otra', name: 'Otra', type: 'empresa' };
const EMPTY: Taxonomy = { pillars: [], services: [], funnel: [], ctas: [], hooks: [], situations: [] };
const OWN: Taxonomy = {
  ...EMPTY,
  pillars: ['Obra limpia', 'Clientes que vuelven'],
  funnel: ['Descubrir'],
  ctas: ['Cotizar', 'Visitar la obra'],
  hooks: ['Error de $& obra'],
  situations: ['Va a remodelar'],
};
const STRATEGY = 'estrategia.md';

function brand(ctx: Context, profile: ProfileIdentity, taxonomy?: Partial<Taxonomy>): void {
  ctx.workspace.createProfile(profile.id);
  ctx.store.createProfile(profile);
  if (taxonomy) saveLists(ctx, profile.id, { ...EMPTY, ...taxonomy });
}

const bases = (ctx: Context, profile = ACME.id) => ctx.workspace.files(profile);
const strategy = (ctx: Context, profile = ACME.id) => bases(ctx, profile).read('bases', STRATEGY);
const versions = (ctx: Context, profile = ACME.id) => bases(ctx, profile).versions('bases', STRATEGY).map(({ origin }) => origin);
const stateOf = (balance: EditorialBalance, value: string, field?: string) =>
  balance.entries.find((entry) => entry.value === value && (!field || entry.field === field))?.state;

test('una marca vacía no recibe estrategia, y su balance queda vacío', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME);
  brand(ctx, OTRA, {});
  editorial.migrateAll(ctx);
  for (const { id } of [ACME, OTRA]) {
    assert.equal(strategy(ctx, id), null);
    assert.deepEqual(editorial.balance(ctx, id).entries, []);
  }
});

test('lo propio pasa a la estrategia como ejemplos opcionales', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, OWN);
  editorial.migrateAll(ctx);

  const text = strategy(ctx) ?? '';
  for (const value of [...OWN.pillars, ...OWN.funnel, ...OWN.ctas, ...OWN.hooks, ...OWN.situations]) assert.ok(text.includes(value), value);
  assert.match(text, /Ejemplos opcionales/);
  const balance = editorial.balance(ctx, ACME.id);
  assert.ok(balance.entries.every(({ state }) => state === 'migrado'));
  // El original queda entero en el balance, y el archivo se retira: nada más lo lee.
  assert.deepEqual(balance.original, OWN);
  assert.equal(lists(ctx, ACME.id), null);
});

test('el ejemplo de Squai no se vuelve instrucción de otra marca, ni de Squai si nadie lo confirmó', () => {
  const { ctx } = setup(async () => proposal);
  const factory = SQUAI_TAXONOMY;
  saveLists(ctx, 'squai', factory, 'migracion');
  const before = strategy(ctx, 'squai');
  brand(ctx, ACME, { ...EMPTY, pillars: [factory.pillars[0], 'Obra limpia'] });
  editorial.migrateAll(ctx);

  const balance = editorial.balance(ctx, ACME.id);
  assert.equal(stateOf(balance, factory.pillars[0]), 'pendiente');
  assert.equal(stateOf(balance, 'Obra limpia'), 'migrado');
  assert.ok(!strategy(ctx)?.includes(factory.pillars[0]));

  assert.equal(strategy(ctx, 'squai'), before);
  assert.equal(stateOf(editorial.balance(ctx, 'squai'), factory.situations[0]), 'omitido');
});

test('lo que Squai guardó a mano cuenta como propio aunque coincida con la fábrica', () => {
  const { ctx } = setup(async () => proposal);
  const factory = SQUAI_TAXONOMY;
  saveLists(ctx, 'squai', { ...factory, situations: [...factory.situations, 'Acaba de mudarse'] });
  editorial.migrateAll(ctx);
  const balance = editorial.balance(ctx, 'squai');
  assert.equal(stateOf(balance, factory.situations[0]), 'migrado');
  assert.equal(stateOf(balance, 'Acaba de mudarse'), 'migrado');
});

test('una estrategia existente se conserva entera: lo que ya dice se omite y lo que la contradice queda pendiente', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, OWN);
  const existing = '# Estrategia\n\n- **Pilares:** Obra limpia, Precio justo\n\nSin nada más.';
  bases(ctx).write('bases', STRATEGY, existing, 'archivos');
  editorial.migrateAll(ctx);

  assert.ok(strategy(ctx)?.startsWith(existing));
  const balance = editorial.balance(ctx, ACME.id);
  assert.equal(stateOf(balance, 'Obra limpia'), 'omitido');
  assert.equal(stateOf(balance, 'Clientes que vuelven'), 'pendiente');
  assert.equal(stateOf(balance, 'Va a remodelar'), 'migrado');
  assert.ok(!strategy(ctx)?.includes('Clientes que vuelven'));

  // Al resolverlo en la estrategia, deja de estar pendiente.
  bases(ctx).write('bases', STRATEGY, (strategy(ctx) ?? '').replace('Precio justo', 'Precio justo, Clientes que vuelven'), 'archivos');
  assert.equal(stateOf(editorial.balance(ctx, ACME.id), 'Clientes que vuelven'), 'omitido');
});

test('las fichas se reutilizan por perfil y los nombres sin ficha o ambiguos quedan pendientes', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, { services: ['Asesoría', 'Obra Nueva', 'obra nueva', 'Express', 'Planos'] });
  brand(ctx, OTRA, { services: ['Asesoría'] });
  bases(ctx).write('servicios', 'asesoria.md', '# Asesoría Acme\n\nPrecio: 10, vigente hasta 2027-01-31.\n', 'archivos');
  bases(ctx).write('servicios', 'plan-express.md', '# Plan Express\n', 'archivos');
  bases(ctx, OTRA.id).write('servicios', 'asesoria.md', '# Asesoría Otra\n', 'archivos');
  const sheets = () => [bases(ctx).read('servicios', 'asesoria.md'), bases(ctx, OTRA.id).read('servicios', 'asesoria.md')];
  const before = sheets();
  editorial.migrateAll(ctx);

  assert.deepEqual(sheets(), before);
  assert.notEqual(before[0], before[1]);
  const balance = editorial.balance(ctx, ACME.id);
  const sheet = balance.entries.find(({ value }) => value === 'Asesoría')?.sheet;
  assert.deepEqual(sheet && { ...sheet, at: '' }, { ref: 'servicios/asesoria.md', version: 1, origin: 'archivos', at: '', valid_until: ['2027-01-31'] });
  for (const name of ['Obra Nueva', 'obra nueva', 'Express', 'Planos']) assert.equal(stateOf(balance, name), 'pendiente', name);
  assert.match(balance.entries.find(({ value }) => value === 'Express')?.reason ?? '', /plan-express\.md/);
  assert.equal(strategy(ctx), null);
  // Sin ficha no se inventa una.
  assert.deepEqual(bases(ctx).list('servicios'), ['asesoria.md', 'plan-express.md']);
});

test('repetir y reiniciar no duplica versiones ni devuelve un pilar que se cambió en la estrategia', async () => {
  const inputs: string[] = [];
  const { ctx } = setup(async (input) => {
    inputs.push(input.prompt);
    return proposal;
  });
  brand(ctx, ACME, OWN);
  editorial.migrateAll(ctx);
  editorial.migrateAll(ctx);
  assert.deepEqual(versions(ctx), ['migracion']);

  bases(ctx).write('bases', STRATEGY, (strategy(ctx) ?? '').replace('Obra limpia', 'Obra silenciosa'), 'archivos');
  const edited = strategy(ctx);
  editorial.migrate(ctx, ACME);
  const again = restart(ctx);
  assert.equal(strategy(again), edited);
  assert.deepEqual(versions(again), ['archivos', 'migracion']);

  // Unas listas que vuelven con un respaldo no entran solas en una estrategia que ya trata el tema.
  saveLists(ctx, ACME.id, { ...OWN, pillars: [...OWN.pillars, 'Pilar tardío'] });
  editorial.migrate(ctx, ACME);
  assert.equal(strategy(ctx), edited);
  assert.equal(stateOf(editorial.balance(ctx, ACME.id), 'Pilar tardío'), 'pendiente');

  // El productor recibe esa misma estrategia como base, sin el valor anterior.
  const item = ctx.store.createItem({ title: 'Pieza', format: 'post', profile_id: ACME.id } as never);
  const context = ctx.workspace.profile(ACME.id).agentContext('planner').bases.find(({ name }) => name === STRATEGY);
  assert.ok(item && context?.text.includes('Obra silenciosa') && !context.text.includes('Obra limpia'));
});

test('una interrupción en cualquier punto se reanuda sin duplicar ni perder el original', () => {
  const original = '# Estrategia\n\nTexto propio.\n';
  for (const cut of ['antes de escribir', 'a media escritura', 'escrito sin historial', 'después de escribir']) {
    const { ctx } = setup(async () => proposal);
    brand(ctx, ACME, OWN);
    bases(ctx).write('bases', STRATEGY, original, 'archivos');
    const path = join(ctx.workspace.root, 'bases/perfiles/acme', STRATEGY);
    const { setSetting } = ctx.store;
    // El proceso muere al registrar el final: queda la intención guardada y el archivo en algún punto.
    ctx.store.setSetting = (key: string, value: unknown) => {
      if ((value as { state?: string }).state === 'hecho') throw new Error('corte');
      setSetting(key, value);
    };
    editorial.migrateAll(ctx);
    ctx.store.setSetting = setSetting;
    const written = readFileSync(path, 'utf8');
    if (cut !== 'después de escribir') {
      const history = join(ctx.workspace.root, '.versiones/bases/perfiles/acme', `${STRATEGY}.json`);
      writeFileSync(history, JSON.stringify(JSON.parse(readFileSync(history, 'utf8')).slice(0, 1)));
      if (cut === 'antes de escribir') writeFileSync(path, original);
      if (cut === 'a media escritura') writeFileSync(path, written.slice(0, original.length + 40));
    }

    restart(ctx);
    assert.equal(strategy(ctx), written, cut);
    assert.deepEqual(versions(ctx), ['migracion', 'archivos'], cut);
    assert.equal(editorial.balance(ctx, ACME.id).state, 'hecho', cut);
    editorial.revert(ctx, ACME);
    assert.equal(strategy(ctx), original, cut);
  }
});

test('si la estrategia se edita antes de reanudar, se conserva la edición y lo migrado se puede revertir', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, OWN);
  bases(ctx).write('bases', STRATEGY, '# Estrategia\n\nTexto propio.\n', 'archivos');
  const { setSetting } = ctx.store;
  ctx.store.setSetting = (key: string, value: unknown) => {
    if ((value as { state?: string }).state === 'hecho') throw new Error('corte');
    setSetting(key, value);
  };
  editorial.migrateAll(ctx);
  ctx.store.setSetting = setSetting;
  const edited = (strategy(ctx) ?? '').replace('Texto propio.', 'Texto nuevo.');
  bases(ctx).write('bases', STRATEGY, edited, 'archivos');

  restart(ctx);
  assert.equal(strategy(ctx), edited);
  assert.equal(stateOf(editorial.balance(ctx, ACME.id), 'Obra limpia'), 'migrado');
  assert.equal(editorial.revert(ctx, ACME).kept, false);
  assert.equal(strategy(ctx), '# Estrategia\n\nTexto nuevo.\n');
});

test('un perfil que falla no frena a los demás y se reanuda al corregirlo', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, OWN);
  brand(ctx, OTRA, { pillars: ['Propio de Otra'] });
  const path = listsPath(ctx, ACME.id);
  const good = readFileSync(path, 'utf8');
  writeFileSync(path, good.slice(0, 20));
  editorial.migrateAll(ctx);
  assert.equal(readFileSync(path, 'utf8'), good.slice(0, 20));
  assert.equal(editorial.balance(ctx, ACME.id).state, 'sin migrar');
  assert.equal(strategy(ctx), null);
  assert.ok(strategy(ctx, OTRA.id)?.includes('Propio de Otra'));

  writeFileSync(path, good);
  editorial.migrateAll(ctx);
  assert.equal(editorial.balance(ctx, ACME.id).state, 'hecho');
});

test('la reversión recupera el estado anterior, conserva lo editado después y no se rehace sola', () => {
  const { ctx } = setup(async () => proposal);
  // Sin estrategia previa: vuelve a no tenerla.
  brand(ctx, OTRA, OWN);
  // Con estrategia previa y un cambio posterior: se retira solo lo migrado.
  brand(ctx, ACME, OWN);
  bases(ctx).write('bases', STRATEGY, '# Estrategia\n\nTexto propio.\n', 'archivos');
  editorial.migrateAll(ctx);
  bases(ctx).write('bases', STRATEGY, (strategy(ctx) ?? '').replace('Texto propio.', 'Texto propio.\n\nAñadido después.'), 'archivos');
  const planning = ctx.store.getPlanning(ACME.id);

  assert.equal(editorial.revert(ctx, OTRA).kept, false);
  assert.equal(strategy(ctx, OTRA.id), null);
  editorial.revert(ctx, ACME);
  assert.equal(strategy(ctx), '# Estrategia\n\nTexto propio.\n\nAñadido después.\n');
  // Las listas vuelven a su archivo, para la versión anterior de la app.
  assert.deepEqual(lists(ctx, ACME.id), OWN);
  assert.deepEqual(ctx.store.getPlanning(ACME.id), planning);

  const count = versions(ctx).length;
  restart(ctx);
  assert.equal(strategy(ctx, OTRA.id), null);
  assert.equal(versions(ctx).length, count);
  assert.throws(() => editorial.revert(ctx, ACME), /revertida/);

  // Pedida de nuevo, se aplica otra vez.
  editorial.migrate(ctx, OTRA);
  assert.ok(strategy(ctx, OTRA.id)?.includes('Obra limpia'));
});

test('si la persona cambió lo migrado, la reversión no toca su estrategia y lo dice', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, OWN);
  editorial.migrateAll(ctx);
  bases(ctx).write('bases', STRATEGY, (strategy(ctx) ?? '').replace('Obra limpia', 'Obra silenciosa'), 'archivos');
  const edited = strategy(ctx);
  assert.equal(editorial.revert(ctx, ACME).kept, true);
  assert.equal(strategy(ctx), edited);
  // Rehacerla tampoco devuelve el pilar cambiado: el tema ya está en la estrategia.
  editorial.migrate(ctx, ACME);
  assert.equal(strategy(ctx), edited);
  assert.equal(stateOf(editorial.balance(ctx, ACME.id), 'Obra limpia'), 'pendiente');
});

test('ni una instalación nueva, ni una actualización, ni reiniciar crean las listas', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME);
  brand(ctx, OTRA, OWN);
  // La instalación más antigua guardaba las listas en la base, sin archivo.
  ctx.store.setSetting('taxonomy', { pillars: ['Pilar de la base'] });
  for (let start = 1; start <= 3; start += 1) {
    restart(ctx);
    assert.deepEqual([SQUAI.id, ACME.id, OTRA.id].map((id) => lists(ctx, id)), [null, null, null], `arranque ${start}`);
  }
  // La estrategia de Squai ya habla de pilares: el de la base espera a la persona, y con su decisión se retira.
  assert.equal(stateOf(editorial.balance(ctx, 'squai'), 'Pilar de la base'), 'pendiente');
  editorial.discard(ctx, 'squai', { field: 'pillars', value: 'Pilar de la base' });
  assert.equal(ctx.store.getSetting('taxonomy', null), null);
  assert.deepEqual(editorial.balance(ctx, 'squai').original, { pillars: ['Pilar de la base'] });
});

test('con algo por confirmar las listas se quedan, y se retiran al resolverlo', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, { ...OWN, services: ['Planos', 'Croquis'] });
  editorial.migrateAll(ctx);
  restart(ctx);
  assert.deepEqual(lists(ctx, ACME.id)?.services, ['Planos', 'Croquis']);

  editorial.discard(ctx, ACME.id, { field: 'services', value: 'Planos' });
  assert.ok(lists(ctx, ACME.id), 'falta uno');
  // El otro se cierra al escribir su ficha: lo nota el siguiente arranque.
  bases(ctx).write('servicios', 'croquis.md', '# Croquis\n', 'archivos');
  restart(ctx);
  assert.equal(lists(ctx, ACME.id), null);
  assert.deepEqual(editorial.balance(ctx, ACME.id).original?.services, ['Planos', 'Croquis']);
});

test('un corte entre guardar el original y retirar las listas se termina en el siguiente arranque', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, OWN);
  const { writeTaxonomy } = ctx.workspace;
  ctx.workspace.writeTaxonomy = () => {
    throw new Error('corte');
  };
  editorial.migrateAll(ctx);
  assert.deepEqual(lists(ctx, ACME.id), OWN);
  ctx.workspace.writeTaxonomy = writeTaxonomy;
  const before = versions(ctx);
  restart(ctx);
  assert.equal(lists(ctx, ACME.id), null);
  assert.deepEqual(versions(ctx), before, 'la estrategia no se vuelve a escribir');
  assert.deepEqual(editorial.balance(ctx, ACME.id).original, OWN);
});

test('unas listas que vuelven con un respaldo se retiran otra vez, y lo que traen de nuevo queda en el original', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, OWN);
  editorial.migrateAll(ctx);
  const written = strategy(ctx);
  const back = { ...OWN, hooks: [...OWN.hooks, 'Gancho del respaldo'] };
  saveLists(ctx, ACME.id, back);
  restart(ctx);
  assert.equal(strategy(ctx), written);
  assert.equal(stateOf(editorial.balance(ctx, ACME.id), 'Gancho del respaldo'), 'pendiente');
  editorial.discard(ctx, ACME.id, { field: 'hooks', value: 'Gancho del respaldo' });
  assert.equal(lists(ctx, ACME.id), null);
  editorial.revert(ctx, ACME);
  assert.deepEqual(lists(ctx, ACME.id), back);
});

test('la migración no crea rutinas, no mueve publicaciones y no toca lo aprobado, los templates ni los aprendizajes', async () => {
  const { ctx } = setup(async () => proposal);
  const item = await produceNew(ctx, ctx.store.createItem({ title: 'Aprobada', format: 'post', service: 'One', scheduled_at: '2030-01-01T12:00:00.000Z' } as never).id);
  brand(ctx, ACME, OWN);
  ctx.store.setPlanning(ACME.id, { ...ctx.store.getPlanning(ACME.id), pieces: 9 });
  const snapshot = () => ({
    items: ctx.store.listItems(),
    hooks: ctx.store.listHooks(),
    planning: ctx.store.getPlanning(ACME.id),
    learnings: ctx.store.listLearnings(),
    publications: ctx.store.listPublications(item.id),
    templates: ctx.workspace.files('squai').list('templates').map((name) => ctx.workspace.files('squai').read('templates', name)),
  });
  const before = snapshot();
  editorial.migrateAll(ctx);
  assert.deepEqual(snapshot(), before);
  const frequency = editorial.balance(ctx, ACME.id).entries.find(({ field }) => field === 'frequency');
  assert.equal(frequency?.state, 'omitido');
  assert.match(frequency?.value ?? '', /9 piezas/);
});

test('por API se consulta, repite, descarta y revierte, y la Biblioteca muestra la misma estrategia', async () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, { ...OWN, services: ['Planos'] });
  brand(ctx, OTRA);
  editorial.migrateAll(ctx);
  const app = createApp(ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const get = async <T>(path: string) => (await (await app.request(path, { headers })).json()) as T;
  const post = (path: string, body: unknown = {}) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });

  assert.equal(stateOf(await get('/api/profiles/acme/editorial'), 'Planos'), 'pendiente');
  assert.equal((await app.request('/api/profiles/nadie/editorial', { headers })).status, 404);
  assert.equal((await post('/api/profiles/acme/editorial/discard', { field: 'pillars', value: 'Obra limpia' })).status, 404);
  assert.equal((await post('/api/profiles/acme/editorial/discard', { field: 'services', value: 'Planos' })).status, 200);
  assert.equal((await post('/api/profiles/acme/editorial/migrate')).status, 200);
  assert.equal(stateOf(await get('/api/profiles/acme/editorial'), 'Planos'), 'omitido');

  const entry = (await get<LibraryEntry[]>('/api/library?scope=acme')).find(({ id }) => id === 'recursos:bases/estrategia.md');
  assert.deepEqual(entry?.open, { type: 'file', kind: 'bases', name: STRATEGY });
  assert.equal((await get<{ content: string }>(`/api/files/bases/${STRATEGY}?profile=acme`)).content, strategy(ctx));
  assert.equal((await get<LibraryEntry[]>('/api/library?scope=otra')).find(({ id }) => id === 'recursos:bases/estrategia.md')?.open, null);

  assert.equal((await post('/api/profiles/acme/editorial/revert')).status, 200);
  assert.equal(strategy(ctx), null);
  assert.equal((await post('/api/profiles/acme/editorial/revert')).status, 409);
  assert.equal((await post('/api/profiles/otra/editorial/revert')).status, 409);
});

test('el chat recibe lo pendiente y dónde están la estrategia y las fichas del perfil del hilo, sin su texto', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async (input) => {
    if (input.agent !== 'coordinador') return proposal;
    prompts.push(input.prompt);
    return { respuesta: 'Listo.', piezas: [] };
  });
  brand(ctx, ACME, { ...OWN, services: ['Asesoría', 'Planos'] });
  brand(ctx, OTRA, { pillars: ['Secreto de Otra'], services: ['Asesoría'] });
  bases(ctx).write('servicios', 'asesoria.md', '# Asesoría de Acme\n', 'archivos');
  bases(ctx, OTRA.id).write('servicios', 'asesoria.md', '# Asesoría de Otra\n', 'archivos');
  editorial.migrateAll(ctx);
  const app = createApp(ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const sent = await app.request('/api/profiles/acme/conversations', { method: 'POST', headers, body: JSON.stringify({ text: '¿Qué pilares tengo?', refs: [], key: 'mensaje-uno' }) });
  assert.ok(sent.ok, await sent.clone().text());
  await ctx.queue.work('chat');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Estrategia: recursos:bases\/estrategia\.md\./);
  assert.match(prompts[0], /Fichas de servicio: asesoria\./i);
  assert.doesNotMatch(prompts[0], /Obra limpia|Asesoría de Acme/);
  assert.match(prompts[0], /Servicios: Planos/);
  assert.doesNotMatch(prompts[0], /de Otra/);
});

test('volver sin revertir y guardar en el editor viejo no recorta el original', () => {
  const { ctx } = setup(async () => proposal);
  brand(ctx, ACME, OWN);
  editorial.migrateAll(ctx);
  // La versión anterior muestra las listas vacías, y al añadir una guarda las seis.
  saveLists(ctx, ACME.id, { pillars: [], services: [], funnel: [], ctas: [], hooks: ['Un gancho nuevo'], situations: [] });
  restart(ctx);
  editorial.discard(ctx, ACME.id, { field: 'hooks', value: 'Un gancho nuevo' });
  const { original } = editorial.balance(ctx, ACME.id);
  assert.deepEqual(original?.pillars, OWN.pillars);
  assert.ok(original?.hooks?.includes('Un gancho nuevo'));
  editorial.revert(ctx, ACME);
  assert.deepEqual(lists(ctx, ACME.id), original);
});

test('unas listas sin nada que recuperar también quedan en el registro antes de retirarse', () => {
  const { ctx } = setup(async () => proposal);
  const ana = { id: 'ana', name: 'Ana', type: 'persona' } as const;
  brand(ctx, ana, { services: ['Planos'] });
  editorial.migrateAll(ctx);
  assert.equal(lists(ctx, ana.id), null);
  assert.deepEqual(editorial.balance(ctx, ana.id).original, { ...EMPTY, services: ['Planos'] });
  editorial.revert(ctx, ana);
  assert.deepEqual(lists(ctx, ana.id), { ...EMPTY, services: ['Planos'] });
});

test('una instalación nueva y sus dos primeros arranques, como en el servidor, no crean las listas', () => {
  const { ctx } = setup(async () => proposal);
  const dataDir = mkdtempSync(join(tmpdir(), 'ce-nueva-'));
  for (const start of [1, 2]) {
    const store = createStore(join(dataDir, 'content.db'), ctx.now);
    const workspace = createWorkspace(join(dataDir, 'workspace'), { now: ctx.now, keep: ctx.config.versionsKept });
    const { queue: _, ...parts } = ctx;
    const next = createContext({ ...parts, store, workspace, log: createLogger(store, () => {}) });
    applyWorkspaceUpdates(next, WORKSPACE_UPDATES);
    editorial.migrateAll(next);
    assert.equal(lists(next, 'squai'), null, `arranque ${start}`);
    assert.equal(store.getSetting('taxonomy', null), null);
  }
});
