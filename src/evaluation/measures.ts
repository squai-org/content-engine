// Cuánto se parecen las piezas entre sí, y qué tan segura es una diferencia entre dos versiones.
//
// El coseno entre textos es la medida de consistencia que documenta Anthropic, que lo calcula sobre embeddings
// (https://platform.claude.com/docs/en/test-and-evaluate/develop-tests). Aquí se calcula sobre las palabras con contenido,
// para no sumar otro modelo: nota palabras y arranques repetidos, no la misma idea dicha de otra forma. La huella visual
// es propuesta de este proyecto: nota la misma composición (dónde hay claro y oscuro), no el mismo estilo.
//
// Las diferencias se comparan caso a caso y con intervalo, como recomienda Anthropic para que la dificultad de cada caso
// no cuente y para no contar como pruebas independientes los intentos de un mismo caso
// (https://www.anthropic.com/research/statistical-approach-to-model-evals).
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { allText, opening, type Piece } from './piece.ts';
import type { Trial } from './runs.ts';

export const isVideo = (file: string) => extname(file) === '.mp4';

function wordCounts(text: string): Map<string, number> {
  const plain = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const counts = new Map<string, number>();
  for (const word of plain.match(/\p{L}{4,}/gu) ?? []) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

/** El coseno entre dos textos por sus palabras con contenido: 1 si usan las mismas, 0 si no comparten ninguna. `null` si alguno no tiene. */
export function textSimilarity(a: string, b: string): number | null {
  const left = wordCounts(a);
  const right = wordCounts(b);
  if (!left.size || !right.size) return null;
  const size = (counts: Map<string, number>) => Math.sqrt([...counts.values()].reduce((sum, count) => sum + count * count, 0));
  const shared = [...left].reduce((sum, [word, count]) => sum + count * (right.get(word) ?? 0), 0);
  return shared / (size(left) * size(right));
}

/** Huella visual de 64 bits: si cada zona de una cuadrícula de 9×8 es más clara que la siguiente. */
export function visualHash(ffmpeg: string, image: string): bigint {
  const { status, stdout, stderr } = spawnSync(ffmpeg, ['-v', 'error', '-i', image, '-frames:v', '1', '-vf', 'scale=9:8:flags=area,format=gray', '-f', 'rawvideo', '-']);
  if (status !== 0 || stdout.length !== 72) throw new Error(`No se pudo leer ${image}: ${String(stderr).trim()}`);
  let hash = 0n;
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) hash = (hash << 1n) | (stdout[row * 9 + column] > stdout[row * 9 + column + 1] ? 1n : 0n);
  }
  return hash;
}

/** De 0 a 1, la parte de la huella que coincide. */
export function hashSimilarity(a: bigint, b: bigint): number {
  const different = (a ^ b).toString(2).replaceAll('0', '').length;
  return 1 - different / 64;
}

/** Los instantes de un video que se miran, repartidos en su duración. */
export const FRAMES = 6;

/** Deja en `folder` los fotogramas de un video, para mirarlo sin reproducirlo. */
export function videoFrames(ffmpeg: string, video: string, folder: string): string[] {
  // Sin ffprobe: `thumbnail` no reparte y `fps` pide la duración, que ffmpeg dice al abrir el archivo.
  const info = spawnSync(ffmpeg, ['-hide_banner', '-i', video], { encoding: 'utf8' }).stderr;
  const [, hours, minutes, seconds] = /Duration: (\d+):(\d+):([\d.]+)/.exec(info) ?? [];
  const duration = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  if (!(duration > 0)) throw new Error(`No se pudo leer la duración de ${video}.`);
  const { status, stderr } = spawnSync(ffmpeg, ['-v', 'error', '-y', '-i', video, '-vf', `fps=${FRAMES}/${duration},scale=540:-2`, '-frames:v', String(FRAMES), join(folder, 'cuadro-%d.jpg')], { encoding: 'utf8' });
  if (status !== 0) throw new Error(`No se pudieron sacar fotogramas de ${video}: ${stderr.trim()}`);
  return readdirSync(folder).filter((name) => /^cuadro-\d+\.jpg$/.test(name)).sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).map((name) => join(folder, name));
}

