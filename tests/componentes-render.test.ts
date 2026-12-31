import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { loadConfig } from '../src/server/config.ts';
import { folderRenderer } from '../src/server/engines.ts';
import { squaiComponents } from '../src/server/workspace-updates/150-componentes.ts';
import { assetText } from '../src/server/workspace-updates/assets.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { copies, reelProposal, setup } from './support.ts';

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

/** Un PNG liso de 8×8 del color dado. */
function plain(color: string): Buffer<ArrayBuffer> {
  return Buffer.from(execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=8x8`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-']));
}

test('dos composiciones de dos perfiles usan la versión de recurso de su componente, también la aprobada antes de cambiarlo', real, async () => {
  const folders: string[] = [];
  const everyChannel = (copy: string) => env.ctx.store.listProfiles().flatMap(({ id }) => copies(copy, `${id}/instagram`));
  const env = setup(async (input: ExecutorInput) => {
    if (!input.writable) return { ...reelProposal, copies: everyChannel('Copy') };
    const folder = input.writable as string;
    folders.push(folder);
    writeFileSync(join(folder, 'index.html'), index('#000000', {}, 2, 'sello'));
    return { copies: everyChannel('Copy'), revision: 'Revisé.' };
  });
  const { ctx } = env;
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 144));
  ctx.store.createProfile({ id: 'lago', name: 'Lago', type: 'empresa' });
  ctx.workspace.createProfile('lago', 'squai');
  const drain = async () => { while (await ctx.queue.work()); };
  const image = (color: string) => ({ kind: 'imagen' as const, name: `${color}.png`, mime: 'image/png', bytes: plain(color) });
  const use = (profile: string, key: string) =>
    ctx.workspace.profile(profile).write('componentes', 'sello.html', `<!-- Fondo de marca. -->
<template>
  <div id="sello" data-composition-id="sello" data-width="1080" data-height="1920"><img src="recurso:${key}" style="width:100%;height:100%"></div>
  <script>window.__timelines = window.__timelines || {}; window.__timelines["sello"] = gsap.timeline({ paused: true });</script>
</template>
`, 'archivos');
  const [red] = ctx.workspace.profile('squai').resources.save([image('red')]);
  const [green] = ctx.workspace.profile('lago').resources.save([image('lime')]);
  use('squai', `${red.id}-v${red.version}`);
  use('lago', `${green.id}-v${green.version}`);

  const make = async (profile_id: string, change?: () => void) => {
    const item = lifecycle.create(ctx, { title: 'Una idea', format: 'motion', profile_id, cta: 'Diagnóstico', ...(profile_id === 'squai' && { service: 'One' }) });
    await drain();
    lifecycle.approve(ctx, item.id);
    change?.();
    await drain();
    assert.equal(ctx.store.getItem(item.id)?.status, 'revision', ctx.store.getItem(item.id)?.error ?? '');
    return folders.at(-1) as string;
  };
  const approved = await make('squai', () => {
    const [blue] = ctx.workspace.profile('squai').resources.save([image('blue')], red.id);
    use('squai', `${blue.id}-v${blue.version}`);
  });
  const current = await make('squai');
  const other = await make('lago');

  const render = renderer();
  const colors = async (dir: string) => {
    const output = join(mkdtempSync(join(tmpdir(), 'ce-mp4-')), 'out.mp4');
    await render({ dir, output });
    return pixel(output, 1.6, 540, 960);
  };
  for (const [dir, rgb, step] of [[approved, [255, 0, 0], 'aprobada antes del cambio'], [current, [0, 0, 255], 'después del cambio'], [other, [0, 255, 0], 'otro perfil']] as const) {
    const seen = await colors(dir);
    assert.ok(near(seen, [...rgb]), `paso: render ${step}; esperado: ${rgb}; observado: ${seen}`);
  }
  assert.doesNotMatch(readFileSync(join(other, 'componentes', 'sello.html'), 'utf8'), new RegExp(red.id));
});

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
  writeFileSync(join(dir, 'index.html'), index(background, values, duration, name));
  return dir;
}

/** Una composición que monta el componente `name` sobre su fondo y con sus valores. */
function index(background: string, values: object, duration: number, name: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:${background}}</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="${duration}" data-width="1080" data-height="1920">
  <div id="${name}" data-composition-id="${name}" data-composition-src="componentes/${name}.html" data-start="0.5" data-duration="${duration - 0.5}"
    data-track-index="1" data-width="1080" data-height="1920" data-variable-values='${JSON.stringify(values)}'></div>
</div>
<script src="gsap.min.js"></script>
<script>window.__timelines = window.__timelines || {}; window.__timelines.root = gsap.timeline({ paused: true });</script>
</body></html>`;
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
