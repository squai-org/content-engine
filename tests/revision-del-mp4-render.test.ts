/**
 * Corregir un instante de un motion con HyperFrames y FFmpeg de verdad (#225): la versión nueva cambia lo que se ve y lo que
 * suena desde ese instante, lo demás sigue igual y el MP4 anterior se recupera intacto. El productor es de prueba.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Item } from '../src/server/domain.ts';
import { folderRenderer, mediaTools } from '../src/server/engines.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { activate, copies, headlessShell, reelProposal, setup } from './support.ts';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const real = { skip: spawnSync(ffmpeg, ['-version']).status === 0 && process.env.SKIP_REAL_RENDER !== '1' ? false : 'sin FFmpeg local o SKIP_REAL_RENDER=1', timeout: 600_000 };

const SECONDS = 4;
/** El instante que se corrige: desde ahí la escena es verde en la primera versión y morada, con la música callada, en la segunda. */
const MARK = 2;

function compose(dir: string, corrected: boolean): void {
  const [music] = readdirSync(join(dir, 'audio', 'musica')).filter((name) => /\.\w+$/.test(name));
  writeFileSync(join(dir, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:1080px;height:1920px;overflow:hidden}.escena{position:absolute;inset:0}
#a{background:#101010}#b{background:${corrected ? '#8020c0' : '#10a040'}}
</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="${SECONDS}" data-width="1080" data-height="1920">
  <div id="a" class="escena clip" data-start="0" data-duration="${MARK}"></div>
  <div id="b" class="escena clip" data-start="${MARK}" data-duration="${SECONDS - MARK}"></div>
  <audio src="audio/musica/${music}" data-start="0" data-duration="${corrected ? MARK : SECONDS}" data-volume="1"></audio>
</div>
<script src="gsap.min.js"></script>
<script>window.__timelines = { root: gsap.timeline({ paused: true }).to({}, { duration: ${SECONDS} }) };</script></body></html>`);
}

const colorAt = (video: string, at: number) =>
  [...execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', String(at), '-i', video, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).subarray(0, 3)];
/** Cuánto suena el video entre dos instantes, en dB. */
function level(video: string, from: number, to: number): number {
  const raw = execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', String(from), '-t', String(to - from), '-i', video, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 1 << 26 });
  const samples = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - (raw.length % 2)));
  return 10 * Math.log10(samples.reduce((sum, value) => sum + (value / 32768) ** 2, 0) / samples.length + 1e-9);
}

test('la corrección de un instante cambia la imagen y el sonido desde ahí y el MP4 anterior se recupera igual', real, async () => {
  const { ctx } = setup(async (input: ExecutorInput) => {
    const asked = (input.schema as { properties: object }).properties;
    if ('propuesta' in asked) return { ...reelProposal, copies: copies('Copy') };
    if ('imports' in asked) return { local: ctx.store.listSounds().map(({ id }) => id), imports: [], notas: '' };
    if (!input.writable) return null;
    compose(input.writable, /en 0:02\.0: Morado y sin música/.test(input.prompt));
    return { copies: copies('Copy'), revision: 'Revisado.' };
  }, { FFMPEG_PATH: ffmpeg, HEADLESS_SHELL_PATH: headlessShell() ?? '' });
  ctx.renderFolder = folderRenderer(ctx.config);
  ctx.media = { ...mediaTools(ctx.config), transcribe: async () => [] };
  const media = mediaFolder(ctx.config);
  const music = media.path('_musica/tema.wav');
  mkdirSync(dirname(music), { recursive: true });
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=330:duration=${SECONDS}`, '-ar', '48000', '-ac', '2', music]);
  ctx.store.addMusic('_musica/tema.wav', 'tema', { kind: 'musica', license: 'CC0' });
  activate(ctx);
  const drain = async () => { while (await ctx.queue.work()); };
  const { id } = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', profile_id: 'squai' });
  const item = () => ctx.store.getItem(id) as Item;
  const video = () => media.path(item().assets.find((asset) => asset.endsWith('.mp4'))!);
  await drain();
  lifecycle.approve(ctx, id);
  await drain();
  assert.deepEqual([item().status, item().iteration], ['revision', 1], item().error ?? '');
  const original = readFileSync(video());
  assert.ok(colorAt(video(), MARK + 1)[1] > 100, 'verde desde el instante');
  assert.ok(level(video(), MARK + 0.5, SECONDS - 0.5) > -50, 'con música');

  lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 'general', at: MARK, version: 1, text: 'Morado y sin música' }] });
  await drain();
  assert.deepEqual([item().status, item().iteration], ['revision', 2], item().error ?? '');
  const [before, after] = [colorAt(video(), MARK - 0.5), colorAt(video(), MARK + 1)];
  assert.ok(before.every((channel) => channel < 60), `antes del instante sigue igual: ${before}`);
  assert.ok(after[2] > 120 && after[1] < 90, `después, lo corregido: ${after}`);
  const [heard, quiet] = [level(video(), 0.3, MARK - 0.3), level(video(), MARK + 0.5, SECONDS - 0.3)];
  assert.ok(heard > quiet + 15, `suena antes (${heard} dB) y calla después (${quiet} dB)`);

  lifecycle.reproduceVersion(ctx, id, 1);
  await drain();
  assert.deepEqual([item().status, item().iteration], ['revision', 3], item().error ?? '');
  assert.ok(original.equals(readFileSync(video())), 'el MP4 anterior vuelve igual');
});
