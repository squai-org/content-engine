import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { ChannelInfo, Profile } from '../src/server/domain.ts';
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

const META = { IG_APP_ID: 'app1', IG_APP_SECRET: 'sec1', IG_CONFIG_ID: 'cfg1', IG_GRAPH_URL: 'https://graph.test' };

/** Meta falsa: cada código de autorización entrega su cuenta; publicar responde siempre bien. */
function meta(accounts: Record<string, { id: string; username: string; profile_picture_url?: string }>, posts: string[] = []) {
  let lastCode = '';
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') posts.push(`${url} ${String(init.body)}`);
    if (url.includes('/oauth/access_token')) {
      lastCode = new URL(url).searchParams.get('code') ?? '';
      return Response.json({ access_token: `token-${lastCode}` });
    }
    if (url.includes('/debug_token')) return Response.json({ data: { expires_at: 0 } });
    if (url.includes('assigned_instagram_accounts')) return Response.json({ data: [accounts[lastCode]] });
    if (url.includes('status_code')) return Response.json({ status_code: 'FINISHED' });
    return Response.json({ id: 'm1', permalink: 'https://instagram.com/p/m1' });
  }) as typeof fetch;
}

async function api(app: ReturnType<typeof createApp>, cookie: string) {
  const headers = { cookie };
  return {
    headers,
    profiles: async () => (await (await app.request('/api/profiles', { headers })).json()) as Profile[],
    channels: async (profile: string) =>
      (await (await app.request(`/api/profiles/${profile}/channels`, { headers })).json()) as ChannelInfo[],
    /** Conecta la cuenta del código `code` desde la pestaña Canales del perfil; devuelve a dónde vuelve el navegador. */
    async connect(profile: string, code: string) {
      const started = await app.request(`/api/profiles/${profile}/channels/instagram/start`, { method: 'POST', headers });
      const { url } = (await started.json()) as { url: string };
      const state = new URL(url).searchParams.get('state');
      const oauth = (started.headers.get('set-cookie') ?? '').split(';')[0];
      const back = await app.request(`/api/connections/instagram/callback?code=${code}&state=${state}`, {
        headers: { cookie: `${cookie}; ${oauth}` },
      });
      return back.headers.get('location');
    },
  };
}

test('un workspace con instagram conectado arranca con ese canal en squai, conectado, y sigue publicando', async () => {
  const posts: string[] = [];
  const { ctx } = setup(async () => proposal, META);
  ctx.store.setSetting('instagram', { userId: '178', username: 'heysquai', token: 'sistema', expiresAt: null });
  const { queue: _, ...parts } = ctx;
  const restarted = createContext({ ...parts, networks: { ...ctx.networks, instagram: graphInstagram({ ...ctx, fetch: meta({}, posts) }) } });
  const app = createApp(restarted);
  const client = await api(app, await login(app));

  assert.deepEqual(await client.channels('squai'), [
    {
      network: 'instagram',
      configured: true,
      setup: '',
      redirectUri: 'https://ce.test/api/connections/instagram/callback',
      connected: true,
      username: 'heysquai',
      avatar: '',
      expiresAt: null,
      waiting: 0,
      pending: false,
    },
    SQUAI_LINKEDIN,
  ]);
  const item = await reach(restarted, 'aprobada', undefined, new Date(ctx.now().getTime() - 60000).toISOString());
  await lifecycle.publishDue(restarted);
  assert.equal(restarted.store.getItem(item.id)?.status, 'publicada');
  assert.match(posts[0], /^https:\/\/graph\.test\/178\/media .*access_token=sistema/);
});

test('las credenciales de instagram del servidor pasan a ser el canal de squai una sola vez', async () => {
  const { ctx } = setup(async () => proposal, { IG_USER_ID: '99', IG_ACCESS_TOKEN: 'tok' });
  const app = createApp(ctx);
  const client = await api(app, await login(app));
  assert.equal((await client.channels('squai'))[0].connected, true);

  await app.request('/api/profiles/squai/channels/instagram', { method: 'DELETE', headers: client.headers });
  const { queue: _, ...parts } = ctx;
  createContext(parts);
  const [channel] = await client.channels('squai');
  assert.equal(channel.connected, false);
  assert.equal(channel.username, '');
});

test('se conecta una segunda cuenta de instagram en otro perfil sin tocar la de squai', async () => {
  const { ctx } = setup(async () => proposal, META);
  ctx.networks.instagram = graphInstagram({
    ...ctx,
    fetch: meta({
      marca: { id: '178', username: 'heysquai', profile_picture_url: 'https://cdn.test/squai.jpg' },
      jose: { id: '200', username: 'joserico', profile_picture_url: 'https://cdn.test/jose.jpg' },
    }),
  });
  const app = createApp(ctx);
  const client = await api(app, await login(app));
  await app.request('/api/profiles', {
    method: 'POST',
    headers: client.headers,
    body: JSON.stringify({ name: 'José', type: 'persona' }),
  });

  assert.equal(await client.connect('squai', 'marca'), '/?conexion=ok&profile=squai');
  assert.equal(await client.connect('jose', 'jose'), '/?conexion=ok&profile=jose');
  assert.deepEqual(
    (await client.channels('jose')).map((channel) => [channel.network, channel.connected, channel.username]),
    [
      ['instagram', true, 'joserico'],
      ['linkedin', false, null],
    ],
  );
  assert.deepEqual(
    (await client.channels('squai')).map((channel) => [channel.network, channel.connected, channel.username]),
    [
      ['instagram', true, 'heysquai'],
      ['linkedin', false, null],
    ],
  );
});

test('un perfil sin canales conectados queda inactivo y su foto sale del primer canal conectado', async () => {
  const { ctx } = setup(async () => proposal, META);
  ctx.networks.instagram = graphInstagram({
    ...ctx,
    fetch: meta({ marca: { id: '178', username: 'heysquai', profile_picture_url: 'https://cdn.test/squai.jpg' } }),
  });
  const app = createApp(ctx);
  const client = await api(app, await login(app));
  await app.request('/api/profiles', {
    method: 'POST',
    headers: client.headers,
    body: JSON.stringify({ name: 'José', type: 'persona' }),
  });
  const cards = async () => (await client.profiles()).map((profile) => [profile.id, profile.active, profile.avatar]);
  assert.deepEqual(await cards(), [
    ['jose', false, ''],
    ['squai', false, ''],
  ]);

  await client.connect('squai', 'marca');
  assert.deepEqual(await cards(), [
    ['jose', false, ''],
    ['squai', true, 'https://cdn.test/squai.jpg'],
  ]);

  await app.request('/api/profiles/squai/channels/instagram', { method: 'DELETE', headers: client.headers });
  assert.deepEqual(await cards(), [
    ['jose', false, ''],
    ['squai', false, ''],
  ]);
});

test('un canal vencido pide reconectar y deja inactivo al perfil', async () => {
  const { ctx, clock } = setup(async () => proposal);
  const expiresAt = ctx.now().getTime() + 60_000;
  ctx.store.setSetting('instagram', { userId: '178', username: 'heysquai', token: 'sistema', expiresAt });
  const { queue: _, ...parts } = ctx;
  const restarted = createContext(parts);
  const app = createApp(restarted);
  const client = await api(app, await login(app));
  assert.equal((await client.channels('squai'))[0].connected, true);

  clock.advance(60_000);
  const [channel] = await client.channels('squai');
  assert.deepEqual([channel.connected, channel.username, channel.expiresAt], [false, 'heysquai', expiresAt]);
  assert.deepEqual((await client.profiles()).map((profile) => profile.active), [false]);
});
