/** La descripción de un componente es el comentario con que abre el archivo; el resto es el código. */
export function splitComponent(content: string): { description: string; code: string } {
  const match = /^<!--\n?([\s\S]*?)\n?-->\n?/.exec(content);
  return match ? { description: match[1], code: content.slice(match[0].length) } : { description: '', code: content };
}

/** Si un componente responde a la búsqueda: por su nombre o su descripción, sin distinguir mayúsculas. */
export function componentMatches(name: string, description: string, query: string): boolean {
  const wanted = query.trim().toLowerCase();
  return name.toLowerCase().includes(wanted) || description.toLowerCase().includes(wanted);
}
