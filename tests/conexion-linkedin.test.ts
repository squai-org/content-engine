import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Card, ChannelInfo, ConversationView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { coordinadorConCuentas } from '../src/server/workspace-updates/207-coordinador-con-cuentas.ts';
import { coordinadorConectaLinkedin } from '../src/server/workspace-updates/208-coordinador-conecta-linkedin.ts';
import { type Consent, fakeLinkedIn, PERSON_SCOPE } from './linkedin-support.ts';
import { copies, login, proposal, setup, useTool } from './support.ts';

type Connection = Extract<Card, { type: 'conexion' }>;

const DAY = 86400000;
const COPY = 'Tesis directa.';

/** Una instancia con su base, su sesión, el perfil de una persona (Ana) y un coordinador que muestra la conexión de LinkedIn. */
async function instance(consents: Record<string, Consent>, env: Record<string, string> = {}) {
  const prompts: string[] = [];
  const results: unknown[] = [];
  const { ctx, clock } = setup(async (input) => {
    if (input.agent !== 'coordinador') return { ...structuredClone(proposal), copies: copies(COPY, 'ana/linkedin'), slides: [], template: '' };
    prompts.push(input.prompt);
    results.push(await useTool(input, 'mostrar_conexion', { red: 'linkedin' }));
    return { respuesta: 'Revisa la conexión.', piezas: [] };
  }, env);
  fakeLinkedIn(ctx, consents);
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  const app = createApp(ctx);
  const session = await login(app);
  let oauth = '';
  let key = 0;
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const response = await app.request(`/api${path}`, { method, headers: { cookie: session }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const linkedin = async (profile = 'ana') => {
    const { connected, username } = ((await call(`/profiles/${profile}/channels`)).body as ChannelInfo[]).find(({ network }) => network === 'linkedin') as ChannelInfo;
    return { connected, username };
  };
  return {
    ctx, clock, call, linkedin, prompts, results,
    cookie: () => oauth,
    /** Pide la conexión en un hilo nuevo del perfil. */
    async ask(profile = 'ana') {
      key += 1;
      const { body } = await call(`/profiles/${profile}/conversations`, 'POST', { text: 'Conecta LinkedIn', key: `conexion-${profile}-${key}` });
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
        /** Sale hacia LinkedIn; devuelve el `state` con que tiene que volver. */
        async leave() {
          const started = await act('start');
          assert.equal(started.status, 200, JSON.stringify(started.body));
          oauth = (started.headers.get('set-cookie') ?? '').split(';')[0];
          return new URL(started.body.url).searchParams.get('state') ?? '';
        },
      };
    },
    /** La vuelta del navegador desde LinkedIn; devuelve a dónde lleva. Como el navegador, olvida la cookie si se la borran. */
    async back(query: Record<string, string>, cookie = oauth) {
      const response = await app.request(`/api/connections/linkedin/callback?${new URLSearchParams(query)}`, { headers: { cookie: `${session}; ${cookie}` } });
      if (response.headers.has('set-cookie')) oauth = '';
      return response.headers.get('location');
    },
  };
}

test('conectar LinkedIn desde el hilo vuelve a ese mensaje y solo cambia la cuenta al confirmar el perfil personal', async () => {
  const app = await instance({ ana: { person: ['abc', 'Ana Funda'] } });
  const thread = await app.ask();
  const asked = await thread.card();
  assert.deepEqual([asked.title, asked.status, asked.holder], ['LinkedIn de Ana', 'sin-conectar', 'Perfil personal']);
  assert.deepEqual(asked.grants.map(({ name }) => name), ['publicar piezas', 'leer métricas', 'escribir el primer comentario']);

  const state = await thread.leave();
  assert.equal(await app.back({ code: 'ana', state }), thread.place);
  const waiting = await thread.card();
  assert.equal(waiting.status, 'por-confirmar');
  assert.deepEqual(waiting.choices, [{ id: 'abc', name: 'Ana Funda', outgoing: 0, held: 0 }]);
  assert.ok(waiting.grants.every(({ granted }) => granted));
  assert.equal((await app.linkedin()).connected, false);

  assert.equal((await thread.act('confirm', { account: 'abc', replaces: null })).status, 200);
  assert.deepEqual(await app.linkedin(), { connected: true, username: 'Ana Funda' });
  assert.equal((await thread.card()).status, 'conectada');
});

test('un perfil de empresa elige cuál de sus páginas de LinkedIn usar', async () => {
  const app = await instance({ squai: { pages: [['42', 'Squai'], ['77', 'Squai Learn']] } });
  const thread = await app.ask('squai');
  assert.equal((await thread.card()).holder, 'Página de empresa');

  await app.back({ code: 'squai', state: await thread.leave() });
  const waiting = await thread.card();
  assert.deepEqual(waiting.choices.map(({ id, name }) => [id, name]), [['urn:li:organization:42', 'Squai'], ['urn:li:organization:77', 'Squai Learn']]);

  assert.equal((await thread.act('confirm', { account: 'urn:li:organization:77', replaces: null })).status, 200);
  assert.deepEqual(await app.linkedin('squai'), { connected: true, username: 'Squai Learn' });
});

test('desde la pestaña Canales, quien administra varias páginas sigue indicando el ID', async () => {
  const app = await instance({ squai: { pages: [['42', 'Squai'], ['77', 'Squai Learn']] } });
  const started = await app.call('/profiles/squai/channels/linkedin/start', 'POST');
  const state = new URL(started.body.url).searchParams.get('state') ?? '';
  const location = await app.back({ code: 'squai', state }, (started.headers.get('set-cookie') ?? '').split(';')[0]);
  assert.match(new URL(location ?? '', 'https://ce.test').searchParams.get('motivo') ?? '', /varias páginas/);
  assert.equal((await app.linkedin('squai')).connected, false);
});

test('cancelar, no dar permiso para publicar o repetir la vuelta conserva la cuenta anterior', async () => {
  const app = await instance({
    ana: { person: ['abc', 'Ana Funda'] },
    corta: { person: ['def', 'Otra Cuenta'], scope: 'openid,profile' },
    nueva: { person: ['def', 'Otra Cuenta'] },
  });
  const thread = await app.ask();
  await app.back({ code: 'ana', state: await thread.leave() });
  await thread.act('confirm', { account: 'abc', replaces: null });
  const before = { connected: true, username: 'Ana Funda' };

  for (const error of ['user_cancelled_login', 'user_cancelled_authorize']) {
    assert.equal(await app.back({ error, error_description: 'The user cancelled', state: await thread.leave() }), thread.place);
    const cancelled = await thread.card();
    assert.deepEqual([cancelled.status, cancelled.error], ['conectada', 'Se canceló la autorización en LinkedIn.']);
    assert.deepEqual(await app.linkedin(), before);
  }

  await app.back({ code: 'corta', state: await thread.leave() });
  assert.match((await thread.card()).error ?? '', /permiso para publicar piezas/);
  assert.deepEqual(await app.linkedin(), before);

  // La vuelta sirve una sola vez, también con la cookie todavía puesta.
  const state = await thread.leave();
  const cookie = app.cookie();
  await app.back({ code: 'nueva', state });
  assert.equal(await app.back({ code: 'nueva', state }, cookie), thread.place);
  const repeated = await thread.card();
  assert.deepEqual([repeated.status, repeated.error], ['por-confirmar', null]);
  assert.deepEqual(await app.linkedin(), before);

  assert.equal((await thread.act('discard')).status, 200);
  assert.deepEqual(await app.linkedin(), before);
});

test('reconectar otra cuenta de LinkedIn avisa qué cambia, conserva el historial de la anterior y no toca a otro perfil', async () => {
  const app = await instance({
    ana: { person: ['abc', 'Ana Funda'] },
    otra: { person: ['def', 'Ana Consultora'] },
    pagina: { pages: [['42', 'Squai']] },
  });
  const { ctx, clock } = app;
  const company = await app.ask('squai');
  await app.back({ code: 'pagina', state: await company.leave() });
  await company.act('confirm', { account: 'urn:li:organization:42', replaces: null });
  const thread = await app.ask();
  await app.back({ code: 'ana', state: await thread.leave() });
  await thread.act('confirm', { account: 'abc', replaces: null });

  // Una pieza sale en la cuenta anterior, sin red real, y otra queda programada.
  const published: string[] = [];
  ctx.networks.linkedin.publish = async (channel) => {
    published.push(channel.accountId);
    return { id: 'u1', permalink: `https://www.linkedin.com/feed/update/urn:li:share:${published.length}/` };
  };
  const approved = async () => {
    const { id } = (await app.call('/items', 'POST', { profile_id: 'ana', title: 'Lo que aprendí', format: 'texto' })).body as { id: string };
    await app.call(`/items/${id}/run`, 'POST', { action: 'produce' });
    await ctx.queue.work();
    const done = await app.call(`/items/${id}`, 'PATCH', { status: 'aprobada', scheduled_at: new Date(ctx.now().getTime() + DAY).toISOString() });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    return id;
  };
  const first = await approved();
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  await approved();

  await app.back({ code: 'otra', state: await thread.leave() });
  const waiting = await thread.card();
  assert.deepEqual(waiting.choices, [{ id: 'def', name: 'Ana Consultora', outgoing: 0, held: 1 }]);
  assert.deepEqual([waiting.account?.id, waiting.outgoing], ['abc', 1]);
  assert.equal((await app.call(`/profiles/squai/connections/${waiting.id}/confirm`, 'POST', { account: 'def', replaces: 'abc' })).status, 404);

  assert.equal((await thread.act('confirm', { account: 'def', replaces: 'abc' })).status, 200);
  assert.deepEqual(await app.linkedin(), { connected: true, username: 'Ana Consultora' });
  assert.deepEqual(await app.linkedin('squai'), { connected: true, username: 'Squai' });

  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(published, ['abc'], 'lo aprobado para la cuenta anterior no sale en la nueva sin confirmarlo');
  assert.equal(ctx.store.listPublications(first)[0].status, 'publicada');
  const posts = (account: string) => ctx.store.channelPosts({ ...ctx.store.getChannel('ana', 'linkedin')!, accountId: account }).map(({ item_id }) => item_id);
  assert.deepEqual([posts('abc'), posts('def')], [[first], []], 'lo publicado sigue siendo de la cuenta anterior');
});

test('renovar, desconectar y cancelar en una instancia no cambia la cuenta ni la agenda de la otra', async () => {
  const consents = { ana: { person: ['abc', 'Ana Funda'] }, renueva: { person: ['abc', 'Ana Funda'] } } satisfies Record<string, Consent>;
  const root = await instance(structuredClone(consents) as Record<string, Consent>);
  const v2 = await instance(structuredClone(consents) as Record<string, Consent>, { PUBLIC_URL: 'https://ce.test/v2' });
  for (const app of [root, v2]) {
    const thread = await app.ask();
    await app.back({ code: 'ana', state: await thread.leave() });
    await thread.act('confirm', { account: 'abc', replaces: null });
    const { id } = (await app.call('/items', 'POST', { profile_id: 'ana', title: 'Lo que aprendí', format: 'texto' })).body as { id: string };
    await app.call(`/items/${id}/run`, 'POST', { action: 'produce' });
    await app.ctx.queue.work();
    await app.call(`/items/${id}`, 'PATCH', { status: 'aprobada', scheduled_at: new Date(app.ctx.now().getTime() + DAY).toISOString() });
  }
  const agenda = () => root.ctx.store.listItems().map(({ id, status, scheduled_at }) => [id, status, scheduled_at, root.ctx.store.listPublications(id)]);
  const before = structuredClone([await root.linkedin(), agenda()]);

  const thread = await v2.ask();
  assert.equal(await v2.back({ error: 'user_cancelled_authorize', state: await thread.leave() }), `/v2${thread.place}`);
  await v2.back({ code: 'renueva', state: await thread.leave() });
  assert.equal((await thread.act('confirm', { account: 'abc', replaces: 'abc' })).status, 200);
  assert.deepEqual(await v2.linkedin(), { connected: true, username: 'Ana Funda' });
  await v2.call('/profiles/ana/channels/linkedin', 'DELETE');
  assert.equal((await v2.linkedin()).connected, false);
  assert.equal((await thread.card()).status, 'por-reconectar');
  assert.deepEqual([await root.linkedin(), agenda()], before);
});

test('los tokens de LinkedIn no llegan al chat, al agente ni a la API, y la vuelta de otra instancia no autoriza nada', async () => {
  const consents = { ana: { person: ['abc', 'Ana Funda'], scope: PERSON_SCOPE } } satisfies Record<string, Consent>;
  const root = await instance(structuredClone(consents) as Record<string, Consent>);
  const v2 = await instance(structuredClone(consents) as Record<string, Consent>, { PUBLIC_URL: 'https://ce.test/v2' });

  const outside = await root.ask();
  const foreign = await outside.leave();
  assert.match((await v2.back({ code: 'ana', state: foreign }, root.cookie())) ?? '', /^\/v2\/\?conexion=error/);
  assert.equal((await v2.linkedin()).connected, false);

  const thread = await v2.ask();
  await v2.back({ code: 'ana', state: await thread.leave() });
  const pending = JSON.stringify((await v2.call(thread.path)).body);
  await thread.act('confirm', { account: 'abc', replaces: null });
  await v2.ask();
  const seen = [pending, JSON.stringify((await v2.call(thread.path)).body), JSON.stringify((await v2.call('/profiles/ana/channels')).body), ...v2.prompts, JSON.stringify(v2.results)];
  for (const text of seen) assert.doesNotMatch(text, /token-secreto|linkedin-secreto|linkedin-empresa-secreto/);
  assert.equal((await root.linkedin()).connected, false);
});

test('el coordinador de un espacio de trabajo existente aprende a conectar LinkedIn sin perder lo suyo', () => {
  let file = '---\nname: coordinador\n---\nLo que escribió la persona.\n';
  const files = { read: () => file, write: (_path: string, text: string) => { file = text; } } as never;
  coordinadorConCuentas.apply(files);
  coordinadorConectaLinkedin.apply(files);
  const once = file;
  coordinadorConectaLinkedin.apply(files);
  assert.equal(file, once);
  assert.match(file, /Lo que escribió la persona\./);
  assert.match(file, /conectar o reconectar Instagram o LinkedIn/);
  assert.doesNotMatch(file, /LinkedIn se conecta en la pestaña Canales/);
});
