import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { AudioMix } from './sounds.ts';
import type { Config } from './config.ts';
import { PHOTO_MAX_BYTES, PHOTO_TOO_BIG, type SoundSource } from './domain.ts';
import { mp4Index } from './mp4.ts';
import { CAPTURES, deliveryProblems, ENTRY, type FolderRenderer, type FolderReviewer, NOT_COMPOSITION, RenderFailure, type ReviewReport } from './composicion.ts';
import { animationScript } from './animacion.ts';
import { framingFilter } from './camara.ts';
import { AUDIO_BITRATE, fpsNumber, MAX_VIDEO_BITRATE, MAX_VIDEO_BYTES, outputRate, verifyOutput } from './video-output.ts';
import {
  buildCompositionHtml,
  type Composer,
  type CompositionJob,
  type MediaTools,
  type Photos,
  gsapPath,
  localGsap,
  markFrames,
  renderEnvironment,
  verifyComposition,
  withoutNetwork,
} from './render.ts';

const PHOTO_HOST = 'images.pexels.com';
const PHOTO_TIMEOUT_MS = 25_000;

/**
 * Baja la foto y la devuelve como data URI. Solo images.pexels.com, sin redirecciones, máximo 15 MB,
 * 25 s y content-type image/*; cualquier otra cosa lanza un error claro (no hay enlace remoto de respaldo).
 */
const SOUND_TIMEOUT_MS = 30_000;

/** Baja el audio de una fuente autorizada: https, sin redirecciones y en 30 s. El tamaño y el formato los comprueba quien lo guarda. */
export const downloadSound: SoundSource = async (url) => {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(SOUND_TIMEOUT_MS) });
  if (!response.ok || !response.body) throw new Error(`La fuente respondió ${response.status}.`);
  return response.body as import('node:stream/web').ReadableStream;
};

export const downloadPhoto: Photos = async (url) => {
  let address: URL | undefined;
  try {
    address = new URL(url);
  } catch {}
  if (address?.protocol !== 'https:' || address.hostname !== PHOTO_HOST) {
    throw new Error(`La foto debe venir de https://${PHOTO_HOST} (${url}).`);
  }
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error(`La descarga de la foto superó los ${PHOTO_TIMEOUT_MS / 1000} s.`)),
    PHOTO_TIMEOUT_MS,
  );
  try {
    const response = await fetch(address, { signal: controller.signal, redirect: 'error' });
    if (!response.ok) throw new Error(`No se pudo descargar la foto (${response.status}).`);
    const type = response.headers.get('content-type') ?? '';
    if (!type.toLowerCase().startsWith('image/')) {
      throw new Error(`La foto no es una imagen (content-type "${type || 'ausente'}").`);
    }
    const tooBig = () => new Error(PHOTO_TOO_BIG);
    if (Number(response.headers.get('content-length')) > PHOTO_MAX_BYTES) throw tooBig();
    if (!response.body) throw new Error('La foto llegó vacía.');
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.byteLength;
      if (size > PHOTO_MAX_BYTES) {
        await reader.cancel();
        throw tooBig();
      }
      chunks.push(part.value);
    }
    return `data:${type};base64,${Buffer.concat(chunks).toString('base64')}`;
  } catch (error) {
    // El abort llega como el motivo que le dimos; cualquier otro fallo de red pasa tal cual.
    throw controller.signal.aborted ? controller.signal.reason : error;
  } finally {
    clearTimeout(timer);
  }
};

const WORKERS = 2;
const SHELL_NAMES = ['chrome-headless-shell', 'headless_shell'];
const require = createRequire(import.meta.url);

/** `output` es el final mezclado de stdout y stderr; `stdout`, la salida estándar completa (los informes en JSON). */
type Outcome = { code: number | null; output: string; stdout: string };

