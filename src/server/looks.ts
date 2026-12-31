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
type Capture = { file: string; second: number | null };
type Entry = { print: string; captures: Capture[] } | { seen: string };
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
  const seen = () => new Set(entries().flatMap((entry) => ('seen' in entry ? [entry.seen] : [])));
  return {
    /** La app dejó esas capturas de una composición. Todavía no las vio nadie. */
    captured: (print: string, captures: Capture[]) => add({ print, captures }),
    /** El productor recibió la imagen con esa huella. */
    saw: (file: string) => add({ seen: file }),
    clear: () => rmSync(path, { force: true }),

    /** De las láminas que se entregan (`files`, sus huellas), cuáles vio tal cual, y cuántas imágenes vio que ya no son ninguna. */
    slides(files: string[]): { seen: string[]; outdated: number } {
      const all = seen();
      return { seen: files.filter((file) => all.has(file)), outdated: [...all].filter((file) => !files.includes(file)).length };
    },

    /** Lo que vio de la composición que se entrega. */
    video(print: string): DraftLooks {
      const captures = entries().flatMap((entry) => ('captures' in entry ? entry.captures.map((capture) => ({ ...capture, current: entry.print === print })) : []));
      const shown = [...seen()].map((file) => captures.filter((capture) => capture.file === file)).filter((each) => each.length);
      const current = shown.flatMap((each) => each.filter((capture) => capture.current).slice(-1));
      return {
        seconds: [...new Set(current.flatMap(({ second }) => (second === null ? [] : [second])))].sort((a, b) => a - b),
        sheets: current.filter(({ second }) => second === null).length,
        outdated: shown.length - current.length,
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
  ].flatMap(({ path, second }) => (path && existsSync(path) ? [{ file: hashFile(path), second }] : []));
}

/** Anota cada captura de `dir` que el productor abre con `Read` y le llega. Un subagente que la abre no se la muestra a él. */
export function watchReads(log: LookLog, dir: string, cwd: string): (event: AgentEvent) => void {
  const opening = new Map<string, string>();
  return ({ kind, name, body, call, helper }) => {
    if (helper || !call) return;
    if (kind === 'tool' && name === 'Read') {
      const path = resolve(cwd, String((JSON.parse(body) as { file_path?: unknown }).file_path ?? ''));
      const inside = relative(join(dir, CAPTURES), path);
      if (inside && !inside.startsWith('..') && existsSync(path)) opening.set(call, path);
    } else if (kind === 'tool_result') {
      const path = opening.get(call);
      opening.delete(call);
      if (path && !name && existsSync(path)) log.saw(hashFile(path));
    }
  };
}
