import { type Figure, profileDir, withoutAccents } from './domain.ts';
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
 * Lo que de una ficha de servicio respalda cifras: sin la sección "Lo que nunca se afirma", que
 * nombra justo lo que no se dice, y sin los datos cuya vigencia ("vigente hasta AAAA-MM-DD")
 * terminó antes de `today` (AAAA-MM-DD).
 */
export function sheetBacking(sheet: string, today: string): string {
  let forbidden = false;
  return sheet
    .split(/\r?\n/)
    .filter((line) => {
      const heading = /^#{1,6}\s+(.*)$/.exec(line);
      if (heading) forbidden = plain(heading[1]).includes('nunca se afirma');
      if (forbidden) return false;
      const until = /vigente hasta (?:el )?(\d{4}-\d{2}-\d{2})/i.exec(line)?.[1];
      return !until || until >= today;
    })
    .join('\n');
}

/** Solo se citan documentos ya autorizados. La ruta del agente nunca se abre en disco. */
export function figureSources(files: ProfileFiles, profile: string, service: string, today: string) {
  const sources = new Map<string, string>();
  const add = (name: string, text: string) => {
    sources.set(name, text);
    sources.set(`${profileDir(profile)}/${name}`, text);
  };
  for (const { name, text } of files.humanBases()) add(name, text);
  for (const { name, text } of files.serviceSheets()) {
    if (!service || name === serviceSheetName(service)) add(`servicios/${name}`, sheetBacking(text, today));
  }
  return sources;
}

const normalize = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();

/** Una coincidencia parcial en otro número, decimal o palabra no respalda la cita. */
function contains(source: string, text: string): boolean {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\d]|\\d[.,])${escaped}(?![\\p{L}\\d]|[.,]\\d)`, 'iu').test(normalize(source));
}

/** Al regenerar una parte solo se revisan las declaraciones que figuran en el texto conservado. */
export function unsupportedFigures(figures: Figure[] | undefined, texts: string[], sources: Map<string, string>): Figure[] {
  const missing = new Map<string, Figure>();
  for (const figure of figures ?? []) {
    const text = normalize(figure.text);
    if (!text || !texts.some((part) => contains(part, text))) continue;
    const source = sources.get(figure.source.trim());
    if (!source || !contains(source, text)) missing.set(text, figure);
  }
  return [...missing.values()];
}
