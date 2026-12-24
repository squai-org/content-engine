import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { purgeUploads } from '../src/server/video-uploads.ts';
import { activate, login, proposal, setup } from './support.ts';

const partBytes = 1024;
const clip = Buffer.concat([Buffer.from('\0\0\0\x18ftypisom0000'), Buffer.alloc(1400, 0x41), Buffer.alloc(800, 0x62)]);

async function scene() {
  const { ctx, clock } = setup(async () => proposal, {
    CLOUDFLARE_UPLOAD_MAX_BYTES: String(partBytes), SERVER_UPLOAD_MAX_BYTES: '1500', VIDEO_UPLOAD_MAX_BYTES: '4096',
  });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  const app = createApp(ctx);
  const cookie = await login(app);
  const request = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { cookie, ...init.headers } });
  const json = (path: string, method: string, body?: unknown) => request(path, {
    method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const put = (path: string, index: number, bytes: Buffer, hash = createHash('sha256').update(bytes).digest('hex')) =>
    request(`${path}/parts/${index}`, { method: 'PUT', headers: { 'X-Part-SHA256': hash }, body: bytes as BodyInit });
  return { ctx, clock, request, json, put };
}

test('recupera las partes confirmadas y entrega un solo adjunto íntegro al repetir la carga y el envío', async () => {
  const { request, json, put } = await scene();
  const base = '/api/profiles/squai/uploads';
  const id = randomUUID();
  const upload = `${base}/${id}`;
  const attachment = `/api/profiles/squai/attachments/${id}`;
  const thread = '/api/profiles/squai/conversations';
  const start = { target: 'attachment', name: 'toma.mp4', size: clip.length };
  assert.deepEqual(await (await request(`${base}/limits`)).json(), { requestBytes: 1024, videoBytes: 4096 });
  assert.equal((await json(upload, 'POST', start)).status, 201);
  const first = clip.subarray(0, partBytes);
  assert.equal((await put(upload, 0, first)).status, 200);
  const second = clip.subarray(partBytes, partBytes * 2);
  assert.equal((await put(upload, 1, second.subarray(0, 260))).status, 400, 'el corte no confirma la segunda parte');
  const piece = { text: 'Mira esta toma', key: randomUUID(), attachments: [{ id, use: 'referencia' }] };
  assert.equal((await request(attachment)).status, 404);
  assert.equal((await json(thread, 'POST', piece)).status, 404);
  assert.equal((await json(`${upload}/complete`, 'POST')).status, 409);
  const recovered = await (await json(upload, 'POST', start)).json() as { parts: string[] };
  assert.equal(recovered.parts.length, 1);
  assert.equal((await put(upload, 1, second)).status, 200);
  assert.equal((await put(upload, 1, second)).status, 200, 'se repite si la confirmación se perdió');
  assert.equal((await put(upload, 2, clip.subarray(partBytes * 2))).status, 200);
  const [one, two] = await Promise.all([json(`${upload}/complete`, 'POST'), json(`${upload}/complete`, 'POST')]);
  assert.equal(one.status, 200);
  assert.deepEqual(await one.json(), await two.json());
  assert.deepEqual(Buffer.from(await (await request(attachment)).arrayBuffer()), clip);
  const sent = await (await json(thread, 'POST', piece)).json() as { id: string; messages: unknown[] };
  const retried = await (await json(thread, 'POST', piece)).json() as typeof sent;
  assert.equal(retried.id, sent.id);
  assert.equal(retried.messages.length, 1);
  assert.equal((await json(thread, 'POST', { ...piece, key: randomUUID() })).status, 409);
});

type Scene = Awaited<ReturnType<typeof scene>>;

/** Abre una carga y confirma todas sus partes, sin cerrarla. */
async function begin({ json, put }: Scene, profile: string, input: Record<string, unknown>) {
  const upload = `/api/profiles/${profile}/uploads/${randomUUID()}`;
  assert.equal((await json(upload, 'POST', { name: 'toma.mp4', size: clip.length, ...input })).status, 201);
  for (let index = 0; index * partBytes < clip.length; index++) {
    assert.equal((await put(upload, index, clip.subarray(index * partBytes, (index + 1) * partBytes))).status, 200);
  }
  return upload;
}

test('rechaza lo que pasa del límite de la operación y no deja ver una carga desde otro perfil', async () => {
  const world = await scene();
  const { json, put, request } = world;
  const big = await json(`/api/profiles/squai/uploads/${randomUUID()}`, 'POST', { target: 'attachment', name: 'toma.mp4', size: 4097 });
  assert.equal(big.status, 400);
  assert.match((await big.json() as { error: string }).error, /límite/);
  const mine = await begin(world, 'squai', { target: 'attachment' });
  const other = mine.replace('/squai/', '/ana/');
  assert.equal((await put(other, 0, clip.subarray(0, partBytes))).status, 404);
  assert.equal((await json(`${other}/complete`, 'POST')).status, 404);
  assert.equal((await json(other, 'DELETE')).status, 404);
  assert.equal((await json(`${mine}/complete`, 'POST')).status, 200);
  assert.equal((await request(mine.replace('/squai/uploads/', '/ana/attachments/'))).status, 404);
});

test('cancelar o dejar caducar una carga borra sus partes', async () => {
  const world = await scene();
  const { ctx, clock, json } = world;
  const cancelled = await begin(world, 'squai', { target: 'attachment' });
  assert.equal((await json(cancelled, 'DELETE')).status, 200);
  assert.equal((await json(`${cancelled}/complete`, 'POST')).status, 404);
  const old = await begin(world, 'squai', { target: 'attachment' });
  clock.current = new Date(clock.current.getTime() + 25 * 60 * 60 * 1000);
  purgeUploads(ctx);
  assert.equal((await json(`${old}/complete`, 'POST')).status, 404);
});

test('crea una sola pieza desde un video en partes aunque se repita el cierre', async () => {
  const world = await scene();
  const { ctx, json } = world;
  activate(ctx);
  const before = ctx.store.listItems().length;
  const upload = await begin(world, 'squai', { target: 'new-piece' });
  const [one, two] = await Promise.all([json(`${upload}/complete`, 'POST'), json(`${upload}/complete`, 'POST')]);
  const first = await one.json() as { id: string; footage: string };
  assert.equal((await two.json() as typeof first).id, first.id);
  assert.equal(ctx.store.listItems().length, before + 1);
  assert.deepEqual(readFileSync(join(ctx.config.dataDir, 'media', first.footage)), clip);
  const replace = await begin(world, 'squai', { target: 'footage', item: first.id });
  assert.equal((await json(`${replace}/complete`, 'POST')).status, 200);
  assert.equal((await json(`${replace}/complete`, 'POST')).status, 200);
  assert.equal(ctx.store.listItems().length, before + 1);
  const foreign = await json(`/api/profiles/ana/uploads/${randomUUID()}`, 'POST', { target: 'footage', item: first.id, name: 'toma.mp4', size: clip.length });
  assert.equal(foreign.status, 404);
});
