import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { ChannelInfo } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { shareOnLinkedIn } from '../src/server/linkedin.ts';
import { ChannelDisconnected } from '../src/server/networks.ts';
import { copies, linkedinAccount, login, proposal, setup } from './support.ts';

const DAY = 86400000;

type Call = { method: string; url: string; headers: Record<string, string>; body: string };

/** LinkedIn sobre su API, con `fetch` falso que anota cada llamada y responde con `reply`. */
function linkedin(reply: (call: Call) => Response) {
  const env = setup(async () => structuredClone(proposal));
  const calls: Call[] = [];
  env.ctx.networks.linkedin = shareOnLinkedIn({
    ...env.ctx,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const call = {
        method: init?.method ?? 'GET',
        url: String(input),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: init?.body ? String(init.body) : '',
      };
      calls.push(call);
      return reply(call);
    }) as typeof fetch,
  });
  env.ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  return { ...env, calls };
}

async function client(ctx: ReturnType<typeof setup>['ctx']) {
  const app = createApp(ctx);
  const session = await login(app);
  const call = (path: string, method = 'GET', body?: unknown) =>
    app.request(`/api${path}`, {
      method,
      headers: { cookie: session },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { app, session, call };
}

const oauth = (call: Call) => {
  if (call.url === 'https://www.linkedin.com/oauth/v2/accessToken') {
    return Response.json({ access_token: 'li-tok', expires_in: 5184000, scope: 'openid,profile,w_member_social' });
  }
  if (call.url === 'https://api.linkedin.com/v2/userinfo') {
    return Response.json({ sub: 'abc123', name: 'Ana Funda', picture: 'https://cdn.test/ana.jpg' });
  }
  return Response.json({ message: 'no esperado' }, { status: 404 });
};

test('linkedin: credenciales en ajustes y conexión oauth desde la pestaña canales', async () => {
  const { ctx, calls } = linkedin(oauth);
  const { app, session, call } = await client(ctx);
  const linkedinOf = async (profile = 'ana') =>
    ((await (await call(`/profiles/${profile}/channels`)).json()) as ChannelInfo[]).find((info) => info.network === 'linkedin');

  // Sin credenciales: el canal no se puede conectar y el botón dice qué falta.
  assert.equal((await linkedinOf())?.configured, false);
  const missing = await call('/profiles/ana/channels/linkedin/start', 'POST');
  assert.equal(missing.status, 400);
  assert.match(((await missing.json()) as { error: string }).error, /Ajustes/);

  // El admin carga las credenciales; el secret nunca vuelve por la API.
  const saved = await call('/setup/apps/linkedin', 'PUT', { clientId: 'li-app', clientSecret: 'li-secreto' });
  assert.equal(saved.status, 200);
  const apps = await (await call('/setup/apps')).text();
  assert.doesNotMatch(apps, /li-secreto/);
  const personal = (JSON.parse(apps) as { id: string; fields: { key: string; value?: string; configured: boolean }[] }[]).find(
    (app) => app.id === 'linkedin',
  );
  assert.deepEqual(
    personal?.fields.map(({ key, value, configured }) => ({ key, value, configured })),
    [
      { key: 'clientId', value: 'li-app', configured: true },
      { key: 'clientSecret', value: undefined, configured: true },
    ],
  );
  assert.equal((await linkedinOf())?.configured, true);
  assert.equal((await linkedinOf())?.redirectUri, 'https://ce.test/api/connections/linkedin/callback');

  const started = await call('/profiles/ana/channels/linkedin/start', 'POST');
  const authorize = new URL(((await started.json()) as { url: string }).url);
  assert.equal(authorize.origin + authorize.pathname, 'https://www.linkedin.com/oauth/v2/authorization');
  assert.equal(authorize.searchParams.get('client_id'), 'li-app');
  assert.equal(authorize.searchParams.get('response_type'), 'code');
  assert.equal(authorize.searchParams.get('scope'), 'openid profile w_member_social');
  assert.equal(authorize.searchParams.get('redirect_uri'), 'https://ce.test/api/connections/linkedin/callback');
  const state = authorize.searchParams.get('state') as string;
  const cookie = `${session}; ${(started.headers.get('set-cookie') ?? '').split(';')[0]}`;

  const back = await app.request(`/api/connections/linkedin/callback?code=c0de&state=${state}`, { headers: { cookie } });
  assert.equal(back.headers.get('location'), '/?conexion=ok&perfil=ana');
  const token = calls.find((entry) => entry.url.endsWith('/accessToken')) as Call;
  assert.equal(token.method, 'POST');
  const form = new URLSearchParams(token.body);
  assert.deepEqual(Object.fromEntries(form), {
    grant_type: 'authorization_code',
    code: 'c0de',
    client_id: 'li-app',
    client_secret: 'li-secreto',
    redirect_uri: 'https://ce.test/api/connections/linkedin/callback',
  });
  assert.equal(calls.find((entry) => entry.url.endsWith('/userinfo'))?.headers.authorization, 'Bearer li-tok');
  const channel = ctx.store.getChannel('ana', 'linkedin');
  assert.deepEqual(channel && { ...channel, id: 0 }, {
    id: 0,
    profile: 'ana',
    network: 'linkedin',
    accountId: 'abc123',
    username: 'Ana Funda',
    avatar: 'https://cdn.test/ana.jpg',
    token: 'li-tok',
    expiresAt: ctx.now().getTime() + 60 * DAY,
  });
  assert.equal((await linkedinOf())?.connected, true);

  // Borrar el secret deja LinkedIn sin configurar; el Client ID se conserva.
  await call('/setup/apps/linkedin', 'PUT', { clientSecret: null });
  assert.equal((await linkedinOf())?.configured, false);
  const cleared = ((await (await call('/setup/apps')).json()) as { id: string; fields: { key: string; value?: string; configured: boolean }[] }[]).find(
    (app) => app.id === 'linkedin',
  );
  assert.deepEqual(
    cleared?.fields.map(({ key, configured }) => [key, configured]),
    [
      ['clientId', true],
      ['clientSecret', false],
    ],
  );
});

test('linkedin: el canal de una empresa queda pendiente de aprobación y no se conecta ni se activa', async () => {
  const { ctx } = linkedin(oauth);
  ctx.store.createProfile({ id: 'acme', name: 'Acme', type: 'empresa' });
  const { call } = await client(ctx);
  await call('/setup/apps/linkedin', 'PUT', { clientId: 'li-app', clientSecret: 'li-secreto' });
  await call('/setup/apps/linkedin-empresa', 'PUT', { clientId: 'li-org', clientSecret: 'li-org-secreto' });
  const pending = async (profile: string) =>
    ((await (await call(`/profiles/${profile}/channels`)).json()) as ChannelInfo[]).map(({ network, pending }) => [network, pending]);
  assert.deepEqual(await pending('acme'), [
    ['instagram', false],
    ['linkedin', true],
  ]);
  assert.deepEqual(await pending('ana'), [
    ['instagram', false],
    ['linkedin', false],
  ]);
  const start = await call('/profiles/acme/channels/linkedin/start', 'POST');
  assert.equal(start.status, 409);
  assert.match(((await start.json()) as { error: string }).error, /pendiente de aprobación de LinkedIn/);

  // Aunque la empresa tuviera la cuenta guardada, una pieza no sale en ese canal mientras siga pendiente.
  ctx.store.saveChannel('acme', 'instagram', { accountId: '7', username: 'acme', avatar: '', token: 'tok', expiresAt: null });
  ctx.store.saveChannel('acme', 'linkedin', { accountId: 'org', username: 'Acme', avatar: '', token: 'tok', expiresAt: null });
  const created = await call('/items', 'POST', { profile_id: 'acme', title: 'Lanzamiento', format: 'texto', channels: [{ profile: 'acme', network: 'linkedin' }] });
  assert.equal(created.status, 400);
  assert.match(((await created.json()) as { error: string }).error, /pendiente de aprobación de LinkedIn/);
  const item = (await (await call('/items', 'POST', { profile_id: 'acme', title: 'Lanzamiento', format: 'carrusel' })).json()) as { id: string };
  const activated = await call(`/items/${item.id}/publications/acme/linkedin`, 'PUT');
  assert.equal(activated.status, 409);
  assert.match(((await activated.json()) as { error: string }).error, /pendiente de aprobación de LinkedIn/);

  // Las credenciales de la app de empresa van aparte de las de perfiles personales.
  const apps = (await (await call('/setup/apps')).json()) as { id: string; fields: { key: string; value?: string }[] }[];
  assert.deepEqual(
    apps.map(({ id, fields }) => [id, fields[0].value]),
    [
      ['linkedin', 'li-app'],
      ['linkedin-empresa', 'li-org'],
    ],
  );
});

/** Ana, persona con su LinkedIn conectado (vence en 60 días) y una pieza texto suya aprobada para mañana. */
async function textPiece(account = linkedinAccount) {
  const env = setup(async () => ({ ...structuredClone(proposal), copies: copies(LINKEDIN_COPY, 'ana/linkedin'), slides: [], template: '' }));
  const { ctx } = env;
  const { call } = await client(ctx);
  await call('/profiles', 'POST', { name: 'Ana', type: 'persona' });
  ctx.store.saveChannel('ana', 'linkedin', account(ctx.now()));
  const created = await call('/items', 'POST', { profile_id: 'ana', title: 'Lo que aprendí', format: 'texto' });
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as { id: string };
  await call(`/items/${id}/run`, 'POST', { action: 'produce' });
  await ctx.queue.work();
  const tomorrow = new Date(ctx.now().getTime() + DAY).toISOString();
  const approved = await call(`/items/${id}`, 'PATCH', { status: 'aprobada', scheduled_at: tomorrow });
  assert.equal(approved.status, 200, await approved.clone().text());
  return { ...env, call, id };
}

const LINKEDIN_COPY = 'Tesis directa.\n\nLista de espera en el perfil.';

test('linkedin: una pieza texto se produce sin template y se publica en el linkedin de su dueña con su permalink', async () => {
  const { ctx, clock, linkedin, instagram, call, id } = await textPiece();
  const produced = ctx.store.getItem(id);
  assert.equal(produced?.spec?.template, '');
  assert.deepEqual(produced?.assets, []);
  await call(`/items/${id}/publications/ana/linkedin`, 'PATCH', { first_comment: 'Más en squai.com' });

  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(
    linkedin.published.map(({ format, caption, firstComment, mediaUrls }) => ({ format, caption, firstComment, mediaUrls })),
    [{ format: 'texto', caption: LINKEDIN_COPY, firstComment: 'Más en squai.com', mediaUrls: [] }],
  );
  assert.deepEqual(linkedin.channels.map((channel) => `${channel.profile}/${channel.network}`), ['ana/linkedin']);
  assert.equal(instagram.published.length, 0);
  assert.deepEqual(
    ctx.store.listPublications(id).map(({ network, status, permalink }) => ({ network, status, permalink })),
    [{ network: 'linkedin', status: 'publicada', permalink: 'https://www.linkedin.com/feed/update/urn:li:share:1/' }],
  );
  assert.equal(ctx.store.getItem(id)?.status, 'publicada');
});

test('linkedin: publica un texto en la posts api con su versión y deja el primer comentario', async () => {
  const { ctx, calls } = linkedin((call) =>
    call.url.endsWith('/rest/posts')
      ? new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:777' } })
      : Response.json({ message: 'Not enough permissions to access: comments' }, { status: 403 }),
  );
  const channel = ctx.store.saveChannel('ana', 'linkedin', linkedinAccount(ctx.now()));
  const result = await ctx.networks.linkedin.publish(channel, {
    format: 'texto',
    caption: 'Hola LinkedIn',
    mediaUrls: [],
    firstComment: 'Link en squai.com',
  });
  assert.deepEqual(result, {
    id: 'urn:li:share:777',
    permalink: 'https://www.linkedin.com/feed/update/urn:li:share:777/',
    warning: 'No se publicó el primer comentario. LinkedIn: Not enough permissions to access: comments',
  });
  const [post, comment] = calls;
  assert.equal(post.method, 'POST');
  assert.equal(post.url, 'https://api.linkedin.com/rest/posts');
  assert.equal(post.headers.authorization, 'Bearer li-tok');
  assert.equal(post.headers['linkedin-version'], '202611');
  assert.equal(post.headers['x-restli-protocol-version'], '2.0.0');
  assert.deepEqual(JSON.parse(post.body), {
    author: 'urn:li:person:abc123',
    commentary: 'Hola LinkedIn',
    visibility: 'PUBLIC',
    distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByAuthor: false,
  });
  assert.equal(comment.url, 'https://api.linkedin.com/rest/socialActions/urn%3Ali%3Ashare%3A777/comments');
  assert.deepEqual(JSON.parse(comment.body), {
    actor: 'urn:li:person:abc123',
    object: 'urn:li:share:777',
    message: { text: 'Link en squai.com' },
  });
});

test('linkedin: el formato texto no sale en instagram y la story no sale en linkedin', async () => {
  const { ctx, call, id } = await textPiece();
  ctx.store.saveChannel('ana', 'instagram', { accountId: '5', username: 'ana.funda', avatar: '', token: 'tok', expiresAt: null });

  const onInstagram = await call('/items', 'POST', {
    profile_id: 'ana',
    title: 'Texto en Instagram',
    format: 'texto',
    channels: [{ profile: 'ana', network: 'instagram' }],
  });
  assert.equal(onInstagram.status, 400);
  assert.match(((await onInstagram.json()) as { error: string }).error, /texto no sale en Instagram/);
  const draft = (await (await call('/items', 'POST', { profile_id: 'ana', title: 'Borrador', format: 'texto' })).json()) as { id: string };
  assert.deepEqual(
    ctx.store.listPublications(draft.id).map(({ network }) => network),
    ['linkedin'],
  );
  assert.equal((await call(`/items/${draft.id}/publications/ana/instagram`, 'PUT')).status, 409);
  assert.deepEqual((await (await call(`/items/${id}`)).json() as { channels: { network: string }[] }).channels.map(({ network }) => network), ['linkedin']);

  const story = await call('/items', 'POST', {
    profile_id: 'ana',
    title: 'Story',
    format: 'story',
    channels: [{ profile: 'ana', network: 'linkedin' }],
  });
  assert.equal(story.status, 400);
  assert.match(((await story.json()) as { error: string }).error, /story no sale en LinkedIn/);

  // Una pieza de Instagram no pasa a texto, ni un texto de LinkedIn a otro formato.
  const carrusel = (await (await call('/items', 'POST', { profile_id: 'ana', title: 'Carrusel', format: 'carrusel', channels: [{ profile: 'ana', network: 'instagram' }] })).json()) as { id: string };
  assert.equal((await call(`/items/${carrusel.id}`, 'PATCH', { format: 'texto' })).status, 409);
  assert.equal((await call(`/items/${draft.id}`, 'PATCH', { format: 'post' })).status, 409);
});

test('linkedin: con el token vencido la publicación espera reconexión y sale al reconectar', async () => {
  const { ctx, clock, linkedin, call, id } = await textPiece((now) => linkedinAccount(now, now.getTime() + DAY / 2));
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.equal(linkedin.published.length, 0);
  assert.deepEqual(ctx.store.listPublications(id).map(({ status }) => status), ['esperando-reconexion']);
  assert.equal(ctx.store.getItem(id)?.status, 'aprobada');
  const info = ((await (await call('/profiles/ana/channels')).json()) as ChannelInfo[]).find((entry) => entry.network === 'linkedin');
  assert.deepEqual(info && { connected: info.connected, username: info.username, waiting: info.waiting }, {
    connected: false,
    username: 'Ana Funda',
    waiting: 1,
  });

  ctx.store.saveChannel('ana', 'linkedin', linkedinAccount(ctx.now()));
  await lifecycle.publishDue(ctx);
  assert.deepEqual(ctx.store.listPublications(id).map(({ status }) => status), ['publicada']);
});

test('linkedin: si linkedin rechaza el token el canal queda por reconectar', async () => {
  const { ctx } = linkedin(() => Response.json({ message: 'Expired access token', status: 401 }, { status: 401 }));
  const channel = ctx.store.saveChannel('ana', 'linkedin', linkedinAccount(ctx.now()));
  await assert.rejects(
    ctx.networks.linkedin.publish(channel, { format: 'texto', caption: 'Hola', mediaUrls: [] }),
    (error: Error) => error instanceof ChannelDisconnected && error.message === 'LinkedIn: Expired access token',
  );
});
