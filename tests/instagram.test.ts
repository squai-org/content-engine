import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as channels from '../src/server/channels.ts';
import type { Channel, ChannelInfo } from '../src/server/domain.ts';
import { createStore } from '../src/server/db.ts';
import { graphInstagram } from '../src/server/instagram.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { createContext } from '../src/server/wiring.ts';
import { login, proposal, reach, setup } from './support.ts';

/** El LinkedIn de squai, una empresa: sin conectar y pendiente de aprobación de LinkedIn. */
const SQUAI_LINKEDIN: ChannelInfo = {
  network: 'linkedin',
  configured: false,
  setup: 'Falta la app de LinkedIn.',
  redirectUri: '',
  connected: false,
  username: null,
  avatar: '',
  expiresAt: null,
  waiting: 0,
  pending: false,
};

const ENV = { IG_USER_ID: '99', IG_ACCESS_TOKEN: 'tok', IG_GRAPH_URL: 'https://graph.test' };

const offline = (async () => {
  throw new Error('sin red');
}) as typeof fetch;

/** Instagram sobre la Graph API, con `fetch` falso; `channel` es el canal de squai (el de IG_USER_ID en ENV). */
function graph(fetchImpl: typeof fetch, env: Record<string, string> = ENV) {
  const { ctx, clock } = setup(async () => proposal, env);
  const instagram = graphInstagram({ ...ctx, fetch: fetchImpl });
  ctx.networks.instagram = instagram;
  return { ctx, clock, instagram, channel: () => channels.connected(ctx, 'squai', 'instagram') as Channel };
}

test('Instagram publica tanto el motion como el reel en Reels con su video y copy', async () => {
  const containers: URLSearchParams[] = [];
  const { instagram, channel } = graph(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/media')) containers.push(new URLSearchParams(String(init?.body)));
    if (url.includes('status_code')) return Response.json({ status_code: 'FINISHED' });
    return Response.json({ id: 'm1', permalink: 'https://instagram.com/p/z' });
  });
  for (const format of ['motion', 'reel'] as const) {
    const video = 'https://a/' + format + '.mp4';
    await instagram.publish(channel(), { format, caption: 'Hola', mediaUrls: [video], files: [] });
    const params = containers.at(-1);
    assert.equal(params?.get('media_type'), 'REELS');
    assert.equal(params?.get('video_url'), video);
    assert.equal(params?.get('caption'), 'Hola');
  }
});

test('publica un carrusel en la graph api', async () => {
  const calls: string[] = [];
  let next = 0;
  const { instagram, channel } = graph((async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? String(init.body) : '';
    calls.push(`${init?.method ?? 'GET'} ${url.split('?')[0]} ${body}`);
    if (url.includes('status_code')) return Response.json({ status_code: 'FINISHED' });
    if (url.includes('permalink')) return Response.json({ permalink: 'https://instagram.com/p/z' });
    next += 1;
    return Response.json({ id: `c${next}` });
  }) as typeof fetch);
  const result = await instagram.publish(channel(), {
    format: 'carrusel',
    caption: 'Hola',
    mediaUrls: ['https://a/1.jpg', 'https://a/2.jpg'],
    files: [],
  });
  assert.deepEqual(result, { id: 'c4', permalink: 'https://instagram.com/p/z' });
  const posts = calls.filter((call) => call.startsWith('POST'));
  assert.equal(posts.length, 4);
  assert.match(posts[0], /^POST https:\/\/graph\.test\/99\/media .*is_carousel_item=true/);
  assert.match(posts[0], /access_token=tok/);
  assert.match(posts[2], /media_type=CAROUSEL/);
  assert.match(posts[2], /children=c1%2Cc2/);
  assert.match(posts[3], /media_publish creation_id=c3/);
});

test('un error de la graph api llega con su mensaje', async () => {
  const { instagram, channel } = graph((async () =>
    Response.json({ error: { message: 'Token inválido' } }, { status: 400 })) as typeof fetch);
  await assert.rejects(
    instagram.publish(channel(), { format: 'post', caption: 'Hola', mediaUrls: ['https://a/1.jpg'], files: [] }),
    /^Error: Instagram: Token inválido$/,
  );
});