const mean = (values: number[]): number | null => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

export type Interval = { mean: number; low: number; high: number; cases: number };

/** El promedio de un valor por caso con su intervalo del 95 %; sin dos casos no hay intervalo. */
export function interval(values: number[]): Interval | null {
  const average = mean(values);
  if (average === null || values.length < 2) return null;
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
  const margin = 1.96 * Math.sqrt(variance / values.length);
  return { mean: average, low: average - margin, high: average + margin, cases: values.length };
}

export const MEASURES = ['apertura', 'texto', 'imagen'] as const;
export type Measure = (typeof MEASURES)[number];
/** Con qué se compara cada pieza: los otros intentos del mismo caso, otros casos del mismo perfil y formato, o lo que el perfil ya hizo. */
export const REFERENCES = ['mismo caso', 'otros casos', 'recientes'] as const;
export type Reference = (typeof REFERENCES)[number];

export type Seen = { trial: Trial; hashes: bigint[] };

function similarity(measure: Measure, a: { piece: Piece; hashes: bigint[] }, b: { piece: Piece; hashes: bigint[] }): number | null {
  if (measure === 'apertura') return textSimilarity(opening(a.piece), opening(b.piece));
  if (measure === 'texto') return textSimilarity(allText(a.piece), allText(b.piece));
  const pairs = Math.min(a.hashes.length, b.hashes.length);
  return mean(Array.from({ length: pairs }, (_, index) => hashSimilarity(a.hashes[index], b.hashes[index])));
}

export type Similarity = { measure: Measure; reference: Reference; /** Por caso, el parecido promedio de sus intentos. */ byCase: Map<string, number> };

/** El parecido de una corrida, por medida y referencia. Un valor alto con otros casos o con lo reciente es rigidez. */
export function similarities(seen: Seen[], recent: Piece[]): Similarity[] {
  const past = recent.map((piece) => ({ piece, hashes: [] as bigint[] }));
  const others: Record<Reference, (one: Seen) => { piece: Piece; hashes: bigint[] }[]> = {
    'mismo caso': (one) => seen.filter((other) => other !== one && other.trial.case_id === one.trial.case_id).map((other) => ({ piece: other.trial.piece, hashes: other.hashes })),
    'otros casos': (one) => seen.filter((other) => other.trial.case_id !== one.trial.case_id && other.trial.piece.profile_id === one.trial.piece.profile_id && other.trial.piece.format === one.trial.piece.format).map((other) => ({ piece: other.trial.piece, hashes: other.hashes })),
    recientes: (one) => past.filter((other) => other.piece.profile_id === one.trial.piece.profile_id),
  };
  return MEASURES.flatMap((measure) => REFERENCES.map((reference) => {
    const byCase = new Map<string, number[]>();
    for (const one of seen) {
      const values = others[reference](one).flatMap((other) => similarity(measure, { piece: one.trial.piece, hashes: one.hashes }, other) ?? []);
      const average = mean(values);
      if (average !== null) byCase.set(one.trial.case_id, [...(byCase.get(one.trial.case_id) ?? []), average]);
    }
    return { measure, reference, byCase: new Map([...byCase].map(([id, values]) => [id, mean(values) as number])) };
  })).filter((entry) => entry.byCase.size);
}

/** La diferencia `b - a` caso a caso, con su intervalo. Solo cuentan los casos que están en las dos. */
export function pairedDifference(a: Map<string, number>, b: Map<string, number>): Interval | null {
  return interval([...a].flatMap(([id, value]) => (b.has(id) ? [(b.get(id) as number) - value] : [])));
}
