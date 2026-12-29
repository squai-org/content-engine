import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { log, type Run } from './agents.ts';
import { checkFreeSpace, workOf } from './youtube-storage.ts';
import { InputError, type Transcript } from './domain.ts';
import { inspect, type Plan, type Source, validate } from './youtube-plan.ts';
import type { Tool } from './mcp.ts';
import { renderRate } from './video-output.ts';

const execute = promisify(execFile);

async function ffmpeg(run: Run, args: string[]) {
  try {
    await execute(run.ctx.config.ffmpegPath, ['-nostdin', '-v', 'error', '-y', '-filter_complex_threads', '1', ...args], { signal: run.signal, windowsHide: true });
  } catch (error) {
    run.signal?.throwIfAborted();
    log(run, 'error', 'FFmpeg', String((error as { stderr?: string }).stderr ?? '').slice(-500));
    throw new InputError('FFmpeg no pudo completar el montaje. Revisa los tramos y las pistas de audio.');
  }
}

export async function checkOutput(run: Run, path: string, duration: number, width: number, height: number) {
  const actual = await inspect(run, path);
  if (!actual.audio || actual.width !== width || actual.height !== height || Math.abs(actual.duration - duration) > 0.25) {
    throw new InputError('El MP4 no conserva la duración, las dimensiones o el audio del montaje.');
  }
}

export type Mix = { lufs: number; pico: number };
export class InvalidComposition extends InputError {}

export function frameTool(run: Run, sources: Source[], dir: string): Tool {
  let busy = false;
  return {
    name: 'fotograma',
    description: 'Extrae una captura local de una pista original para abrirla con Read. Tiempo en segundos.',
    inputSchema: { type: 'object', properties: { archivo: { type: 'integer' }, segundo: { type: 'number' } },
      required: ['archivo', 'segundo'], additionalProperties: false },
    async run({ archivo, segundo }) {
      const source = typeof archivo === 'number' && Number.isInteger(archivo) ? sources[archivo - 1] : null;
      if (!source?.image || typeof segundo !== 'number' || !Number.isFinite(segundo)
        || segundo < source.image.start || segundo >= source.image.end) throw new InputError('Revisa la pista y el instante.');
      if (busy) throw new InputError('Espera a que termine la captura anterior.');
      const path = join(dir, `pista-${archivo}-${segundo}.jpg`);
      busy = true;
      try {
        await ffmpeg(run, ['-protocol_whitelist', 'file,pipe', '-threads', '1', '-ss', String(segundo), '-i', source.path,
          '-map', '0:v:0', '-frames:v', '1', '-threads', '1', path]);
        if (!existsSync(path)) throw new InputError('No hay imagen en ese instante.');
        return { path };
      } finally { busy = false; }
    },
  };
}

// La versión instalada de HyperFrames admite --start/--end en SDR a estas frecuencias enteras.
const RANGE_FPS = [24, 25, 30, 60];
export const WINDOW_SECONDS = 60;

/** Un render local por turno de cola. Solo los archivos terminados se reutilizan tras una interrupción. */
export async function renderWindow(run: Run, dir: string, cache: string, plan: Plan, duration: number): Promise<string | null> {
  const { ctx, signal } = run;
  const count = RANGE_FPS.includes(plan.fps) ? Math.ceil(duration / WINDOW_SECONDS) : 1;
  const pieces = Array.from({ length: count }, (_, index) => index + '.mp4');
  const index = pieces.findIndex(name => !existsSync(join(cache, name)));
  if (index >= 0) {
    const start = index * WINDOW_SECONDS;
    const end = Math.min(duration, start + WINDOW_SECONDS);
    const temp = join(cache, 'render.tmp.mp4');
    const span = count === 1 ? undefined : { start, end };
    log(run, 'step', 'Render ' + (index + 1) + ' de ' + count);
    await ctx.renderFolder({ dir, output: temp, signal, fps: plan.fps, workers: 1, span, scratch: cache });
    const actual = await inspect(run, temp);
    if (actual.width !== plan.ancho || actual.height !== plan.alto || Math.abs(actual.duration - (span ? end - start : duration)) > 0.1) {
      throw new InvalidComposition('La composición cambió las dimensiones o la duración del corte aprobado.');
    }
    renameSync(temp, join(cache, pieces[index]));
    if (index + 1 < pieces.length || ctx.store.productionWaiting()) return null;
  }
  if (pieces.length === 1) return join(cache, pieces[0]);
  const list = join(cache, 'tramos.txt');
  const output = join(cache, 'imagen.mp4');
  writeFileSync(list, pieces.map(name => "file '" + name + "'").join('\n') + '\n');
  await ffmpeg(run, ['-f', 'concat', '-safe', '1', '-i', list, '-map', '0:v:0', '-c:v', 'copy', output]);
  return output;
}

