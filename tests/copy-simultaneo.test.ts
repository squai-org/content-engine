/**
 * Dos ventanas y un agente sobre el mismo texto (#299), por la API: qué escritura se rechaza, qué se conserva y cómo se
 * entera cada ventana. El proveedor y las redes son simulados.
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { createStore } from '../src/server/db.ts';
import type { ConversationView, ItemView, Publication } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { createContext } from '../src/server/wiring.ts';
import { linkedinAccount, login, setup, useTool } from './support.ts';

const BASE = 'Esperar cuesta tiempo.';
const CHANNEL = 'publications/squai/linkedin';

async function scene() {
  let turn: { name: string; args: Record<string, unknown> };
  let write = async (): Promise<Record<string, unknown>> => ({ copy: 'Lo del agente', first_comment: 'Fuente del agente', motivo: '' });
  const env = setup(async (input) => {
    if (input.agent !== 'coordinador') return write();
    const result = await useTool(input, turn.name, turn.args);
    return { respuesta: result.error ?? 'En marcha', piezas: [] };
  });
  const { ctx } = env;
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
  ctx.store.saveChannel('ana', 'linkedin', { ...linkedinAccount(ctx.now()), accountId: 'ana' });
  const { id } = lifecycle.createText(ctx, { title: 'Menos esperas', profile_id: 'squai' }, [
    { profile_id: 'squai', network: 'linkedin' }, { profile_id: 'ana', network: 'linkedin' },
  ], { copy: BASE, first_comment: 'Fuente' }, 'encargo');
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(`/api/${path}`, {
      method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, `${method} ${path} → ${JSON.stringify(data)}`);
    return data;
  };
  const piece = (): Promise<ItemView> => api('GET', `items/${id}`);
  const of = async (profile = 'squai') => (await piece()).publications!.find((entry) => entry.profile_id === profile) as Publication;
  const edit = (text: object, revision: number, status = 200) => api('PATCH', `items/${id}/${CHANNEL}`, { ...text, revision }, status);
  const say = async (name: string, args: Record<string, unknown>) => {
    turn = { name, args };
    const thread = (await api('POST', 'profiles/squai/conversations', { text: 'Más corto', key: crypto.randomUUID(), refs: [] }, 201)) as ConversationView;
    await ctx.queue.work('chat');
    return (await api('GET', `profiles/squai/conversations/${thread.id}`)) as ConversationView;
  };
  const correct = () => say('corregir_texto', { pieza: id, canal: 'squai/linkedin', version: 0, pedido: 'Más corto' });
  return { ...env, app, cookie, id, api, piece, of, edit, say, correct, provide: (next: typeof write) => { write = next; } };
}

const versions = (item: ItemView, profile = 'squai') =>
  item.copy_versions!.filter((entry) => entry.profile_id === profile).map(({ number, copy, first_comment, author }) => [number, copy, first_comment, author]);

test('una ventana que se quedó atrás no pisa lo que escribió la otra, aunque el número de versión sea el mismo', async () => {
  const { edit, of, piece } = await scene();
  await edit({ copy: 'Primera' }, (await of()).revision);
  const seen = await of();
  await edit({ copy: 'Primera, desde A' }, seen.revision);
  const { error } = await edit({ copy: 'Primera, desde B' }, seen.revision, 409);
  assert.match(error, /cambió/);
  const now = await of();
  assert.equal(now.copy, 'Primera, desde A');
  assert.equal(now.copy_version, seen.copy_version, 'el número a la vista no cambia mientras se escribe');
  assert.notEqual(now.revision, seen.revision);
  assert.deepEqual(versions(await piece()).map(([number]) => number), [1, 2]);
  // Solo el primer comentario también cuenta, y reaplicar sobre la revisión actual sí entra.
  await edit({ first_comment: 'Otra fuente' }, now.revision);
  await edit({ copy: 'Tarde' }, now.revision, 409);
  await edit({ copy: 'Primera, desde B' }, (await of()).revision);
  assert.deepEqual([(await of()).copy, (await of()).first_comment], ['Primera, desde B', 'Otra fuente']);
});

test('la API pide la revisión que se veía; repetir una escritura que ya entró no es un conflicto', async () => {
  const { api, id, edit, of } = await scene();
  const { revision } = await of();
  // Una ventana abierta desde antes no la manda, o al volver a una versión manda el número de la que veía: se le pide recargar.
  const old = await api('PATCH', `items/${id}/${CHANNEL}`, { copy: 'Sin decir qué veía' }, 400);
  assert.match(old.error, /recarga la página/);
  assert.deepEqual(await api('POST', `items/${id}/${CHANNEL}/versions/1/restore`, { expected: revision }, 400), old);
  await edit({ copy: 'Una vez' }, revision);
  const saved = await of();
  await edit({ copy: 'Una vez' }, revision);
  assert.equal((await of()).revision, saved.revision, 'sin cambio efectivo la revisión es la misma');
});

test('quien pone lo suyo sobre lo de otra ventana deja lo anterior como versión', async () => {
  const { edit, of, piece } = await scene();
  await edit({ copy: 'Desde A' }, (await of()).revision);
  await edit({ copy: 'Desde B', keep: true }, (await of()).revision);
  assert.deepEqual(versions(await piece()).map(([number, copy]) => [number, copy]), [[1, BASE], [2, 'Desde A'], [3, 'Desde B']]);
  assert.equal((await of()).copy, 'Desde B');
});

test('un canal no genera conflictos en el otro', async () => {
  const { edit, of, api, id } = await scene();
  const { revision } = await of('ana');
  await edit({ copy: 'Squai' }, (await of()).revision);
  assert.equal((await of('ana')).revision, revision);
  await api('PATCH', `items/${id}/publications/ana/linkedin`, { copy: 'Ana', revision });
  assert.equal((await of('ana')).copy, 'Ana');
});

test('aprobar, volver a una versión y quitar y volver a poner el canal cambian la revisión', async () => {
  const { edit, of, api, id } = await scene();
  await edit({ copy: 'Mío' }, (await of()).revision);
  const old = await of();
  await api('POST', `items/${id}/schedule`, { at: '2099-01-01T10:00:00Z', seen: (await api('GET', `items/${id}/output`)).seen });
  const { error } = await edit({ copy: 'Sin saber que se aprobó' }, old.revision, 409);
  assert.match(error, /cambió/);
  const approved = await of();
  assert.deepEqual([approved.copy, approved.withdrawn], ['Mío', false]);
  const restore = (revision: unknown, status: number) => api('POST', `items/${id}/${CHANNEL}/versions/1/restore`, { revision }, status);
  await restore(undefined, 400);
  await restore(old.revision, 409);
  await restore(approved.revision, 200);
  await edit({ copy: 'Sin saber que se restauró' }, approved.revision, 409);
  const restored = await of();
  await api('DELETE', `items/${id}/${CHANNEL}`);
  await api('PUT', `items/${id}/${CHANNEL}`);
  assert.ok((await of()).revision > restored.revision, 'un canal que vuelve no repite una revisión');
});

/** Dos canales aprobados, y cómo llevar la pieza de un estado a otro por la API. */
async function approved() {
  const env = await scene();
  const { api, id, ctx, clock } = env;
  const at = '2099-01-01T10:00:00.000Z';
  const approve = async () => api('POST', `items/${id}/schedule`, { at, seen: (await api('GET', `items/${id}/output`)).seen });
  const giveBack = () => api('PATCH', `items/${id}`, { status: 'revision' });
  const publish = async () => {
    clock.set(at);
    for (const profile of ['squai', 'ana']) ctx.store.saveChannel(profile, 'linkedin', { ...linkedinAccount(ctx.now()), ...(profile === 'ana' && { accountId: 'ana' }) });
    await lifecycle.publishDue(ctx);
  };
  await approve();
  return { ...env, approve, giveBack, publish };
}

