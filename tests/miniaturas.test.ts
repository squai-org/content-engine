/** Las listas piden una imagen pequeña de cada pieza, no su archivo: el de un video pesa megas. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { sweepCache } from '../src/server/pipeline.ts';
import { videoStill } from '../src/server/video-frames.ts';
import { login, setup } from './support.ts';

async function scene(still: NonNullable<Parameters<typeof setup>[2]>['still']) {
  const { ctx } = setup(async () => assert.fail('No corresponde llamar a Claude'), {}, { still });
  mkdirSync(join(ctx.config.dataDir, 'media/p1'), { recursive: true });
  const save = (name: string, body = 'archivo entero') => writeFileSync(join(ctx.config.dataDir, 'media/p1', name), body);
  const app = createApp(ctx);
  const cookie = await login(app);
  const see = (path: string, headers: Record<string, string> = {}) => app.request(`/media/p1/${path}`, { headers: { cookie, ...headers } });
  return { ctx, app, save, see, folder: join(ctx.config.dataDir, 'cache/miniaturas') };
}

test('la miniatura de un video es una imagen, se hace una sola vez y el navegador la reutiliza', async () => {
  const made: [string, number, number | undefined][] = [];
  const { ctx, app, save, see, folder } = await scene(async (source, at, target, _signal, width) => {
    made.push([source.slice(-6), at, width]);
    await new Promise((done) => setTimeout(done, 20));
    writeFileSync(target, 'imagen pequeña');
  });
  save('v1.mp4');
  const [first, same] = await Promise.all([see('v1.mp4?miniatura'), see('v1.mp4?miniatura')]);
  assert.deepEqual([first.status, first.headers.get('content-type'), await first.text(), await same.text()], [200, 'image/jpeg', 'imagen pequeña', 'imagen pequeña']);
  assert.match(first.headers.get('cache-control') ?? '', /max-age=\d+/);
  const again = await see('v1.mp4?miniatura', { 'if-none-match': first.headers.get('etag') as string });
  assert.equal(again.status, 304);
  assert.deepEqual(made, [['v1.mp4', 2.5, 540]]);
  assert.equal(await (await see('v1.mp4')).text(), 'archivo entero', 'al abrirla se ve el archivo');
  assert.equal((await app.request('/media/p1/v1.mp4?miniatura')).status, 401, 'sin sesión no se ve');
  assert.equal((await see('otro.mp4?miniatura')).status, 404);

  save('v1.mp4', 'otro archivo con el mismo nombre');
  await see('v1.mp4?miniatura');
  assert.equal(made.length, 2, 'si cambia el archivo, cambia su miniatura');

  // Al reiniciar se conservan: solo salen las viejas.
  const [old] = readdirSync(folder);
  const long = new Date(Date.now() - 90 * 86_400_000);
  utimesSync(join(folder, old), long, long);
  sweepCache(ctx.config.dataDir);
  assert.deepEqual([readdirSync(folder).length, existsSync(join(folder, old))], [1, false]);
});

test('un video corto enseña su primer cuadro, y lo que no se puede sacar no manda el video entero', async () => {
  const seen: number[] = [];
  const { save, see, folder } = await scene(async (source, at, target) => {
    seen.push(at);
    if (source.endsWith('roto.mp4') || source.endsWith('rota.jpg') || at > 0) throw new Error('sin imagen');
    writeFileSync(target, 'primer cuadro');
  });
  for (const name of ['corto.mp4', 'roto.mp4', 'rota.jpg', 'dibujo.svg']) save(name);
  assert.equal(await (await see('corto.mp4?miniatura')).text(), 'primer cuadro');
  assert.deepEqual(seen, [2.5, 0]);
  assert.equal((await see('roto.mp4?miniatura')).status, 404);
  assert.equal(await (await see('rota.jpg?miniatura')).text(), 'archivo entero', 'una imagen que no se pudo reducir se ve completa');
  assert.equal(await (await see('dibujo.svg?miniatura')).text(), 'archivo entero');
  assert.deepEqual(readdirSync(folder).length, 1, 'no quedan archivos a medias');
});

test('nunca se hacen más de dos miniaturas a la vez', async () => {
  let now = 0;
  let most = 0;
  const { save, see } = await scene(async (_source, _at, target) => {
    most = Math.max(most, ++now);
    await new Promise((done) => setTimeout(done, 10));
    now--;
    writeFileSync(target, 'imagen');
  });
  const names = Array.from({ length: 7 }, (_, index) => `v${index}.mp4`);
  for (const name of names) save(name, name);
  const answers = await Promise.all(names.map((name) => see(`${name}?miniatura`)));
  assert.deepEqual([answers.every(({ status }) => status === 200), most], [true, 2]);
});

test('con FFmpeg, la miniatura mide lo pedido, sin agrandar', { skip: spawnSync('ffmpeg', ['-version']).error ? 'No hay FFmpeg' : false }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'ce-mini-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const wide = (file: string) => Number(/, (\d+)x\d+/.exec(spawnSync('ffmpeg', ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr)?.[1]);
  for (const [name, size, expected] of [['v.mp4', '1080x1350', 540], ['i.jpg', '1080x1350', 540], ['p.jpg', '300x300', 300]] as const) {
    const source = join(folder, name);
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=10:d=3`, ...(name === 'v.mp4' ? ['-pix_fmt', 'yuv420p'] : ['-frames:v', '1']), source]);
    const target = join(folder, `mini-${name}.jpg`);
    await videoStill('ffmpeg', source, name === 'v.mp4' ? 2.5 : 0, target, undefined, 540);
    assert.equal(wide(target), expected, name);
    assert.ok(readFileSync(target).length < 150_000, `${name} pesa ${readFileSync(target).length}`);
  }
});
