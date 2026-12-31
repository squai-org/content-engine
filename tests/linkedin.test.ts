import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { Executor } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { AccountPost, ChannelInfo, Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { shareOnLinkedIn } from '../src/server/linkedin.ts';
import { mediaFolder } from '../src/server/media.ts';
import { ChannelDisconnected } from '../src/server/networks.ts';
import { copies, linkedinAccount, login, produceNew, proposal, reelProposal, setup, slide, seeing } from './support.ts';

const DAY = 86400000;

type Call = { method: string; url: string; headers: Record<string, string>; body: string; bytes: Buffer };

/** LinkedIn sobre su API, con `fetch` falso que anota cada llamada y responde con `reply`. */
function linkedin(reply: (call: Call) => Response, executor: Executor = async () => structuredClone(proposal)) {
  const env = setup(executor);
  const calls: Call[] = [];
  env.ctx.networks.linkedin = shareOnLinkedIn({
    ...env.ctx,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const call = {
        method: init?.method ?? 'GET',
        url: String(input),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: init?.body ? String(init.body) : '',
        bytes: init?.body instanceof Uint8Array ? Buffer.from(init.body) : Buffer.alloc(0),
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
  assert.equal(authorize.searchParams.get('scope'), 'openid profile w_member_social r_member_postAnalytics');
  assert.equal(authorize.searchParams.get('redirect_uri'), 'https://ce.test/api/connections/linkedin/callback');
  const state = authorize.searchParams.get('state') as string;
  const cookie = `${session}; ${(started.headers.get('set-cookie') ?? '').split(';')[0]}`;

  // El estado de una conexión de LinkedIn no sirve para conectar otra red: la vuelta de esa red falla y no conecta nada.
  const crossed = await app.request(`/api/connections/instagram/callback?code=c0de&state=${state}`, { headers: { cookie } });
  assert.match(crossed.headers.get('location') ?? '', /^\/\?conexion=error/);
  assert.equal(ctx.store.getChannel('ana', 'instagram'), null);

  const back = await app.request(`/api/connections/linkedin/callback?code=c0de&state=${state}`, { headers: { cookie } });
  assert.equal(back.headers.get('location'), '/?conexion=ok&profile=ana');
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
    profile_id: 'ana',
    network: 'linkedin',
    accountId: 'abc123',
    username: 'Ana Funda',
    avatar: 'https://cdn.test/ana.jpg',
    token: 'li-tok',
    expiresAt: ctx.now().getTime() + 60 * DAY,
    scopes: ['openid', 'profile', 'w_member_social'],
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

test('linkedin: un superadmin conecta su página y publica como empresa', async () => {
  let admin = false;
  const { ctx, calls } = linkedin((req) => {
    if (req.url.endsWith('/accessToken')) return Response.json({ access_token: 'org-tok', expires_in: 5184000 });
    if (req.url === 'https://api.linkedin.com/v2/me?projection=(id)') return Response.json({ id: 'admin42' });
    if (req.url.includes('/organizationAcls?')) return Response.json({ elements: [
      { role: 'ADMINISTRATOR', state: admin ? 'APPROVED' : 'REQUESTED', organizationTarget: 'urn:li:organization:42' },
    ] });
    if (req.url.endsWith('/organizations/42')) return Response.json({ localizedName: 'Acme' });
    if (req.url.endsWith('/posts')) return new Response(null, { headers: { 'x-restli-id': 'urn:li:share:1' } });
    throw new Error('Petición inesperada: ' + req.url);
  });
  ctx.store.createProfile({ id: 'acme', name: 'Acme', type: 'empresa' });
  const { app, session, call } = await client(ctx);
  await call('/setup/apps/linkedin', 'PUT', { clientId: 'li-app', clientSecret: 'li-secreto' });
  await call('/setup/apps/linkedin-empresa', 'PUT', { clientId: 'li-org', clientSecret: 'li-org-secreto' });
  async function authorize() {
    const start = await call('/profiles/acme/channels/linkedin/start?organization=42', 'POST');
    assert.equal(start.status, 200);
    const params = new URL((await start.json()).url).searchParams;
    assert.equal(params.get('client_id'), 'li-org');
    assert.equal(params.get('scope'), 'r_basicprofile rw_organization_admin w_organization_social r_organization_social');
    const cookie = session + '; ' + start.headers.get('set-cookie')!.split(';')[0];
    return app.request('/api/connections/linkedin/callback?code=c&state=' + params.get('state'), { headers: { cookie } });
  }
  assert.match((await authorize()).headers.get('location')!, /superadministrador/);
  assert.equal(ctx.store.getChannel('acme', 'linkedin'), null);
  admin = true;
  assert.match((await authorize()).headers.get('location')!, /conexion=ok/);
  const channel = ctx.store.getChannel('acme', 'linkedin')!;
  assert.equal(channel.username, 'Acme');
  assert.equal(calls.find(req => req.url.includes('/v2/me?'))?.headers.authorization, 'Bearer org-tok');
  assert.ok(!calls.some(req => req.url.endsWith('/userinfo')));
  await ctx.networks.linkedin.publish(channel, { format: 'texto', caption: 'Hola', files: [], mediaUrls: [] });
  assert.equal(JSON.parse(calls.at(-1)!.body).author, 'urn:li:organization:42');
  assert.equal(ctx.store.getSetting<{ member: string }[]>('linkedin:requests:li-org', []).at(-1)?.member, 'admin42');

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
  await call(`/items/${id}/publications/ana/linkedin`, 'PATCH', seeing(ctx, id, 'ana/linkedin', { first_comment: 'Más en squai.com' }));
  // Cambió después de aprobarse: sale cuando se aprueba otra vez.
  await call(`/items/${id}`, 'PATCH', { status: 'aprobada' });

  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(
    linkedin.published.map(({ format, caption, firstComment, mediaUrls }) => ({ format, caption, firstComment, mediaUrls })),
    [{ format: 'texto', caption: LINKEDIN_COPY, firstComment: 'Más en squai.com', mediaUrls: [] }],
  );
  assert.deepEqual(linkedin.channels.map((channel) => `${channel.profile_id}/${channel.network}`), ['ana/linkedin']);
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
    files: [],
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
    channels: [{ profile_id: 'ana', network: 'instagram' }],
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
    channels: [{ profile_id: 'ana', network: 'linkedin' }],
  });
  assert.equal(story.status, 400);
  assert.match(((await story.json()) as { error: string }).error, /story no sale en LinkedIn/);

  // Una pieza de Instagram no pasa a texto, ni un texto de LinkedIn a story.
  const carrusel = (await (await call('/items', 'POST', { profile_id: 'ana', title: 'Carrusel', format: 'carrusel', channels: [{ profile_id: 'ana', network: 'instagram' }] })).json()) as { id: string };
  assert.equal((await call(`/items/${carrusel.id}`, 'PATCH', { format: 'texto' })).status, 409);
  assert.equal((await call(`/items/${draft.id}`, 'PATCH', { format: 'story' })).status, 409);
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
    ctx.networks.linkedin.publish(channel, { format: 'texto', caption: 'Hola', mediaUrls: [], files: [] }),
    (error: Error) => error instanceof ChannelDisconnected && error.message === 'LinkedIn: Expired access token',
  );
});

/** Una lámina jpg mínima: su tamaño en el marcador SOF0 y `tag` como comentario para distinguirla de las demás. */
function jpeg(width: number, height: number, tag: string): Buffer {
  const comment = Buffer.from(tag);
  const length = comment.length + 2;
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xfe, length >> 8, length & 255]),
    comment,
    Buffer.from([0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    Buffer.from([0xff, 0xd9]),
  ]);
}

