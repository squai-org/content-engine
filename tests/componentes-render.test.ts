import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/server/config.ts';
import { folderRenderer } from '../src/server/engines.ts';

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

/** Un componente compartido: una pastilla del color que recibe, montada como subcomposición de HyperFrames. */
const CHIP = `<template>
  <style>
    #chip { position: absolute; inset: 0; }
    #chip .pastilla { position: absolute; left: 140px; top: 900px; width: 800px; height: 160px; border-radius: 999px; background: var(--color); }
  </style>
  <div id="chip" data-composition-id="chip" data-width="1080" data-height="1920"
    data-composition-variables='[{"id":"color","type":"color","label":"Color","default":"#8A8EF9"}]'>
    <div class="pastilla"></div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo('#chip .pastilla', { scale: 0.6 }, { scale: 1, duration: 0.3, ease: 'back.out(1.6)' }, 0);
    window.__timelines["chip"] = tl;
  </script>
</template>
`;

/** La carpeta de una pieza que monta el componente sobre su propio fondo y con su propio color. */
function piece(background: string, color: string, duration: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'ce-componente-'));
  mkdirSync(join(dir, 'componentes'));
  copyFileSync(gsap, join(dir, 'gsap.min.js'));
  writeFileSync(join(dir, 'componentes', 'chip.html'), CHIP);
  writeFileSync(join(dir, 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:${background}}</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="${duration}" data-width="1080" data-height="1920">
  <div id="chip" data-composition-id="chip" data-composition-src="componentes/chip.html" data-start="0.5" data-duration="${duration - 0.5}"
    data-track-index="1" data-width="1080" data-height="1920" data-variable-values='{"color":"${color}"}'></div>
</div>
<script src="gsap.min.js"></script>
<script>window.__timelines = window.__timelines || {}; window.__timelines.root = gsap.timeline({ paused: true });</script>
</body></html>`);
  return dir;
}

test('dos composiciones distintas renderizan el mismo componente de Biblioteca con sus propios valores', real, async () => {
  const config = loadConfig({ DATA_DIR: mkdtempSync(join(tmpdir(), 'ce-render-')), ADMIN_PASSWORD: 'x', SESSION_SECRET: 'y'.repeat(32), FFMPEG_PATH: ffmpeg, PUBLIC_URL: 'https://ce.test' });
  const out = mkdtempSync(join(tmpdir(), 'ce-mp4-'));
  const one = join(out, 'one.mp4');
  const grow = join(out, 'grow.mp4');
  await folderRenderer(config)({ dir: piece('#0A0C1A', '#8A8EF9', 2), output: one });
  await folderRenderer(config)({ dir: piece('#F4F6FF', '#44D4C8', 3), output: grow });

  const near = (actual: number[], expected: number[]) => actual.every((value, i) => Math.abs(value - expected[i]) < 30);
  // Antes de que entre el componente se ve solo el fondo de cada pieza; después, la pastilla con el color de cada una.
  assert.ok(near(pixel(one, 0.2, 540, 980), [10, 12, 26]), String(pixel(one, 0.2, 540, 980)));
  assert.ok(near(pixel(one, 1.5, 540, 980), [138, 142, 249]), String(pixel(one, 1.5, 540, 980)));
  assert.ok(near(pixel(grow, 2.5, 540, 980), [68, 212, 200]), String(pixel(grow, 2.5, 540, 980)));
  // Fuera de la pastilla sigue el fondo propio.
  assert.ok(near(pixel(grow, 2.5, 540, 300), [244, 246, 255]), String(pixel(grow, 2.5, 540, 300)));
});
