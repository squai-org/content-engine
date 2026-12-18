import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { CarouselSource } from '../src/server/carousel-source.ts';
import { login, setup } from './support.ts';

async function editor() {
  const { ctx } = setup(async () => ({}));
  const app = createApp(ctx);
  const cookie = await login(app);
  const name = 'carrusel-squai.html';
  const files = ctx.workspace.profile('squai');
  const read = () => files.read('templates', name)!;
  const call = async (action = '', body?: Partial<CarouselSource>, file = name) => {
    const response = await app.request('/api/carousels/' + file + action + '?profile=squai', {
      method: action === '/draft' ? 'PUT' : action === '/publish' ? 'POST' : 'GET',
      headers: { cookie, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, state: await response.json() as CarouselSource };
  };
  return { call, ctx, name, files, read };
}

test('el carrusel conserva el HTML exacto hasta publicar, rechaza ediciones concurrentes y permite recuperar el original', async () => {
  const { call, ctx, name, files, read } = await editor();
  const original = read();
  const before = files.versions('templates', name);
  const { state } = await call();
  assert.equal(state.revision, 0);
  assert.equal(ctx.store.carouselDraft('squai', name), undefined);
  assert.equal(state.content, original);
  const change = { ...state, content: original.replace('@heysquai', '@ejemplo') };
  const saved = await call('/draft', change);
  assert.equal(saved.status, 200);
  assert.equal((await call('/draft', change)).status, 409);
  assert.equal((await call('/publish', change)).status, 409);
  assert.equal(read(), original);
  assert.deepEqual(files.versions('templates', name), before);
  assert.equal((await call()).state.content, change.content);
  assert.equal((await call('/publish', { ...saved.state, content: original })).status, 409);
  const published = await call('/publish', saved.state);
  assert.equal(published.status, 200);
  assert.equal(read(), change.content);
  assert.equal(published.state.original, original);
  assert.equal(published.state.active, change.content);
  assert.ok(files.versions('templates', name).some(v => files.version('templates', name, v.id)?.content === original));
  const restored = await call('/draft', { ...published.state, content: published.state.original });
  assert.equal((await call('/publish', restored.state)).status, 200);
  assert.equal(read(), original);
});

test('un borrador incompleto o desactualizado no sustituye el carrusel de producción', async () => {
  const { call, name, files, read } = await editor();
  const original = read();
  const { state } = await call();
  const broken = await call('/draft', { ...state, content: original.replace('{{title}}', 'Texto fijo') });
  assert.equal((await call('/publish', broken.state)).status, 400);
  assert.equal(read(), original);
  const next = await call('/draft', { ...broken.state, content: original + '\n<!-- ajuste -->' });
  const external = original.replace('@heysquai', '@exterior');
  files.write('templates', name, external, 'archivos');
  assert.equal((await call('/publish', next.state)).status, 409);
  const current = (await call()).state;
  assert.equal(current.stale, true);
  assert.equal((await call('/publish', current)).status, 409);
  assert.equal(read(), external);
  assert.equal((await call('', undefined, 'afirmacion.html')).status, 404);
});