/** Las láminas guardadas en disco, como las deja el render de un carrusel. */
function slideFiles(slides: Buffer[]): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'ce-carrusel-'));
  return slides.map((bytes, index) => {
    const path = join(dir, `v1-${index + 1}.jpg`);
    writeFileSync(path, bytes);
    return path;
  });
}

/**
 * Las páginas de un PDF en el orden de su árbol de páginas: tamaño y la imagen que pinta cada una. Antes
 * comprueba que la tabla xref apunte a cada objeto, como la lee un visor.
 */
function pdfPages(pdf: Buffer): { width: number; height: number; image: Buffer }[] {
  const text = pdf.toString('latin1');
  assert.ok(text.startsWith('%PDF-'), 'no empieza como PDF');
  const xrefAt = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)?.[1]);
  const count = Number(/^xref\s+0 (\d+)\s+/.exec(text.slice(xrefAt))?.[1]);
  const offsets = text
    .slice(xrefAt)
    .match(/\d{10} \d{5} n/g)
    ?.map((entry) => Number(entry.slice(0, 10))) ?? [];
  assert.equal(offsets.length, count - 1);
  const object = (id: number) => {
    const start = offsets[id - 1];
    assert.ok(text.startsWith(`${id} 0 obj`, start), `xref no apunta al objeto ${id}`);
    return text.slice(start, text.indexOf('endobj', start));
  };
  const ref = (source: string, key: string) => Number(new RegExp(`/${key} (\\d+) 0 R`).exec(source)?.[1]);
  const root = ref(text.slice(text.lastIndexOf('trailer')), 'Root');
  const pages = object(ref(object(root), 'Pages'));
  const kids = [...(/\/Kids \[([^\]]*)\]/.exec(pages)?.[1] ?? '').matchAll(/(\d+) 0 R/g)].map((match) => Number(match[1]));
  assert.equal(Number(/\/Count (\d+)/.exec(pages)?.[1]), kids.length);
  return kids.map((kid) => {
    const page = object(kid);
    const [, width, height] = /\/MediaBox \[0 0 (\d+) (\d+)\]/.exec(page) ?? [];
    const image = object(Number(/\/XObject << \/\w+ (\d+) 0 R/.exec(page)?.[1]));
    const length = Number(/\/Length (\d+)/.exec(image)?.[1]);
    const start = image.indexOf('stream\n') + 'stream\n'.length;
    return { width: Number(width), height: Number(height), image: Buffer.from(image.slice(start, start + length), 'latin1') };
  });
}

