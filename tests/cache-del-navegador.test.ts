/** Lo que el navegador ya bajó no se vuelve a pedir: ni la app compilada en cada visita, ni una versión vieja tras actualizar. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { login, proposal, setup } from './support.ts';

test('lo compilado se guarda para siempre y la página siempre pregunta si cambió', async (t) => {
  const { ctx } = setup(async () => proposal);
  const webDir = mkdtempSync(join(tmpdir(), 'ce-web-'));
  t.after(() => [webDir, ctx.config.dataDir].forEach((folder) => rmSync(folder, { recursive: true, force: true })));
  mkdirSync(join(webDir, 'assets'));
  for (const file of ['index.html', 'assets/index-abc.js', 'assets/letra-abc.ttf']) writeFileSync(join(webDir, file), file);
  const app = createApp({ ...ctx, config: { ...ctx.config, webDir } });
  const sent = async (path: string) => {
    const { headers } = await app.request(path);
    return [headers.get('content-type'), headers.get('cache-control')];
  };
  const forever = 'public, max-age=31536000, immutable';
  assert.deepEqual(await sent('/assets/index-abc.js'), ['text/javascript', forever]);
  assert.deepEqual(await sent('/assets/letra-abc.ttf'), ['font/ttf', forever]);
  // Un archivo de una versión que ya no está recibe la página: guardarla con ese nombre dejaría la app rota.
  for (const path of ['/', '/assets/index-vieja.js']) assert.deepEqual(await sent(path), ['text/html; charset=utf-8', 'no-cache']);
});

test('lo que se pide cada pocos segundos solo viaja cuando cambia', async () => {
  const { ctx } = setup(async () => proposal);
  const app = createApp(ctx);
  const cookie = await login(app);
  const create = (title: string) => ctx.store.createItem({ title, format: 'post', profile_id: 'squai' });
  create('Una');
  for (const path of ['/api/items', '/api/profiles/squai/work']) {
    const first = await app.request(path, { headers: { cookie } });
    const tag = first.headers.get('etag') ?? '';
    assert.deepEqual([first.status, first.headers.get('cache-control')], [200, 'private, no-cache']);
    const again = await app.request(path, { headers: { cookie, 'If-None-Match': tag } });
    assert.deepEqual([again.status, await again.text()], [304, '']);
    // Sin sesión no dice ni que no cambió.
    assert.equal((await app.request(path, { headers: { 'If-None-Match': tag } })).status, 401);
  }
  const seen = (await app.request('/api/items', { headers: { cookie } })).headers.get('etag') ?? '';
  create('Otra');
  const changed = await app.request('/api/items', { headers: { cookie, 'If-None-Match': seen } });
  assert.deepEqual([changed.status, ((await changed.json()) as unknown[]).length], [200, 2]);
});

test('el proxy de V2 respeta lo que la app dice que se puede guardar', () => {
  const rules = readFileSync('deploy/v2/Caddyfile', 'utf8').split('\n').filter((line) => /^\s*header\b.*Cache-Control/.test(line));
  assert.deepEqual(rules.map((line) => line.trim()), ['header ?Cache-Control "private, no-store"']);
});
