/** Lo que Analítica recibe de cada canal: lo publicado en 30 días, sin ceros donde la red no dio la cifra, y qué pasa si falla. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as channels from '../src/server/channels.ts';
import type { AccountResults, MediaInsight } from '../src/server/domain.ts';
import { ChannelDisconnected } from '../src/server/networks.ts';
import { insights, login, proposal, setup } from './support.ts';

const NOW = '2026-12-31T15:00:00Z';
const post = (id: string, timestamp: string, more: Partial<MediaInsight> = {}): MediaInsight => ({
  id, caption: '', type: 'IMAGE', permalink: `https://ig.test/p/${id}`, thumbnail: `https://cdn.test/${id}.jpg`, timestamp,
  likes: 0, comments: 0, reach: null, saved: null, shares: null, views: null, ...more,
});

async function analytics() {
  const made = setup(async () => proposal);
  made.clock.set(NOW);
  made.instagram.connected = true;
  const app = createApp(made.ctx);
  const headers = { cookie: await login(app) };
  const get = async (path: string) => {
    const response = await app.request(`/api${path}`, { headers });
    return { status: response.status, body: (await response.json()) as any };
  };
  const read = async (refresh = false) => (await get(`/insights?profile=squai${refresh ? '&refresh=1' : ''}`)).body as AccountResults;
  return { ...made, get, read };
}

test('una publicación trae su pieza y solo las cifras que la red dio', async () => {
  const { ctx, instagram, read } = await analytics();
  const item = ctx.store.createItem({ title: 'Cuatro preguntas', format: 'carrusel' });
  ctx.store.updatePublication(item.id, 'squai', 'instagram', { permalink: 'https://ig.test/p/nuestra', status: 'publicada' });
  instagram.stats = { ...insights, fetchedAt: Date.parse(NOW), media: [
    post('nuestra', '2026-12-20T12:00:00+0000', { likes: 9, comments: 0, reach: 120, saved: 0, views: 300, unreported: ['likes'] }),
    post('ajena', '2026-12-02T12:00:00+0000', { caption: 'Desde el teléfono\n\nCon más texto', likes: 3, comments: 1 }),
    post('vieja', '2026-11-20T12:00:00+0000', { likes: 80 }),
  ] };
  assert.deepEqual(await read(), {
    readAt: Date.parse(NOW),
    followers: 1200,
    posts: [
      {
        id: 'nuestra', item: item.id, format: 'carrusel', title: 'Cuatro preguntas', cover: null, thumbnail: 'https://cdn.test/nuestra.jpg', permalink: 'https://ig.test/p/nuestra',
        // La red no dijo los me gusta ni los compartidos; los comentarios y los guardados sí son cero.
        metrics: { likes: null, comments: 0, reach: 120, saved: 0, shares: null, views: 300 },
      },
      {
        id: 'ajena', item: null, format: null, title: 'Desde el teléfono', cover: null, thumbnail: 'https://cdn.test/ajena.jpg', permalink: 'https://ig.test/p/ajena',
        metrics: { likes: 3, comments: 1, reach: null, saved: null, shares: null, views: null },
      },
    ],
    stale: null,
    warning: '',
    unanswered: false,
  });
});

test('si la red no contesta queda la lectura anterior, con su fecha y el motivo', async () => {
  const { ctx, clock, instagram, get, read } = await analytics();
  instagram.stats = { ...insights, fetchedAt: Date.parse(NOW), media: [post('una', '2026-12-30T12:00:00+0000', { reach: 40 })] };
  await read();
  clock.advance(60 * 60 * 1000);
  instagram.insights = async () => {
    throw new Error('Graph caído');
  };
  const silent = await read(true);
  assert.deepEqual([silent.stale, silent.readAt, silent.posts[0].metrics.reach], ['red', Date.parse(NOW), 40]);
  assert.ok(ctx.store.listLogs({ level: 'warn' }).some(({ message }) => message.includes('Graph caído')), 'queda en el registro');

  // Sin la conexión: rechazada por la red o vencida.
  instagram.insights = async () => {
    throw new ChannelDisconnected('Instagram: token revocado');
  };
  assert.equal((await read(true)).stale, 'cuenta');
  ctx.store.saveChannel('squai', 'instagram', { accountId: '1', username: 'heysquai', avatar: '', token: 'tok', expiresAt: Date.parse(NOW) });
  assert.equal((await read()).stale, 'cuenta');
  const account = [{ profile_id: 'squai', network: 'instagram' }];
  assert.deepEqual((await get('/insights/channels')).body, account, 'una cuenta vencida sigue en Analítica');
  // La red rechazó el acceso al publicar: la app lo borra, pero la persona no desconectó nada.
  ctx.store.disconnectChannel('squai', 'instagram');
  assert.deepEqual((await get('/insights/channels')).body, account);
  assert.equal((await read()).stale, 'cuenta');
  channels.disconnect(ctx, 'squai', 'instagram');
  assert.deepEqual((await get('/insights/channels')).body, [], 'la que se desconectó a propósito ya no se mira');
});

test('sin una lectura anterior el fallo se distingue de una cuenta por reconectar', async () => {
  const { instagram, get } = await analytics();
  instagram.insights = async () => {
    throw new Error('Graph caído');
  };
  assert.equal((await get('/insights?profile=squai')).status, 500);
  instagram.insights = async () => {
    throw new ChannelDisconnected('Instagram: token revocado');
  };
  assert.equal((await get('/insights?profile=squai')).status, 409);
});