test('devolver la pieza a revisión y aprobarla otra vez cambia la revisión, aunque el texto sea el mismo', async () => {
  const { approve, giveBack, edit, of, piece } = await approved();
  const first = await of();
  await giveBack();
  const returned = await of();
  await edit({ copy: 'Creía que estaba aprobada' }, first.revision, 409);
  await approve();
  await edit({ copy: 'No vi que se aprobó' }, returned.revision, 409);
  const now = await of();
  assert.deepEqual([now.copy, now.withdrawn, (await piece()).status], [BASE, false, 'aprobada']);
  await edit({ copy: 'Lo cambio aunque esté aprobada' }, now.revision);
});

test('si la pieza se aprueba mientras corrige el agente, lo aprobado sigue en uso y aprobado', async () => {
  const { approve, giveBack, correct, of, piece, ctx } = await approved();
  await giveBack();
  await correct();
  await approve();
  await ctx.queue.work('encargo');
  const now = await of();
  assert.deepEqual([now.copy, now.withdrawn, (await piece()).status], [BASE, false, 'aprobada']);
  assert.deepEqual(versions(await piece()).at(-1), [2, 'Lo del agente', 'Fuente del agente', 'agente']);
});

test('reintentar un envío que falló cambia la revisión: una ventana que lo veía fallido no lo retira', async () => {
  const { publish, edit, of, piece, api, id, linkedin } = await approved();
  linkedin.failure = 'LinkedIn no lo recibió';
  await publish();
  const failed = await of();
  assert.deepEqual([failed.status, (await piece()).status], ['error', 'error']);
  await api('POST', `items/${id}/${CHANNEL}/retry`);
  await edit({ copy: 'Lo veía fallido' }, failed.revision, 409);
  const now = await of();
  assert.deepEqual([now.copy, now.withdrawn, now.status], [BASE, false, 'programada']);
});

