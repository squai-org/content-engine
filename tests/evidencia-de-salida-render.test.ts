/**
 * La evidencia de los archivos que salen (#295) con Chromium, HyperFrames y FFmpeg de verdad: un carrusel visto byte por byte y un
 * MP4 del que solo se vieron capturas del borrador. El productor es de prueba y nada se envía.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Context } from '../src/server/context.ts';
import type { MediaReport, ReviewCheck } from '../src/server/domain.ts';
import { folderRenderer, folderReviewer, mediaTools } from '../src/server/engines.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { mediaReport } from '../src/server/output-review.ts';
import { inspect } from '../src/server/output-review.ts';
import { slidesRenderer } from '../src/server/render.ts';
import { answerMcp } from '../src/server/revision.ts';
import { pieceOutput } from '../src/server/scheduling.ts';
import { copies, headlessShell, produceNew, proposal, setup } from './support.ts';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const shell = headlessShell();
const ready = shell && spawnSync(ffmpeg, ['-version']).status === 0 && process.env.SKIP_REAL_RENDER !== '1';
const real = { skip: ready ? false : 'sin Chromium o FFmpeg local, o SKIP_REAL_RENDER=1', timeout: 300_000 };

async function scene(compose: (input: ExecutorInput & { writable: string }) => Promise<object>) {
  const env = setup(async (input) => (input.writable ? compose(input as ExecutorInput & { writable: string }) : structuredClone(proposal)), { FFMPEG_PATH: ffmpeg, HEADLESS_SHELL_PATH: shell ?? '' }, { composes: true });
  const { ctx } = env;
  const tools = mediaTools(ctx.config);
  ctx.renderSlides = slidesRenderer(shell);
  ctx.renderFolder = folderRenderer(ctx.config);
  ctx.media = { ...ctx.media, imageSize: tools.imageSize, videoFacts: tools.videoFacts, listen: tools.listen };
  env.instagram.connected = true;
  return ctx;
}
async function make(ctx: Context, format: 'carrusel' | 'motion') {
  const item = await produceNew(ctx, lifecycle.create(ctx, { title: 'Una idea', format, profile_id: 'squai' }).id);
  assert.equal(item.status, 'revision', item.error ?? '');
  return { id: item.id, files: item.assets.map((asset) => mediaFolder(ctx.config).path(asset)) };
}
const output = async (ctx: Context, id: string) => {
  await inspect(ctx, id);
  return pieceOutput(ctx, id);
};
const report = async (ctx: Context, id: string) => {
  await output(ctx, id);
  return mediaReport(ctx, ctx.store.getItem(id)!, ctx.store.listPublications(id)[0]) as MediaReport;
};
const of = ({ checks }: MediaReport, aspect: ReviewCheck['aspect']) => checks.find((check) => check.aspect === aspect) as ReviewCheck;

test('las láminas que mostró la herramienta son las mismas que salen, y una cortada a la mitad impide confirmar', real, async () => {
  const ctx = await scene(async (input) => {
    proposal.slides.forEach(({ kicker, title, body }, index) => writeFileSync(join(input.writable, `lamina-${index + 1}.html`),
      `<!doctype html><html><body style="margin:0;background:#123;color:#fff;font:60px sans-serif"><p>${kicker}</p><h1>${title.replace(/\[\[|\]\]/g, '')}</h1><p>${body}</p></body></html>`));
    const server = input.servers?.find(({ name }) => name === 'laminas') as { url: string; headers: Record<string, string> };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ver', arguments: { laminas: [1, 2, 3] } } });
    await (await fetch(server.url, { method: 'POST', headers: { ...server.headers, 'content-type': 'application/json' }, body })).json();
    return { revision: 'Miré tres.' };
  });
  const { id, files } = await make(ctx, 'carrusel');
  const shown = await report(ctx, id);
  assert.match(of(shown, 'archivo').evidence, /4 láminas de 1080 × 1350/);
  assert.match(of(shown, 'imagen').evidence, /Vio las láminas 1, 2 y 3 de 4\. No consta que viera la lámina 4\./);
  writeFileSync(files[0], readFileSync(files[0]).subarray(0, 300));
  assert.match((await output(ctx, id)).blocked ?? '', /La lámina 1 no se puede abrir/);
});

test('de un MP4 real constan su medida, el instante visto en el borrador y el audio; cortado, no se confirma', real, async () => {
  const ctx = await scene(async (input) => {
    execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=3', '-ar', '48000', '-ac', '2', join(input.writable, 'tono.wav')]);
    writeFileSync(join(input.writable, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:1080px;height:1920px;overflow:hidden}#a{position:absolute;inset:0;background:#10a040}</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="3" data-width="1080" data-height="1920"><div id="a" class="clip" data-start="0" data-duration="3"></div><audio src="tono.wav" data-start="0" data-duration="3" data-volume="1"></audio></div>
<script src="gsap.min.js"></script><script>window.__timelines = { root: gsap.timeline({ paused: true }).to({}, { duration: 3 }) };</script></body></html>`);
    const { args } = input.servers?.find(({ name }) => name === 'hyperframes') as { args: string[] };
    const { dir, looks } = JSON.parse(args[1]) as { dir: string; looks: string };
    const reply = (await answerMcp(folderReviewer(ctx.config), dir, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'snapshot', arguments: { at: [1.5] } } }, false, looks)) as { result: { content: { text: string }[] } };
    const [{ path }] = (JSON.parse(reply.result.content[0].text) as { frames: { path: string }[] }).frames;
    input.onEvent?.({ kind: 'tool', name: 'Read', body: JSON.stringify({ file_path: path }), call: 'una' });
    input.onEvent?.({ kind: 'tool_result', name: '', body: '', call: 'una' });
    return { copies: copies('Copy'), figures: [], guion: 'Un color.', revision: 'Miré el centro.' };
  });
  const { id, files } = await make(ctx, 'motion');
  const shown = await report(ctx, id);
  assert.match(of(shown, 'archivo').evidence, /1080 × 1920, 3(,\d)? s/);
  assert.match(of(shown, 'imagen').evidence, /el instante 1,5 s de un borrador igual\. No vio el video final/);
  assert.match(of(shown, 'audio').evidence, /Se oye bien/);
  writeFileSync(files[0], readFileSync(files[0]).subarray(0, 200));
  assert.match((await output(ctx, id)).blocked ?? '', /El video no se puede abrir/);
});