function run(command: string, args: string[], options: { env?: NodeJS.ProcessEnv; signal?: AbortSignal; onOutput?: (text: string) => void } = {}) {
  return new Promise<Outcome>((done, fail) => {
    options.signal?.throwIfAborted();
    const child = spawn(command, args, {
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    let output = '';
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    const collect = (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-4000);
      options.onOutput?.(chunk.toString());
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const stop = () => {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => child.kill());
        return;
      }
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
    };
    options.signal?.addEventListener('abort', stop, { once: true });
    child.on('error', fail);
    child.on('close', (code) => {
      options.signal?.removeEventListener('abort', stop);
      if (options.signal?.aborted) fail(new Error('Ejecución cancelada.'));
      else done({ code, output, stdout });
    });
  });
}

export function findHeadlessShell(roots: string[]): string | undefined {
  for (const root of roots) {
    if (!existsSync(root)) continue;
    const builds = readdirSync(root)
      .filter((name) => name.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse();
    for (const build of builds) {
      for (const folder of readdirSync(join(root, build))) {
        for (const name of SHELL_NAMES) {
          const path = join(root, build, folder, name);
          if (existsSync(path)) return path;
        }
      }
    }
  }
  return undefined;
}

function hyperframesCli(): string {
  return join(dirname(require.resolve('hyperframes/package.json')), 'bin', 'hyperframes.mjs');
}

const HYPERFRAMES_ENV = { HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_SKIP_SKILLS: '1' };

/** El Chromium sin interfaz que usan HyperFrames y las marcas de los frames: el de la config o el de Playwright. */
function headlessShell(config: Pick<Config, 'headlessShellPath'>): string | undefined {
  return (
    config.headlessShellPath ??
    findHeadlessShell([process.env.PLAYWRIGHT_BROWSERS_PATH ?? '', join(homedir(), '.cache', 'ms-playwright')].filter(Boolean))
  );
}

const execute = promisify(execFile);
/** El tramo, en segundos, de la medición de audio que recibe el productor. */
const LISTEN_WINDOW_S = 0.5;

async function probe(config: Config, path: string, entries: string[], signal?: AbortSignal) {
  const ffprobe = join(dirname(config.ffmpegPath), 'ffprobe');
  try {
    const { stdout } = await execute(ffprobe, ['-v', 'error', ...entries, path], { signal, windowsHide: true });
    return stdout.trim();
  } catch (error) {
    signal?.throwIfAborted();
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Falta ffprobe junto a ffmpeg en el servidor.');
    throw new Error(`No pude verificar el video: ${(error as Error).message.slice(-400)}`);
  }
}

/** La duración en segundos de un archivo ya normalizado, según ffmpeg. */
async function measure(config: Config, path: string, what: string, signal?: AbortSignal): Promise<number> {
  const probe = await run(config.ffmpegPath, ['-hide_banner', '-i', path], { signal });
  const time = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(probe.output);
  if (!time) throw new Error(`No pude medir la duración del ${what}.`);
  return Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]);
}