test('un token que meta rechaza deja la publicación esperando reconexión y el canal por reconectar', async () => {
  const { ctx, clock } = graph((async () =>
    Response.json(
      { error: { message: 'Error validating access token: the user has changed the password.', type: 'OAuthException', code: 190 } },
      { status: 400 },
    )) as typeof fetch);
  const item = await reach(ctx, 'aprobada');
  clock.advance(86400000 + 60000);
  await lifecycle.publishDue(ctx);
  assert.equal(ctx.store.listPublications(item.id)[0].status, 'esperando-reconexion');
  assert.equal(ctx.store.getItem(item.id)?.status, 'aprobada');
  assert.equal(channels.infos(ctx, 'squai')[0].connected, false);
});

test('el primer comentario que falla queda como aviso', async () => {
  const calls: string[] = [];
  const { instagram, channel } = graph((async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? 'GET'} ${url.split('?')[0]} ${init?.body ? String(init.body) : ''}`);
    if (url.includes('status_code')) return Response.json({ status_code: 'FINISHED' });
    if (url.includes('/comments')) return Response.json({ error: { message: 'Sin permiso' } }, { status: 400 });
    return Response.json({ id: 'm1', permalink: 'https://instagram.com/p/z' });
  }) as typeof fetch);
  const result = await instagram.publish(channel(), {
    format: 'post',
    caption: 'Hola',
    mediaUrls: ['https://a/1.jpg'],
    files: [],
    firstComment: ' #ia ',
  });
  assert.equal(result.id, 'm1');
  assert.match(result.warning ?? '', /Sin permiso/);
  assert.ok(calls.some((call) => call.startsWith('POST https://graph.test/m1/comments message=%23ia')));
});

function insightsFetch(calls: string[] = []) {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/insights')) {
      return url.includes('/2/')
        ? Response.json({ error: { message: 'permiso' } }, { status: 400 })
        : Response.json({ data: [{ name: 'reach', values: [{ value: 320 }] }, { name: 'saved', values: [{ value: 7 }] }] });
    }
    if (url.includes('/media')) {
      return Response.json({
        data: [
          { id: '1', caption: 'Uno', media_type: 'IMAGE', like_count: 10, comments_count: 2, timestamp: '2026-11-10T17:00:00+0000' },
          { id: '2', caption: 'Dos', media_product_type: 'REELS', like_count: 4, comments_count: 0 },
        ],
      });
    }
    return Response.json({ username: 'heysquai', followers_count: 1200, media_count: 2 });
  }) as typeof fetch;
}

test('la analítica tolera la falta de permisos', async () => {
  const { instagram, channel } = graph(insightsFetch());
  const insights = await instagram.insights(channel());
  assert.equal(insights.followers, 1200);
  assert.equal(insights.media[0].reach, 320);
  assert.equal(insights.media[0].saved, 7);
  assert.equal(insights.media[1].reach, null);
  assert.equal(insights.media[1].type, 'REELS');
  assert.match(insights.warning, /instagram_manage_insights/);
});

test('si Instagram deja de contestar por una publicación, quedan sus cifras de antes y no se pide reconectar', async () => {
  const fetching = insightsFetch();
  let down = false;
  const { instagram, channel } = graph((async (input: string | URL | Request) =>
    down && String(input).includes('/insights') ? new Response(null, { status: 503 }) : fetching(input)) as typeof fetch);
  const before = await instagram.insights(channel());
  down = true;
  const after = await instagram.insights(channel(), before);
  assert.deepEqual([after.media[0].reach, after.media[0].saved, after.unanswered, after.warning], [320, 7, 'parte', 'Instagram no entregó todas las cifras.']);
});

test('lee todo lo publicado en 30 días y, si es poco, las 12 últimas', async () => {
  const day = (date: string) => ({ id: date, timestamp: `${date}T12:00:00+0000` });
  // Del 30 de noviembre hacia atrás: 20 seguidas y, antes, 5 de septiembre.
  const recent = Array.from({ length: 20 }, (_, index) => day(`2026-11-${String(30 - index).padStart(2, '0')}`));
  const old = ['2026-09-05', '2026-09-04', '2026-09-03', '2026-09-02', '2026-09-01'].map(day);
  let posts = [...recent, ...old];
  const { clock, instagram, channel } = graph((async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/insights')) return Response.json({ data: [{ name: 'reach', values: [{ value: Number(url.match(/-(\d\d)\/insights/)?.[1]) }] }] });
    return Response.json(url.includes('/media?') ? { data: posts } : { username: 'heysquai', followers_count: 1200 });
  }) as typeof fetch);
  clock.set('2026-11-30T20:00:00Z');

  const month = await instagram.insights(channel());
  assert.deepEqual(month.media.map(({ id }) => id), recent.map(({ id }) => id));
  // Se leen varias a la vez: cada una conserva su cifra.
  assert.deepEqual(month.media.map(({ reach }) => reach), [30, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11]);

  posts = [...recent.slice(0, 3), ...old, ...old, ...old];
  assert.equal((await instagram.insights(channel())).media.length, 12);
});

test('la analítica se guarda 15 minutos, se refresca a pedido y se olvida al desconectar', async () => {
  const calls: string[] = [];
  const { ctx, clock, channel } = graph(insightsFetch(calls));
  const first = await channels.insights(ctx, channel());
  assert.equal(first.fetchedAt, ctx.now().getTime());
  const perFetch = calls.length;
  clock.advance(14 * 60 * 1000);
  assert.deepEqual(await channels.insights(ctx, channel()), first);
  assert.equal(calls.length, perFetch);
  await channels.insights(ctx, channel(), true);
  assert.equal(calls.length, perFetch * 2);
  clock.advance(16 * 60 * 1000);
  await channels.insights(ctx, channel());
  assert.equal(calls.length, perFetch * 3);

  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  await app.request('/api/profiles/squai/channels/instagram', { method: 'DELETE', headers });
  assert.equal((await app.request('/api/insights?profile=squai', { headers })).status, 409);
  ctx.store.saveChannel('squai', 'instagram', { accountId: '99', username: '', avatar: '', token: 'tok', expiresAt: null });
  await channels.insights(ctx, channel());
  assert.equal(calls.length, perFetch * 4);
});

test('conexión de instagram con unified login desde la pestaña canales del perfil', async () => {
  const calls: string[] = [];
  let assigned: unknown[] = [{ id: '178', username: 'heysquai', profile_picture_url: 'https://cdn.test/squai.jpg' }];
  const { ctx } = graph(
    (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/oauth/access_token')) return Response.json({ access_token: 'sistema' });
      if (url.includes('/debug_token')) return Response.json({ data: { expires_at: 0 } });
      return Response.json({ data: assigned });
    }) as typeof fetch,
    { IG_APP_ID: 'app1', IG_APP_SECRET: 'sec1', IG_CONFIG_ID: 'cfg1' },
  );
  const app = createApp(ctx);
  const session = await login(app);
  const channelsOf = async () =>
    (await (await app.request('/api/profiles/squai/channels', { headers: { cookie: session } })).json()) as ChannelInfo[];
  assert.deepEqual(await channelsOf(), [
    {
      network: 'instagram',
      configured: true,
      setup: '',
      redirectUri: 'https://ce.test/api/connections/instagram/callback',
      connected: false,
      username: null,
      avatar: '',
      expiresAt: null,
      waiting: 0,
      pending: false,
    },
    SQUAI_LINKEDIN,
  ]);

  async function start() {
    const response = await app.request('/api/profiles/squai/channels/instagram/start', {
      method: 'POST',
      headers: { cookie: session },
    });
    const { url } = (await response.json()) as { url: string };
    const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0];
    return { authorize: new URL(url), headers: { cookie: `${session}; ${cookie}` } };
  }

  const { authorize, headers } = await start();
  assert.equal(authorize.origin + authorize.pathname, 'https://www.facebook.com/v26.0/dialog/oauth');
  assert.equal(authorize.searchParams.get('client_id'), 'app1');
  assert.equal(authorize.searchParams.get('config_id'), 'cfg1');
  assert.equal(authorize.searchParams.get('response_type'), 'code');
  assert.equal(authorize.searchParams.get('scope'), null);
  assert.equal(
    authorize.searchParams.get('redirect_uri'),
    'https://ce.test/api/connections/instagram/callback',
  );
  const state = authorize.searchParams.get('state') as string;

  const forged = await app.request('/api/connections/instagram/callback?code=abc&state=otro', {
    headers,
  });
  assert.match(forged.headers.get('location') ?? '', /conexion=error/);
  assert.equal(calls.length, 0);

  const ok = await app.request(`/api/connections/instagram/callback?code=abc&state=${state}`, {
    headers,
  });
  assert.equal(ok.headers.get('location'), '/?conexion=ok&profile=squai');
  assert.deepEqual(await channelsOf(), [
    {
      network: 'instagram',
      configured: true,
      setup: '',
      redirectUri: 'https://ce.test/api/connections/instagram/callback',
      connected: true,
      username: 'heysquai',
      avatar: 'https://cdn.test/squai.jpg',
      expiresAt: null,
      waiting: 0,
      pending: false,
    },
    SQUAI_LINKEDIN,
  ]);
  assert.match(calls[0], /^https:\/\/graph\.facebook\.com\/v26\.0\/oauth\/access_token\?/);
  assert.match(calls[0], /client_secret=sec1/);
  assert.match(calls[0], /code=abc/);
  assert.match(calls[1], /debug_token\?input_token=sistema&access_token=app1%7Csec1/);
  assert.match(calls[2], /me\/assigned_instagram_accounts\?fields=id%2Cusername/);

  await app.request('/api/profiles/squai/channels/instagram', { method: 'DELETE', headers: { cookie: session } });
  assert.equal((await channelsOf())[0].connected, false);

  assigned = [];
  const retry = await start();
  const empty = await app.request(
    `/api/connections/instagram/callback?code=abc&state=${retry.authorize.searchParams.get('state')}`,
    { headers: retry.headers },
  );
  assert.match(decodeURIComponent(empty.headers.get('location') ?? ''), /business_management/);
  assert.equal((await channelsOf())[0].connected, false);
});

test('sin app de meta no se puede iniciar la conexión', async () => {
  const { ctx } = graph(offline, {});
  const app = createApp(ctx);
  const response = await app.request('/api/profiles/squai/channels/instagram/start', {
    method: 'POST',
    headers: { cookie: await login(app) },
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: 'Define IG_APP_ID, IG_APP_SECRET e IG_CONFIG_ID en el servidor y reinícialo para conectar Instagram.',
  });
  assert.equal(response.headers.get('set-cookie'), null);
});

test('la conexión guardada manda sobre el servidor y vence con el reloj', async () => {
  const posts: string[] = [];
  const { ctx, clock } = setup(async () => proposal, ENV);
  // Una base de antes de los canales: la conexión guardada en settings, además de las credenciales del servidor.
  const store = createStore(':memory:', ctx.now);
  const expiresAt = ctx.now().getTime() + 60_000;
  store.setSetting('instagram', { userId: '178', username: 'heysquai', token: 'sistema', expiresAt });
  const { queue: _, ...parts } = ctx;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') posts.push(`${url} ${String(init.body)}`);
    if (url.includes('status_code')) return Response.json({ status_code: 'FINISHED' });
    return Response.json({ id: 'm1' });
  }) as typeof fetch;
  const restarted = createContext({ ...parts, store, networks: { ...ctx.networks, instagram: graphInstagram({ ...ctx, store, fetch: fetchImpl }) } });

  const channel = channels.connected(restarted, 'squai', 'instagram') as Channel;
  await restarted.networks.instagram.publish(channel, { format: 'post', caption: 'Hola', mediaUrls: ['https://a/1.jpg'], files: [] });
  assert.match(posts[0], /^https:\/\/graph\.test\/178\/media .*access_token=sistema/);
  assert.equal(channel.expiresAt, expiresAt);
  // Ya migrada, la conexión de antes no queda copiada en la base.
  assert.equal(store.getSetting('instagram', null), null);
  clock.advance(60_000);
  assert.equal(channels.connected(restarted, 'squai', 'instagram'), null);
});

test('sin conexión ni credenciales del servidor no hay canal de instagram', () => {
  const { ctx } = graph(offline, {});
  assert.equal(channels.connected(ctx, 'squai', 'instagram'), null);
});

test('un rechazo de longitud muestra el motivo que Instagram dio para la persona', async () => {
  const { instagram, channel } = graph((async () =>
    Response.json({ error: { message: 'Invalid parameter', error_user_msg: 'El texto es demasiado largo.' } }, { status: 400 })) as typeof fetch);
  await assert.rejects(
    instagram.publish(channel(), { format: 'post', caption: 'Texto', mediaUrls: ['https://a/1.jpg'], files: [] }),
    /El texto es demasiado largo/,
  );
});