test('reintentar el segundo canal que falló también cambia su revisión, aunque la pieza ya esté aprobada por el primero', async () => {
  const { publish, edit, of, piece, api, id, linkedin } = await approved();
  linkedin.failure = 'LinkedIn no lo recibió';
  await publish();
  await api('POST', `items/${id}/publications/ana/linkedin/retry`);
  const [failed, first] = [await of(), await of('ana')];
  assert.deepEqual([failed.status, first.status, (await piece()).status], ['error', 'programada', 'aprobada']);
  await api('POST', `items/${id}/${CHANNEL}/retry`);
  await edit({ copy: 'Lo veía fallido' }, failed.revision, 409);
  assert.deepEqual([(await of()).copy, (await of()).withdrawn, (await of('ana')).revision], [BASE, false, first.revision]);
});

test('lo que le pasa a un canal aprobado no cambia la revisión del otro si su aprobación sigue igual', async () => {
  const { edit, of, api, id, piece } = await approved();
  await edit({ copy: 'Squai' }, (await of()).revision);
  const { revision } = await of();
  // Al quedarse sin destinos aprobados la pieza vuelve a revisión, pero el de Squai ya no lo estaba.
  await api('PATCH', `items/${id}/publications/ana/linkedin`, { copy: 'Ana', revision: (await of('ana')).revision });
  assert.equal((await piece()).status, 'revision');
  assert.equal((await of()).revision, revision);

  // Publicar un canal no toca al que espera su cuenta.
  const other = await approved();
  other.clock.set('2099-01-01T10:00:00.000Z');
  other.ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(other.ctx.now()));
  const waiting = await other.of('ana');
  await lifecycle.publishDue(other.ctx);
  assert.deepEqual([(await other.of()).status, (await other.of('ana')).status, (await other.piece()).status], ['publicada', 'esperando-reconexion', 'aprobada']);
  assert.equal((await other.of('ana')).revision, waiting.revision);
});

test('una propuesta de volver a una versión no vale si el texto se reescribió después, sin cambiar de número', async () => {
  const { say, edit, of, api, id } = await scene();
  await edit({ copy: 'Mío' }, (await of()).revision);
  const thread = await say('proponer_version', { pieza: id, canal: 'squai/linkedin', version: 1 });
  const card = thread.messages.flatMap(({ cards }) => cards).find(({ type }) => type === 'propuesta');
  assert.ok(card, JSON.stringify(thread.messages.at(-1)));
  await edit({ copy: 'Mío, y sigo' }, (await of()).revision);
  await api('POST', `profiles/squai/proposals/${card.id}/confirm`, undefined, 409);
  assert.equal((await of()).copy, 'Mío, y sigo');
});