export function validateMix(mix: Mix | null) {
  if (mix && (!Number.isFinite(mix.lufs) || mix.lufs < -70 || mix.lufs > -5 || !Number.isFinite(mix.pico) || mix.pico < -9 || mix.pico > 0)) {
    throw new InputError('Los niveles solicitados quedan fuera del rango de FFmpeg.');
  }
}

/** Conserva el reloj de la mezcla aprobada aunque el navegador entregue video sin pista de audio. */
export async function finish(run: Run, picture: string, recording: string, output: string, mix: Mix | null, plan: Plan, duration: number) {
  validateMix(mix);
  const audio = mix ? ['-af', `loudnorm=I=${mix.lufs}:TP=${mix.pico}`, '-ar', '48000', '-c:a', 'aac', '-aac_coder', 'fast'] : ['-c:a', 'copy'];
  const temp = join(dirname(picture), 'final.tmp.mp4');
  mkdirSync(dirname(output), { recursive: true });
  try {
    await ffmpeg(run, ['-i', picture, '-i', recording, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', ...audio, '-movflags', '+faststart', temp]);
    await checkOutput(run, temp, duration, plan.ancho, plan.alto);
    checkFreeSpace(run.ctx);
    renameSync(temp, output);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** La otra vista sincronizada solo viaja al compositor cuando la pidió en el guion. */
export async function stageAngles(run: Run, dir: string, sources: Source[], plan: Plan) {
  mkdirSync(join(dir, 'apoyos'), { recursive: true });
  for (const [index, { apoyo, duracion }] of plan.cortes.entries()) {
    if (!apoyo) continue;
    const output = join(dir, 'apoyos', (index + 1) + '.mp4');
    if (existsSync(output)) continue;
    if (run.ctx.store.productionWaiting()) return false;
    checkFreeSpace(run.ctx);
    const temp = join(dir, 'apoyos', 'pendiente.mp4');
    await ffmpeg(run, [
      '-protocol_whitelist', 'file,pipe', '-threads', '1', '-ss', String(apoyo.inicio), '-i', sources[apoyo.video - 1].path,
      '-t', String(duracion), '-map', '0:v:0', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '1',
      '-pix_fmt', 'yuv420p', temp,
    ]);
    renameSync(temp, output);
  }
  return true;
}

/** Un plano largo se procesa en partes, sin añadir cortes al guion ni cambiar el reloj de sus pistas. */
export function batches({ cortes, fps }: Plan) {
  return cortes.flatMap(cut => {
    const count = Math.ceil(cut.duracion / WINDOW_SECONDS);
    if (count === 1) return [cut];
    return Array.from({ length: count }, (_, index) => {
      const offset = Math.round(index * cut.duracion * fps / count) / fps;
      const end = index + 1 === count ? cut.duracion : Math.round((index + 1) * cut.duracion * fps / count) / fps;
      return {
        ...cut, inicio: cut.inicio + offset, duracion: end - offset,
        audios: cut.audios.map(track => ({ ...track, inicio: track.inicio + offset })),
      };
    });
  });
}

/** Un tramo a la vez. PCM intermedio evita añadir el retardo del codificador AAC en cada empalme. */
export async function assemble(run: Run, task: string, sources: Source[], plan: Plan, output: string, preview: boolean): Promise<Transcript | null> {
  const duration = Math.round(validate(plan, sources) * plan.fps) / plan.fps;
  const { fps } = plan;
  const cortes = batches(plan);
  const width = preview ? plan.anchoPrevia : plan.ancho;
  const height = preview ? plan.altoPrevia : plan.alto;
  const dir = join(workOf(run.ctx, task), 'cortes');
  mkdirSync(dir, { recursive: true });
  const list: string[] = [];
  const words: Transcript['words'] = [];
  let elapsed = 0;
  let processed = 0;
  let completed = false;
  try {
    for (const [index, cut] of cortes.entries()) {
      run.signal?.throwIfAborted();
      // Redondear el reloj acumulado evita que cientos de cortes desplacen el final.
      const at = Math.round(elapsed * fps) / fps;
      elapsed += cut.duracion;
      const seconds = Math.round(elapsed * fps) / fps - at;
      const input = (id: number, start: number) => ['-protocol_whitelist', 'file,pipe', '-threads', '1', '-ss', String(start),
        '-t', String(cut.duracion), '-i', sources[id - 1].path];
      const filters = cut.audios.map(({ archivo, inicio, ganancia }, i) => {
        for (const word of sources[archivo - 1].words) {
          if (word.start >= inicio && word.start < inicio + cut.duracion) {
            words.push({ text: word.text, start: at + word.start - inicio, end: at + Math.min(seconds, word.end - inicio) });
          }
        }
        return `[${i + 1}:a:0]aresample=48000,asetpts=PTS-STARTPTS,volume=${ganancia},apad=whole_dur=${seconds}[a${i}]`;
      });
      const mix = filters.length ? filters.map((_, i) => '[a' + i + ']').join('') + 'amix=inputs=' + filters.length + ':normalize=0' : 'anullsrc=r=48000:cl=stereo';
      const name = index + '.mkv';
      list.push("file '" + name + "'", 'duration ' + seconds);
      // La tarea y sus intervalos son inmutables. Un reintento solo repite el tramo incompleto.
      if (existsSync(join(dir, name))) continue;
      if (processed >= WINDOW_SECONDS || run.ctx.store.productionWaiting()) return null;
      checkFreeSpace(run.ctx);
      log(run, 'step', 'Montando tramo ' + (index + 1) + ' de ' + cortes.length);
      await ffmpeg(run, [
        ...input(cut.video, cut.inicio), ...cut.audios.flatMap(track => input(track.archivo, track.inicio)),
        '-filter_complex', [...filters, mix + '[out]'].join(';'), '-map', '0:v:0', '-map', '[out]',
        '-vf', `setpts=PTS-STARTPTS,fps=${renderRate(fps)},scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:${plan.fondo},setsar=1,tpad=stop_mode=clone:stop_duration=${seconds}`,
        '-t', String(seconds), '-threads', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast',
        '-c:a', 'pcm_s16le', '-ac', '2', '-ar', '48000', join(dir, 'pendiente.mkv'),
      ]);
      renameSync(join(dir, 'pendiente.mkv'), join(dir, name));
      processed += seconds;
    }
    // Reservar un turno para codificar la mezcla de una grabación larga.
    if ((processed && duration > WINDOW_SECONDS) || run.ctx.store.productionWaiting()) return null;
    const path = join(dir, 'lista.txt');
    writeFileSync(path, list.join('\n') + '\n');
    const done = join(dir, 'montaje.mp4');
    await ffmpeg(run, ['-f', 'concat', '-safe', '1', '-i', path, '-c:v', 'copy', '-c:a', 'aac', '-aac_coder', 'fast', '-movflags', '+faststart', done]);
    await checkOutput(run, done, duration, width, height);
    checkFreeSpace(run.ctx);
    mkdirSync(dirname(output), { recursive: true });
    renameSync(done, output);
    completed = true;
    return { duration, words: words.sort((a, b) => a.start - b.start) };
  } finally {
    if (completed) rmSync(dir, { recursive: true, force: true });
    else rmSync(join(dir, 'pendiente.mkv'), { force: true });
  }
}
