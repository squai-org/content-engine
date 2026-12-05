// Cifras con unidad o peso comercial: las que no pueden aparecer en una pieza sin respaldo. Se
// usan para verificar lo que escribe el productor y, más adelante, los aprendizajes.
import { withoutAccents } from './domain.ts';

/** Una cifra encontrada en un texto: cómo estaba escrita, su valor y la categoría de su unidad. */
export type Figure = { text: string; value: number; unit: string };

const NUMBER = String.raw`(\d+(?:[.,]\d+)*)`;
const SCALE = String.raw`(?:\s*(mil|mill[oó]n|millones))?`;
// Una cifra no empieza en medio de una palabra ni de otro número, y su unidad no sigue de largo.
const START = String.raw`(?<![\p{L}\d.,])`;
const END = String.raw`(?![\p{L}\d])`;

/** Cada forma de escribir una cifra, con la unidad que le corresponde. */
const PATTERNS: { pattern: RegExp; unit: (match: RegExpExecArray) => string }[] = [
  { pattern: new RegExp(`${START}${NUMBER}\\s*(?:%|por\\s+ciento${END})`, 'giu'), unit: () => 'porcentaje' },
  {
    pattern: new RegExp(`(?<!\\p{L})(?:US\\$|USD|COP|MXN|EUR|€|\\$)\\s*${NUMBER}${SCALE}${END}`, 'giu'),
    unit: () => 'moneda',
  },
  {
    pattern: new RegExp(`${START}${NUMBER}${SCALE}\\s*(?:de\\s+)?(?:d[oó]lares|USD|euros|EUR|pesos|COP|MXN)${END}`, 'giu'),
    unit: () => 'moneda',
  },
  { pattern: new RegExp(`${START}${NUMBER}\\s*(?:veces|x)${END}`, 'giu'), unit: () => 'veces' },
  {
    pattern: new RegExp(`${START}${NUMBER}\\s*(minutos?|min|horas?|d[ií]as?|semanas?|mes(?:es)?|años?)${END}`, 'giu'),
    unit: (match) => match[2],
  },
  {
    pattern: new RegExp(
      `${START}${NUMBER}${SCALE}\\s+(?:\\p{L}+\\s+)?(personas|clientes|empresas|estudiantes|alumnos|docentes|profesores)${END}`,
      'giu',
    ),
    unit: (match) => match[3],
  },
];

const UNITS: Record<string, string> = {
  min: 'minutos',
  minuto: 'minutos',
  hora: 'horas',
  dia: 'días',
  dias: 'días',
  semana: 'semanas',
  mes: 'meses',
  ano: 'años',
  anos: 'años',
  alumnos: 'estudiantes',
  profesores: 'docentes',
};

const plain = (text: string) => withoutAccents(text).toLowerCase();

function unitOf(raw: string): string {
  const key = plain(raw);
  return UNITS[key] ?? raw.toLowerCase();
}

/**
 * Lee un número con separadores de miles o decimales en cualquiera de los dos estilos: "1.200",
 * "1,200" y "1200" valen lo mismo; "2,5" y "2.5" también. Con los dos separadores, el último es
 * el decimal; con uno solo, es de miles si se repite o si lo siguen exactamente tres dígitos.
 */
function parseNumber(raw: string): number {
  const separators = raw.match(/[.,]/g) ?? [];
  if (!separators.length) return Number(raw);
  const last = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','));
  const mixed = new Set(separators).size > 1;
  const thousands = !mixed && (separators.length > 1 || raw.length - last - 1 === 3);
  if (thousands) return Number(raw.replace(/[.,]/g, ''));
  return Number(`${raw.slice(0, last).replace(/[.,]/g, '')}.${raw.slice(last + 1)}`);
}

function scaleOf(raw: string | undefined): number {
  if (!raw) return 1;
  return plain(raw) === 'mil' ? 1000 : 1_000_000;
}

/** Las cifras del texto, en orden de aparición. Los números sin unidad (conteos, numeración, fechas) no cuentan. */
export function extractFigures(text: string): Figure[] {
  const found: (Figure & { start: number; end: number })[] = [];
  for (const { pattern, unit } of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const scale = match.slice(2).find((group) => group && /^(mil|mill)/i.test(group));
      found.push({
        text: match[0].trim(),
        value: parseNumber(match[1]) * scaleOf(scale),
        unit: unitOf(unit(match)),
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const figures: Figure[] = [];
  let reached = -1;
  for (const { start, end, ...figure } of found) {
    if (start < reached) continue;
    figures.push(figure);
    reached = end;
  }
  return figures;
}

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

const keyOf = (figure: Figure) => `${figure.value} ${figure.unit}`;

/** Las cifras de `texts` que no aparecen en ninguna fuente, sin repetir: mismo valor y misma categoría de unidad. */
export function unsupportedFigures(texts: string[], sources: string[]): Figure[] {
  const backed = new Set(sources.flatMap(extractFigures).map(keyOf));
  const seen = new Set<string>();
  return texts.flatMap(extractFigures).filter((figure) => {
    const key = keyOf(figure);
    if (backed.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
