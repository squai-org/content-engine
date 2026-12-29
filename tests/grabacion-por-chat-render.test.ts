/**
 * Un reel y una story grabados, entregados en el hilo y compuestos de verdad (#224): lo que se ve y se oye en el MP4 sale de la
 * grabación, y la story llega a Instagram como story. El productor, la transcripción y la red son de prueba; HyperFrames y
 * FFmpeg, los reales.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Card, ConversationView, Item } from '../src/server/domain.ts';
import { folderRenderer, mediaTools } from '../src/server/engines.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { activate, copies, headlessShell, login, reelProposal, setup, useTool } from './support.ts';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const available = (() => {
  try {
    execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const real = { skip: available && process.env.SKIP_REAL_RENDER !== '1' ? false : 'sin FFmpeg local o SKIP_REAL_RENDER=1', timeout: 600_000 };

/** La grabación es verde con un tono de 880 Hz; la composición pone encima una franja morada y corta el último segundo. */
const RECORDED = 4;
const SECONDS = 3;
const TONE = 880;
const HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:1080px;height:1920px;overflow:hidden}
video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
#banda{position:absolute;left:0;right:0;bottom:0;height:480px;background:#8020c0}
</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="${SECONDS}" data-width="1080" data-height="1920">
  <video id="toma" src="grabacion/video.mp4" data-start="0" data-media-start="0" data-duration="${SECONDS}" data-has-audio="true" data-track-index="0" playsinline></video>
  <div id="banda" class="clip" data-start="0" data-duration="${SECONDS}" data-track-index="1"></div>
</div>
<script src="gsap.min.js"></script>
<script>window.__timelines = { root: gsap.timeline({ paused: true }).to({}, { duration: ${SECONDS} }) };</script></body></html>`;

const colorAt = (video: string, at: number, crop: string) =>
  [...execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', String(at), '-i', video, '-frames:v', '1', '-vf', `crop=${crop},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).subarray(0, 3)];
/** Cuánto suena esa frecuencia en todo el video, en dB, y cuánto dura. */
function sound(video: string, tone: number) {
  const raw = execFileSync(ffmpeg, ['-loglevel', 'error', '-i', video, '-vn', '-af', `bandpass=f=${tone}:width_type=h:w=80`, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 1 << 26 });
  const samples = new Int16Array(raw.buffer, raw.byteOffset, raw.length >> 1);
  return { seconds: samples.length / 8000, level: 10 * Math.log10(samples.reduce((sum, value) => sum + (value / 32768) ** 2, 0) / samples.length + 1e-9) };
}

