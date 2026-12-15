import { readFileSync } from 'node:fs';
import { profileDir, SISTEMA_DE_VIDEO } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

export const MIX_VALUES = readFileSync(new URL('./assets/133-mezcla.md', import.meta.url), 'utf8');

export const disenoSonoro: WorkspaceUpdate = {
  number: 133,
  title: 'Diseño sonoro y mezcla del video grabado',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      const path = `${profileDir(id)}/${SISTEMA_DE_VIDEO.document}`;
      write(path, addValues(read(path) ?? '# Sistema de video\n', MIX_VALUES));
    }
    const path = 'contexto/manifiesto.md';
    const before = read(path);
    const after = before?.replace(/^([ \t]*-[ \t]+reel-grabado:[^\r\n]*)/gm, line =>
      line.split(/[:,]/).some(token => token.trim() === 'diseno-sonoro')
        ? line : line.trimEnd() + (line.trimEnd().endsWith(':') ? ' ' : ', ') + 'diseno-sonoro');
    if (after && after !== before) write(path, after);
    write('.claude/skills/diseno-sonoro/SKILL.md', readFileSync(new URL('./assets/133-diseno-sonoro.md', import.meta.url), 'utf8'));
  },
};
