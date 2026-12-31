/** El Markdown de una respuesta que todavía se escribe: lo que quedó abierto en la última línea se cierra o se espera. */
export function closeMarkdown(source: string): string {
  const start = source.lastIndexOf('\n') + 1;
  let line = source
    .slice(start)
    // Un enlace, o una marca que no se sabe si abre o cierra, aparece cuando está completo.
    .replace(/\[[^\]]*(\]\([^)]*)?$/, '')
    .replace(/\[[^\]]*\]$/, '')
    .replace(/[*`]+$/, '');
  if ((line.match(/\*\*/g) ?? []).length % 2) line = `${line.trimEnd()}**`;
  if ((line.match(/`/g) ?? []).length % 2) line = `${line}\``;
  return source.slice(0, start) + line;
}

/** Cuánto tomó algo: «12 s», «1 min 5 s». */
export function spent(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min${seconds % 60 ? ` ${seconds % 60} s` : ''}` : `${seconds} s`;
}

/** Lo que se lee de un vistazo en una tarjeta. */
const GLANCE = 120;
/** Una frase más corta que esto no dice nada por sí sola. */
const SENTENCE = 12;

/** Una línea sin las marcas del Markdown. */
const bare = (line: string) => line.replace(/^\s*(#{1,6}|>|[-*•])\s+/, '').replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
const linesOf = (text: string) => text.split('\n').map(bare).filter(Boolean);

/** Un texto como se lee, para saber si dos dicen lo mismo. */
export const plain = (text: string): string => linesOf(text).join(' ');

/** De un texto de cualquier largo, lo que se lee de un vistazo: su primera línea y, si no cabe, las frases que quepan. */
export function glance(text: string): string {
  const [first = '', ...rest] = linesOf(text);
  // Los dos puntos anuncian algo que aquí no se ve.
  const line = rest.length ? first.replace(/:$/, '') : first;
  if (line.length <= GLANCE) return line;
  const start = line.slice(0, GLANCE + 1);
  const end = [...start.matchAll(/[.!?…][»”")]?(?=\s)/g)].map((match) => match.index + match[0].length).at(-1) ?? 0;
  return end >= SENTENCE ? start.slice(0, end) : `${start.replace(/\s+\S*$/, '')}…`;
}

const ITEM = /^\s*([-*]|\d+\.)\s+/;
/** Un texto escrito en líneas, como Markdown que las conserva: cada una es su párrafo, menos las de una lista. */
export const paragraphs = (text: string): string =>
  text.trim().split('\n').map((line, index, all) => (index && line.trim() && all[index - 1].trim() && !(ITEM.test(line) && ITEM.test(all[index - 1])) ? `\n${line}` : line)).join('\n');
