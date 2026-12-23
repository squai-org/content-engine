import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { activate, login, proposal, reach, setup } from './support.ts';

const DAY = 86_400_000;

function instance(t: TestContext, env: Record<string, string> = {}) {
  const world = setup(async () => proposal, env);
  t.after(() => rmSync(world.ctx.config.dataDir, { recursive: true, force: true }));
  mkdirSync(join(world.ctx.config.dataDir, 'media', 'p1'), { recursive: true });
  writeFileSync(join(world.ctx.config.dataDir, 'media', 'p1', 'v1-1.jpg'), 'propia');
  writeFileSync(join(world.ctx.config.dataDir, 'media', 'p1', 'v1-2.jpg'), 'vecina');
  return { ...world, app: createApp(world.ctx) };
}

test('la vista previa de un archivo de una pieza exige sesión', async (t) => {
  const { app } = instance(t);
  const anonymous = await app.request('/media/p1/v1-1.jpg');
  assert.equal(anonymous.status, 401);
  assert.doesNotMatch(await anonymous.text(), /propia/);
  // Sin sesión tampoco se distingue lo que existe de lo que no.
  assert.equal((await app.request('/media/p1/no-existe.jpg')).status, 401);
  const allowed = await app.request('/media/p1/v1-1.jpg', { headers: { cookie: await login(app) } });
  assert.equal(allowed.status, 200);
  assert.equal(await allowed.text(), 'propia');
  assert.match(allowed.headers.get('cache-control') ?? '', /private/);
});

test('la red social descarga sin sesión lo que se publica, solo ese archivo y por un tiempo', async (t) => {
  const { ctx, app, clock, instagram } = instance(t);
  activate(ctx);
  const item = await reach(ctx, 'aprobada');
  const [asset] = item.assets;
  mkdirSync(join(ctx.config.dataDir, 'media', item.id), { recursive: true });
  writeFileSync(join(ctx.config.dataDir, 'media', asset), 'propia');
  clock.advance(DAY + 60_000);
  await lifecycle.publishDue(ctx);
  assert.equal(instagram.published.length, 1);
  const [url] = instagram.published[0].mediaUrls;
  // Instagram distingue foto y video por el final de la dirección.
  assert.ok(url.startsWith('https://ce.test/media/') && url.endsWith(`/${asset}`), url);
  const path = new URL(url).pathname;

  const fetched = await app.request(path);
  assert.equal(fetched.status, 200);
  assert.equal(await fetched.text(), 'propia');
  assert.equal(await (await app.request(path, { headers: { range: 'bytes=0-2' } })).text(), 'pro');

  assert.equal((await app.request(path.replace(asset, 'p1/v1-1.jpg'))).status, 401);
  assert.equal((await app.request(path.replace(/\d{10,}/, (at) => String(Number(at) + DAY)))).status, 401);
  clock.advance(2 * DAY);
  assert.equal((await app.request(path)).status, 401);
});