const changes: [string, Partial<Pick<Publication, 'copy' | 'first_comment'>>][] = [['el copy', { copy: 'Mío, y sigo' }], ['solo el primer comentario', { first_comment: 'Mi fuente' }]];
for (const [what, change] of changes) {
  test(`si la persona reescribe ${what} mientras corrige el agente, lo suyo sigue en uso y lo del agente queda aparte`, async () => {
    const { correct, edit, of, piece, provide, ctx } = await scene();
    await edit({ copy: 'Mío' }, (await of()).revision);
    const before = await of();
    provide(async () => {
      await edit(change, (await of()).revision);
      return { copy: 'Lo del agente', first_comment: 'Fuente del agente', motivo: '' };
    });
    await correct();
    await ctx.queue.work('encargo');
    const now = await of();
    assert.deepEqual([now.copy, now.first_comment, now.copy_version], [change.copy ?? 'Mío', change.first_comment ?? 'Fuente', before.copy_version]);
    assert.deepEqual(versions(await piece()).at(-1), [3, 'Lo del agente', 'Fuente del agente', 'agente']);
  });
}

test('sin cambios entretanto, la corrección del agente queda en uso y una ventana atrasada no la pisa', async () => {
  const { correct, edit, of, ctx } = await scene();
  await edit({ copy: 'Mío' }, (await of()).revision);
  await correct();
  const { revision } = await of();
  await ctx.queue.work('encargo');
  assert.equal((await of()).copy, 'Lo del agente');
  await edit({ copy: 'Mío, tarde' }, revision, 409);
  assert.equal((await of()).copy, 'Lo del agente');
});

test('lo que se encargó o propuso antes de guardar revisiones se sigue comparando por número', async () => {
  const { ctx, id, of, piece } = await scene();
  const target = { item_id: id, profile_id: 'squai', network: 'linkedin' as const, number: 1, working: 1 };
  lifecycle.correctCopy(ctx, target, { copy: 'A tiempo', first_comment: '' }, { request: '', assignment_id: 'a' });
  assert.equal((await of()).copy, 'A tiempo');
  lifecycle.correctCopy(ctx, target, { copy: 'Tarde', first_comment: '' }, { request: '', assignment_id: 'b' });
  assert.deepEqual([(await of()).copy, versions(await piece()).length], ['A tiempo', 3]);
});

type Seen = { event: string; id: number; data: string };

/** Una conexión a los cambios del perfil, como la abre el navegador. */
async function listen(t: TestContext, app: { request: (path: string, init: RequestInit) => Response | Promise<Response> }, cookie: string, { profile = 'squai', cursor, query = '' }: { profile?: string; cursor?: number; query?: string } = {}) {
  const gone = new AbortController();
  const response = await app.request(`/api/profiles/${profile}/changes${query}`, { headers: { cookie, ...(cursor !== undefined && { 'last-event-id': String(cursor) }) }, signal: gone.signal });
  assert.equal(response.status, 200);
  const reader = response.body!.getReader();
  const close = async () => { gone.abort(); await reader.cancel().catch(() => {}); };
  t.after(close);
  let text = '';
  const seen: Seen[] = [];
  /** Los próximos `count` avisos. */
  const take = async (count: number): Promise<Seen[]> => {
    while (seen.length < count) {
      const { value, done } = await reader.read();
      assert.ok(!done, 'la conexión se cerró');
      text += new TextDecoder().decode(value);
      const blocks = text.split('\n\n');
      text = blocks.pop()!;
      for (const block of blocks) {
        const field = (name: string) => block.split('\n').find((line) => line.startsWith(`${name}:`))?.slice(name.length + 1).trim();
        if (field('id') !== undefined) seen.push({ event: field('event') ?? 'message', id: Number(field('id')), data: field('data') ?? '' });
      }
    }
    return seen.splice(0, count);
  };
  return { take, close };
}

