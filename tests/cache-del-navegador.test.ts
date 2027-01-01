/** Lo que el navegador ya bajó no se vuelve a pedir: ni la app compilada en cada visita, ni una versión vieja tras actualizar. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { proposal, setup } from './support.ts';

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

test('el proxy de V2 respeta lo que la app dice que se puede guardar', () => {
  const rules = readFileSync('deploy/v2/Caddyfile', 'utf8').split('\n').filter((line) => /^\s*header\b.*Cache-Control/.test(line));
  assert.deepEqual(rules.map((line) => line.trim()), ['header ?Cache-Control "private, no-store"']);
});
