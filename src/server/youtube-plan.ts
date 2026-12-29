import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { log, type Run } from './agents.ts';
import { type Word, InputError } from './domain.ts';
import { probe } from './engines.ts';
import { workOf } from './youtube-storage.ts';
import type { footage } from './youtube-material.ts';

type Track = { archivo: number; inicio: number; ganancia: number };
export type Cut = { apoyo: { video: number; inicio: number } | null; video: number; inicio: number; duracion: number; audios: Track[] };
export type Plan = {
  guion: string; decisiones: string; ancho: number; alto: number; anchoPrevia: number; altoPrevia: number; fps: number;
  recursos: string[]; cortes: Cut[]; fondo: string;
};
export type Source = ReturnType<typeof footage>[number] & Awaited<ReturnType<typeof inspect>> & { words: Word[] };

const string = { type: 'string' };
const number = { type: 'number' };
const integer = { type: 'integer' };
const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const array = (items: object) => ({ type: 'array', items });
export const scriptSchema = object({
  recursos: array(string), fondo: string, pregunta: string, guion: string, decisiones: string, ancho: integer, alto: integer, anchoPrevia: integer, altoPrevia: integer, fps: number,
  cortes: array(object({ apoyo: { anyOf: [{ type: 'null' }, object({ video: integer, inicio: number })] }, video: integer, inicio: number, duracion: number, audios: array(object({ archivo: integer, inicio: number, ganancia: number })) })),
});

export async function inspect(run: Run, path: string) {
  type Stream = { codec_type: string; width: number; height: number; avg_frame_rate: string; start_time?: string; duration?: string };
  const data = await probe(run.ctx.config, path, ['-protocol_whitelist', 'file,pipe', '-show_entries', 'format=duration,start_time:stream=codec_type,width,height,avg_frame_rate,start_time,duration', '-of', 'json'], run.signal);
  const { streams, format } = JSON.parse(data) as { streams: Stream[]; format: { duration: string; start_time?: string } };
  const video = streams.find(stream => stream.codec_type === 'video');
  const duration = Number(format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new InputError('No pude medir la duración de la grabación.');
  // -ss busca desde el origen del contenedor. Algunas pistas empiezan después o terminan antes.
  function interval(stream?: Stream) {
    if (!stream) return null;
    const start = Math.max(0, Number(stream.start_time ?? format.start_time ?? 0) - Number(format.start_time ?? 0));
    const end = stream.duration ? start + Number(stream.duration) : duration;
    if (!Number.isFinite(start + end) || end <= start) throw new InputError('No pude medir una pista de la grabación.');
    return { start, end: Math.min(duration, end) };
  }
  return { duration, width: video?.width ?? 0, height: video?.height ?? 0, rate: video?.avg_frame_rate ?? '',
    image: interval(video), audio: interval(streams.find(stream => stream.codec_type === 'audio')) };
}

/** Se guarda por adjunto inmutable y configuración. Nunca se comparte entre perfiles. */
export async function analyze(run: Run, script: string, files: ReturnType<typeof footage>): Promise<Source[] | null> {
  const { config, media } = run.ctx;
  const dir = join(workOf(run.ctx, script), 'transcripciones', run.profile!);
  mkdirSync(dir, { recursive: true });
  const sources: Source[] = [];
  for (const file of files) {
    run.signal?.throwIfAborted();
    log(run, 'step', 'Analizando grabación', file.name);
    const info = await inspect(run, file.path);
    const cache = join(dir, file.id + '.json');
    const key = JSON.stringify([config.transcribeModel, config.transcribeLanguage]);
    const saved = existsSync(cache) ? JSON.parse(readFileSync(cache, 'utf8')) : null;
    let words: Word[] = [];
    if (info.audio) {
      if (saved?.key === key) words = saved.words;
      else {
        words = await media.transcribe(file.path, run.signal);
        writeFileSync(cache + '.tmp', JSON.stringify({ key, words }));
        renameSync(cache + '.tmp', cache);
      }
    }
    sources.push({ ...file, ...info, words });
    if (run.ctx.store.productionWaiting()) return null;
  }
  return sources;
}

/** Coincidencias únicas de voz. El productor decide si son la misma sesión o tomas distintas. */
export function syncHints(sources: Source[]) {
  const indices = sources.map(({ words }) => {
    const index = new Map<string, number | null>();
    for (let i = 0; i + 3 < words.length; i++) {
      const key = words.slice(i, i + 4).map(w => w.text.toLowerCase().replace(/[^\p{L}\d]/gu, '')).join(' ');
      index.set(key, index.has(key) ? null : words[i].start);
    }
    return index;
  });
  return indices.flatMap((left, i) => indices.slice(i + 1).flatMap((right, j) => {
    const matches: number[][] = [];
    for (const [phrase, time] of left) {
      const other = right.get(phrase);
      if (time != null && other != null) matches.push([time, other]);
    }
    if (!matches.length) return [];
    return [{ archivos: [i + 1, i + j + 2], coincidencias: matches.length,
      tiempos: [matches[0], matches[Math.floor(matches.length / 2)], matches.at(-1)] }];
  }));
}

export function validate(plan: Plan, sources: Source[]) {
  const { ancho, alto, anchoPrevia, altoPrevia, fps, cortes } = plan;
  if (typeof plan.fondo !== 'string' || !/^#[\da-f]{6}$/i.test(plan.fondo)) throw new InputError('Falta el color de fondo del montaje en hexadecimal.');
  if (!plan.guion?.trim() || !Array.isArray(cortes) || !cortes.length || cortes.length > 2000) throw new InputError('Revisa el guion y los tramos del montaje.');
  if (![ancho, alto, anchoPrevia, altoPrevia].every(n => Number.isInteger(n) && n > 0 && n % 2 === 0 && n <= 4096)
    || ancho * alto > 3840 * 2160 || anchoPrevia >= ancho || anchoPrevia * alto !== ancho * altoPrevia
    || !Number.isFinite(fps) || fps < 1 || fps > 60) throw new InputError('Revisa la resolución, la proporción de la previa y la frecuencia del montaje.');
  const fits = (id: number, start: number, duration: number, audio: boolean) => {
    const source = sources[id - 1];
    const interval = audio ? source?.audio : source?.image;
    if (!Number.isInteger(id) || !interval || !Number.isFinite(start) || start < interval.start
      || start + duration > interval.end + 0.001) throw new InputError('Una pista o un corte queda fuera de la grabación. Revisa sus tiempos.');
  };
  let duration = 0;
  for (const cut of cortes) {
    if (!Number.isFinite(cut.duracion) || cut.duracion < 1 / fps || !Array.isArray(cut.audios) || cut.audios.length > sources.length) throw new InputError('Tramo o pistas inválidas.');
    fits(cut.video, cut.inicio, cut.duracion, false);
    if (cut.apoyo) fits(cut.apoyo.video, cut.apoyo.inicio, cut.duracion, false);
    for (const track of cut.audios) {
      fits(track.archivo, track.inicio, cut.duracion, true);
      if (!Number.isFinite(track.ganancia) || track.ganancia < 0 || track.ganancia > 16) throw new InputError('Ganancia de audio inválida.');
    }
    duration += cut.duracion;
  }
  if (duration > sources.reduce((sum, source) => sum + source.duration, 0)) throw new InputError('La duración supera el material disponible.');
  return duration;
}
