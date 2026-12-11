import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, proposal, reach, setup } from './support.ts';

const ANA = { accountId: '2', username: 'ana.funda', avatar: '', token: 'tok-ana', expiresAt: null };
const DAY = 86400000;

/** Una pieza aprobada de squai que también sale en el Instagram de Ana, con su propio copy. */
async function twoChannels() {
  const env = setup(async () => structuredClone(proposal));
  env.instagram.connected = true;
  env.ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  env.ctx.store.saveChannel('ana', 'instagram', ANA);
  const item = await reach(env.ctx, 'aprobada');
  env.ctx.store.addPublication(item.id, 'ana', 'instagram', { copy: 'Copy de Ana', first_comment: 'Comenta ANA' });
  return { ...env, item };
}

function states(ctx: ReturnType<typeof setup>['ctx'], id: string) {
  return ctx.store.listPublications(id).map(({ profile_id, status }) => [profile_id, status]);
}

test('programador: con dos canales publica en cada uno con su copy y la pieza queda publicada', async () => {
  const { ctx, clock, instagram, item } = await twoChannels();
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(
    instagram.published.map((sent, index) => [instagram.channels[index].profile_id, sent.caption, sent.firstComment]),
    [
      ['squai', proposal.copies[0].copy, ''],
      ['ana', 'Copy de Ana', 'Comenta ANA'],
    ],
  );
  assert.deepEqual(states(ctx, item.id), [
    ['squai', 'publicada'],
    ['ana', 'publicada'],
  ]);
  assert.ok(ctx.store.listPublications(item.id).every((publication) => publication.permalink && publication.attempts === 1));
  assert.equal(ctx.store.getItem(item.id)?.status, 'publicada');
});

test('programador: si un canal falla el otro queda publicado y la pieza pasa a error', async () => {
  const { ctx, clock, instagram, item } = await twoChannels();
  instagram.failures.ana = 'Instagram: token vencido';
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(instagram.channels.map((channel) => channel.profile_id), ['squai']);
  assert.deepEqual(states(ctx, item.id), [
    ['squai', 'publicada'],
    ['ana', 'error'],
  ]);
  assert.equal(ctx.store.listPublications(item.id)[1].error, 'Instagram: token vencido');
  const failed = ctx.store.getItem(item.id) as Item;
  assert.equal(failed.status, 'error');
  assert.match(failed.error ?? '', /token vencido/);
});

test('programador: reintentar la publicación fallida no vuelve a publicar en el canal que ya salió', async () => {
  const { ctx, clock, instagram, item } = await twoChannels();
  instagram.failures.ana = 'Instagram: token vencido';
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  delete instagram.failures.ana;

  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const published = await app.request(`/api/items/${item.id}/publications/squai/instagram/retry`, { method: 'POST', headers });
  assert.equal(published.status, 409);
  const retried = await app.request(`/api/items/${item.id}/publications/ana/instagram/retry`, { method: 'POST', headers });
  assert.equal(retried.status, 200);
  assert.equal(((await retried.json()) as Item).status, 'aprobada');

  await lifecycle.publishDue(ctx);
  assert.deepEqual(instagram.channels.map((channel) => channel.profile_id), ['squai', 'ana']);
  assert.deepEqual(states(ctx, item.id), [
    ['squai', 'publicada'],
    ['ana', 'publicada'],
  ]);
  assert.equal(ctx.store.listPublications(item.id)[1].attempts, 2);
  const detail = (await (await app.request(`/api/items/${item.id}`, { headers })).json()) as Item & { publications: unknown[] };
  assert.equal(detail.status, 'publicada');
  assert.equal(detail.publications.length, 2);
});

test('programador: la publicación con más de 24 horas de atraso pasa a error sin tocar las demás', async () => {
  const { ctx, clock, instagram, item } = await twoChannels();
  ctx.store.disconnectChannel('ana', 'instagram');
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(states(ctx, item.id), [
    ['squai', 'publicada'],
    ['ana', 'esperando-reconexion'],
  ]);
  assert.equal(ctx.store.getItem(item.id)?.status, 'aprobada');

  clock.advance(2 * DAY);
  ctx.store.saveChannel('ana', 'instagram', ANA);
  await lifecycle.publishDue(ctx);
  assert.deepEqual(instagram.channels.map((channel) => channel.profile_id), ['squai']);
  assert.deepEqual(states(ctx, item.id), [
    ['squai', 'publicada'],
    ['ana', 'error'],
  ]);
  assert.match(ctx.store.listPublications(item.id)[1].error ?? '', /venció/);
  assert.equal(ctx.store.getItem(item.id)?.status, 'error');
});