/** LinkedIn que acepta el documento, lo da por procesado y crea el post: anota cada llamada en `calls`. */
const documents = (call: Call) => {
  if (call.url === `https://api.linkedin.com/rest/documents/${encodeURIComponent('urn:li:document:D1')}`) {
    return Response.json({ id: 'urn:li:document:D1', status: 'AVAILABLE' });
  }
  if (call.url === 'https://api.linkedin.com/rest/documents?action=initializeUpload') {
    return Response.json({
      value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/D1/0', uploadUrlExpiresAt: 1, document: 'urn:li:document:D1' },
    });
  }
  if (call.url === 'https://www.linkedin.com/dms-uploads/D1/0') return new Response(null, { status: 201 });
  if (call.url === 'https://api.linkedin.com/rest/posts') return new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:9' } });
  return Response.json({ message: 'no esperado' }, { status: 404 });
};

const SLIDES = [1, 2, 3, 4].map((number) => jpeg(1080, 1350, `lamina ${number}`));

test('linkedin: un carrusel sale como documento pdf con sus láminas en orden y el título de la pieza', async () => {
  const { ctx, calls } = linkedin(documents);
  const channel = ctx.store.saveChannel('ana', 'linkedin', linkedinAccount(ctx.now()));
  const result = await ctx.networks.linkedin.publish(channel, {
    format: 'carrusel',
    title: '5 tareas para delegar',
    caption: 'Desliza para ver las cinco.',
    mediaUrls: [],
    files: slideFiles(SLIDES),
  });
  assert.deepEqual(result, { id: 'urn:li:share:9', permalink: 'https://www.linkedin.com/feed/update/urn:li:share:9/' });

  const [initialize, upload, status, post] = calls;
  assert.equal(initialize.method, 'POST');
  assert.equal(initialize.headers['linkedin-version'], '202611');
  assert.deepEqual(JSON.parse(initialize.body), { initializeUploadRequest: { owner: 'urn:li:person:abc123' } });
  assert.equal(upload.method, 'PUT');
  assert.equal(upload.headers.authorization, 'Bearer li-tok');
  assert.deepEqual(
    pdfPages(upload.bytes),
    SLIDES.map((image) => ({ width: 1080, height: 1350, image })),
  );
  // El post sale cuando LinkedIn terminó de procesar el documento.
  assert.deepEqual([status.method, status.url], ['GET', 'https://api.linkedin.com/rest/documents/urn%3Ali%3Adocument%3AD1']);
  assert.deepEqual(JSON.parse(post.body), {
    author: 'urn:li:person:abc123',
    commentary: 'Desliza para ver las cinco.',
    visibility: 'PUBLIC',
    distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
    content: { media: { id: 'urn:li:document:D1', title: '5 tareas para delegar' } },
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByAuthor: false,
  });
  assert.equal(calls.length, 4);
});

