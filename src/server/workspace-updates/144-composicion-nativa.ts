import { NATIVE_SKILL } from './skills-de-video.ts';
import { INITIAL_FILES } from '../initial-files.ts';
import { MANIFEST, parseManifest, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const MANIFEST_PATH = `contexto/${MANIFEST}`;

/**
 * Instala la skill genérica de composición nativa con HyperFrames y se la da al productor en el motion. Con ella el
 * motion sin voz se compone en carpeta (composicion.ts); revertir la actualización devuelve el motor anterior.
 */
export const composicionNativa: WorkspaceUpdate = {
  number: 144,
  title: 'Motion sin voz: composición nativa con HyperFrames en la carpeta de la pieza',
  apply({ read, write }) {
    write(`.claude/skills/${NATIVE_SKILL}/SKILL.md`, assetText('144-composicion-hyperframes.md'));
    const before = read(MANIFEST_PATH) ?? INITIAL_FILES[MANIFEST_PATH];
    if (parseManifest(before).productor?.motion?.includes(NATIVE_SKILL)) return;
    const eol = before.includes('\r\n') ? '\r\n' : '\n';
    const lines = withSectionEntry(before.split(/\r?\n/), 'productor', `- motion: ${NATIVE_SKILL}`);
    if (lines) write(MANIFEST_PATH, lines.join(eol));
  },
};
