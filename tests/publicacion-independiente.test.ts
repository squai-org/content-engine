import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Item, ItemView, Publication } from '../src/server/domain.ts';
import { mediaFolder } from '../src/server/media.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, reach, reelProposal, setup, seeing } from './support.ts';

const ANA = { accountId: '2', username: 'ana.funda', avatar: '', token: 'tok-ana', expiresAt: null };
const DAY = 86400000;

/**
 * Un motion aprobado de squai que sale en su Instagram, en el LinkedIn de Ana y en el Instagram de Ana
 * (amplificaciones). La fecha ya llegó.
 */
async function approvedVideo() {
  const env = setup(async () => structuredClone(reelProposal));
  const { ctx, instagram, clock } = env;
  instagram.connected = true;
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.store.saveChannel('ana', 'linkedin', ANA);
  ctx.store.saveChannel('ana', 'instagram', ANA);
  const { id } = await reach(ctx, 'revision', { title: 'Video', format: 'motion' });
  for (const network of ['linkedin', 'instagram'] as const) {
    lifecycle.activateChannel(ctx, id, 'ana', network);
    ctx.store.updatePublication(id, 'ana', network, { copy: 'Copy de Ana.' });
  }
  const item = lifecycle.edit(ctx, id, { status: 'aprobada', scheduled_at: new Date(ctx.now().getTime() + DAY).toISOString() });
  clock.advance(DAY + 60000);
  return { ...env, item };
}

/** Sin plantilla, plan, voz, grabación ni herramientas de video: solo queda el MP4 aprobado. */
function onlyTheMp4(env: Awaited<ReturnType<typeof approvedVideo>>): string {
  const { ctx, item } = env;
  const media = mediaFolder(ctx.config);
  const asset = `${item.id}/antiguo.mp4`;
  rmSync(media.path(item.id), { recursive: true, force: true });
  mkdirSync(dirname(media.path(asset)), { recursive: true });
  writeFileSync(media.path(asset), 'mp4 aprobado');
  ctx.store.updateItem(item.id, { assets: [asset], insumos: null, music_id: null, footage: '' });
  // Una pieza de antes: sus publicaciones no guardaban la salida.
  for (const publication of ctx.store.listPublications(item.id)) {
    ctx.store.updatePublication(item.id, publication.profile_id, publication.network, { assets: null });
  }
  const missing = async () => {
    throw new Error('No hay fuente ni herramientas de video.');
  };
  ctx.media.frameRate = missing;
  ctx.media.normalize = missing;
  ctx.media.frames = missing;
  ctx.media.inspectVideo = missing;
  return media.path(asset);
}

async function api(ctx: Parameters<typeof createApp>[0]) {
  const app = createApp(ctx);
  const cookie = await login(app);
  return async (path: string, method = 'GET', body?: unknown) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
}

const byChannel = (publications: Publication[]) =>
  Object.fromEntries(publications.map((p) => [`${p.profile_id}/${p.network}`, [p.status, p.error]]));

test('un MP4 antiguo sin fuente se publica tal cual; el rechazo de una red queda en su destino y el reintento no duplica', async () => {
  const env = await approvedVideo();
  const { ctx, instagram, linkedin, item, folderRenders, rendered } = env;
  const file = onlyTheMp4(env);
  const produced = [folderRenders.length, rendered.length];
  linkedin.failures.ana = 'LinkedIn: el video dura más de lo que admite la red.';

  await lifecycle.publishDue(ctx);

  // Instagram recibe el archivo aprobado en los dos perfiles; LinkedIn lo rechaza al llamar a su API.
  assert.deepEqual(instagram.published.map((request) => request.files), [[file], [file]]);
  assert.equal(linkedin.published.length, 0);
  const call = await api(ctx);
  const view = (await call(`/items/${item.id}`)).body as ItemView;
  assert.deepEqual(byChannel(view.publications ?? []), {
    'squai/instagram': ['publicada', null],
    'ana/linkedin': ['error', 'LinkedIn: el video dura más de lo que admite la red.'],
    'ana/instagram': ['publicada', null],
  });
  assert.equal(view.status, 'error');
  assert.match(view.error ?? '', /Ana en LinkedIn: LinkedIn: el video dura más/);

  // Solo se reintenta lo pendiente: lo publicado no admite reintento.
  assert.equal((await call(`/items/${item.id}/publications/squai/instagram/retry`, 'POST')).status, 409);
  assert.equal((await call(`/items/${item.id}/publications/ana/linkedin/retry`, 'POST')).status, 200);
  delete linkedin.failures.ana;
  await lifecycle.publishDue(ctx);

  assert.equal(instagram.published.length, 2, 'los destinos publicados no se repiten');
  assert.deepEqual(linkedin.published.map((request) => request.files), [[file]]);
  assert.equal(ctx.store.getItem(item.id)?.status, 'publicada');
  assert.deepEqual([folderRenders.length, rendered.length], produced, 'no se vuelve a renderizar');
});

