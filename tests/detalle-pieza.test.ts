import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { ItemView, Publication } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, proposal, reach, setup, seeing } from './support.ts';

const account = (username: string) => ({ accountId: username, username, avatar: '', token: `tok-${username}`, expiresAt: null });
const DAY = 86400000;

/** Una pieza de squai con su Instagram conectado; Ana (persona) y Otra (empresa) tienen Instagram conectado. */
async function detail(status: 'idea' | 'aprobada' = 'idea') {
  const env = setup(async () => structuredClone(proposal));
  env.instagram.connected = true;
  env.ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  env.ctx.store.saveChannel('ana', 'instagram', account('ana.funda'));
  env.ctx.store.createProfile({ id: 'otra', name: 'Otra', type: 'empresa' });
  env.ctx.store.saveChannel('otra', 'instagram', account('otra.co'));
  const item = status === 'idea' ? env.ctx.store.createItem({ title: 'Pieza' }) : await reach(env.ctx, 'aprobada');
  const app = createApp(env.ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const call = (method: string, path: string, body?: unknown) =>
    app.request(`/api/items/${item.id}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const publications = async () => ((await (await call('GET', '')).json()) as ItemView & { publications: Publication[] }).publications;
  return { ...env, item, call, publications };
}

const channels = (list: Publication[]) => list.map((publication) => `${publication.profile_id}/${publication.network}`);

test('detalle: activar un canal crea su publicación vacía', async () => {
  const { call, publications } = await detail();
  const res = await call('PUT', '/publications/ana/instagram');
  assert.equal(res.status, 200);
  const list = await publications();
  assert.deepEqual(channels(list), ['squai/instagram', 'ana/instagram']);
  assert.equal(list[1].copy, '');
  assert.equal(list[1].first_comment, '');
  assert.equal(list[1].status, 'programada');
});

test('detalle: desactivar un canal quita su publicación', async () => {
  const { call, publications } = await detail();
  await call('PUT', '/publications/ana/instagram');
  const res = await call('DELETE', '/publications/ana/instagram');
  assert.equal(res.status, 200);
  assert.deepEqual(channels(await publications()), ['squai/instagram']);
});

test('detalle: la pieza no se queda sin canales', async () => {
  const { call, publications } = await detail();
  const res = await call('DELETE', '/publications/squai/instagram');
  assert.equal(res.status, 409);
  assert.deepEqual(channels(await publications()), ['squai/instagram']);
});

test('detalle: no se desactiva un canal donde la pieza ya salió', async () => {
  const { ctx, clock, instagram, item, call, publications } = await detail('aprobada');
  ctx.store.addPublication(item.id, 'ana', 'instagram', { copy: 'Copy de Ana' });
  instagram.failures.ana = 'Instagram: token vencido';
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);

  assert.equal((await call('DELETE', '/publications/squai/instagram')).status, 409);
  assert.equal((await call('DELETE', '/publications/ana/instagram')).status, 200);
  assert.deepEqual(channels(await publications()), ['squai/instagram']);
});

test('detalle: no se activa un canal desconectado, inexistente o de otra empresa', async () => {
  const { ctx, call, publications } = await detail();
  ctx.store.disconnectChannel('ana', 'instagram');
  assert.equal((await call('PUT', '/publications/ana/instagram')).status, 409);
  assert.equal((await call('PUT', '/publications/otra/instagram')).status, 409);
  assert.equal((await call('PUT', '/publications/nadie/instagram')).status, 404);
  assert.equal((await call('PUT', '/publications/squai/youtube')).status, 404);
  assert.deepEqual(channels(await publications()), ['squai/instagram']);
});

test('detalle: una pieza de empresa se amplifica en los canales de sus personas, incluso si es story', async () => {
  const env = await detail();
  env.ctx.store.updateItem(env.item.id, { format: 'story' });
  assert.equal((await env.call('PUT', '/publications/ana/instagram')).status, 200);
  assert.deepEqual(channels(await env.publications()), ['squai/instagram', 'ana/instagram']);
});

test('detalle: el detalle ofrece los canales que se pueden activar', async () => {
  const { ctx, call } = await detail();
  ctx.store.disconnectChannel('ana', 'instagram');
  const body = (await (await call('GET', '')).json()) as { channels: { profile_id: string; network: string; connected: boolean }[] };
  assert.deepEqual(
    body.channels.map(({ profile_id, network, connected }) => [profile_id, network, connected]),
    [
      ['squai', 'instagram', true],
      ['ana', 'instagram', false],
    ],
  );
});

test('detalle: editar copy y primer comentario por canal se guarda en su publicación', async () => {
  const { ctx, item, call, publications } = await detail();
  await call('PUT', '/publications/ana/instagram');
  const res = await call('PATCH', '/publications/ana/instagram', seeing(ctx, item.id, 'ana/instagram', { copy: 'Hola desde Ana', first_comment: 'Comenta ANA' }));
  assert.equal(res.status, 200);
  await call('PATCH', '/publications/squai/instagram', seeing(ctx, item.id, 'squai/instagram', { copy: 'Copy de squai' }));
  const list = await publications();
  assert.deepEqual(
    list.map((publication) => [publication.copy, publication.first_comment]),
    [
      ['Copy de squai', ''],
      ['Hola desde Ana', 'Comenta ANA'],
    ],
  );
});

test('detalle: los canales y su copy no cambian con la pieza bloqueada', async () => {
  const { ctx, item, call } = await detail();
  ctx.store.setStatus(item.id, 'produciendo', null);
  assert.equal((await call('PUT', '/publications/ana/instagram')).status, 409);
  assert.equal((await call('PATCH', '/publications/squai/instagram', seeing(ctx, item.id, 'squai/instagram', { copy: 'x' }))).status, 409);
});

test('detalle: editar un canal donde la pieza no sale responde 404', async () => {
  const { ctx, item, call } = await detail();
  assert.equal((await call('PATCH', '/publications/ana/instagram', seeing(ctx, item.id, 'ana/instagram', { copy: 'x' }))).status, 404);
  assert.equal((await call('DELETE', '/publications/ana/instagram')).status, 404);
});
