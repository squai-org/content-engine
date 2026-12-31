import { type Figure, profileDir, type Spec, withoutAccents } from './domain.ts';
import type { ProfileFiles } from './insumos.ts';
import { serviceSheetName } from './workspace.ts';

export const FIGURES_SCHEMA = {
  type: 'array',
  description: 'Declara cada cifra factual escrita, con su unidad o contexto literal en text y su archivo de respaldo en source (ficha.md, servicios/nombre.md o la ruta completa del perfil). Para una amplificación también sirve "pieza". Sin cifras, lista vacía.',
  items: {
    type: 'object',
    properties: { text: { type: 'string', minLength: 1 }, source: { type: 'string' } },
    required: ['text', 'source'],
    additionalProperties: false,
  },
};

const plain = (text: string) => withoutAccents(text).toLowerCase();

/**
 * Lo que de una base o ficha respalda cifras: sin la sección "Lo que nunca se afirma", que
 * nombra justo lo que no se dice, y sin los datos cuya vigencia ("vigente hasta AAAA-MM-DD")
 * terminó antes de `today` (AAAA-MM-DD).
 */
export function sheetBacking(sheet: string, today: string): string {
  let forbiddenLevel = 0;
  return sheet
    .split(/\r?\n/)
    .filter((line) => {
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading && (!forbiddenLevel || heading[1].length <= forbiddenLevel)) {
        forbiddenLevel = plain(heading[2]).includes('nunca se afirma') ? heading[1].length : 0;
      }
      if (forbiddenLevel) return false;
      const until = /vigente hasta (?:el )?(\d{4}-\d{2}-\d{2})/i.exec(line)?.[1];
      return !until || until >= today;
    })
    .join('\n');
}

/** Solo se citan documentos ya autorizados. La ruta del agente nunca se abre en disco. */
export function figureSources(files: ProfileFiles, profile: string, service: string, today: string) {
  const sources = new Map<string, string>();
  const add = (name: string, text: string) => {
    const backing = sheetBacking(text, today);
    sources.set(name, backing);
    sources.set(`${profileDir(profile)}/${name}`, backing);
  };
  for (const { name, text } of files.humanBases()) add(name, text);
  for (const { name, text } of files.serviceSheets()) {
    if (!service || name === serviceSheetName(service)) add(`servicios/${name}`, text);
  }
  return sources;
}

/** La amplificación puede citar el contenido terminado, sin la idea ni las notas del dueño. */
export function guestSources(files: ProfileFiles, profile: string, today: string, spec: Spec | null, copies: { copy: string }[]) {
  const sources = figureSources(files, profile, '', today);
  sources.set('pieza', [
    ...(spec?.slides ?? []).flatMap(({ kicker, title, body, note }) => [kicker, title, body, note]),
    spec?.script,
    ...copies.map(({ copy }) => copy),
  ].join('\n'));
  return sources;
}

const normalize = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();

/** Una coincidencia parcial en otro número, decimal o palabra no respalda la cita. */
function literal(text: string): RegExp {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\d+−-]|\\d[.,])${escaped}(?![\\p{L}\\d]|[.,]\\d)`, 'gu');
}

const contains = (source: string, text: string): boolean => literal(text).test(normalize(source));

/** Solo al recortar una respuesta se descartan las cifras de partes que no se van a usar. */
export function figuresIn(figures: Figure[], texts: string[]): Figure[] {
  return figures.filter(({ text }) => texts.some((part) => contains(part, normalize(text))));
}

export function unsupportedFigures(figures: Figure[] | undefined, texts: string[], sources: Map<string, string>): Figure[] {
  const missing = new Map<string, Figure>();
  for (const figure of figures ?? []) {
    const text = normalize(figure.text);
    const source = sources.get(figure.source.trim());
    if (!text || !source || !contains(source, text) || !texts.some((part) => contains(part, text))) missing.set(text, figure);
  }
  return [...missing.values()];
}

const NOT_FIGURES = [/https?:\/\/\S+/g, /^\s*\d+[.)]\s/gm];
const NUMBER = /(?<![\p{L}\d#@_]|\d[.,])(?:[$€]\s?)?\d+(?:[.,:/]\d+)*(?:\s?%)?/gu;

/** Los números escritos con dígitos que ninguna cifra declarada cubre. Una cifra escrita con palabras no se detecta. */
export function undeclaredNumbers(texts: string[], declared: Figure[]): string[] {
  const known = declared.map(({ text }) => normalize(text)).filter(Boolean).sort((a, b) => b.length - a.length);
  return [...new Set(texts.flatMap((text) => {
    const clean = normalize(NOT_FIGURES.reduce((rest, pattern) => rest.replace(pattern, ' '), text));
    return known.reduce((rest, figure) => rest.replace(literal(figure), ' '), clean).match(NUMBER) ?? [];
  }))];
}