test('linkedin: si linkedin no puede procesar el documento el carrusel falla con el motivo y no se publica', async () => {
  const { ctx, calls } = linkedin((call) =>
    call.method === 'GET' ? Response.json({ status: 'PROCESSING_FAILED', processingFailureReason: 'PDF dañado' }) : documents(call),
  );
  const channel = ctx.store.saveChannel('ana', 'linkedin', linkedinAccount(ctx.now()));
  await assert.rejects(
    ctx.networks.linkedin.publish(channel, { format: 'carrusel', title: 'Roto', caption: 'Copy', mediaUrls: [], files: slideFiles(SLIDES) }),
    { message: 'LinkedIn no pudo procesar el documento: PDF dañado.' },
  );
  assert.ok(!calls.some((call) => call.url.endsWith('/rest/posts')));
});

test('linkedin: reintentar un carrusel sube el mismo pdf', async () => {
  const { ctx, calls } = linkedin(documents);
  const channel = ctx.store.saveChannel('ana', 'linkedin', linkedinAccount(ctx.now()));
  const files = slideFiles(SLIDES);
  const publication = { format: 'carrusel' as const, title: 'Carrusel', caption: 'Copy', mediaUrls: [], files };
  await ctx.networks.linkedin.publish(channel, publication);
  await ctx.networks.linkedin.publish(channel, publication);
  const uploads = calls.filter((call) => call.method === 'PUT').map((call) => call.bytes);
  assert.equal(uploads.length, 2);
  assert.ok(uploads[0].length > 0);
  assert.deepEqual(uploads[0], uploads[1]);
});

test('linkedin: un carrusel de más de 300 láminas falla con el límite antes de subir nada', async () => {
  const { ctx, calls } = linkedin(documents);
  const channel = ctx.store.saveChannel('ana', 'linkedin', linkedinAccount(ctx.now()));
  const files = slideFiles(Array.from({ length: 301 }, (_, index) => jpeg(1080, 1350, `lamina ${index + 1}`)));
  await assert.rejects(
    ctx.networks.linkedin.publish(channel, { format: 'carrusel', title: 'Enorme', caption: 'Copy', mediaUrls: [], files }),
    { message: 'LinkedIn admite documentos de hasta 300 páginas y el carrusel tiene 301.' },
  );
  assert.equal(calls.length, 0);
});