export function mediaTools(config: Config): MediaTools {
  const frameRate = (path: string, signal?: AbortSignal) =>
    probe(config, path, ['-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate', '-of', 'csv=p=0'], signal);
  return {
    frameRate,

    async inspectVideo(path) {
      const { size: bytes } = await stat(path);
      const { faststart, audioBitrate, videoMaxBitrate } = await mp4Index(path, bytes);
      const data = await probe(config, path, [
        '-show_entries', 'stream=codec_type,codec_name,profile,width,height,pix_fmt,avg_frame_rate,bit_rate,sample_rate',
        '-of', 'json',
      ]);
      const { streams } = JSON.parse(data) as { streams: Record<string, string | number>[] };
      const video = streams.find((stream) => stream.codec_type === 'video');
      const audio = streams.find((stream) => stream.codec_type === 'audio');
      if (!video) throw new Error('El MP4 no tiene pista de video.');
      if (!audio) throw new Error('El MP4 no tiene audio AAC.');
      return {
        bytes, faststart,
        width: Number(video.width), height: Number(video.height),
        codec: String(video.codec_name), profile: String(video.profile), pixelFormat: String(video.pix_fmt),
        fps: fpsNumber(String(video.avg_frame_rate)), bitrate: Math.max(Number(video.bit_rate), videoMaxBitrate ?? 0),
        audioCodec: String(audio.codec_name), sampleRate: Number(audio.sample_rate),
        audioBitrate: audioBitrate ?? Number(audio.bit_rate),
      };
    },

    async normalize(source, target, signal) {
      mkdirSync(dirname(target), { recursive: true });
      const fps = outputRate(await frameRate(source, signal));
      const result = await run(
        config.ffmpegPath,
        [
          '-y', '-hide_banner',
          '-i', source,
          '-map', '0:v:0', '-map', '0:a:0?',
          '-vf', `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=${fps}`,
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-g', String(Math.round(fpsNumber(fps))),
          '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
          '-movflags', '+faststart',
          target,
        ],
        { signal },
      ).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') throw new Error('Falta ffmpeg en el servidor. Instálalo o define FFMPEG_PATH.');
        throw error;
      });
      if (result.code !== 0 || !existsSync(target)) {
        throw new Error(`No pude leer el video subido: ${result.output.trim().slice(-400)}`);
      }
      return measure(config, target, 'video', signal);
    },

    // Voz sola, en AAC: sin graves de ruido, con reducción de ruido leve y el volumen nivelado a la mezcla del perfil.
    async normalizeVoice(source, target, levels, signal) {
      mkdirSync(dirname(target), { recursive: true });
      const result = await run(
        config.ffmpegPath,
        [
          '-y', '-hide_banner',
          '-i', source,
          '-map', '0:a:0', '-vn',
          '-af', `highpass=f=${levels.highpass},afftdn=nr=10:nf=-40,loudnorm=I=${levels.lufs}:TP=${levels.peakDb}:LRA=11`,
          '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '1',
          '-movflags', '+faststart',
          target,
        ],
        { signal },
      ).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') throw new Error('Falta ffmpeg en el servidor. Instálalo o define FFMPEG_PATH.');
        throw error;
      });
      if (result.code !== 0 || !existsSync(target)) {
        throw new Error(`No pude leer la voz en off subida: ${result.output.trim().slice(-400)}`);
      }
      return measure(config, target, 'audio', signal);
    },

    async listen(path, signal) {
      const streams = await probe(config, path, ['-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0'], signal);
      if (!streams) return 'El MP4 no tiene pista de audio: está en silencio.';
      const { stdout } = await execute(config.ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-i', path, '-vn',
        '-af', `aresample=48000,asetnsamples=n=${LISTEN_WINDOW_S * 48000}:p=0,astats=metadata=1:reset=1,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-`,
        '-f', 'null', '-',
      ], { signal, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
      const lines: string[] = [];
      let at = 0;
      for (const line of stdout.split(/\r?\n/)) {
        const time = /pts_time:([\d.]+)/.exec(line);
        if (time) at = Number(time[1]);
        const level = /RMS_level=(-?[\d.]+|-inf)/.exec(line);
        if (level) lines.push(`${at.toFixed(1)} s: ${level[1] === '-inf' ? 'silencio' : `${Math.round(Number(level[1]))} dB`}`);
      }
      return `Nivel RMS del audio del MP4 por tramos de ${LISTEN_WINDOW_S} s:\n${lines.join('\n')}`;
    },

    async transcribe(path, signal) {
      const work = join(config.dataDir, 'cache', 'transcribe', randomUUID());
      mkdirSync(work, { recursive: true });
      try {
        const result = await run(
          process.execPath,
          [
            hyperframesCli(), 'transcribe', path,
            '--dir', work,
            '--engine', 'whisper',
            '--model', config.transcribeModel,
            '--language', config.transcribeLanguage,
            '--json',
          ],
          { signal, env: { ...process.env, ...HYPERFRAMES_ENV } },
        );
        const file = join(work, 'transcript.json');
        if (result.code !== 0 || !existsSync(file)) {
          throw new Error(`No pude transcribir el video: ${result.output.trim().slice(-500) || result.code}`);
        }
        const words = JSON.parse(readFileSync(file, 'utf8')) as { text: string; start: number; end: number }[];
        return words
          .map((word) => ({ text: String(word.text).trim(), start: Number(word.start), end: Number(word.end) }))
          .filter((word) => word.text);
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },

    // ffmpeg saca cada frame del video ya normalizado (1080×1920), con su encuadre; en Chromium, MediaPipe detecta las caras y se dibujan las marcas.
    async frames(video, instants, folder, zone, signal) {
      const raw = join(folder, 'crudos');
      mkdirSync(raw, { recursive: true });
      const frames = instants.map((instant, index) => ({
        ...instant,
        source: join(raw, `${index + 1}.png`),
        path: join(folder, `${index + 1}-${instant.element}.jpg`),
        faces: [],
      }));
      try {
        // Con acercamiento, el fotograma queda como lo muestra el render: los gráficos se ubican sobre ese encuadre.
        const extract = (frame: (typeof frames)[number], at: number) =>
          run(
            config.ffmpegPath,
            ['-y', '-loglevel', 'error', '-ss', String(at), '-i', video, '-frames:v', '1',
              '-vf', frame.framing && frame.framing.scale !== 1 ? `scale=1080:1920,${framingFilter(frame.framing)}` : 'scale=1080:1920', frame.source],
            { signal },
          );
        for (const frame of frames) {
          let result = await extract(frame, frame.at);
          // Un instante justo al final del video puede no tener frame: se toma el de medio segundo antes.
          if (!existsSync(frame.source)) result = await extract(frame, Math.max(0, frame.at - 0.5));
          if (result.code !== 0 || !existsSync(frame.source)) {
            throw new Error(`No pude sacar el frame de ${frame.at} s: ${result.output.trim().slice(-400) || result.code}`);
          }
        }
        const faces = await markFrames(headlessShell(config), frames, zone);
        signal?.throwIfAborted();
        return frames.map(({ source: _source, ...frame }, index) => ({ ...frame, faces: faces[index] ?? [] }));
      } finally {
        rmSync(raw, { recursive: true, force: true });
      }
    },
  };
}

