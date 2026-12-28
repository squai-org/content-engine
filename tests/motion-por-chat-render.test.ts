/**
 * Un motion con narración y otro sin ella, aprobados en el hilo y renderizados de verdad (#223): lo que se ve, lo que suena y
 * cuándo se contrasta con la propuesta que se aprobó. El productor es de prueba; HyperFrames y FFmpeg, los reales.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { ConversationView, ItemView, PreproductionCard } from '../src/server/domain.ts';
import { folderRenderer, mediaTools } from '../src/server/engines.ts';
import { mediaFolder } from '../src/server/media.ts';
import { activate, copies, headlessShell, login, setup, useTool } from './support.ts';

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

/** Lo que se aprueba. Los segundos son los que después se miden en el MP4. */
const SECONDS = 6;
const CHANGE = 3;
const VOICE = { from: 1, seconds: 3 };
const TONES = { music: 220, voice: 880 };
const APPROVED = {
  script: 'Un agente decide solo.',
  tomas: '',
  propuesta: [
    { titulo: 'Dirección visual', texto: `Fondo casi negro; en el segundo ${CHANGE} entra el verde de la marca.` },
    { titulo: 'Intención sonora', texto: `Música suave todo el video y un golpe seco en el segundo ${CHANGE}.` },
  ],
};

const lavfi = (path: string, source: string) => {
  mkdirSync(dirname(path), { recursive: true });
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', source, '-ar', '48000', '-ac', '2', path]);
};

