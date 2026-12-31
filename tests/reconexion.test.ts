import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { ChannelInfo, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, proposal, reach, setup } from './support.ts';

const ANA = { accountId: '2', username: 'ana.funda', avatar: 'https://cdn.test/ana.jpg', token: 'tok-ana', expiresAt: null };
const DAY = 86400000;

/** Una pieza aprobada de squai que también sale en el Instagram de Ana. */
async function twoChannels() {
  const env = setup(async () => structuredClone(proposal));
  env.instagram.connected = true;
  env.ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  env.ctx.store.saveChannel('ana', 'instagram', ANA);
  const item = await reach(env.ctx, 'aprobada');
  env.ctx.store.addPublication(item.id, 'ana', 'instagram', { copy: 'Copy de Ana' });
  return { ...env, item };
}

function states(ctx: ReturnType<typeof setup>['ctx'], id: string) {
  return ctx.store.listPublications(id).map(({ profile_id, status }) => [profile_id, status]);
}

test('reconexión: el canal desconectado queda esperando reconexión y el otro canal publica', async () => {
  const { ctx, clock, instagram, item } = await twoChannels();
  ctx.store.disconnectChannel('ana', 'instagram');
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(instagram.channels.map((channel) => channel.profile_id), ['squai']);
  assert.deepEqual(states(ctx, item.id), [
    ['squai', 'publicada'],
    ['ana', 'esperando-reconexion'],
  ]);
  assert.equal(ctx.store.getItem(item.id)?.status, 'aprobada');
});

test('reconexión: al reconectar el canal lo pendiente se publica y la pieza queda publicada', async () => {
  const { ctx, clock, instagram, item } = await twoChannels();
  ctx.store.disconnectChannel('ana', 'instagram');
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);

  clock.advance(3 * 3600000);
  ctx.store.saveChannel('ana', 'instagram', ANA);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(
    instagram.published.map((sent, index) => [instagram.channels[index].profile_id, sent.caption]),
    [
      ['squai', proposal.copies[0].copy],
      ['ana', 'Copy de Ana'],
    ],
  );
  assert.deepEqual(states(ctx, item.id), [
    ['squai', 'publicada'],
    ['ana', 'publicada'],
  ]);
  assert.equal(ctx.store.getItem(item.id)?.status, 'publicada');
});

test('reconexión: con todos sus canales desconectados la pieza espera y sale al reconectar', async () => {
  const { ctx, clock, instagram, item } = await twoChannels();
  instagram.connected = false;
  ctx.store.disconnectChannel('ana', 'instagram');
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(states(ctx, item.id), [
    ['squai', 'esperando-reconexion'],
    ['ana', 'esperando-reconexion'],
  ]);
  assert.equal(ctx.store.getItem(item.id)?.status, 'aprobada');

  instagram.connected = true;
  await lifecycle.publishDue(ctx);
  assert.deepEqual(states(ctx, item.id), [
    ['squai', 'publicada'],
    ['ana', 'esperando-reconexion'],
  ]);
});

test('reconexión: un token revocado al publicar deja el canal por reconectar y la publicación esperando', async () => {
  const { ctx, clock, instagram, item } = await twoChannels();
  instagram.revoked.push('ana');
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(states(ctx, item.id), [
    ['squai', 'publicada'],
    ['ana', 'esperando-reconexion'],
  ]);
  assert.equal(ctx.store.getItem(item.id)?.status, 'aprobada');
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const infos = (await (await app.request('/api/profiles/ana/channels', { headers })).json()) as ChannelInfo[];
  assert.deepEqual(
    infos.map(({ network, connected, waiting }) => ({ network, connected, waiting })),
    [
      { network: 'instagram', connected: false, waiting: 1 },
      { network: 'linkedin', connected: false, waiting: 0 },
    ],
  );
});

test('parrilla: cada pieza trae su perfil dueño y sus canales activos, y se filtra por perfil o canal', async () => {
  const { ctx, item } = await twoChannels();
  const solo = await reach(ctx, 'aprobada', { title: 'Solo squai', format: 'carrusel' });
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const list = async (query = '') => (await (await app.request(`/api/items${query}`, { headers })).json()) as ItemView[];

  const shared = (await list()).find((entry) => entry.id === item.id) as ItemView;
  assert.equal(shared.owner, 'Squai');
  const ahead = { permalink: null, reason: null, recovery: null };
  assert.deepEqual(shared.active_channels, [
    { profile_id: 'squai', profile_name: 'Squai', network: 'instagram', username: 'heysquai', avatar: '', status: 'programada', ...ahead },
    { profile_id: 'ana', profile_name: 'Ana', network: 'instagram', username: 'ana.funda', avatar: ANA.avatar, status: 'programada', ...ahead },
  ]);
  const titles = async (query: string) => (await list(query)).map((entry) => entry.id);
  assert.deepEqual(await titles('?profile=ana'), [item.id]);
  assert.deepEqual(await titles('?profile=ana&network=instagram'), [item.id]);
  assert.deepEqual(await titles('?profile=squai'), [item.id, solo.id]);
  assert.deepEqual(await titles('?network=instagram'), [item.id, solo.id]);
});