const amplitude = (db: number) => 10 ** (db / 20);
const meter = 'ebur128=peak=sample:framelog=verbose';

/** Agrupa palabras cercanas y deja que la cama se recupere en cada pausa larga y al cierre. */
function envelope(job: CompositionJob, mix: NonNullable<AudioMix['bed']>) {
  const spans: { start: number; end: number }[] = [];
  for (const { start, end } of job.data.edit?.words ?? []) {
    const last = spans.at(-1);
    if (last && start - last.end <= mix.pause) last.end = Math.max(last.end, end);
    else spans.push({ start, end });
  }
  const speech = spans.map(({ start, end }) =>
    `clip(min(1+(t-${start})/${mix.attack},1+(${end}-t)/${mix.release}),0,1)`);
  return speech.length ? `volume='1-(1-${amplitude(mix.duckDb)})*min(1,${speech.join('+')})':eval=frame` : 'anull';
}

function levels(output: string) {
  const summary = output.split('Summary:').at(-1)!;
  const lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]);
  const peak = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]);
  if (!Number.isFinite(lufs) || !Number.isFinite(peak)) throw new Error('No se pudo medir la mezcla o el audio está en silencio.');
  return { lufs, peak };
}

/**
 * Una pista por entrada, también cuando se superponen: la voz, la cama si la pieza lleva música y cada efecto.
 * Normaliza sobre PCM y verifica el AAC decodificado.
 */
