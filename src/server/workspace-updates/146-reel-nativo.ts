import { NATIVE_SKILL, RECORDED_SKILL } from './skills-de-video.ts';
import { INITIAL_FILES } from '../initial-files.ts';
import { MANIFEST, parseManifest, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const MANIFEST_PATH = `contexto/${MANIFEST}`;

/**
 * Instala la skill genérica de composición sobre una grabación y se la da al productor, con la de composición nativa,
 * en el reel grabado. Con ambas el reel se compone en carpeta (composicion.ts); revertir devuelve el motor anterior.
 */
export const reelNativo: WorkspaceUpdate = {
  number: 146,
  title: 'Reel grabado: composición nativa con HyperFrames sobre la grabación',
  apply({ read, write }) {
    write(`.claude/skills/${RECORDED_SKILL}/SKILL.md`, assetText('146-edicion-hyperframes.md'));
    const before = read(MANIFEST_PATH) ?? INITIAL_FILES[MANIFEST_PATH];
    if (parseManifest(before).productor?.['reel-grabado']?.includes(RECORDED_SKILL)) return;
    const eol = before.includes('\r\n') ? '\r\n' : '\n';
    const lines = withSectionEntry(before.split(/\r?\n/), 'productor', `- reel-grabado: ${NATIVE_SKILL}, ${RECORDED_SKILL}`);
    if (lines) write(MANIFEST_PATH, lines.join(eol));
  },
};