for (const [formato, before] of [['reel', false], ['story', true]] as const) {
  test(`el MP4 de ${formato === 'reel' ? 'un reel' : 'una story'} se compone sobre la grabación entregada ${before ? 'antes' : 'después'} de aprobar`, real, async () => {
    let turn: [string, Record<string, unknown>] = ['', {}];
    const { ctx, published } = setup(async (input: ExecutorInput) => {
      if (input.agent === 'coordinador') {
        await useTool(input, ...turn);
        return { respuesta: 'Aquí está.', piezas: [] };
      }
      const asked = (input.schema as { properties: object }).properties;
      if ('propuesta' in asked) return { ...reelProposal, copies: copies('Copy') };
      if ('imports' in asked) return { local: ctx.store.listSounds().map(({ id }) => id), imports: [], notas: '' };
      if (!input.writable) return null;
      writeFileSync(join(input.writable, 'index.html'), HTML);
      return { copies: copies('Copy'), revision: 'Revisado.' };
    }, { FFMPEG_PATH: ffmpeg, HEADLESS_SHELL_PATH: headlessShell() ?? '' });
    ctx.renderFolder = folderRenderer(ctx.config);
    // La producción exige un tema en la biblioteca, aunque esta composición no lo use.
    const music = mediaFolder(ctx.config).path('_musica/tema.wav');
    mkdirSync(dirname(music), { recursive: true });
    execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=220:duration=${RECORDED}`, '-ar', '48000', '-ac', '2', music]);
    ctx.store.addMusic('_musica/tema.wav', 'tema', { kind: 'musica', license: 'CC0' });
    // El reconocimiento de voz no corre en estas pruebas.
    ctx.media = { ...mediaTools(ctx.config), transcribe: async () => [{ text: 'Hola', start: 0.2, end: 1 }, { text: 'equipo', start: 1, end: 2 }] };
    activate(ctx);
    const app = createApp(ctx);
    const cookie = await login(app);
    const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      const raw = Buffer.isBuffer(body);
      const response = await app.request(`/api/profiles/squai${path}`, { method, headers: { cookie, ...(raw ? {} : { 'content-type': 'application/json' }) }, body: raw ? new Uint8Array(body) : body === undefined ? undefined : JSON.stringify(body) });
      const answer = (await response.json()) as T;
      assert.ok(response.ok, JSON.stringify(answer));
      return answer;
    };
    const drain = async () => { while (await ctx.queue.work()); };
    const cardsOf = async (path: string) => (await call<ConversationView>('GET', path)).messages.flatMap(({ cards }) => cards) as Card[];
    const say = async (next: typeof turn, attachments: object[] = []) => {
      turn = next;
      const { id } = await call<ConversationView>('POST', '/conversations', { key: randomUUID(), text: 'Hazlo', refs: [], attachments });
      await ctx.queue.work('chat');
      const path = `/conversations/${id}`;
      const [card] = await cardsOf(path);
      await call('POST', `/proposals/${card.id}/confirm`);
      await drain();
      return path;
    };
    const clip = join(ctx.config.dataDir, 'toma.mp4');
    execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x10a040:s=540x960:r=30:d=${RECORDED}`, '-f', 'lavfi', '-i', `sine=frequency=${TONE}:duration=${RECORDED}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
    const bytes = readFileSync(clip);
    const send = async (target: object) => {
      const id = randomUUID();
      await call('POST', `/uploads/${id}`, { name: 'toma.mp4', size: bytes.length, ...target });
      await call('PUT', `/uploads/${id}/parts/0`, bytes);
      await call('POST', `/uploads/${id}/complete`);
      return id;
    };

    let path: string;
    if (before) {
      const adjunto = await send({ target: 'attachment' });
      path = await say(['proponer_grabacion', { pieza: '', adjunto, formato, titulo: 'Detrás de cámara', encargo: '' }], [{ id: adjunto, use: 'referencia' }]);
    } else {
      const { id } = ctx.store.createItem({ title: 'Detrás de cámara', format: formato, profile_id: 'squai' });
      path = await say(['proponer_produccion', { pieza: id }]);
    }
    const plan = (await cardsOf(path)).find((card) => card.type === 'preproduccion');
    assert.equal(plan?.status, 'por-aprobar', JSON.stringify(plan));
    const { id } = plan!.piece;
    await call('POST', `/preproductions/${id}/approve`, { version: plan!.version });
    if (!before) await send({ target: 'footage', item: id });
    await drain();
    const item = ctx.store.getItem(id) as Item;
    assert.deepEqual([item.status, item.iteration, item.format], ['revision', 1, formato], item.error ?? ctx.store.latestJob(id)?.error ?? '');

    const video = mediaFolder(ctx.config).path(item.assets.find((asset) => asset.endsWith('.mp4'))!);
    const top = colorAt(video, 1.5, 'iw:ih/2:0:0');
    const band = colorAt(video, 1.5, 'iw:ih/8:0:ih*7/8');
    assert.ok(top[1] > 100 && top[1] > top[0] * 2 && top[1] > top[2] * 1.5, `arriba se ve la grabación: ${top}`);
    assert.ok(band[2] > 120 && band[1] < 90, `abajo, lo que compuso el productor: ${band}`);
    const { seconds, level } = sound(video, TONE);
    assert.ok(Math.abs(seconds - SECONDS) < 0.4, `dura ${seconds} s`);
    assert.ok(level > -45, `suena la voz de la grabación: ${level} dB`);

    lifecycle.edit(ctx, id, { status: 'aprobada', scheduled_at: new Date(ctx.now().getTime() - 60_000).toISOString() });
    await lifecycle.publishDue(ctx);
    assert.equal(ctx.store.getItem(id)?.status, 'publicada', ctx.store.getItem(id)?.error ?? '');
    assert.deepEqual(published.map(({ format }) => format), [formato]);
    assert.deepEqual(ctx.store.listPublications(id).map(({ network }) => network), ['instagram']);
  });
}
