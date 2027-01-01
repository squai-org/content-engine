// Los casos de la evaluación: encargos reales de la base de datos, guardados fuera del repositorio. Aquí se eligen y se
// calcula lo que costaría repetirlos. Un caso no trae la pieza que salió: solo el pedido, qué salió mal y lo que costó.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Context } from '../server/context.ts';
import type { ChannelKey, Format, Item } from '../server/domain.ts';
import type { Fixture } from '../server/regression.ts';

/** Un encargo real. Comparte los campos de una pieza del set de regresión y suma su perfil y sus canales. */
export type Case = Omit<Fixture, 'agent' | 'proposal' | 'annotations'> & {
  profile_id: string;
  hook: string;
  situation: string;
  channels: ChannelKey[];
  scheduled_at: string | null;
  target_seconds: number | null;
  /** Lo que salió mal la primera vez: ajustes que pidió la persona y errores. Vacío si salió bien. */
  failed: string[];
  /** Lo que costaron sus producciones, sin los ajustes; `null` si no quedó registro. */
  cost_usd: number | null;
  /** Si es de regresión obligatoria o de exploración creativa. Al reunir, lo es el que salió mal; se cambia en `casos.json`. */
  required?: boolean;
};

/** En los casos reunidos antes de separarlos, obligatorio es el que salió mal. */
export const isRequired = (entry: Case): boolean => entry.required ?? Boolean(entry.failed?.length);

/** Anthropic recomienda empezar con 20 a 50 tareas sacadas de fallos reales. */
export const MIN_CASES = 20;
export const MAX_CASES = 50;

/** Los hechos del historial que dicen que la pieza no quedó bien a la primera: lo que la persona pidió cambiar. */
const CORRECTIONS = ['ajustes', 'regenerada'];

/** Los formatos que se repiten sin material de la persona. Un reel o una story la necesitan, y su grabación ya se borró. */
const REPEATABLE: Format[] = ['post', 'carrusel', 'motion', 'texto'];

function repeatable(item: Item): boolean {
  return Boolean(item.title.trim()) && REPEATABLE.includes(item.format) && !item.voiceover && !item.footage;
}

function toCase(store: Context['store'], item: Item): Case {
  const jobs = store.listItemJobs(item.id);
  const produced = jobs.filter((job) => job.action === 'produce').reduce((sum, job) => sum + job.cost_usd, 0);
  const failed = [
    ...store.listEvents(item.id).filter((event) => CORRECTIONS.includes(event.kind) && event.detail).map((event) => event.detail).reverse(),
    // Los errores del historial incluyen los de las redes: aquí solo cuentan los de producir la pieza.
    ...jobs.flatMap((job) => (job.status === 'failed' && job.error ? [job.error] : [])),
  ];
  return {
    id: item.id,
    origen: 'produccion',
    profile_id: item.profile_id,
    title: item.title,
    message: item.message,
    pillar: item.pillar,
    format: item.format,
    service: item.service,
    funnel: item.funnel,
    cta: item.cta,
    hook: item.hook,
    situation: item.situation,
    channels: store.listPublications(item.id).map(({ profile_id, network }) => ({ profile_id, network })),
    scheduled_at: item.scheduled_at,
    target_seconds: item.target_seconds,
    failed,
    required: failed.length > 0,
    cost_usd: produced || null,
  };
}

/** Reparte por turnos: uno de cada grupo, y otra vuelta, hasta vaciarlos. */
function interleave<T>(groups: T[][]): T[] {
  const longest = Math.max(0, ...groups.map((group) => group.length));
  return Array.from({ length: longest }, (_, index) => groups.flatMap((group) => (index < group.length ? [group[index]] : []))).flat();
}

function groupBy<T>(list: T[], key: (value: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const value of list) groups.set(key(value), [...(groups.get(key(value)) ?? []), value]);
  return [...groups.values()];
}

export type Collected = { cases: Case[]; warnings: string[] };

/**
 * Elige hasta `limit` encargos de los más recientes: reparte entre perfiles y formatos y, en cada grupo, alterna los
 * que salieron mal con los que salieron bien. `warnings` dice lo que le falta a la muestra para servir.
 */
export function collectCases(store: Context['store'], limit: number): Collected {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CASES) throw new Error(`El máximo de casos va de 1 a ${MAX_CASES}.`);
  const items = store.listItems().sort((a, b) => b.created_at.localeCompare(a.created_at));
  // Una idea que nunca se intentó producir no dice si el encargo salió bien o mal.
  const usable = items.filter(repeatable).map((item) => ({ entry: toCase(store, item), tried: item.iteration > 0 }))
    .filter(({ entry, tried }) => tried || entry.failed.length).map(({ entry }) => entry);
  const groups = groupBy(usable, (entry) => `${entry.profile_id} ${entry.format}`).map((group) =>
    interleave([group.filter((entry) => entry.failed.length), group.filter((entry) => !entry.failed.length)]));
  const cases = interleave(groups).slice(0, limit);
  const profiles = new Set(cases.map((entry) => entry.profile_id));
  const formats = new Set(cases.map((entry) => entry.format));
  const skipped = items.length - usable.length;
  return {
    cases,
    warnings: [
      cases.length < MIN_CASES ? `Hay ${cases.length} casos y hacen falta al menos ${MIN_CASES}.` : '',
      profiles.size < 2 ? 'Todos los casos son de un solo perfil.' : '',
      formats.size < 2 ? 'Todos los casos son de un solo formato.' : '',
      cases.some((entry) => entry.failed.length) ? '' : 'Ningún caso salió mal: la muestra no trae fallos reales.',
      skipped ? `${skipped} piezas quedan fuera: nunca se produjeron o dependen de una grabación, una foto o una voz de la persona.` : '',
    ].filter(Boolean),
  };
}

export type Estimate = { runs: number; usd: number; unknown: Format[]; /** De cuántos casos se sabe lo que costaron. */ known: number };

/**
 * Lo que costaría producir `runs`, un caso por intento, según lo que costó de verdad cada formato. `unknown` son los
 * formatos sin registro, que no suman: con ellos el total es un mínimo.
 */
export function estimateCost(history: Case[], runs: Case[]): Estimate {
  const average = new Map<Format, number>();
  for (const group of groupBy(history.filter((entry) => entry.cost_usd !== null), (entry) => entry.format)) {
    average.set(group[0].format, group.reduce((sum, entry) => sum + (entry.cost_usd ?? 0), 0) / group.length);
  }
  return {
    runs: runs.length,
    known: history.filter((entry) => entry.cost_usd !== null).length,
    usd: runs.reduce((sum, entry) => sum + (average.get(entry.format) ?? 0), 0),
    unknown: [...new Set(runs.map((entry) => entry.format))].filter((format) => !average.has(format)),
  };
}

export function readJson<T>(file: string): T {
  if (!existsSync(file)) throw new Error(`Falta ${file}.`);
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

/** Escribe de una vez: si el proceso se corta, queda el archivo de antes. */
export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const partial = `${file}.${randomUUID()}`;
  writeFileSync(partial, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(partial, file);
}
