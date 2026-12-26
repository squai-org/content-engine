import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { createStore } from '../src/server/db.ts';
import type { Card, Channel, ChannelInfo, ConversationView, Output } from '../src/server/domain.ts';
import { graphInstagram } from '../src/server/instagram.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { ChannelDisconnected } from '../src/server/networks.ts';
import * as profiles from '../src/server/profiles.ts';
import { coordinadorConCuentas } from '../src/server/workspace-updates/207-coordinador-con-cuentas.ts';
import { fakeMeta, type Grant, META, PERMISSIONS } from './instagram-support.ts';
import { login, proposal, reach, setup, useTool } from './support.ts';

type Connection = Extract<Card, { type: 'conexion' }>;

/** Una instancia con su propia base, su sesión y un coordinador que muestra la conexión de Instagram. */
async function instance(grants: Record<string, Grant>, env: Record<string, string> = {}) {
  const prompts: string[] = [];
  const results: unknown[] = [];
  const { ctx, clock } = setup(async (input) => {
    if (input.agent !== 'coordinador') return proposal;
    prompts.push(input.prompt);
    results.push(await useTool(input, 'mostrar_conexion', { red: 'instagram' }));
    return { respuesta: 'Revisa la conexión.', piezas: [] };
  }, { ...META, ...env });
  ctx.networks.instagram = graphInstagram({ ...ctx, fetch: fakeMeta(grants) });
  const app = createApp(ctx);
  const session = await login(app);
  let oauth = '';
  let forgotten = false;
  let key = 0;
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const response = await app.request(`/api${path}`, { method, headers: { cookie: session }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const instagram = async (profile = 'squai') => {
    const { connected, username } = ((await call(`/profiles/${profile}/channels`)).body as ChannelInfo[])[0];
    return { connected, username };
  };
  return {
    ctx, clock, call, instagram, prompts, results,
    cookie: () => oauth,
    /** Si la última vuelta le borró la cookie al navegador. */
    forgotten: () => forgotten,
    /** Pide la conexión en un hilo nuevo del perfil. */
    async ask(profile = 'squai') {
      key += 1;
      const { body } = await call(`/profiles/${profile}/conversations`, 'POST', { text: 'Conecta Instagram', key: `conexion-${profile}-${key}` });
      await ctx.queue.work('chat');
      const path = `/profiles/${profile}/conversations/${body.id}`;
      const view = async () => (await call(path)).body as ConversationView;
      const card = async () => (await view()).messages.flatMap(({ cards }) => cards).at(-1) as Connection;
      const { id } = await card();
      const reply = (await view()).messages.at(-1)?.id;
      const act = (verb: string, body?: unknown) => call(`/profiles/${profile}/connections/${id}/${verb}`, 'POST', body);
      return {
        card, act, path,
        place: `/?vista=chat&perfil=${profile}&hilo=${body.id}&mensaje=${reply}`,
        /** Sale hacia Instagram; devuelve el `state` con que tiene que volver. */
        async leave() {
          const started = await act('start');
          assert.equal(started.status, 200, JSON.stringify(started.body));
          oauth = (started.headers.get('set-cookie') ?? '').split(';')[0];
          return new URL(started.body.url).searchParams.get('state') ?? '';
        },
      };
    },
    /** La vuelta del navegador desde Instagram; devuelve a dónde lleva. Como el navegador, olvida la cookie si se la borran. */
    async back(query: Record<string, string>, cookie = oauth) {
      const response = await app.request(`/api/connections/instagram/callback?${new URLSearchParams(query)}`, { headers: { cookie: `${session}; ${cookie}` } });
      forgotten = response.headers.has('set-cookie');
      if (forgotten) oauth = '';
      return response.headers.get('location');
    },
  };
}

test('conectar Instagram desde el hilo vuelve a ese mensaje y solo cambia la cuenta al confirmarla', async () => {
  const app = await instance({ marca: { accounts: [['178', 'heysquai']] } });
  const thread = await app.ask();
  assert.equal((await thread.card()).status, 'sin-conectar');

  const state = await thread.leave();
  assert.equal(await app.back({ code: 'marca', state }), thread.place);
  const waiting = await thread.card();
  assert.equal(waiting.status, 'por-confirmar');
  assert.deepEqual(waiting.choices, [{ id: '178', name: '@heysquai', outgoing: 0, held: 0 }]);
  assert.equal((await app.instagram()).connected, false);

  assert.equal((await thread.act('confirm', { account: '178', replaces: null })).status, 200);
  assert.deepEqual(await app.instagram(), { connected: true, username: 'heysquai' });
  const done = await thread.card();
  assert.equal(done.status, 'conectada');
  assert.equal(done.account?.name, '@heysquai');
});

test('cancelar, no dar permiso para publicar o repetir la vuelta conserva la cuenta anterior', async () => {
  const app = await instance({
    marca: { accounts: [['178', 'heysquai']] },
    corta: { accounts: [['200', 'otra']], scopes: ['instagram_basic', 'instagram_manage_insights'] },
    nueva: { accounts: [['200', 'otra']] },
    ninguna: { accounts: [] },
  });
  const thread = await app.ask();
  await app.back({ code: 'marca', state: await thread.leave() });
  await thread.act('confirm', { account: '178', replaces: null });
  const before = { connected: true, username: 'heysquai' };

  assert.equal(await app.back({ error: 'access_denied', error_reason: 'user_denied', error_description: 'Permissions error.', state: await thread.leave() }), thread.place);
  const cancelled = await thread.card();
  assert.equal(cancelled.status, 'conectada');
  assert.match(cancelled.error ?? '', /^Se canceló la autorización/);
  assert.deepEqual(await app.instagram(), before);

  assert.equal(await app.back({ code: 'corta', state: await thread.leave() }), thread.place);
  const short = await thread.card();
  assert.equal(short.status, 'conectada');
  assert.match(short.error ?? '', /permiso para publicar piezas/i);
  assert.deepEqual(await app.instagram(), before);

  await app.back({ code: 'ninguna', state: await thread.leave() });
  assert.match((await thread.card()).error ?? '', /no asignó ninguna cuenta/);
  assert.deepEqual(await app.instagram(), before);

  // Volver a empezar limpia el aviso; la vuelta sirve una sola vez, también con la cookie todavía puesta.
  const state = await thread.leave();
  assert.equal((await thread.card()).error, null);
  const cookie = app.cookie();
  assert.equal(await app.back({ code: 'nueva', state }), thread.place);
  assert.equal((await thread.card()).status, 'por-confirmar');
  assert.equal(await app.back({ code: 'nueva', state }, cookie), thread.place);
  assert.equal(await app.back({ error: 'access_denied', state }, ''), thread.place);
  const repeated = await thread.card();
  assert.deepEqual([repeated.status, repeated.error], ['por-confirmar', null]);
  assert.deepEqual(await app.instagram(), before);

  assert.equal((await thread.act('discard')).status, 200);
  assert.equal((await thread.act('confirm', { account: '200', replaces: '178' })).status, 409);
  const kept = await thread.card();
  assert.deepEqual([kept.status, kept.account?.name], ['conectada', '@heysquai']);
  assert.deepEqual(await app.instagram(), before);
});

test('reconectar otra cuenta avisa qué cambia, conserva el historial de la anterior y no toca a otro perfil', async () => {
  const app = await instance({
    marca: { accounts: [['178', 'heysquai']] },
    varias: { accounts: [['178', 'heysquai'], ['200', 'squaieducacion']] },
    ana: { accounts: [['300', 'anaruiz']] },
  });
  const { ctx, clock } = app;
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  const thread = await app.ask();
  await app.back({ code: 'marca', state: await thread.leave() });
  await thread.act('confirm', { account: '178', replaces: null });
  const personal = await app.ask('ana');
  await app.back({ code: 'ana', state: await personal.leave() });
  await personal.act('confirm', { account: '300', replaces: null });

  // Una pieza sale en la cuenta anterior, sin red real, y otra queda programada.
  const published: string[] = [];
  ctx.networks.instagram.publish = async (channel) => {
    published.push(channel.accountId);
    return { id: 'm1', permalink: `https://instagram.com/p/${published.length}` };
  };
  const first = await reach(ctx, 'aprobada');
  clock.advance(86400000 + 60000);
  await lifecycle.publishDue(ctx);
  const next = await reach(ctx, 'aprobada');

  const state = await thread.leave();
  assert.equal(await app.back({ code: 'varias', state }), thread.place);
  const waiting = await thread.card();
  assert.deepEqual(waiting.choices, [
    { id: '178', name: '@heysquai', outgoing: 1, held: 0 },
    { id: '200', name: '@squaieducacion', outgoing: 0, held: 1 },
  ]);
  assert.equal(waiting.account?.id, '178');
  assert.equal(waiting.outgoing, 1);

  // Lo de un perfil no existe para otro, y confirmar algo que ya no es lo que se veía no cambia nada.
  const { id } = waiting;
  for (const verb of ['start', 'confirm', 'discard']) {
    assert.equal((await app.call(`/profiles/ana/connections/${id}/${verb}`, 'POST', { account: '200', replaces: '178' })).status, 404);
  }
  assert.equal((await thread.act('confirm', { account: '999', replaces: '178' })).status, 409);
  assert.equal((await thread.act('confirm', { account: '200', replaces: null })).status, 409);
  assert.deepEqual(await app.instagram(), { connected: true, username: 'heysquai' });

  const [one, two] = await Promise.all([1, 2].map(() => thread.act('confirm', { account: '200', replaces: '178' })));
  assert.deepEqual([one.status, two.status], [200, 200]);
  assert.deepEqual(await app.instagram(), { connected: true, username: 'squaieducacion' });
  assert.deepEqual(await app.instagram('ana'), { connected: true, username: 'anaruiz' });

  clock.advance(86400000 + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(published, ['178'], 'lo aprobado para la cuenta anterior no sale en la nueva sin confirmarlo');
  const { seen } = (await app.call(`/items/${next.id}/output`)).body as Output;
  assert.equal((await app.call(`/items/${next.id}/schedule`, 'POST', { at: 'ahora', seen })).status, 200);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(published, ['178', '200']);
  ctx.networks.instagram.insights = async () => ({ fetchedAt: ctx.now().getTime(), username: 'squaieducacion', followers: 0, mediaCount: 0, media: [], warning: '' });
  const report = (await app.call('/profiles/squai/results?network=instagram')).body as { sources: { account: string; publications: { item: string }[] }[] };
  assert.deepEqual(
    report.sources.map(({ account, publications }) => [account, publications.map(({ item }) => item)]).sort(),
    [['178', [first.id]], ['200', [next.id]]],
  );
});

test('una publicación de antes de anotar la cuenta se queda en la que se reemplaza', async () => {
  const { ctx: base } = setup(async () => proposal);
  const path = join(base.config.dataDir, 'antes.sqlite');
  const store = createStore(path, base.now);
  const account = (accountId: string) => ({ accountId, username: accountId, avatar: '', token: 'tok', expiresAt: null });
  store.saveChannel('squai', 'instagram', account('178'));
  const item = store.createItem({ title: 'Vieja', format: 'post' });
  store.updatePublication(item.id, 'squai', 'instagram', { status: 'publicada', permalink: 'https://instagram.com/p/vieja' });
  const raw = new DatabaseSync(path);
  raw.exec('UPDATE publications SET published_account = NULL');
  raw.close();

  const posts = () => store.channelPosts(store.getChannel('squai', 'instagram') as Channel).map(({ item_id }) => item_id);
  assert.deepEqual(posts(), [item.id]);
  store.saveChannel('squai', 'instagram', account('200'));
  assert.deepEqual(posts(), []);
  store.saveChannel('squai', 'instagram', account('178'));
  assert.deepEqual(posts(), [item.id]);
  store.close();
});

test('renovar muestra permisos y vencimiento, y vencer o desconectar pide reconectar desde el mismo hilo', async () => {
  const soon = Math.floor(Date.now() / 1000) + 60 * 86400;
  const app = await instance({
    marca: { accounts: [['178', 'heysquai']], scopes: PERMISSIONS.slice(0, 3), expires: soon },
    renovada: { accounts: [['178', 'heysquai']] },
  });
  const thread = await app.ask();
  await app.back({ code: 'marca', state: await thread.leave() });
  await thread.act('confirm', { account: '178', replaces: null });
  const limited = await thread.card();
  assert.equal(limited.account?.expiresAt, soon * 1000);
  assert.deepEqual(limited.grants, [
    { name: 'publicar piezas', granted: true },
    { name: 'leer métricas', granted: true },
    { name: 'escribir el primer comentario', granted: false },
  ]);

  app.clock.set(new Date(soon * 1000 + 1000));
  assert.equal((await thread.card()).status, 'por-reconectar');
  await app.back({ code: 'renovada', state: await thread.leave() });
  const renewing = await thread.card();
  assert.deepEqual([renewing.status, renewing.account?.id, renewing.choices.map(({ id }) => id)], ['por-confirmar', '178', ['178']]);
  assert.ok(renewing.grants.every(({ granted }) => granted));
  await thread.act('confirm', { account: '178', replaces: '178' });
  const renewed = await thread.card();
  assert.deepEqual([renewed.status, renewed.account?.expiresAt], ['conectada', null]);

  await app.call('/profiles/squai/channels/instagram', 'DELETE');
  const off = await thread.card();
  assert.deepEqual([off.status, off.account?.name], ['por-reconectar', '@heysquai']);

  // Quien tarda más que el plazo vuelve sin autorizar nada.
  const late = await thread.leave();
  const cookie = app.cookie();
  app.clock.advance(601_000);
  assert.equal(await app.back({ code: 'renovada', state: late }, cookie), thread.place);
  assert.match((await thread.card()).error ?? '', /expiró/);
});

test('los tokens y claves no llegan al chat, al agente ni a la API', async () => {
  const app = await instance({ marca: { accounts: [['178', 'heysquai']] } });
  const thread = await app.ask();
  await app.back({ code: 'marca', state: await thread.leave() });
  const seen = [JSON.stringify((await app.call(thread.path)).body)];
  await thread.act('confirm', { account: '178', replaces: null });
  await app.call(`${thread.path}/messages`, 'POST', { text: '¿Quedó conectada?', key: 'conexion-despues' });
  await app.ctx.queue.work('chat');
  seen.push(JSON.stringify((await app.call(thread.path)).body), ...app.prompts, JSON.stringify(app.results));
  for (const text of seen) assert.doesNotMatch(text, /token-secreto|sec1/);
  // El coordinador sí sabe cómo quedó, y solo de su perfil.
  assert.match(app.prompts.at(-1) ?? '', /"conexion":"instagram","estado":"conectada","cuenta":"@heysquai"/);
});

test('cada instancia rechaza la vuelta de la otra y no cambia su cuenta ni su agenda', async () => {
  const grants = { marca: { accounts: [['178', 'heysquai']] }, otra: { accounts: [['200', 'otra']] } } satisfies Record<string, Grant>;
  const root = await instance(structuredClone(grants) as Record<string, Grant>);
  const v2 = await instance(structuredClone(grants) as Record<string, Grant>, { PUBLIC_URL: 'https://ce.test/v2' });
  for (const app of [root, v2]) {
    const thread = await app.ask();
    await app.back({ code: 'marca', state: await thread.leave() });
    await thread.act('confirm', { account: '178', replaces: null });
    await reach(app.ctx, 'aprobada');
  }
  const agenda = () => root.ctx.store.listItems().map(({ id, status, scheduled_at }) => [id, status, scheduled_at, root.ctx.store.listPublications(id)]);
  const before = structuredClone([await root.instagram(), agenda()]);

  // Una vuelta que salió de la raíz no autoriza nada en /v2, ni con la cookie de la otra.
  const outside = await root.ask();
  const foreign = await outside.leave();
  assert.match((await v2.back({ code: 'otra', state: foreign }, root.cookie())) ?? '', /^\/v2\/\?conexion=error/);
  assert.deepEqual(await v2.instagram(), { connected: true, username: 'heysquai' });

  const thread = await v2.ask();
  assert.equal(await v2.back({ error: 'access_denied', state: await thread.leave() }), `/v2${thread.place}`);
  await v2.back({ code: 'otra', state: await thread.leave() });
  await thread.act('confirm', { account: '200', replaces: '178' });
  await v2.call('/profiles/squai/channels/instagram', 'DELETE');
  assert.deepEqual(await v2.instagram(), { connected: false, username: 'otra' });
  assert.deepEqual([await root.instagram(), agenda()], before);
});

test('una vuelta de otro navegador no autoriza nada y la propia todavía sirve', async () => {
  const app = await instance({ marca: { accounts: [['178', 'heysquai']] } });
  const thread = await app.ask();
  const state = await thread.leave();
  const cookie = app.cookie();
  assert.equal(await app.back({ code: 'marca', state }, ''), thread.place);
  const rejected = await thread.card();
  assert.deepEqual([rejected.status, rejected.choices], ['sin-conectar', []]);
  assert.match(rejected.error ?? '', /no es válida/);
  await app.back({ code: 'marca', state }, cookie);
  assert.equal((await thread.card()).status, 'por-confirmar');
});

test('empezar dos veces devuelve siempre al hilo y la última autorización sigue sirviendo', async () => {
  const app = await instance({ una: { accounts: [['178', 'heysquai']] }, dos: { accounts: [['200', 'otra']] } });
  profiles.create(app.ctx, { name: 'Ana', type: 'persona' });
  const thread = await app.ask('ana');
  const first = await thread.leave();
  const second = await thread.leave();
  const cookie = app.cookie();
  assert.equal(await app.back({ code: 'una', state: first }, cookie), thread.place);
  const rejected = await thread.card();
  assert.deepEqual([rejected.status, rejected.choices], ['sin-conectar', []]);
  assert.equal(app.forgotten(), false);
  assert.equal(await app.back({ code: 'dos', state: second }, cookie), thread.place);
  assert.deepEqual((await thread.card()).choices, [{ id: '200', name: '@otra', outgoing: 0, held: 0 }]);
});

test('una autorización que venció o que dejó de tener sentido no cambia la cuenta', async () => {
  const soon = Math.floor(Date.now() / 1000) + 3600;
  const app = await instance({
    marca: { accounts: [['178', 'heysquai']] },
    corta: { accounts: [['200', 'otra']], expires: soon },
    nueva: { accounts: [['200', 'otra']] },
  });
  const thread = await app.ask();
  await app.back({ code: 'marca', state: await thread.leave() });
  await thread.act('confirm', { account: '178', replaces: null });
  await app.back({ code: 'corta', state: await thread.leave() });
  app.clock.set(new Date(soon * 1000 + 1000));
  assert.equal((await thread.act('confirm', { account: '200', replaces: '178' })).status, 409);
  const expired = await thread.card();
  assert.deepEqual([expired.status, expired.account?.id], ['conectada', '178']);
  assert.match(expired.error ?? '', /venció/);

  // Desconectar mientras otra cuenta espera confirmación la descarta: una tarjeta vieja no vuelve a conectar.
  await app.back({ code: 'nueva', state: await thread.leave() });
  await app.call('/profiles/squai/channels/instagram', 'DELETE');
  assert.equal((await thread.act('confirm', { account: '200', replaces: '178' })).status, 409);
  const off = await thread.card();
  assert.equal(off.status, 'por-reconectar');
  assert.ok(off.grants.every(({ granted }) => granted === null), 'sin acceso no se afirma qué permite');
});

test('conectar por otro camino borra el aviso del intento anterior', async () => {
  const app = await instance({ marca: { accounts: [['178', 'heysquai']] } });
  const thread = await app.ask();
  await app.back({ error: 'access_denied', state: await thread.leave() });
  const other = await app.ask();
  await app.back({ code: 'marca', state: await other.leave() });
  await other.act('confirm', { account: '178', replaces: null });
  const card = await thread.card();
  assert.deepEqual([card.status, card.error], ['conectada', null]);
});

test('lo programado que ya no saldría no se anuncia, y un rechazo a la cuenta anterior no desconecta la nueva', async () => {
  const app = await instance({ marca: { accounts: [['178', 'heysquai']] }, nueva: { accounts: [['200', 'otra']] } });
  const { ctx, clock } = app;
  const thread = await app.ask();
  await app.back({ code: 'marca', state: await thread.leave() });
  await thread.act('confirm', { account: '178', replaces: null });
  await reach(ctx, 'aprobada');
  assert.equal((await thread.card()).outgoing, 1);
  await app.back({ code: 'nueva', state: await thread.leave() });
  clock.advance(86400000 + 60000);
  // La persona confirma la cuenta nueva mientras Meta todavía responde por la anterior.
  ctx.networks.instagram.publish = async () => {
    await thread.act('confirm', { account: '200', replaces: '178' });
    throw new ChannelDisconnected('Instagram: token revocado');
  };
  await lifecycle.publishDue(ctx);
  assert.deepEqual(await app.instagram(), { connected: true, username: 'otra' });
  assert.equal((await thread.card()).outgoing, 0, 'se aprobó para la cuenta anterior');
});

test('lo que venció ya no se anuncia, y lo aprobado antes de anotar la cuenta sale en la nueva', async () => {
  const app = await instance({ marca: { accounts: [['178', 'heysquai']] }, nueva: { accounts: [['200', 'otra']] } });
  const { ctx, clock } = app;
  const thread = await app.ask();
  await app.back({ code: 'marca', state: await thread.leave() });
  await thread.act('confirm', { account: '178', replaces: null });
  const { id } = await reach(ctx, 'aprobada');
  ctx.store.updatePublication(id, 'squai', 'instagram', { approved_account: null });
  await app.back({ code: 'nueva', state: await thread.leave() });
  assert.deepEqual((await thread.card()).choices, [{ id: '200', name: '@otra', outgoing: 1, held: 0 }]);
  await thread.act('confirm', { account: '200', replaces: '178' });
  assert.equal((await thread.card()).outgoing, 1);
  clock.advance(2 * 86400000 + 60000);
  assert.equal((await thread.card()).outgoing, 0);
});

test('sin la app de Meta en el servidor la tarjeta dice qué falta', async () => {
  const app = await instance({}, { IG_APP_ID: '' });
  const thread = await app.ask();
  assert.match((await thread.card()).setup, /IG_APP_ID/);
  assert.equal((await thread.act('start')).status, 400);
});

test('el coordinador de un espacio de trabajo existente aprende a mostrar la conexión sin perder lo suyo', () => {
  let file = '---\nname: coordinador\n---\nLo que escribió la persona.\n';
  const update = () => coordinadorConCuentas.apply({ read: () => file, write: (_path: string, text: string) => { file = text; } } as never);
  update();
  const once = file;
  update();
  assert.equal(file, once);
  assert.match(file, /Lo que escribió la persona\.[\s\S]*mostrar_conexion/);
});
