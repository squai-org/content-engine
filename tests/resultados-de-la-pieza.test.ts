/** Las cifras de una publicación en su pieza: de la red que sea, de cualquier fecha y en la cuenta de cualquier perfil. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Format, Network, PublicationResults } from '../src/server/domain.ts';
import { graphInstagram } from '../src/server/instagram.ts';
import { shareOnLinkedIn } from '../src/server/linkedin.ts';
import { login, proposal, setup } from './support.ts';

const NOW = '2026-12-31T15:00:00Z';
const MINUTE = 60_000;
const meta = (code: number, message = 'No.') => Response.json({ error: { message, code } }, { status: 400 });
const counted = (values: Record<string, number>) => Response.json({ data: Object.entries(values).map(([name, value]) => ({ name, values: [{ value }] })) });

/** Las dos redes de verdad sobre un `fetch` falso. `answer` se cambia desde la prueba y `asked` guarda lo que se pidió. */
async function piece(answer: (url: URL) => Response) {
  const { ctx, clock } = setup(async () => proposal, { IG_GRAPH_URL: 'https://graph.test' });
  clock.set(NOW);
  const network = { answer, asked: [] as string[] };
  const fetching = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    network.asked.push(url.pathname);
    return network.answer(url);
  }) as typeof fetch;
  ctx.networks.instagram = graphInstagram({ ...ctx, fetch: fetching });
  ctx.networks.linkedin = shareOnLinkedIn({ ...ctx, fetch: fetching });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  const connect = (profile: string, red: Network, accountId: string, expiresAt: number | null = null) =>
    ctx.store.saveChannel(profile, red, { accountId, username: accountId, avatar: '', token: 'tok', expiresAt });
  connect('squai', 'instagram', '99');
  connect('squai', 'linkedin', 'urn:li:organization:42');
  connect('ana', 'linkedin', 'abc');
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const publish = (red: Network, sent: { permalink: string; external_id?: string }, { profile = 'squai', format = 'post' as Format } = {}) => {
    const { id } = ctx.store.createItem({ title: 'Pieza', format }, [{ profile_id: profile, network: red }]);
    ctx.store.updatePublication(id, profile, red, { status: 'publicada', ...sent });
    return `/api/items/${id}/publications/${profile}/${red}/results`;
  };
  const get = async (path: string) => {
    const response = await app.request(path, { headers });
    return { status: response.status, body: (await response.json()) as PublicationResults };
  };
  const read = async (path: string) => (await get(path)).body;
  return { ctx, clock, network, connect, publish, get, read };
}

test('una publicación vieja se lee sola, vale 15 minutos y se vuelve a pedir', async () => {
  let reach = 640;
  const { clock, network, publish, read } = await piece((url) => (url.pathname.endsWith('/insights') ? counted({ reach, saved: 3, shares: 0, views: 900 }) : Response.json({ like_count: 20 })));
  const path = publish('instagram', { permalink: 'https://www.instagram.com/p/vieja/', external_id: 'm1' });
  // La red no dijo los comentarios; los compartidos sí son cero.
  const first = { metrics: { likes: 20, comments: null, reach: 640, saved: 3, shares: 0, views: 900 }, readAt: Date.parse(NOW), trouble: null };
  assert.deepEqual(await read(path), first);
  assert.deepEqual(network.asked, ['/m1', '/m1/insights'], 'pide solo esa');

  reach = 700;
  clock.advance(14 * MINUTE);
  assert.deepEqual(await read(path), first);
  assert.equal(network.asked.length, 2);
  assert.equal((await read(`${path}?refresh=1`)).metrics?.reach, 700);
  clock.advance(16 * MINUTE);
  reach = 710;
  assert.equal((await read(path)).metrics?.reach, 710);
});

test('una de antes de guardar su identificador se encuentra por el enlace', async () => {
  const { publish, read } = await piece((url) =>
    url.pathname.endsWith('/media') ? Response.json({ data: [{ id: 'm7', permalink: 'https://www.instagram.com/p/siete/' }] })
      : url.pathname === '/m7/insights' ? counted({ reach: 12 }) : url.pathname === '/m7' ? Response.json({ like_count: 1, comments_count: 0 }) : meta(100));
  assert.equal((await read(publish('instagram', { permalink: 'https://www.instagram.com/p/siete/' }))).metrics?.reach, 12);
  assert.deepEqual(await read(publish('instagram', { permalink: 'https://www.instagram.com/p/borrada/' })), { metrics: null, readAt: null, trouble: 'retirada' });
});

