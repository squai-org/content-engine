import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/server/config.ts';
import { folderRenderer } from '../src/server/engines.ts';
import { squaiComponents } from '../src/server/workspace-updates/150-componentes.ts';
import { assetText } from '../src/server/workspace-updates/assets.ts';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const tools = (() => {
  try {
    execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const real = { skip: tools && process.env.SKIP_REAL_RENDER !== '1' ? false : 'sin FFmpeg local o SKIP_REAL_RENDER=1', timeout: 600_000 };
const gsap = createRequire(import.meta.url).resolve('gsap/dist/gsap.min.js');

/** El color de un píxel del cuadro en `at` segundos, como [r, g, b]. */
function pixel(video: string, at: number, x: number, y: number): number[] {
  const raw = execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', String(at), '-i', video, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [...raw.subarray(0, 3)];
}

/** El componente compartido: la tarjeta de Squai tal como la instala la actualización 150. */
const TARJETA = squaiComponents()['tarjeta.html'];

/** El cierre de One, con el texto que decide cada pieza. */
const CIERRE = assetText('246-cierre-one.html');
const tarjeta = (color: string) => ({ titulo: 'Antes', texto: 'Tres horas por semana.', color });

/** La carpeta de una pieza que monta un componente sobre su propio fondo y con sus propios valores. */
function piece(background: string, values: object, duration: number, name = 'tarjeta', component = TARJETA): string {
  const dir = mkdtempSync(join(tmpdir(), 'ce-componente-'));
  mkdirSync(join(dir, 'componentes'));
  copyFileSync(gsap, join(dir, 'gsap.min.js'));
  writeFileSync(join(dir, 'componentes', `${name}.html`), component);
  writeFileSync(join(dir, 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:${background}}</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="${duration}" data-width="1080" data-height="1920">
  <div id="${name}" data-composition-id="${name}" data-composition-src="componentes/${name}.html" data-start="0.5" data-duration="${duration - 0.5}"
    data-track-index="1" data-width="1080" data-height="1920" data-variable-values='${JSON.stringify(values)}'></div>
</div>
<script src="gsap.min.js"></script>
<script>window.__timelines = window.__timelines || {}; window.__timelines.root = gsap.timeline({ paused: true });</script>
</body></html>`);
  return dir;
}

const near = (actual: number[], expected: number[]) => actual.every((value, i) => Math.abs(value - expected[i]) < 30);
const renderer = () =>
  folderRenderer(loadConfig({ DATA_DIR: mkdtempSync(join(tmpdir(), 'ce-render-')), ADMIN_PASSWORD: 'x', SESSION_SECRET: 'y'.repeat(32), FFMPEG_PATH: ffmpeg, PUBLIC_URL: 'https://ce.test' }));

test('dos composiciones distintas renderizan el mismo componente de Biblioteca con sus propios valores', real, async () => {
  const render = renderer();
  const out = mkdtempSync(join(tmpdir(), 'ce-mp4-'));
  const one = join(out, 'one.mp4');
  const grow = join(out, 'grow.mp4');
  await render({ dir: piece('#0A0C1A', tarjeta('#8A8EF9'), 2), output: one });
  await render({ dir: piece('#E9ECEF', tarjeta('#44D4C8'), 3), output: grow });

  // Antes de que entre el componente se ve solo el fondo de cada pieza.
  assert.ok(near(pixel(one, 0.2, 540, 1000), [10, 12, 26]), String(pixel(one, 0.2, 540, 1000)));
  // Después, la tarjeta de papel con la franja del color que pasó cada pieza.
  assert.ok(near(pixel(one, 1.6, 900, 1000), [244, 246, 255]), String(pixel(one, 1.6, 900, 1000)));
  assert.ok(near(pixel(one, 1.6, 540, 726), [138, 142, 249]), String(pixel(one, 1.6, 540, 726)));
  assert.ok(near(pixel(grow, 2.5, 540, 726), [68, 212, 200]), String(pixel(grow, 2.5, 540, 726)));
  // Fuera de la tarjeta sigue el fondo propio de cada pieza.
  assert.ok(near(pixel(grow, 2.5, 540, 300), [233, 236, 239]), String(pixel(grow, 2.5, 540, 300)));
});

test('el cierre de One dice el texto de la pieza, y sin texto queda solo la marca', real, async () => {
  const render = renderer();
  const out = mkdtempSync(join(tmpdir(), 'ce-mp4-'));
  const asks = join(out, 'pide.mp4');
  const silent = join(out, 'sin-llamada.mp4');
  await render({ dir: piece('#0A0C1A', { texto: 'Escríbenos hoy', color: '#44D4C8' }, 3, 'cierre-one', CIERRE), output: asks });
  await render({ dir: piece('#0A0C1A', { color: '#44D4C8' }, 3, 'cierre-one', CIERRE), output: silent });

  // Dentro de la caja, encima de la línea de texto.
  assert.ok(near(pixel(asks, 2.6, 540, 934), [68, 212, 200]), String(pixel(asks, 2.6, 540, 934)));
  for (const y of [934, 1000, 1060]) assert.ok(near(pixel(silent, 2.6, 540, y), [244, 246, 255]), String(pixel(silent, 2.6, 540, y)));
});
