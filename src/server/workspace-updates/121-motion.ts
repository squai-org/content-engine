import { INITIAL_FILES } from '../initial-files.ts';
import { MANIFEST, parseManifest } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const MANIFEST_PATH = `contexto/${MANIFEST}`;

const HEADING = /^##\s+(\S+)\s*$/;

/**
 * El manifiesto con una línea `- motion: …` al final de cada sección que tiene `reel`, con lo del reel que al
 * motion le falta: el reel animado de antes es el motion, y recibe el mismo contexto. Las líneas del reel quedan.
 */
export function withMotionEntries(text: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const sections = parseManifest(text);
  for (const [agent, keys] of Object.entries(sections)) {
    const missing = (keys.reel ?? []).filter((name) => !(keys.motion ?? []).includes(name));
    if (!missing.length) continue;
    const start = lines.findIndex((line) => HEADING.exec(line)?.[1].toLowerCase() === agent);
    if (start < 0) continue;
    const next = lines.findIndex((line, index) => index > start && HEADING.test(line));
    let end = next < 0 ? lines.length : next;
    while (end > start + 1 && !lines[end - 1].trim()) end -= 1;
    lines.splice(end, 0, `- motion: ${missing.join(', ')}`);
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