async function mixVideo(config: Config, picture: string, job: CompositionJob, voice: string[], mix: AudioMix) {
  const { duration } = job.data;
  const temp = join(config.dataDir, 'cache', 'mezcla', randomUUID());
  mkdirSync(temp, { recursive: true });
  const pcm = join(temp, 'mezcla.wav');
  const ffmpeg = async (...args: string[]) => {
    const result = await run(config.ffmpegPath, ['-hide_banner', '-nostats', '-y', ...args], { signal: job.signal });
    if (result.code !== 0) throw new Error(`Falló la mezcla de audio: ${result.output.slice(-800)}`);
    return result.output;
  };
  try {
    const format = 'aformat=sample_rates=48000:channel_layouts=stereo';
    const inputs = [...voice];
    const filters = [`[0:a:0]${format},highpass=f=${mix.highpass},apad,atrim=duration=${duration}[voice]`];
    const tracks = ['[voice]'];
    const { music, bed } = mix;
    if (music && bed) {
      inputs.push('-stream_loop', '-1', '-i', music);
      tracks.push('[bed]');
      filters.push(`[1:a:0]${format},atrim=duration=${duration},volume=${bed.bedDb}dB,${envelope(job, bed)},` +
        `afade=t=in:d=${Math.min(duration, bed.fadeIn)},afade=t=out:st=${Math.max(0, duration - bed.fadeOut)}:d=${Math.min(duration, bed.fadeOut)}[bed]`);
    }
    mix.effects.forEach(({ path, at }, i) => {
      inputs.push('-i', path);
      filters.push(`[${tracks.length}:a:0]${format},volume=${mix.effectDb}dB,adelay=${Math.round(at * 48000)}S:all=1[fx${i}]`);
      tracks.push(`[fx${i}]`);
    });
    filters.push(`${tracks.join('')}amix=inputs=${tracks.length}:duration=first:normalize=0,${meter}[mix]`);
    const raw = levels(await ffmpeg(...inputs, '-filter_complex', filters.join(';'), '-map', '[mix]', '-c:a', 'pcm_f32le', pcm));
    let gain = mix.lufs - raw.lufs;
    let ceiling = mix.peakDb;
    for (let attempt = 0; ; attempt++) {
      await ffmpeg('-i', picture, '-i', pcm, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy',
        '-af', `volume=${gain}dB,alimiter=limit=${amplitude(ceiling)}:level=false:latency=true,apad`,
        '-shortest', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', String(AUDIO_BITRATE), '-movflags', '+faststart', job.path);
      const { lufs, peak } = levels(await ffmpeg('-i', job.path, '-vn', '-af', meter, '-f', 'null', '-'));
      if (Math.abs(lufs - mix.lufs) <= 1 && peak <= mix.peakDb) return;
      if (attempt >= 3) throw new Error(`Mezcla fuera del objetivo del perfil: ${lufs} LUFS, pico ${peak} dBFS.`);
      // El AAC puede aumentar los picos. Compensa el exceso medido y el redondeo del medidor.
      if (peak > mix.peakDb) ceiling -= peak - mix.peakDb + 0.2;
      gain += mix.lufs - lufs;
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Ensambla el MP4 sin volver a codificar la imagen. La voz empieza en el recorte del plan; la voz en off, al inicio. */
async function muxVideo(config: Config, picture: string, job: CompositionJob) {
  const source = job.footage ?? job.voice ?? picture;
  const audio = await probe(config, source, ['-select_streams', 'a:0', '-show_entries', 'stream=index', '-of', 'csv=p=0'], job.signal);
  const input = audio
    ? ['-ss', String(job.data.footage?.start ?? 0), '-i', source]
    : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000'];
  // Sin voz, música ni efectos no hay nada que nivelar: el video sale con silencio.
  if (job.mix && (audio || job.mix.music || job.mix.effects.length)) return mixVideo(config, picture, job, input, job.mix);
  const mixed = await run(
    config.ffmpegPath,
    [
      '-y', '-loglevel', 'error', '-i', picture, ...input,
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy',
      '-af', 'apad', '-shortest', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', String(AUDIO_BITRATE),
      '-movflags', '+faststart', job.path,
    ],
    { signal: job.signal },
  );
  if (mixed.code !== 0) throw new Error(`ffmpeg falló: ${mixed.output.trim()}`);
}

export function videoComposer(config: Config): Composer {
  const cache = join(config.dataDir, 'cache');
  const shell = headlessShell(config);

  function compositionPage(job: CompositionJob, data = job.data) {
    const page = buildCompositionHtml(job.template, job.tokens, data, job.composition);
    if (!job.animation) return job.composition === undefined ? page : withoutNetwork(page);
    const { animation } = job;
    const start = data.beats[animation.artifact.beat - 1].start;
    return withoutNetwork(page, true).replace(/<\/body>/i, () => `<script>${animationScript(animation, start)}</script></body>`);
  }

  async function hyperframes(job: CompositionJob): Promise<void> {
    const project = join(cache, 'hyperframes', randomUUID());
    mkdirSync(project, { recursive: true });
    try {
      copyFileSync(gsapPath(), join(project, 'gsap.min.js'));
      const data = { ...job.data };
      if (job.footage && data.footage) {
        const attach = process.platform === 'win32' ? copyFileSync : symlinkSync;
        attach(job.footage, join(project, 'footage.mp4'));
        data.footage = { ...data.footage, src: 'footage.mp4' };
      }
      const page = compositionPage(job, data);
      // El audio del material se incorpora directamente en muxVideo, sin pasar por el AAC de HyperFrames.
      const html = job.footage ? page.replace(/<video\b(?=[^>]*\bsrc=["']footage\.mp4["'])/gi, '<video muted') : page;
      writeFileSync(
        join(project, 'index.html'),
        localGsap(html, '<script src="gsap.min.js"></script>'),
      );
      const picture = join(project, 'picture.mp4');
      // Reservar espacio para el búfer VBR, el audio y las tablas del MP4, también en videos largos.
      const budget = Math.floor(MAX_VIDEO_BYTES * 8 * 0.98 / (job.data.duration + 1) - AUDIO_BITRATE);
      const cap = String(Math.min(MAX_VIDEO_BITRATE, budget));
      const result = await run(
        process.execPath,
        [
          hyperframesCli(), 'render', project, '-o', picture, '--fps', job.fps,
          '--resolution', 'portrait', '--sdr', '--chroma-subsampling', '420',
          '--crf', '18', '--max-bitrate', cap, '--buffer-size', cap,
          '--workers', String(WORKERS), '--quiet',
        ],
        {
          signal: job.signal,
          env: { ...(job.animation ? renderEnvironment() : process.env), ...HYPERFRAMES_ENV, ...(shell ? { HYPERFRAMES_BROWSER_PATH: shell } : {}) },
        },
      );
      if (result.code !== 0 || !existsSync(picture)) {
        throw new Error(`HyperFrames no pudo renderizar: ${result.output.trim().slice(-600) || result.code}`);
      }
      await muxVideo(config, picture, job);
      verifyOutput(await mediaTools(config).inspectVideo(job.path), fpsNumber(job.fps));
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  }

  return async (job) => {
    mkdirSync(dirname(job.path), { recursive: true });
    if (job.scenes) {
      // El navegador dibuja el plan. FFmpeg aporta solo los fotogramas pedidos, sin depender del códec de Chromium.
      const html = buildCompositionHtml(job.template, job.tokens, job.data, job.composition);
      const page = localGsap(withoutNetwork(html), `<script>${readFileSync(gsapPath(), 'utf8')}</script>`);
      return verifyComposition(shell, page, job, async at => {
        if (!job.footage) return '';
        const { stdout } = await execute(config.ffmpegPath, [
          '-loglevel', 'error', '-ss', String(at + (job.data.footage?.start ?? 0)), '-i', job.footage,
          '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-',
        ], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, signal: job.signal, windowsHide: true });
        if (!stdout.length) throw new Error(`No se pudo capturar la escena en ${at} s.`);
        return 'data:image/png;base64,' + stdout.toString('base64');
      });
    }
    if (job.picture) {
      await muxVideo(config, job.picture, job);
      verifyOutput(await mediaTools(config).inspectVideo(job.path), fpsNumber(job.fps));
      return { frames: [] };
    }
    // Un reel animado se verifica antes del video: con errores técnicos no vale la pena renderizarlo.
    const verify = job.composition !== undefined || !!job.animation;
    if (verify) {
      const page = localGsap(
        compositionPage(job),
        `<script>${readFileSync(gsapPath(), 'utf8')}</script>`,
      );
      const verified = await verifyComposition(shell, page, job);
      job.signal?.throwIfAborted();
      if ('errors' in verified) return verified;
    }
    const deadline = job.animation && AbortSignal.timeout(job.animation.artifact.limits.renderMs);
    const signal = deadline && job.signal ? AbortSignal.any([deadline, job.signal]) : deadline ?? job.signal;
    try {
      await hyperframes({ ...job, signal });
    } catch (error) {
      if (deadline?.aborted) throw new Error('La animación agotó el tiempo de render. Puedes volver a los componentes.');
      throw error;
    }
    return { frames: verify ? job.frames : [] };
  };
}

/**
 * El navegador del render de una carpeta solo carga lo que está en ella: ni red, ni formularios, ni otra base.
 * HyperFrames sirve la carpeta en local, así que `'self'` es la carpeta y nada más.
 */
const FOLDER_POLICY = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** El porcentaje que imprime HyperFrames al avanzar (`  45%  Capturando frames`). */
const PROGRESS = /(\d{1,3})%\s+([^\r\n█░]*)/g;

/** Lo que necesitan el render y la revisión de una carpeta: la caché, el FFmpeg y el navegador. */
export type FolderConfig = Pick<Config, 'dataDir' | 'ffmpegPath' | 'headlessShellPath'>;

/** El entorno de HyperFrames: sin credenciales ni telemetría, con el FFmpeg y el navegador de la config. */
function hyperframesEnvironment(config: FolderConfig): NodeJS.ProcessEnv {
  const shell = headlessShell(config);
  return {
    ...renderEnvironment(),
    ...HYPERFRAMES_ENV,
    // Un nombre suelto (`ffmpeg`) se busca en PATH; HyperFrames solo acepta aquí una ruta.
    ...(/[\\/]/.test(config.ffmpegPath) ? { HYPERFRAMES_FFMPEG_PATH: config.ffmpegPath } : {}),
    ...(shell ? { HYPERFRAMES_BROWSER_PATH: shell } : {}),
  };
}

/**
 * Copia la carpeta de la pieza a un proyecto de la caché con la política sin red en la entrada, para que el navegador
 * de HyperFrames solo cargue lo que está en ella. Lo que no es de la composición (diagnóstico, revisión, capturas)
 * no viaja. Devuelve la carpeta del proyecto; quien la pide la borra.
 */
function isolatedProject(config: FolderConfig, dir: string): string {
  const project = join(config.dataDir, 'cache', 'hyperframes', randomUUID());
  cpSync(dir, project, { recursive: true, filter: (from) => from === dir || !NOT_COMPOSITION.includes(basename(from)) });
  const entry = join(project, ENTRY);
  if (!existsSync(entry)) {
    rmSync(project, { recursive: true, force: true });
    throw new RenderFailure(`Falta ${ENTRY} en la carpeta de la pieza.`);
  }
  const html = readFileSync(entry, 'utf8');
  const policy = `<meta http-equiv="Content-Security-Policy" content="${FOLDER_POLICY}">`;
  writeFileSync(entry, /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (head) => head + policy) : policy + html);
  return project;
}

/**
 * Renderiza la carpeta autónoma de un productor con la versión exacta de HyperFrames del proyecto y el FFmpeg local.
 * Trabaja sobre una copia aislada (`isolatedProject`): la carpeta del productor no cambia. El MP4 sale tal cual lo
 * arma HyperFrames: el audio es el que dispuso la composición, sin otra mezcla. Un fallo de la composición lanza
 * `RenderFailure` con el final de la salida como diagnóstico.
 */
export function folderRenderer(config: FolderConfig): FolderRenderer {
  return async ({ dir, output, signal, onProgress }) => {
    const project = isolatedProject(config, dir);
    try {
      const rendered = join(project, 'salida.mp4');
      const result = await run(
        process.execPath,
        [hyperframesCli(), 'render', project, '-o', rendered, '--workers', String(WORKERS)],
        {
          signal,
          env: hyperframesEnvironment(config),
          onOutput: (text) => {
            for (const [, percent, stage] of text.matchAll(PROGRESS)) onProgress?.(Math.min(100, Number(percent)), stage.trim());
          },
        },
      );
      if (result.code !== 0 || !existsSync(rendered)) {
        throw new RenderFailure(`HyperFrames no pudo renderizar: ${result.output.trim().slice(-1200) || result.code}`);
      }
      // El destino se crea al guardar: vacío durante los minutos del render, otro proceso puede haberlo borrado.
      mkdirSync(dirname(output), { recursive: true });
      copyFileSync(rendered, output);
      onProgress?.(100, 'MP4 guardado');
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  };
}

/** Las ráfagas de muestras de `hyperframes audio`: miles de números que no le dicen nada al productor. */
function withoutEnvelopes(report: unknown): unknown {
  if (Array.isArray(report)) return report.map(withoutEnvelopes);
  if (!report || typeof report !== 'object') return report;
  return Object.fromEntries(Object.entries(report).filter(([key]) => key !== 'envelope').map(([key, value]) => [key, withoutEnvelopes(value)]));
}

/**
 * Las operaciones de revisión de HyperFrames sobre la carpeta de una pieza, con la misma versión, el mismo aislamiento
 * y el mismo entorno que el render: cada una corre sobre una copia sin red y sin credenciales, y solo escribe sus
 * capturas en `.capturas/` de la carpeta. Los argumentos son siempre los del servidor: quien las pide elige instantes,
 * nunca rutas ni opciones de la consola. Una entrada que pide red o archivos de fuera no se revisa. El informe es el JSON de HyperFrames con las rutas de la copia devueltas a la
 * carpeta de la pieza.
 */
export function folderReviewer(config: FolderConfig): FolderReviewer {
  const env = hyperframesEnvironment(config);
  const cli = async (dir: string, args: (project: string) => string[], signal?: AbortSignal): Promise<ReviewReport> => {
    // HyperFrames sondea con FFmpeg, fuera del navegador y de su política, los medios que nombra el HTML: una URL de red
    // o un archivo fuera de la carpeta se leerían. Con esos problemas no corre nada y el productor recibe el motivo.
    const problems = deliveryProblems(dir);
    if (problems.length) return { ok: false, report: { error: problems.join(' ') } };
    let project: string;
    try {
      project = isolatedProject(config, dir);
    } catch (error) {
      if (error instanceof RenderFailure) return { ok: false, report: { error: error.message } };
      throw error;
    }
    try {
      const result = await run(process.execPath, [hyperframesCli(), ...args(project)], { env, signal });
      const escaped = (path: string) => JSON.stringify(path).slice(1, -1);
      const text = result.stdout.split(project).join(dir).split(escaped(project)).join(escaped(dir));
      try {
        const report = JSON.parse(text.slice(text.indexOf('{'))) as { ok?: unknown };
        return { ok: result.code === 0 && report.ok !== false, report };
      } catch {
        return { ok: false, report: { error: result.output.trim().slice(-1500) || `HyperFrames terminó con ${result.code}` } };
      }
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  };
  const captures = (dir: string, name: string) => join(dir, CAPTURES, name);
  const times = (at: number[]) => at.map((time) => String(Math.round(time * 1000) / 1000)).join(',');
  return {
    lint: (dir, signal) => cli(dir, (project) => ['lint', project, '--json'], signal),
    check: (dir, { at = [], transitions = false } = {}, signal) =>
      cli(dir, (project) => ['check', project, '--json', '--no-cache', '--budget', '4m', ...(at.length ? ['--at', times(at)] : []), ...(transitions ? ['--at-transitions'] : [])], signal),
    snapshot: (dir, { at = [] } = {}, signal) => {
      const output = captures(dir, at.length ? 'instantes' : 'revision');
      mkdirSync(output, { recursive: true });
      return cli(dir, (project) => ['snapshot', project, '--json', '-o', output, ...(at.length ? ['--at', times(at), '--no-end', '--keep'] : ['--review'])], signal);
    },
    audio: async (dir, signal) => {
      const problems = deliveryProblems(dir);
      if (problems.length) return { ok: false, report: { error: problems.join(' ') } };
      const draft = captures(dir, 'borrador.mp4');
      try {
        await folderRenderer(config)({ dir, output: draft, signal });
      } catch (error) {
        if (error instanceof RenderFailure) return { ok: false, report: { error: error.message } };
        throw error;
      }
      const result = await run(process.execPath, [hyperframesCli(), 'audio', draft, '--json'], { env, signal });
      try {
        return { ok: result.code === 0, report: { video: draft, ...(withoutEnvelopes(JSON.parse(result.stdout)) as object) } };
      } catch {
        return { ok: false, report: { video: draft, error: result.output.trim().slice(-1500) } };
      }
    },
  };
}