test('cada ventana se entera en orden de lo que cambia en su perfil, sin que el aviso lleve el texto', { timeout: 20_000 }, async (t) => {
  const { app, cookie, edit, of, id, api, ctx } = await scene();
  const other = lifecycle.createText(ctx, { title: 'De Ana', profile_id: 'ana' }, [{ profile_id: 'ana', network: 'linkedin' }], { copy: 'Secreto de Ana', first_comment: '' }, 'otro').id;
  const window = await listen(t, app, cookie);
  const [first] = await window.take(1);
  assert.equal(first.event, 'releer', 'al llegar sin cursor se lee la pieza de ahora');
  lifecycle.editPublication(ctx, other, 'ana', 'linkedin', { copy: 'Otro secreto' });
  await edit({ copy: 'Confidencial uno' }, (await of()).revision);
  await edit({ first_comment: 'Confidencial dos' }, (await of()).revision);
  await api('PATCH', `items/${id}/publications/ana/linkedin`, { copy: 'Confidencial tres', revision: (await of('ana')).revision });
  const changes = await window.take(3);
  assert.deepEqual(changes.map(({ event, data }) => [event, JSON.parse(data)]), [
    ['message', { item: id, channel: 'squai/linkedin' }], ['message', { item: id, channel: 'squai/linkedin' }], ['message', { item: id, channel: 'ana/linkedin' }],
  ], 'lo de una pieza de otro perfil no llega');
  assert.deepEqual(changes.map((change) => change.id), changes.map((change) => change.id).toSorted((a, b) => a - b));
  assert.doesNotMatch(JSON.stringify(changes), /onfidencial|ecreto/);

  // Al volver con su cursor recibe solo lo que le faltó, también si lo pone en la dirección.
  await window.close();
  for (const back of [await listen(t, app, cookie, { cursor: changes[0].id }), await listen(t, app, cookie, { query: `?desde=${changes[0].id}` })]) {
    assert.deepEqual((await back.take(2)).map((change) => change.id), [changes[1].id, changes[2].id]);
  }
});

test('un cursor que ya no se puede seguir pide leer otra vez desde el servidor', { timeout: 30_000 }, async (t) => {
  const { app, cookie, ctx, id } = await scene();
  const [start] = await (await listen(t, app, cookie)).take(1);
  // Una base restaurada va por detrás de lo que la ventana ya vio.
  const [ahead] = await (await listen(t, app, cookie, { cursor: start.id + 50 })).take(1);
  assert.deepEqual([ahead.event, ahead.id], ['releer', start.id]);
  // Tras muchos cambios, los más viejos ya no se guardan.
  for (let turn = 0; turn < 1100; turn += 1) lifecycle.editPublication(ctx, id, 'squai', 'linkedin', { copy: `Texto ${turn}` });
  const [behind] = await (await listen(t, app, cookie, { cursor: start.id })).take(1);
  assert.equal(behind.event, 'releer');
  assert.ok(behind.id >= start.id + 1100);
});

test('tras reiniciar, la revisión y los cambios siguen donde iban', { timeout: 20_000 }, async (t) => {
  const { ctx } = await scene();
  const boot = async () => {
    const opened = createContext({ ...ctx, store: createStore(join(ctx.config.dataDir, 'content.db'), ctx.now) });
    const app = createApp(opened);
    return { ctx: opened, app, cookie: await login(app) };
  };
  const before = await boot();
  const { id } = lifecycle.createText(before.ctx, { title: 'Otra', profile_id: 'squai' }, [{ profile_id: 'squai', network: 'linkedin' }], { copy: BASE, first_comment: '' }, 'encargo');
  const window = await listen(t, before.app, before.cookie);
  const [start] = await window.take(1);
  await window.close();
  lifecycle.editPublication(before.ctx, id, 'squai', 'linkedin', { copy: 'Antes de reiniciar' });
  before.ctx.store.close();

  const after = await boot();
  t.after(() => after.ctx.store.close());
  const [missed] = await (await listen(t, after.app, after.cookie, { cursor: start.id })).take(1);
  assert.equal(missed.event, 'message');
  const [publication] = after.ctx.store.listPublications(id);
  assert.deepEqual([publication.copy, publication.revision], ['Antes de reiniciar', missed.id]);
});

test('al volver se comprueba otra vez quién entra y a qué perfil', async (t) => {
  const { app, cookie } = await scene();
  const [{ id }] = await (await listen(t, app, cookie)).take(1);
  const headers = { 'last-event-id': String(id) };
  assert.equal((await app.request('/api/profiles/squai/changes', { headers })).status, 401);
  assert.equal((await app.request('/api/profiles/nadie/changes', { headers: { ...headers, cookie } })).status, 404);
});
