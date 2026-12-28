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