test('de una story quedan las últimas cifras cuando Instagram deja de darlas', async () => {
  const { clock, network, publish, read } = await piece(() => meta(10, 'Not enough viewers for the media to show insights'));
  const path = publish('instagram', { permalink: 'https://www.instagram.com/stories/squai/1/', external_id: 's1' }, { format: 'story' });
  assert.deepEqual(await read(path), { metrics: null, readAt: null, trouble: null }, 'recién salida todavía no tiene');
  network.answer = (url) => (url.searchParams.get('metric')?.includes('saved') ? meta(100) : counted({ reach: 80, shares: 1, views: 95 }));
  const last = { metrics: { likes: null, comments: null, reach: 80, saved: null, shares: 1, views: 95 }, readAt: Date.parse(NOW) };
  assert.deepEqual(await read(path), { ...last, trouble: null });
  clock.advance(24 * 60 * MINUTE);
  network.answer = () => meta(100);
  assert.deepEqual(await read(path), { ...last, trouble: 'retirada' });
});

test('lo que salió en la cuenta de otro perfil también tiene sus cifras', async () => {
  const count: Record<string, number> = { MEMBERS_REACHED: 60, IMPRESSION: 90, REACTION: 4, COMMENT: 0, RESHARE: 2 };
  const { network, publish, read } = await piece((url) => Response.json({ elements: [{ count: count[url.searchParams.get('queryType') ?? ''] }] }));
  const path = publish('linkedin', { permalink: 'https://www.linkedin.com/feed/update/urn:li:share:7/' }, { profile: 'ana' });
  assert.deepEqual((await read(path)).metrics, { likes: 4, comments: 0, reach: 60, saved: null, shares: 2, views: 90 });
  assert.equal(network.asked.length, 5, 'no vuelve a medir las demás de la cuenta');
});

test('si no se puede leer entrega lo último y dice por qué', async () => {
  const stats = () => Response.json({ elements: [{ totalShareStatistics: { uniqueImpressionsCount: 70, impressionCount: 120, likeCount: 0, shareCount: 3 } }] });
  const { ctx, clock, network, connect, publish, get, read } = await piece(stats);
  const path = publish('linkedin', { permalink: 'https://www.linkedin.com/feed/update/urn:li:share:9/' });
  const last = { metrics: { likes: 0, comments: null, reach: 70, saved: null, shares: 3, views: 120 }, readAt: Date.parse(NOW) };
  assert.deepEqual(await read(path), { ...last, trouble: null });
  clock.advance(16 * MINUTE);
  network.answer = () => new Response(null, { status: 503 });
  assert.deepEqual(await read(path), { ...last, trouble: 'red' });
  network.answer = () => new Response(null, { status: 404 });
  assert.deepEqual(await read(path), { ...last, trouble: 'retirada' });
  network.answer = () => Response.json({ elements: [] });
  assert.deepEqual(await read(path), { ...last, trouble: null }, 'una respuesta sin cifras no borra las que había');

  const asked = network.asked.length;
  connect('squai', 'linkedin', 'urn:li:organization:50');
  assert.deepEqual(await read(path), { ...last, trouble: 'cuenta' }, 'el perfil tiene ahora otra página');
  connect('squai', 'linkedin', 'urn:li:organization:42', Date.parse(NOW));
  assert.deepEqual(await read(path), { ...last, trouble: 'cuenta' }, 'su permiso venció');
  assert.equal(network.asked.length, asked);

  const { id } = ctx.store.createItem({ title: 'Sin salir', format: 'post' }, [{ profile_id: 'squai', network: 'linkedin' }]);
  assert.equal((await get(`/api/items/${id}/publications/squai/linkedin/results`)).status, 404);
});

