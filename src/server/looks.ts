/**
 * Las miradas del productor mientras compone: qué capturas hizo la app de su carpeta, de qué composición eran y cuáles le
 * llegaron de verdad. Se anotan junto a la carpeta de trabajo, donde él no escribe, y al entregar se comparan con lo que sale.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { CAPTURES, filesUnder, NOT_COMPOSITION } from './composicion.ts';
import type { AgentEvent } from './agents.ts';
import { hashFile } from './insumos.ts';

/** Una captura: `second`, el instante del video, o null si es una hoja con varios. */
type Capture = { path: string; file: string; second: number | null };
/** Lo que vio: la huella de la imagen y, si es una captura, su instante y la composición. Dos instantes pueden verse igual. */
type Seen = { seen: string; print?: string; second?: number | null };
type Entry = { print: string; captures: Capture[] } | Seen;
/** Lo que vio de un video antes de entregarlo. `outdated`: imágenes de una composición que después cambió. */
export type DraftLooks = { seconds: number[]; sheets: number; outdated: number };

/** La huella de lo que se renderiza de una carpeta: sin capturas, borradores ni notas. */
export function compositionPrint(dir: string): string {
  const print = createHash('sha256');
  for (const path of filesUnder(dir).sort()) {
    if (!path.split('/').some((part) => NOT_COMPOSITION.includes(part))) print.update(path).update('\0').update(hashFile(join(dir, path)));
  }
  return print.digest('hex');
}

export function lookLog(path: string) {
  const add = (entry: Entry) => {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(entry)}\n`);
  };
  const entries = (): Entry[] =>
    (existsSync(path) ? readFileSync(path, 'utf8') : '').split('\n').filter(Boolean).flatMap((line) => {
      try {
        return [JSON.parse(line) as Entry];
      } catch {
        // Un proceso cortado pudo dejar la última línea a medias: esa mirada no consta.
        return [];
      }
    });
  const seen = () => entries().filter((entry) => 'seen' in entry);
  return {
    /** La app dejó esas capturas de una composición. Todavía no las vio nadie. */
    captured: (print: string, captures: Capture[]) => add({ print, captures }),
    /** Lo último que se capturó en esa ruta, si sigue siendo lo que hay en ella. */
    captureAt(path: string): Seen | null {
      const last = entries().flatMap((entry) => ('captures' in entry ? entry.captures.map((capture) => ({ ...capture, print: entry.print })) : [])).findLast((capture) => !relative(capture.path, path));
      return last && hashFile(path) === last.file ? { seen: last.file, print: last.print, second: last.second } : null;
    },
    /** El productor recibió esa imagen. */
    saw: (look: Seen) => add(look),
    clear: () => rmSync(path, { force: true }),

    /** De las láminas que se entregan (`files`, sus huellas), cuáles vio tal cual, y cuántas imágenes vio que ya no son ninguna. */
    slides(files: string[]): { seen: string[]; outdated: number } {
      const all = new Set(seen().map((look) => look.seen));
      return { seen: files.filter((file) => all.has(file)), outdated: [...all].filter((file) => !files.includes(file)).length };
    },

    /** Lo que vio de la composición que se entrega. */
    video(print: string): DraftLooks {
      // Abrir dos veces la misma captura es una sola mirada.
      const looks = [...new Map(seen().filter((look) => look.print).map((look) => [JSON.stringify([look.print, look.second ?? look.seen]), look])).values()];
      const current = looks.filter((look) => look.print === print);
      return {
        seconds: current.flatMap(({ second }) => (typeof second === 'number' ? [second] : [])).sort((a, b) => a - b),
        sheets: current.filter(({ second }) => typeof second !== 'number').length,
        outdated: looks.length - current.length,
      };
    },
  };
}
export type LookLog = ReturnType<typeof lookLog>;

/** Las imágenes que nombra el informe de `hyperframes snapshot` y están en el disco. */
export function capturesIn(report: unknown): Capture[] {
  const { frames, contactSheets } = (report ?? {}) as { frames?: { path?: unknown; time?: unknown }[]; contactSheets?: unknown[] };
  return [
    ...(Array.isArray(frames) ? frames : []).map(({ path, time }) => ({ path: String(path ?? ''), second: typeof time === 'number' ? time : null })),
    ...(Array.isArray(contactSheets) ? contactSheets : []).map((path) => ({ path: String(path), second: null })),
  ].flatMap(({ path, second }) => (path && existsSync(path) ? [{ path, file: hashFile(path), second }] : []));
}

/** Anota cada captura de `dir` que el productor abre con `Read` y le llega. Un subagente que la abre no se la muestra a él. */
export function watchReads(log: LookLog, dir: string, cwd: string): (event: AgentEvent) => void {
  const opening = new Map<string, { path: string; look: Seen }>();
  return ({ kind, name, body, call, helper }) => {
    if (helper || !call) return;
    if (kind === 'tool' && name === 'Read') {
      const path = resolve(cwd, String((JSON.parse(body) as { file_path?: unknown }).file_path ?? ''));
      const inside = relative(join(dir, CAPTURES), path);
      // Se anota al abrirla de qué instante y composición es: después otra captura puede ocupar su ruta.
      const look = inside && !inside.startsWith('..') && existsSync(path) ? log.captureAt(path) : null;
      if (look) opening.set(call, { path, look });
    } else if (kind === 'tool_result') {
      const opened = opening.get(call);
      opening.delete(call);
      if (opened && !name && existsSync(opened.path) && hashFile(opened.path) === opened.look.seen) log.saw(opened.look);
    }
  };
}
