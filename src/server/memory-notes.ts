/**
 * Las notas de la memoria de un perfil: qué forma tienen, qué no puede entrar en ellas y el índice que Claude Code carga al
 * empezar. Qué merece una nota lo decide el agente `memoria`; aquí se cuida que se sepa de dónde salió, que una hipótesis
 * no parezca un hecho y que lo que la persona quitó no vuelva.
 */
import { closeness, SAME } from './closeness.ts';
import { body, frontmatterText, MEMORY_INDEX } from './workspace.ts';

/** Claude Code lee del índice hasta 200 líneas o 25 KB: con estos topes cabe entero. */
export const MAX_NOTES = 60;
export const MAX_DESCRIPTION = 200;
export const MAX_NOTE = 4000;

/** El agente que las ordena. */
export const MEMORY_AGENT = 'memoria';

/** Un archivo por tema, sin carpetas. El índice no es una nota, tampoco donde el disco no distingue mayúsculas. */
export const isNoteName = (name: string) => /^[a-z0-9][a-z0-9-]*\.md$/.test(name) && name !== MEMORY_INDEX.toLowerCase();

export type Note = { title: string; description: string; hypothesis: boolean; origins: string[]; date: string; sample: string; text: string };

export function readNote(name: string, markdown: string): Note {
  const field = (key: string) => frontmatterText(markdown, key);
  const text = body(markdown);
  // Una nota que escribió la persona en el chat puede no traer encabezado.
  const first = text.split('\n').map((line) => line.replace(/^[#\-*\s]+/, '').trim()).find(Boolean) ?? '';
  return {
    title: field('name') || name.replace(/\.md$/, ''),
    description: (field('description') || first).slice(0, MAX_DESCRIPTION),
    hypothesis: field('tipo') === 'hipotesis',
    origins: field('origen').split(',').map((id) => id.trim()).filter(Boolean),
    date: field('fecha'),
    sample: field('muestra'),
    text,
  };
}

/** Lo que se lee de una nota sin abrirla. Una hipótesis lo dice siempre, con su muestra y su fecha. */
export const noteDetail = ({ description, hypothesis, sample, date }: Note) =>
  hypothesis ? `Hipótesis sin confirmar (${[sample, date].filter(Boolean).join(', ')}): ${description}` : description;

const ABOUT = `Notas de Claude sobre este perfil: qué se probó, qué corrigió la persona, qué aprobó y qué descartó.

Orientan, no mandan: si una choca con la marca o con lo que pide la persona, valen la marca y la persona. Una hipótesis es una sospecha por comprobar: no la des por hecho ni la cites como dato. Abre la que te sirva: con \`Read\` en esta carpeta o, en el chat, con \`abrir\` y el id \`memoria:memoria/<archivo>\`.`;

/** El índice sale siempre de las notas que hay: ninguna línea sobrevive a la suya. */
export function indexOf(notes: Record<string, string>): string {
  const lines = Object.entries(notes).map(([name, markdown]) => {
    const note = readNote(name, markdown);
    return `- [${note.title}](${name}): ${noteDetail(note)}`;
  });
  return `${ABOUT}\n\n${lines.join('\n')}\n`;
}

/** Un enlace llevaría a quien sí tiene web a una página ajena, y una etiqueta podría cerrar el bloque en que llega la nota. */
const FOREIGN = /https?:|www\.|<\/?[a-z!][^>]*>/i;
const METRIC = '(?:alcance|guardados|compartidos|visualizaciones|me gusta|comentarios|conversiones)';
/** Cómo se cuenta un resultado: con una cifra, con cuánto cambió una métrica o diciendo qué rinde más. */
const RESULT = new RegExp(`\\d[\\d.,]*\\s*(?:%|por ciento|veces (?:más|menos|mejor|peor)|(?:de )?${METRIC})|${METRIC}\\s*(?:de|:|=)?\\s*\\d|(?:duplic|triplic|multiplic)\\p{L}+[^.]*${METRIC}|(?:doble|triple|mitad) de ${METRIC}|\\brind\\p{L}+ (?:más|menos|mejor|peor)`, 'iu');

/** Lo que ninguna nota lleva, la escriba quien la escriba. */
export function contentProblem(markdown: string): string | null {
  if (markdown.length > MAX_NOTE) return `pasa de ${MAX_NOTE} caracteres: divídela por tema`;
  if (FOREIGN.test(markdown)) return 'lleva un enlace o una etiqueta de código';
  return null;
}

/** Por qué no sirve una nota que escribió el agente; null si sirve. `own`: si puede salir de ese origen. */
export function noteProblem(name: string, markdown: string, own: (id: string) => boolean): string | null {
  const { origins, hypothesis, date, sample, text } = readNote(name, markdown);
  const field = (key: string) => frontmatterText(markdown, key);
  if (!field('name') || !field('description')) return 'le falta `name` o `description` en el encabezado';
  if (field('description').length > MAX_DESCRIPTION) return `su \`description\` pasa de ${MAX_DESCRIPTION} caracteres`;
  if (!['nota', 'hipotesis'].includes(field('tipo'))) return 'su `tipo` debe ser `nota` o `hipotesis`';
  if (!text) return 'está vacía: para quitarla, ponla en `retiradas`';
  const foreign = origins.filter((id) => !own(id));
  if (!origins.length || foreign.length) return `en \`origen\` van los id de las piezas de donde sale, tal como llegaron${foreign.length ? `; no existe ${foreign.join(', ')}` : ''}`;
  if (hypothesis && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/\d/.test(sample))) return 'es una hipótesis y le falta su `fecha` (AAAA-MM-DD) o su `muestra` (cuántas publicaciones)';
  if (!hypothesis && RESULT.test(`${field('name')}\n${field('description')}\n${text}`)) return 'cuenta un resultado con cifras: eso es una `hipotesis`, con su fecha y su muestra';
  return contentProblem(markdown);
}

/** El origen de lo que dijo la persona sin hablar de una pieza. */
export const PERSON = 'persona';

/** Las frases y los puntos de un texto, tal como están escritos. */
const sentences = (text: string) => text.split(/(?<=[.!?…])\s+|\n+/).filter((sentence) => /\p{L}/u.test(sentence));
const plain = (sentence: string) => sentence.replace(/^[#\-*>\s]+/, '').replace(/\s+/g, ' ').trim();

/** Lo que dice una nota, frase por frase: quitar una de un párrafo no quita las que quedaron. */
export const ideas = (markdown: string): string[] =>
  [...new Set([frontmatterText(markdown, 'description'), body(markdown)].flatMap(sentences).map(plain))];

/** Si algo de la nota de antes ya no se lee en la de ahora. Sumarle piezas de origen no quita nada. */
export function loses(before: string, after: string): boolean {
  const lines = (markdown: string) => markdown.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('origen:'));
  const now = new Set(lines(after));
  return lines(before).some((line) => !now.has(line));
}

const NEGATION = /(?<!\p{L})(?:no|sin|nunca|jamás|ni|evita|evitar)(?!\p{L})/iu;
const numbers = (text: string) => (text.match(/\d+/g) ?? []).join(' ');

/** Cuánto se parecen dos ideas, de 0 a 1. «Usa emojis» y «no uses emojis» comparten palabras y dicen lo contrario. */
function likeness(a: string, b: string): number {
  if (NEGATION.test(a) !== NEGATION.test(b)) return 0;
  if (numbers(a) && numbers(b) && numbers(a) !== numbers(b)) return 0;
  const [longer, shorter] = [a, b].map((text) => text.toLowerCase().replace(/[.!?…]+$/, '')).sort((one, other) => other.length - one.length);
  if (shorter.split(' ').length >= 3 && longer.includes(shorter)) return 1;
  return closeness(a, b);
}

/** Si una idea dice lo mismo que algo que la persona quitó. */
export const repeats = (idea: string, forgotten: string[]): boolean => forgotten.some((old) => old === idea || likeness(idea, old) >= SAME);

/** La idea de una nota que repite algo que la persona quitó. Lo que ya dicen las notas vigentes (`kept`) se puede mover y reescribir. */
export function returning(name: string, markdown: string, kept: string[], forgotten: string[]): string | null {
  return [readNote(name, markdown).title, ...ideas(markdown)].find((idea) => {
    if (kept.includes(idea)) return false;
    const now = Math.max(0, ...kept.map((other) => likeness(idea, other)));
    return forgotten.some((old) => old === idea || (likeness(idea, old) >= SAME && likeness(idea, old) > now));
  }) ?? null;
}

/** La nota sin las frases que dicen eso; null si no queda nada que decir. */
export function without(markdown: string, forgotten: string): string | null {
  const says = (sentence: string) => repeats(plain(sentence), [forgotten]);
  if (says(frontmatterText(markdown, 'description'))) return null;
  const text = body(markdown);
  const left = sentences(text).filter(says).reduce((rest, sentence) => rest.replace(sentence, ''), text);
  if (left === text) return markdown;
  const tidy = left.replace(/^[ \t]*[-*]?[ \t]*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  return tidy ? `${markdown.slice(0, markdown.lastIndexOf(text))}${tidy}\n` : null;
}
