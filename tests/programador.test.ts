import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, proposal, reach, reelProposal, setup, standardVideo } from './support.ts';

const ANA = { accountId: '2', username: 'ana.funda', avatar: '', token: 'tok-ana', expiresAt: null };
const DAY = 86400000;

async function scheduledVideo() {
  const env = setup(async () => structuredClone(reelProposal));
  const { ctx, instagram, clock } = env;
  instagram.connected = true;
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.store.saveChannel('ana', 'linkedin', ANA);
  const item = await reach(ctx, 'aprobada', { title: 'Video', format: 'motion' });
  ctx.store.addPublication(item.id, 'ana', 'linkedin', { copy: 'Video de Ana', first_comment: '' });
  clock.advance(DAY + 60000);
  return { ...env, item };
}

test('un video fuera de la salida estándar queda en error antes de llegar a Instagram y LinkedIn', async () => {
  const { ctx, instagram, linkedin, item } = await scheduledVideo();
  ctx.media.inspectVideo = async () => ({ ...standardVideo, width: 720 });
  await lifecycle.publishDue(ctx);
  assert.deepEqual([instagram.published, linkedin.published], [[], []]);
  assert.equal(ctx.store.getItem(item.id)?.status, 'error');
  assert.match(ctx.store.getItem(item.id)?.error ?? '', /1080×1920/);
  for (const publication of ctx.store.listPublications(item.id)) {
    assert.equal(publication.status, 'error');
    assert.match(publication.error ?? '', /1080×1920/);
  }
});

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

test('salida estándar también para versiones anteriores con un MOV aprobado', async () => {
  const { ctx, instagram, linkedin, item } = await scheduledVideo();
  ctx.store.updateItem(item.id, { assets: [`${item.id}/anterior.mov`] });
  await lifecycle.publishDue(ctx);
  assert.deepEqual([instagram.published, linkedin.published], [[], []]);
  assert.match(ctx.store.getItem(item.id)?.error ?? '', /MP4/);
});

test('salida estándar comprobada sobre el archivo de la versión en cada reintento hasta que cumple', async () => {
  const { ctx, instagram, linkedin, item, compositions } = await scheduledVideo();
  const invalid: [Partial<typeof standardVideo>, RegExp][] = [
    [{ codec: 'hevc' }, /H\.264/],
    [{ profile: 'Main' }, /High/],
    [{ pixelFormat: 'yuv444p' }, /yuv420p/],
    [{ fps: 60 }, /30 fps/], // Animado, sin material.
    [{ bitrate: 25_000_001 }, /25 Mbps/],
    [{ audioCodec: 'mp3' }, /AAC/],
    [{ sampleRate: 44100 }, /48 kHz/],
    [{ audioBitrate: 192000 }, /128 kbps/],
    [{ faststart: false }, /faststart/],
    [{ bytes: 300_000_001 }, /300 MB/],
  ];
  const retry = () => {
    for (const channel of ctx.store.listPublications(item.id)) {
      lifecycle.retryPublication(ctx, item.id, channel.profile_id, channel.network);
    }
  };
  for (const [fields, reason] of invalid) {
    ctx.media.inspectVideo = async () => ({ ...standardVideo, ...fields });
    await lifecycle.publishDue(ctx);
    assert.match(ctx.store.getItem(item.id)?.error ?? '', reason);
    retry();
  }
  ctx.media.inspectVideo = async (path) => {
    assert.equal(path, compositions[0].path);
    return standardVideo;
  };
  await lifecycle.publishDue(ctx);
  assert.equal(ctx.store.getItem(item.id)?.status, 'publicada');
  for (const network of [instagram, linkedin]) {
    assert.deepEqual(network.published.map((request) => request.files), [[compositions[0].path]]);
  }
});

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
