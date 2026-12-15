import { INITIAL_FILES } from '../initial-files.ts';
import { MANIFEST, parseManifest, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const MANIFEST_PATH = `contexto/${MANIFEST}`;

/**
 * El manifiesto con una línea `- motion: …` al final de cada sección que tiene `reel`, con lo del reel que al
 * motion le falta: el reel animado de antes es el motion, y recibe el mismo contexto. Las líneas del reel quedan.
 */
export function withMotionEntries(text: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let lines = text.split(/\r?\n/);
  const sections = parseManifest(text);
  for (const [agent, keys] of Object.entries(sections)) {
    const missing = (keys.reel ?? []).filter((name) => !(keys.motion ?? []).includes(name));
    if (!missing.length) continue;
    lines = withSectionEntry(lines, agent, `- motion: ${missing.join(', ')}`) ?? lines;
  }
  return lines.join(eol);
}

export const motion: WorkspaceUpdate = {
  number: 121,
  title: 'Motion: el reel animado recibe su propio contexto en el manifiesto',
  apply({ read, write }) {
    const before = read(MANIFEST_PATH) ?? INITIAL_FILES[MANIFEST_PATH];
    const after = withMotionEntries(before);
    if (after !== before) write(MANIFEST_PATH, after);
  },
};