test('crear, renderizar y aprobar no exige las restricciones de las redes: cualquier MP4 o MOV llega a la API del destino', async () => {
  const env = await approvedVideo();
  const { ctx, instagram, linkedin, item } = env;
  ctx.media.inspectVideo = async () => {
    throw new Error('El video debe medir 1080×1920.');
  };
  const asset = `${item.id}/anterior.mov`;
  writeFileSync(mediaFolder(ctx.config).path(asset), 'mov');
  ctx.store.updateItem(item.id, { assets: [asset] });
  lifecycle.edit(ctx, item.id, { status: 'revision' });
  lifecycle.edit(ctx, item.id, { status: 'aprobada', scheduled_at: ctx.now().toISOString() });
  instagram.failures.squai = 'Instagram: formato de video no admitido (MOV).';

  await lifecycle.publishDue(ctx);

  const sent = mediaFolder(ctx.config).path(asset);
  assert.deepEqual(instagram.published.map((request) => request.files), [[sent]]);
  assert.deepEqual(linkedin.published.map((request) => request.files), [[sent]]);
  assert.deepEqual(byChannel(ctx.store.listPublications(item.id)), {
    'squai/instagram': ['error', 'Instagram: formato de video no admitido (MOV).'],
    'ana/linkedin': ['publicada', null],
    'ana/instagram': ['publicada', null],
  });
});

test('cambiar solo el copy conserva el archivo aprobado de cada destino', async () => {
  const { ctx, instagram, linkedin, item } = await approvedVideo();
  const approved = item.assets;
  assert.ok(approved.length);
  const call = await api(ctx);
  const edited = await call(`/items/${item.id}/publications/ana/linkedin`, 'PATCH', seeing(ctx, item.id, 'ana/linkedin', { copy: 'Copy nuevo de Ana' }));
  assert.equal(edited.status, 200);
  assert.deepEqual((edited.body as ItemView).publications?.map((publication) => publication.assets), [approved, approved, approved]);
  // El texto nuevo no sale hasta que la persona lo confirma: aprobarlo no cambia el archivo.
  lifecycle.edit(ctx, item.id, { status: 'revision' });
  lifecycle.edit(ctx, item.id, { status: 'aprobada', scheduled_at: ctx.now().toISOString() });

  await lifecycle.publishDue(ctx);

  const files = approved.map(mediaFolder(ctx.config).path);
  assert.deepEqual(linkedin.published.map(({ caption, files }) => [caption, files]), [['Copy nuevo de Ana', files]]);
  assert.deepEqual(instagram.published.map((request) => request.files), [files, files]);
});

test('cada publicación conserva su salida aprobada en la reconexión aunque la pieza cambie de archivo', async () => {
  const env = await approvedVideo();
  const { ctx, instagram, linkedin, item } = env;
  const file = onlyTheMp4(env);
  linkedin.revoked.push('ana');

  await lifecycle.publishDue(ctx);
  assert.deepEqual(byChannel(ctx.store.listPublications(item.id))['ana/linkedin'], ['esperando-reconexion', null]);
  assert.equal(ctx.store.getItem(item.id)?.status, 'aprobada');

  // Mientras espera, la pieza apunta a otro archivo: la publicación pendiente sigue con el que se aprobó.
  ctx.store.updateItem(item.id, { assets: [`${item.id}/v3.mp4`] });
  linkedin.revoked.length = 0;
  ctx.store.saveChannel('ana', 'linkedin', ANA);
  await lifecycle.publishDue(ctx);

  assert.deepEqual(linkedin.published.map((request) => request.files), [[file]]);
  assert.equal(instagram.published.length, 2, 'la reconexión no repite los destinos publicados');
  assert.equal(ctx.store.getItem(item.id)?.status, 'publicada');
});

test('una versión nueva conserva el MP4 que ya salió en otros destinos', async () => {
  const env = await approvedVideo();
  const { ctx, instagram, linkedin, item } = env;
  const file = onlyTheMp4(env);
  linkedin.failures.ana = 'LinkedIn: tasa de bits demasiado alta.';
  await lifecycle.publishDue(ctx);
  assert.equal(instagram.published.length, 2);

  // La persona corrige el video: la versión siguiente reemplaza los medios de la pieza.
  lifecycle.edit(ctx, item.id, { status: 'revision' });
  const current = ctx.store.getItem(item.id) as Item;
  await lifecycle.recordVersion(ctx, current, {
    copies: [],
    spec: current.spec as NonNullable<Item['spec']>,
    render: async (files) => {
      const asset = files.video;
      writeFileSync(files.path(asset), "mp4 corregido");
      return [asset];
    },
  });
  assert.ok(existsSync(file), 'el archivo publicado en Instagram sigue');

  delete linkedin.failures.ana;
  lifecycle.edit(ctx, item.id, { status: 'aprobada', scheduled_at: ctx.now().toISOString() });
  await lifecycle.publishDue(ctx);
  const corrected = mediaFolder(ctx.config).path((ctx.store.getItem(item.id) as Item).assets[0]);
  assert.notEqual(corrected, file);
  assert.deepEqual(linkedin.published.map((request) => request.files), [[corrected]]);
  assert.equal(instagram.published.length, 2);
});