test('usa lo que acaba de leer Analítica sin volver a preguntar', async () => {
  const link = 'https://www.instagram.com/p/hoy/';
  const { ctx, network, publish, read } = await piece((url) =>
    url.pathname.endsWith('/insights') ? counted({ reach: 33 })
      : url.pathname.endsWith('/media') ? Response.json({ data: [{ id: 'm9', permalink: link, like_count: 2, comments_count: 1, timestamp: '2026-12-30T12:00:00+0000' }] })
        : Response.json({ username: 'heysquai', followers_count: 10 }));
  const path = publish('instagram', { permalink: link, external_id: 'm9' });
  const headers = { cookie: await login(createApp(ctx)) };
  await createApp(ctx).request('/api/insights?profile=squai&network=instagram', { headers });
  const asked = network.asked.length;
  assert.equal((await read(path)).metrics?.reach, 33);
  assert.equal(network.asked.length, asked);
});

test('una respuesta a medias no tapa las cifras: se vuelve a preguntar o se dice que la red falló', async () => {
  const link = 'https://www.instagram.com/p/media/';
  let insights = () => counted({ reach: 640, saved: 3 });
  const { ctx, clock, publish, read } = await piece((url) =>
    url.pathname.endsWith('/insights') ? insights()
      : url.pathname.endsWith('/media') ? Response.json({ data: [{ id: 'm4', permalink: link, like_count: 2, comments_count: 1, timestamp: '2026-12-30T12:00:00+0000' }] })
        : Response.json({ like_count: 2, comments_count: 1 }));
  const path = publish('instagram', { permalink: link, external_id: 'm4' });
  assert.equal((await read(path)).metrics?.reach, 640);
  clock.advance(16 * MINUTE);
  // Límite de consultas de Meta: ni falta un permiso ni se borró.
  insights = () => meta(4, 'Application request limit reached');
  const app = createApp(ctx);
  await app.request('/api/insights?profile=squai&network=instagram', { headers: { cookie: await login(app) } });
  const now = await read(path);
  assert.deepEqual([now.metrics?.reach, now.readAt, now.trouble], [640, Date.parse(NOW), 'red']);
  insights = () => meta(10, 'Application does not have permission for this action');
  assert.deepEqual((await read(path)).metrics, { likes: 2, comments: 1, reach: null, saved: null, shares: null, views: null }, 'sin el permiso quedan los conteos');
  const story = publish('instagram', { permalink: 'https://www.instagram.com/stories/squai/2/', external_id: 's2' }, { format: 'story' });
  insights = () => meta(4);
  assert.equal((await read(story)).trouble, 'red');
});

test('lo que no se sabe cuál es no se da por retirado, y una vieja sin identificador se busca hasta el final', async () => {
  const { ctx, network, publish, get, read } = await piece((url) =>
    url.pathname.endsWith('/insights') ? counted({ reach: 5 })
      : url.pathname.endsWith('/media') ? Response.json(url.searchParams.get('after') ? { data: [{ id: 'm200', permalink: 'https://www.instagram.com/p/antigua/' }] } : { data: [], paging: { cursors: { after: 'x' }, next: 'https://graph.test/mas' } })
        : Response.json({ like_count: 1 }));
  const { id } = ctx.store.createItem({ title: 'Dicha a mano', format: 'post' }, [{ profile_id: 'squai', network: 'instagram' }]);
  ctx.store.updatePublication(id, 'squai', 'instagram', { status: 'publicada' });
  assert.deepEqual((await get(`/api/items/${id}/publications/squai/instagram/results`)).body, { metrics: null, readAt: null, trouble: null });
  assert.equal(network.asked.length, 0);
  assert.equal((await read(publish('instagram', { permalink: 'https://www.instagram.com/p/antigua/' }))).metrics?.reach, 5);
});

test('de un perfil personal de LinkedIn se ven las cifras que sí llegaron', async () => {
  const count: Record<string, number | undefined> = { MEMBERS_REACHED: 60, IMPRESSION: 90, REACTION: 4, COMMENT: 0 };
  const { network, publish, read } = await piece((url) => Response.json({ elements: [{ count: count[url.searchParams.get('queryType') ?? ''] }] }));
  const link = (id: number) => ({ permalink: `https://www.linkedin.com/feed/update/urn:li:share:${id}/` });
  assert.deepEqual((await read(publish('linkedin', link(8), { profile: 'ana' }))).metrics, { likes: 4, comments: 0, reach: 60, saved: null, shares: null, views: 90 });
  delete count.MEMBERS_REACHED;
  network.asked.length = 0;
  assert.equal((await read(publish('linkedin', link(9), { profile: 'ana' }))).metrics, null);
  assert.equal(network.asked.length, 1, 'recién salida no gasta las cinco consultas');
});
