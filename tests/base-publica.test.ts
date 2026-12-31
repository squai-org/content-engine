import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server/app.ts';
import { startPipeline } from '../src/server/pipeline.ts';
import type { LibraryEntry } from '../src/server/domain.ts';
import { login, proposal, setup } from './support.ts';

test('el corte permite consultar la app sin iniciar trabajos, publicaciones ni escrituras de la API', async (t) => {
  const { ctx } = setup(async () => proposal, { DEPLOY_PAUSED: '1' });
  const intervals = t.mock.method(globalThis, 'setInterval');
  startPipeline(ctx)();
  assert.equal(intervals.mock.callCount(), 0);
  const app = createApp(ctx);
  const health = await app.request('/api/health');
  assert.equal((await health.json()).deploymentPaused, true);
  const headers = { cookie: await login(app) };
  assert.equal((await app.request('/api/profiles', { headers })).status, 200);
  assert.equal((await app.request('/api/profiles', { method: 'POST', headers })).status, 503);
  for (const path of ['/api/connections/instagram/callback?error=denied', '/api/insights?refresh=1']) {
    assert.equal((await app.request(path, { headers })).status, 503);
    assert.equal((await app.request(path, { method: 'HEAD', headers })).status, 503);
  }
});

test('el prefijo público aísla la sesión, OAuth, medios y salud detrás del proxy', async () => {
  const root = createApp(setup(async () => proposal).ctx);
  const { ctx } = setup(async () => proposal, { PUBLIC_URL: 'https://ce.test/v2/' });
  const next = createApp(ctx);
  const health = await root.request('/api/health');
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await health.json(), { ok: true, busy: false, base: '/', commit: 'testsha' });
  const current = await login(root);
  const result = await next.request('/api/login', { method: 'POST', body: JSON.stringify({ password: 'clave' }) });
  const session = result.headers.get('set-cookie')!;
  assert.match(session, /^ce_session_v2=.*Path=\/v2;/);
  const cookie = session.split(';')[0];
  assert.equal((await next.request('/api/profiles', { headers: { cookie: current } })).status, 401);
  assert.equal((await root.request('/api/profiles', { headers: { cookie } })).status, 401);
  const headers = { cookie: current + '; ' + cookie };
  assert.equal((await next.request('/api/profiles', { headers })).status, 200);
  const entries = (await (await next.request('/api/library', { headers })).json()) as LibraryEntry[];
  for (const { open } of entries) if (open?.type === 'audio') assert.match(open.url, /^\/v2\//);
  const back = await next.request('/api/connections/instagram/callback?error=denied', { headers });
  assert.match(back.headers.get('location')!, /^\/v2\/\?conexion=error/);
  assert.match(back.headers.get('set-cookie')!, /^ce_oauth_v2=.*Path=\/v2/);
  const logout = await next.request('/api/logout', { method: 'POST', headers });
  assert.match(logout.headers.get('set-cookie')!, /^ce_session_v2=.*Path=\/v2/);
  assert.deepEqual(await (await next.request('/api/health')).json(), {
    ok: true, busy: false, base: '/v2', commit: 'testsha',
  });
});
