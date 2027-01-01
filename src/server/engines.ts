import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { promisify } from 'node:util';
import type { Page } from 'playwright-core';
import { type Config, licensedPhoto, photoSources } from './config.ts';
import { PHOTO_MAX_BYTES, PHOTO_TOO_BIG, type SoundSource } from './domain.ts';
import { BACKDROP_TYPES } from './media.ts';
import { isWhole, mp4Index } from './mp4.ts';
import { videoFrames, videoSeconds, videoStill } from './video-frames.ts';
import { CAPTURES, deliveryProblems, ENTRY, type FolderRenderer, type FolderReviewer, NOT_COMPOSITION, RenderFailure, type ReviewReport } from './composicion.ts';
import { fpsNumber, outputRate, renderRate } from './video-output.ts';
import {
  decodesImage,
  encodeJpeg,
  type MediaTools,
  markFrames,
  measureImage,
  renderEnvironment,
  UnreadableMedia,
  withBrowser,
} from './render.ts';

const PHOTO_TIMEOUT_MS = 25_000;

const SOUND_TIMEOUT_MS = 30_000;

/** Baja el audio de una fuente autorizada: https, sin redirecciones y en 30 s. El tamaño y el formato los comprueba quien lo guarda. */
export const downloadSound: SoundSource = async (url) => {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(SOUND_TIMEOUT_MS) });
  if (!response.ok || !response.body) throw new Error(`La fuente respondió ${response.status}.`);
  return response.body as import('node:stream/web').ReadableStream;
};

/** Baja una imagen de una fuente con licencia y la devuelve como data URI, sin seguir redirecciones. */
export const downloadPhoto = async (url: string, sources = photoSources()): Promise<string> => {
  if (!licensedPhoto(url, sources)) {
    throw new Error(`La foto debe venir de una fuente autorizada: ${Object.keys(sources).join(', ') || 'ninguna'}.`);
  }
  const address = new URL(url);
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
/** Cuánto tiene que cambiar la imagen de un cuadro al siguiente, de 0 a 1, para contarlo como corte. */
const CUT_SCORE = 0.3;

export async function probe(config: Config, path: string, entries: string[], signal?: AbortSignal) {
  const ffprobe = join(dirname(config.ffmpegPath), 'ffprobe');
  try {
    const { stdout } = await execute(ffprobe, ['-v', 'error', ...entries, path], { signal, windowsHide: true });
    return stdout.trim();
  } catch (error) {
    signal?.throwIfAborted();
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Falta ffprobe junto a ffmpeg en el servidor.');
    const problem = `No pude verificar el video: ${(error as Error).message.slice(-400)}`;
    // Con un código de salida ffprobe corrió y rechazó el archivo; sin él, no llegó a mirarlo.
    throw typeof (error as { code?: unknown }).code === 'number' ? new UnreadableMedia(problem) : new Error(problem);
  }
}

/** El video y el audio que reciben las redes, con el índice al principio. */
const networkCodecs = (fps: string) => [
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-g', String(Math.round(fpsNumber(fps))),
  '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
  '-movflags', '+faststart',
];
/** Las curvas de un video HDR, como el de muchos teléfonos. En 8 bits sin convertirlas, los colores saldrían lavados. */
const HDR = ['arib-std-b67', 'smpte2084'];
const TO_SDR = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';
/** El tope de datos por segundo de un video que se corta o se convierte: Instagram admite hasta 25 Mbps. */
const MAX_VIDEO_BPS = 12_000_000;

function missingFfmpeg(error: NodeJS.ErrnoException): never {
  if (error.code === 'ENOENT') throw new Error('Falta ffmpeg en el servidor. Instálalo o define FFMPEG_PATH.');
  throw error;
}

/** La duración en segundos de un archivo ya normalizado, según ffmpeg. */
async function measure(config: Config, path: string, what: string, signal?: AbortSignal): Promise<number> {
  const probe = await run(config.ffmpegPath, ['-hide_banner', '-i', path], { signal });
  const time = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(probe.output);
  if (!time) throw new Error(`No pude medir la duración del ${what}.`);
  return Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]);
}