test('linkedin: el mismo carrusel sale como documento en linkedin y como carrusel de imágenes en instagram', async () => {
  const instagramCopy = 'Guárdalo para después.';
  const env = setup(async () => ({
    ...structuredClone(proposal),
    copies: [...copies(instagramCopy, 'ana/instagram'), ...copies(LINKEDIN_COPY, 'ana/linkedin')],
  }));
  const { ctx, clock, instagram, linkedin } = env;
  const { call } = await client(ctx);
  await call('/profiles', 'POST', { name: 'Ana', type: 'persona' });
  // Ana usa los templates de squai.
  const profiles = join(ctx.config.dataDir, 'workspace', 'bases', 'perfiles');
  cpSync(join(profiles, 'squai', 'templates'), join(profiles, 'ana', 'templates'), { recursive: true });
  ctx.store.saveChannel('ana', 'instagram', { accountId: '5', username: 'ana.funda', avatar: '', token: 'tok', expiresAt: null });
  ctx.store.saveChannel('ana', 'linkedin', linkedinAccount(ctx.now()));
  const created = await call('/items', 'POST', { profile_id: 'ana', title: 'Cinco tareas para delegar', format: 'carrusel' });
  assert.equal(created.status, 201, await created.clone().text());
  const { id } = (await created.json()) as { id: string };
  assert.deepEqual(ctx.store.listPublications(id).map(({ network }) => network), ['instagram', 'linkedin']);
  await call(`/items/${id}/run`, 'POST', { action: 'produce' });
  await ctx.queue.work();
  const tomorrow = new Date(ctx.now().getTime() + DAY).toISOString();
  const approved = await call(`/items/${id}`, 'PATCH', { status: 'aprobada', scheduled_at: tomorrow });
  assert.equal(approved.status, 200, await approved.clone().text());
  const { assets } = ctx.store.getItem(id) ?? { assets: [] };
  assert.equal(assets.length, 4);

  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(
    instagram.published.map(({ format, caption, mediaUrls }) => ({ format, caption, mediaUrls: mediaUrls.map((url) => url.replace(/publica\/[^/]+\//, '')) })),
    [{ format: 'carrusel', caption: instagramCopy, mediaUrls: assets.map((asset) => `https://ce.test/media/${asset}`) }],
  );
  assert.deepEqual(
    linkedin.published.map(({ format, caption, title, files }) => ({ format, caption, title, files })),
    [
      {
        format: 'carrusel',
        caption: LINKEDIN_COPY,
        title: 'Cinco tareas para delegar',
        files: assets.map((asset) => join(ctx.config.dataDir, 'media', asset)),
      },
    ],
  );
  assert.deepEqual(ctx.store.listPublications(id).map(({ status }) => status), ['publicada', 'publicada']);
});

/**
 * La API de LinkedIn en memoria para publicar con archivos: entrega dónde subir la imagen o el video (el video
 * en dos partes), recibe los bytes con su ETag, da el video por procesado y crea el post `urn:li:share:9`.
 */
function linkedinApi(call: Call): Response {
  const url = new URL(call.url);
  const action = url.searchParams.get('action');
  if (url.pathname === '/rest/images' && action === 'initializeUpload') {
    return Response.json({ value: { uploadUrl: 'https://upload.test/image', uploadUrlExpiresAt: 0, image: 'urn:li:image:I1' } });
  }
  if (url.pathname === '/rest/videos' && action === 'initializeUpload') {
    const size = Number(JSON.parse(call.body).initializeUploadRequest.fileSizeBytes);
    const half = Math.ceil(size / 2);
    return Response.json({
      value: {
        video: 'urn:li:video:V1',
        uploadToken: '',
        uploadUrlsExpireAt: 0,
        uploadInstructions: [
          { uploadUrl: 'https://upload.test/video/1', firstByte: 0, lastByte: half - 1 },
          { uploadUrl: 'https://upload.test/video/2', firstByte: half, lastByte: size - 1 },
        ],
      },
    });
  }
  if (url.host === 'upload.test') return new Response(null, { status: 201, headers: { etag: `etag-${url.pathname.split('/').pop()}` } });
  if (url.pathname === '/rest/videos' && action === 'finalizeUpload') return new Response(null, { status: 200 });
  if (url.pathname === `/rest/videos/${encodeURIComponent('urn:li:video:V1')}`) return Response.json({ id: 'urn:li:video:V1', status: 'AVAILABLE' });
  if (url.pathname === `/rest/images/${encodeURIComponent('urn:li:image:I1')}`) return Response.json({ id: 'urn:li:image:I1', status: 'AVAILABLE' });
  if (url.pathname === '/rest/posts') return new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:9' } });
  return Response.json({ message: `no esperado: ${call.method} ${call.url}` }, { status: 404 });
}

/**
 * Ana con su LinkedIn conectado y una pieza suya del formato dado aprobada para mañana, producida con `answer`
 * y con el copy de su LinkedIn. El render no escribe archivos: `file` deja en disco el que tocaría a cada asset.
 */
async function mediaPiece(format: 'post' | 'motion', answer: object, file: (asset: string, index: number) => Buffer) {
  const env = linkedin(linkedinApi, async () => ({ ...structuredClone(answer), copies: copies(LINKEDIN_COPY, 'ana/linkedin') }));
  const { ctx } = env;
  const { call } = await client(ctx);
  // Ana nace con los templates de squai: el post y el reel salen con los mismos de hoy.
  ctx.workspace.createProfile('ana', 'squai');
  ctx.store.saveChannel('ana', 'linkedin', linkedinAccount(ctx.now()));
  const created = await call('/items', 'POST', { profile_id: 'ana', title: 'Con archivo', format });
  assert.equal(created.status, 201, await created.clone().text());
  const { id } = (await created.json()) as { id: string };
  // Una pieza nueva con template se produce sola; el reel, cuando la persona elige su música y aprueba.
  await produceNew(ctx, id);
  const tomorrow = new Date(ctx.now().getTime() + DAY).toISOString();
  const approved = await call(`/items/${id}`, 'PATCH', { status: 'aprobada', scheduled_at: tomorrow });
  assert.equal(approved.status, 200, await approved.clone().text());
  const item = ctx.store.getItem(id) as Item;
  item.assets.forEach((asset, index) => {
    const path = mediaFolder(ctx.config).path(asset);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file(asset, index));
  });
  env.clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  const publications = ctx.store.listPublications(item.id).map(({ network, status, permalink, error }) => ({ network, status, permalink, error }));
  return { ...env, item, publications };
}

test('linkedin: un post con imagen sube la imagen y se publica con el copy de su canal', async () => {
  const { calls, publications } = await mediaPiece('post', { ...proposal, slides: [slide] }, (_asset, index) => Buffer.from(`imagen-${index + 1}`));
  assert.deepEqual(publications, [
    { network: 'linkedin', status: 'publicada', permalink: 'https://www.linkedin.com/feed/update/urn:li:share:9/', error: null },
  ]);
  const [init, upload, status, post] = calls;
  assert.equal(init.url, 'https://api.linkedin.com/rest/images?action=initializeUpload');
  assert.equal(init.headers['linkedin-version'], '202611');
  assert.deepEqual(JSON.parse(init.body), { initializeUploadRequest: { owner: 'urn:li:person:abc123' } });
  assert.deepEqual(
    [upload.method, upload.url, upload.headers.authorization, upload.bytes.toString()],
    ['PUT', 'https://upload.test/image', 'Bearer li-tok', 'imagen-1'],
  );
  // El post sale cuando LinkedIn terminó de procesar la imagen.
  assert.deepEqual([status.method, status.url], ['GET', 'https://api.linkedin.com/rest/images/urn%3Ali%3Aimage%3AI1']);
  assert.equal(post.url, 'https://api.linkedin.com/rest/posts');
  const body = JSON.parse(post.body);
  assert.equal(body.commentary, LINKEDIN_COPY);
  assert.deepEqual(body.content, { media: { id: 'urn:li:image:I1' } });
  assert.equal(calls.length, 4);
});

/** Un MP4 mínimo que dura `seconds`: su caja `moov` con el `mvhd` (escala 1000) y un `mdat` de relleno. */
function mp4(seconds: number): Buffer {
  const box = (type: string, payload: Buffer) => {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + payload.length);
    header.write(type, 4, 'latin1');
    return Buffer.concat([header, payload]);
  };
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(Math.round(seconds * 1000), 16);
  return Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('moov', box('mvhd', mvhd)), box('mdat', Buffer.from('frames'))]);
}

test('linkedin: un motion se sube como video en partes y se publica cuando linkedin lo procesó', async () => {
  const video = mp4(31.5);
  const { calls, publications, item } = await mediaPiece('motion', reelProposal, () => video);
  assert.match(item.assets[0], /\.mp4$/);
  assert.deepEqual(publications, [
    { network: 'linkedin', status: 'publicada', permalink: 'https://www.linkedin.com/feed/update/urn:li:share:9/', error: null },
  ]);
  const [init, first, second, finalize, status, post] = calls;
  assert.equal(init.url, 'https://api.linkedin.com/rest/videos?action=initializeUpload');
  assert.deepEqual(JSON.parse(init.body), {
    initializeUploadRequest: { owner: 'urn:li:person:abc123', fileSizeBytes: video.length, uploadCaptions: false, uploadThumbnail: false },
  });
  const half = Math.ceil(video.length / 2);
  assert.deepEqual(
    [first, second].map(({ method, url, bytes }) => ({ method, url, bytes })),
    [
      { method: 'PUT', url: 'https://upload.test/video/1', bytes: video.subarray(0, half) },
      { method: 'PUT', url: 'https://upload.test/video/2', bytes: video.subarray(half) },
    ],
  );
  assert.equal(finalize.url, 'https://api.linkedin.com/rest/videos?action=finalizeUpload');
  assert.deepEqual(JSON.parse(finalize.body), {
    finalizeUploadRequest: { video: 'urn:li:video:V1', uploadToken: '', uploadedPartIds: ['etag-1', 'etag-2'] },
  });
  assert.deepEqual([status.method, status.url], ['GET', 'https://api.linkedin.com/rest/videos/urn%3Ali%3Avideo%3AV1']);
  const body = JSON.parse(post.body);
  assert.equal(body.commentary, LINKEDIN_COPY);
  assert.deepEqual(body.content, { media: { id: 'urn:li:video:V1' } });
  assert.equal(calls.length, 6);
});

test('linkedin: un video fuera de 3 s a 30 min deja la publicación en error con el motivo y no sube nada', async () => {
  for (const [seconds, length] of [[2, '2 s'], [1800.5, '30 min 0,5 s']] as const) {
    const { calls, publications } = await mediaPiece('motion', reelProposal, () => mp4(seconds));
    assert.deepEqual(publications, [
      {
        network: 'linkedin',
        status: 'error',
        permalink: null,
        error: `LinkedIn publica videos MP4 de 3 s a 30 min; este dura ${length}.`,
      },
    ]);
    assert.deepEqual(calls, []);
  }
});

test('linkedin: analítica por canal, con caché y cuota del miembro aun al actualizar', async () => {
  const { ctx, calls } = linkedin(({ url }) => {
    const query = new URL(url).searchParams;
    if (query.get('shares') === 'List(urn:li:share:7)') return Response.json({ elements: [
      { totalShareStatistics: { uniqueImpressionsCount: 90, impressionCount: 120, likeCount: 4, commentCount: 1, shareCount: 3 } },
    ] });
    assert.equal(query.get('entity'), '(ugcPost:urn:li:ugcPost:8)');
    return Response.json({ elements: [{ count: query.get('queryType') === 'MEMBERS_REACHED' ? 60 : 2 }] });
  });
  const { call } = await client(ctx);
  for (const [profile_id, accountId, post] of [['squai','urn:li:organization:42','share:7'], ['ana','abc','ugcPost:8']]) {
    ctx.store.saveChannel(profile_id, 'linkedin', { ...linkedinAccount(ctx.now()), accountId });
    const item = ctx.store.createItem({ title: profile_id, format: 'texto', profile_id }, [{ profile_id, network: 'linkedin' }]);
    ctx.store.updatePublication(item.id, profile_id, 'linkedin', { status: 'publicada', permalink: 'https://www.linkedin.com/feed/update/urn:li:' + post + '/' });
    const path = '/insights?network=linkedin&profile=' + profile_id;
    const body = await (await call(path)).json();
    assert.equal(body.followers, null, 'la app no lee los seguidores de LinkedIn');
    assert.deepEqual(body.posts.map(({ item: from, title, metrics }: AccountPost) => [from, title, metrics]), [[item.id, profile_id, profile_id === 'ana'
      ? { likes: 2, comments: 2, reach: 60, saved: null, shares: 2, views: 2 }
      : { likes: 4, comments: 1, reach: 90, saved: null, shares: 3, views: 120 }]]);
    const count = calls.length;
    await call(path);
    assert.equal(calls.length, count);
  }
  for (let i = 0; i < 22; i++) await call('/insights?network=linkedin&profile=ana&refresh=1');
  assert.ok(calls.length > 6 && calls.length <= 101);
});

test('linkedin: imagen, documento y reel pertenecen a la página que publica', async () => {
  const { ctx, calls } = linkedin(req => /documents|D1/.test(req.url) ? documents(req) : linkedinApi(req));
  const accountId = 'urn:li:organization:42';
  const channel = ctx.store.saveChannel('squai', 'linkedin', { ...linkedinAccount(ctx.now()), accountId });
  const video = join(mkdtempSync(join(tmpdir(), 'linkedin-video-')), 'reel.mp4');
  writeFileSync(video, mp4(31.5));
  for (const format of ['post', 'carrusel', 'reel'] as const) {
    const files = format === 'reel' ? [video] : slideFiles(format === 'post' ? SLIDES.slice(0, 1) : SLIDES);
    const start = calls.length;
    await ctx.networks.linkedin.publish(channel, { format, caption: 'Acme', mediaUrls: [], files });
    assert.equal(JSON.parse(calls[start].body).initializeUploadRequest.owner, accountId);
    assert.equal(JSON.parse(calls.at(-1)!.body).author, accountId);
  }
});

test('linkedin: una publicación eliminada no bloquea otra y cambiar de página aísla el historial', async () => {
  const { ctx, calls } = linkedin(({ url }) => {
    if (url.includes('share%3A1')) return new Response(null, { status: 404 });
    return Response.json({ elements: [{ totalShareStatistics: { uniqueImpressionsCount: 25 } }] });
  });
  const page = (id: number) => ctx.store.saveChannel('squai', 'linkedin', {
    ...linkedinAccount(ctx.now()), accountId: 'urn:li:organization:' + id,
  });
  const original = page(42);
  for (const id of [1, 2]) {
    const item = ctx.store.createItem({ title: 'Post ' + id, format: 'texto' }, [{ profile_id: 'squai', network: 'linkedin' }]);
    ctx.store.updatePublication(item.id, 'squai', 'linkedin', { permalink: 'https://www.linkedin.com/feed/update/urn:li:share:' + id + '/' });
  }
  const data = await ctx.networks.linkedin.insights(original);
  assert.equal(data.media[0].reach, 25);
  assert.ok(data.warning);
  assert.equal((await ctx.networks.linkedin.insights(page(99))).media.length, 0);
  assert.equal(calls.length, 2);
});

test('linkedin: si no contesta queda lo último leído, y lo recién publicado está sin cifras', async () => {
  let reply = () => Response.json({ elements: [{ totalShareStatistics: { uniqueImpressionsCount: 90 } }] });
  const { ctx, clock } = linkedin(() => reply());
  const { call } = await client(ctx);
  ctx.store.saveChannel('squai', 'linkedin', { ...linkedinAccount(ctx.now()), accountId: 'urn:li:organization:42' });
  const publish = (id: number) => {
    const item = ctx.store.createItem({ title: `Post ${id}`, format: 'texto' }, [{ profile_id: 'squai', network: 'linkedin' }]);
    ctx.store.updatePublication(item.id, 'squai', 'linkedin', { status: 'publicada', permalink: `https://www.linkedin.com/feed/update/urn:li:share:${id}/` });
  };
  const read = () => call('/insights?network=linkedin&profile=squai&refresh=1');
  const down = () => new Response(null, { status: 503 });
  publish(1);

  const answers = reply;
  reply = down;
  assert.equal((await read()).status, 500, 'sin nada que mostrar no dice que no se publicó');
  reply = answers;
  const first = await (await read()).json();
  assert.deepEqual([first.stale, first.posts.map(({ title, metrics }: AccountPost) => [title, metrics.reach])], [null, [['Post 1', 90]]]);

  clock.advance(60 * 60 * 1000);
  publish(2);
  reply = down;
  const silent = await (await read()).json();
  assert.deepEqual([silent.stale, silent.readAt], ['red', first.readAt]);
  assert.deepEqual(new Map(silent.posts.map(({ title, metrics }: AccountPost) => [title, metrics.reach])), new Map([['Post 1', 90], ['Post 2', null]]));

  // Contesta, pero todavía no mide ninguna: no es un fallo ni un cero.
  reply = () => Response.json({ elements: [] });
  const fresh = await (await read()).json();
  assert.equal(fresh.stale, null);
  assert.deepEqual(fresh.posts.find(({ title }: AccountPost) => title === 'Post 2').metrics, { likes: null, comments: null, reach: null, saved: null, shares: null, views: null });
});