/** Lo que compone el productor de prueba con lo que el servidor le dejó en la carpeta. */
function compose(dir: string): void {
  const staged = (folder: string) => readdirSync(join(dir, 'audio', folder)).filter((name) => !name.endsWith('.json')).map((name) => `audio/${folder}/${name}`);
  const [music] = staged('musica');
  const [hit] = staged('efectos').filter((name) => name.includes('golpe'));
  const voice = readdirSync(join(dir, 'audio')).includes('voz') ? staged('voz')[0] : null;
  writeFileSync(join(dir, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:1080px;height:1920px;overflow:hidden}
.escena{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:bold 120px sans-serif;color:#fff}
#a{background:#101010}#b{background:#10a040}
</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="${SECONDS}" data-width="1080" data-height="1920">
  <div id="a" class="escena clip" data-start="0" data-duration="${CHANGE}">Un agente</div>
  <div id="b" class="escena clip" data-start="${CHANGE}" data-duration="${SECONDS - CHANGE}">decide solo</div>
  <audio src="${music}" data-start="0" data-duration="${SECONDS}" data-volume="0.15"></audio>
  <audio src="${hit}" data-start="${CHANGE}" data-duration="0.3" data-volume="1"></audio>
  ${voice ? `<audio src="${voice}" data-start="${VOICE.from}" data-duration="${VOICE.seconds}" data-volume="1"></audio>` : ''}
</div>
<script src="gsap.min.js"></script>
<script>window.__timelines = { root: gsap.timeline({ paused: true }).from('#a', { opacity: 0.6, duration: 0.3 }, 0).to({}, { duration: ${SECONDS - 0.3} }) };</script></body></html>`);
}

const colorAt = (video: string, at: number) =>
  [...execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', String(at), '-i', video, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).subarray(0, 3)];

/** Cuánto suena cada tramo de una décima, en dB, solo alrededor de esa frecuencia o en total. */
function levels(video: string, tone?: number): number[] {
  const raw = execFileSync(ffmpeg, ['-loglevel', 'error', '-i', video, '-vn', ...(tone ? ['-af', `bandpass=f=${tone}:width_type=h:w=80`] : []), '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 1 << 26 });
  const samples = new Int16Array(raw.buffer, raw.byteOffset, raw.length >> 1);
  return Array.from({ length: Math.floor(samples.length / 800) }, (_, index) => {
    const slice = samples.subarray(index * 800, (index + 1) * 800);
    return 10 * Math.log10(slice.reduce((sum, value) => sum + (value / 32768) ** 2, 0) / slice.length + 1e-9);
  });
}
const mean = (values: number[], from: number, to: number) => {
  const slice = values.slice(Math.round(from * 10), Math.round(to * 10));
  return slice.reduce((sum, value) => sum + value, 0) / slice.length;
};

/** De la idea al MP4 por la API, con la aprobación del hilo. `narrated`: la persona sube su voz después de aprobar. */
async function produce(narrated: boolean) {
  let composing = '';
  let piece = '';
  const { ctx } = setup(async (input: ExecutorInput) => {
    if (input.agent === 'coordinador') {
      await useTool(input, 'mostrar_preproduccion', { pieza: piece });
      return { respuesta: 'Aquí está.', piezas: [] };
    }
    const asked = (input.schema as { properties: object }).properties;
    if ('propuesta' in asked) return { copies: copies('Copy'), rules: [], ...APPROVED };
    if ('imports' in asked) return { local: ctx.store.listSounds().map(({ id }) => id), imports: [], notas: '' };
    if (input.writable) {
      composing = input.prompt;
      compose(input.writable);
      return { copies: copies('Copy'), revision: 'Revisado.' };
    }
    return null;
  }, { FFMPEG_PATH: ffmpeg, HEADLESS_SHELL_PATH: headlessShell() ?? '' });
  const media = mediaFolder(ctx.config);
  for (const [name, source, kind] of [['tema', `sine=frequency=${TONES.music}:duration=${SECONDS}`, 'musica'], ['golpe', 'anoisesrc=d=0.3:a=0.9', 'efecto']] as const) {
    lavfi(media.path(`_musica/${name}.wav`), source);
    ctx.store.addMusic(`_musica/${name}.wav`, name, { kind, license: 'CC0' });
  }
  ctx.renderFolder = folderRenderer(ctx.config);
  // La transcripción es de prueba: el reconocimiento de voz no corre en estas pruebas.
  const words = [{ text: 'Un', start: 0, end: 0.5 }, { text: 'agente', start: 0.5, end: 2 }, { text: 'decide', start: 2, end: 2.5 }, { text: 'solo', start: 2.5, end: VOICE.seconds }];
  ctx.media = { ...mediaTools(ctx.config), transcribe: async () => words };
  activate(ctx);
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = async <T>(path: string, body: unknown = {}): Promise<T> => {
    const raw = Buffer.isBuffer(body);
    const response = await app.request(path, { method: 'POST', headers: { cookie, ...(raw ? {} : { 'content-type': 'application/json' }) }, body: raw ? new Uint8Array(body) : JSON.stringify(body) });
    const answer = (await response.json()) as T;
    assert.ok(response.ok, JSON.stringify(answer));
    return answer;
  };
  const drain = async () => { while (await ctx.queue.work()); };

  const { id } = await call<ItemView>('/api/items', { title: 'Qué es un agente', service: 'One', cta: 'Diagnóstico', profile_id: 'squai', format: 'motion', voiceover: narrated });
  const get = async <T>(path: string) => {
    const response = await app.request(path, { headers: { cookie } });
    assert.equal(response.status, 200, path);
    return await response.json() as T;
  };
  piece = id;
  if (!(await get<ItemView>(`/api/items/${id}`)).jobs?.length) await call(`/api/items/${id}/run`, { action: 'produce' });
  await drain();
  const path = `/api/profiles/squai/preproductions/${id}`;
  const chats = '/api/profiles/squai/conversations';
  const thread = await call<ConversationView>(chats, { key: crypto.randomUUID(), text: 'Muéstrame la propuesta', refs: [], attachments: [] });
  await ctx.queue.work('chat');
  const view = await get<ConversationView>(`${chats}/${thread.id}`);
  const shown = view.messages.flatMap(({ cards }) => cards).find((card) => card.type === 'preproduccion');
  assert.ok(shown, 'el hilo muestra la propuesta antes de aprobar');
  assert.deepEqual([shown.status, shown.guion, shown.parts], ['por-aprobar', APPROVED.script, APPROVED.propuesta]);
  const approved = await call<PreproductionCard>(`${path}/approve`, { version: shown.version });
  assert.equal(approved.status, narrated ? 'esperando' : 'produciendo');
  if (narrated) {
    const voice = join(ctx.config.dataDir, 'voz.wav');
    lavfi(voice, `sine=frequency=${TONES.voice}:duration=${VOICE.seconds}`);
    await call(`/api/items/${id}/voice?name=voz.wav`, readFileSync(voice));
  }
  await drain();
  const item = await get<ItemView>(`/api/items/${id}`);
  assert.equal(item.status, 'revision', item.error ?? JSON.stringify(item.jobs));
  return { video: media.path(item.assets.find((asset) => asset.endsWith('.mp4'))!), composing, item };
}

for (const narrated of [false, true]) {
  test(`el MP4 de un motion ${narrated ? 'con' : 'sin'} narración se ve y suena como se aprobó, y a tiempo`, real, async () => {
    const { video, composing, item } = await produce(narrated);
    assert.deepEqual(item.spec?.propuesta, APPROVED.propuesta);
    for (const { texto } of APPROVED.propuesta) assert.ok(composing.includes(texto), 'quien compone recibe lo aprobado');

    // Lo que se ve: casi negro hasta el cambio y verde desde ahí.
    const [before, after] = [colorAt(video, CHANGE - 0.3), colorAt(video, CHANGE + 0.3)];
    assert.ok(before.every((channel) => channel < 80), `antes del cambio: ${before}`);
    assert.ok(after[1] > 100 && after[1] > after[0] * 2, `después del cambio: ${after}`);

    // Lo que suena: música de principio a fin y el golpe justo en el cambio.
    const music = levels(video, TONES.music);
    assert.ok(Math.abs(music.length / 10 - SECONDS) < 0.4, `dura ${music.length / 10} s`);
    assert.ok(mean(music, 0.3, 0.9) > -50 && mean(music, SECONDS - 1, SECONDS - 0.3) > -50, 'la música cubre el video');
    const all = levels(video);
    const quiet = mean(all, 5, 5.7);
    assert.ok(mean(all, CHANGE, CHANGE + 0.2) > quiet + 6, `golpe ${mean(all, CHANGE, CHANGE + 0.2)} dB frente a ${quiet} dB`);

    // La voz entra y sale cuando toca; sin narración, nada suena en su frecuencia.
    const voice = levels(video, TONES.voice);
    const [silent, spoken, done] = [mean(voice, 0.2, 0.8), mean(voice, VOICE.from + 0.3, CHANGE - 0.3), mean(voice, VOICE.from + VOICE.seconds + 0.4, SECONDS - 0.4)];
    if (narrated) assert.ok(spoken > silent + 15 && spoken > done + 15, `voz ${spoken} dB; antes ${silent}, después ${done}`);
    else assert.ok(Math.abs(spoken - silent) < 6, `sin narración: ${spoken} dB frente a ${silent}`);
  });
}