export function mediaTools(config: Config): MediaTools {
  /** Un dato de la pista de video. En el de un teléfono, que además anota su giro, ffprobe deja una coma al final. */
  const videoField = async (path: string, field: string, signal?: AbortSignal) =>
    (await probe(config, path, ['-select_streams', 'v:0', '-show_entries', `stream=${field}`, '-of', 'csv=p=0'], signal)).replace(/,+$/, '');
  const frameRate = (path: string, signal?: AbortSignal) => videoField(path, 'avg_frame_rate', signal);
  /** El paso que convierte los colores si el video es HDR; vacío si no lo es. */
  const toSdr = async (path: string, signal?: AbortSignal) => (HDR.includes(await videoField(path, 'color_transfer', signal)) ? `${TO_SDR},` : '');
  /** Le pasa una imagen del disco a una página vacía y sin red. */
  const inBrowser = <T>(path: string, look: (page: Page, data: string, mime: string) => Promise<T>) =>
    withBrowser(headlessShell(config), async (browser) =>
      look(await browser.newPage({ offline: true }), readFileSync(path).toString('base64'), BACKDROP_TYPES[extname(path).toLowerCase()]?.mime ?? ''));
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
      const sdr = await toSdr(source, signal);
      const result = await run(
        config.ffmpegPath,
        [
          '-y', '-hide_banner',
          '-i', source,
          '-map', '0:v:0', '-map', '0:a:0?',
          '-vf', `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,${sdr}fps=${fps}`,
          ...networkCodecs(fps),
          target,
        ],
        { signal },
      ).catch(missingFfmpeg);
      if (result.code !== 0 || !existsSync(target)) {
        throw new Error(`No pude leer el video subido: ${result.output.trim().slice(-400)}`);
      }
      return measure(config, target, 'video', signal);
    },

    async videoFacts(path) {
      const { streams, format } = JSON.parse(await probe(config, path, [
        '-show_entries', 'format=duration,bit_rate:stream=codec_type,codec_name,width,height,avg_frame_rate,bit_rate:stream_side_data=rotation', '-of', 'json',
      ])) as { streams: { codec_type: string; codec_name: string; width: number; height: number; avg_frame_rate: string; bit_rate?: string; side_data_list?: { rotation?: number }[] }[]; format: { duration?: string; bit_rate?: string } };
      const video = streams.find((stream) => stream.codec_type === 'video');
      const seconds = Number(format.duration);
      if (!video || !(seconds > 0)) throw new UnreadableMedia('El archivo no tiene un video que se pueda medir.');
      if (/\.(mp4|mov|m4v)$/i.test(path) && !(await isWhole(path))) throw new UnreadableMedia('El video está cortado: le falta contenido.');
      // Un teléfono guarda el video acostado y anota cuánto girarlo: la medida es la que se ve.
      const turned = video.side_data_list?.some(({ rotation = 0 }) => Math.abs(rotation) % 180 === 90);
      const [width, height] = turned ? [video.height, video.width] : [video.width, video.height];
      return { seconds, width, height, codec: video.codec_name, audio: streams.find((stream) => stream.codec_type === 'audio')?.codec_name ?? null, fps: Math.round(fpsNumber(video.avg_frame_rate) * 100) / 100, bitrate: Number(video.bit_rate ?? format.bit_rate) || 0 };
    },

    async adaptVideo(source, target, { from, seconds, maxBytes }, signal) {
      mkdirSync(dirname(target), { recursive: true });
      const rateOf = await frameRate(source, signal);
      // Un video a más de 60 cuadros queda en 60, el máximo de las redes, y no en 30.
      const fps = fpsNumber(rateOf) > 60 ? '60' : outputRate(rateOf);
      const sdr = await toSdr(source, signal);
      // Lo que cabe en el peso máximo, con un margen para el audio y el contenedor.
      const rate = Math.min(MAX_VIDEO_BPS, Math.floor((maxBytes * 8 * 0.9) / seconds) - 128_000);
      const result = await run(
        config.ffmpegPath,
        [
          '-y', '-hide_banner',
          '-ss', String(from), '-i', source, '-t', String(seconds),
          '-map', '0:v:0', '-map', '0:a:0?',
          '-vf', `${sdr}scale='trunc(min(1920,iw)/2)*2':-2,fps=${fps}`,
          ...networkCodecs(fps),
          '-maxrate', String(rate), '-bufsize', String(rate),
          target,
        ],
        { signal },
      ).catch(missingFfmpeg);
      if (result.code !== 0 || !existsSync(target)) throw new Error(`No pude preparar el video: ${result.output.trim().slice(-400)}`);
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

    opensImage: (path) => inBrowser(path, decodesImage),
    imageSize: (path) => inBrowser(path, measureImage),

    async toJpeg(source, target) {
      const jpeg = Buffer.from(await inBrowser(source, encodeJpeg), 'base64');
      if (!jpeg.length) throw new Error('El navegador no pudo convertir la imagen.');
      writeFileSync(target, jpeg);
    },


    glance: (video, folder) => videoFrames(config.ffmpegPath, video, folder),
    seconds: (video, signal) => videoSeconds(config.ffmpegPath, video, signal),
    still: (video, at, target, signal, width) => videoStill(config.ffmpegPath, video, at, target, signal, width),

    async cuts(path, signal) {
      // Reducido basta para comparar cuadros, y un video largo se recorre mucho antes.
      const { stdout } = await execute(config.ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-i', path, '-an',
        '-vf', `scale=320:-2,select='gt(scene,${CUT_SCORE})',metadata=mode=print:file=-`,
        '-f', 'null', '-',
      ], { signal, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
      return [...stdout.matchAll(/pts_time:([\d.]+)/g)].map(([, at]) => Math.round(Number(at) * 100) / 100);
    },

    async listen(path, signal, window = LISTEN_WINDOW_S) {
      const streams = await probe(config, path, ['-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0'], signal);
      if (!streams) return 'El MP4 no tiene pista de audio: está en silencio.';
      const { stdout } = await execute(config.ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-i', path, '-vn',
        '-af', `aresample=48000,asetnsamples=n=${window * 48000}:p=0,astats=metadata=1:reset=1,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-`,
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
      return `Nivel RMS del audio del MP4 por tramos de ${window} s:\n${lines.join('\n')}`;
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
        const extract = (frame: (typeof frames)[number], at: number) =>
          run(
            config.ffmpegPath,
            ['-y', '-loglevel', 'error', '-ss', String(at), '-i', video, '-frames:v', '1',
              '-vf', 'scale=1080:1920', frame.source],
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
  return async ({ dir, output, signal, onProgress, fps, workers = WORKERS, span, scratch }) => {
    const project = isolatedProject(scratch ? { ...config, dataDir: scratch } : config, dir);
    try {
      const rendered = join(project, 'salida.mp4');
      const result = await run(
        process.execPath,
        [hyperframesCli(), 'render', project, '-o', rendered, '--workers', String(workers), ...(fps ? ['--fps', renderRate(fps)] : []),
          ...(span ? ['--start', String(span.start), '--end', String(span.end)] : [])],
        {
          signal,
          // El modo experimental de un solo worker requiere una API de Canvas incompatible con algunos Chromium.
          env: { ...hyperframesEnvironment(config), ...(workers === 1 && { PRODUCER_EXPERIMENTAL_FAST_CAPTURE: 'false' }) },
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
