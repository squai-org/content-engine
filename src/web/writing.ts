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

/** Lo que cabe sin que la tarjeta pida desplazarse. */
const LETTERS = 240;
const LINES = 3;

/** El comienzo de un texto largo: sus primeras líneas y, si aun así no cabe, hasta la última palabra que quepa. Uno corto va entero. */
export function opening(text: string, lines = 1): string {
  const whole = text.trim();
  if (whole.length <= LETTERS && whole.split('\n').length <= LINES) return whole;
  const written = whole.split('\n').filter((line) => line.trim());
  // Una línea que termina en dos puntos solo anuncia: se ve también lo que anuncia.
  const start = written.slice(0, written[lines - 1]?.trimEnd().endsWith(':') ? Math.max(lines + 1, LINES) : lines).join('\n');
  return start.length <= LETTERS ? start : `${start.slice(0, LETTERS).replace(/\s+\S*$/, '')}…`;
}

/** Un texto hecho de frases, una por línea: todas, sin que una sola llene la tarjeta. Si son muchas faltan las de en medio, porque la última dice a qué llega. */
const STATEMENTS = 8;
export function statements(text: string): string {
  const all = text.trim().split('\n').map((line) => (line.length > LETTERS ? opening(line) : line));
  return (all.length > STATEMENTS ? [...all.slice(0, STATEMENTS - 2), '…', all.at(-1)] : all).join('\n');
}
