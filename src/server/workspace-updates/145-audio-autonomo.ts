import { AUDIO_SKILL } from './skills-de-video.ts';
import { INITIAL_FILES } from '../initial-files.ts';
import { MANIFEST, parseManifest, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const MANIFEST_PATH = `contexto/${MANIFEST}`;

/**
 * Instala la skill de audio de la pieza y se la da al productor en el motion. Con ella el productor busca la música y
 * los efectos (Sonidos primero, fuentes autorizadas después) y escucha el MP4; revertirla vuelve a preparar todo
 * Sonidos en la carpeta sin buscar.
 */
export const audioAutonomo: WorkspaceUpdate = {
  number: 145,
  title: 'Audio de la pieza: el productor busca música y efectos y comprueba el MP4',
  apply({ read, write }) {
    write(`.claude/skills/${AUDIO_SKILL}/SKILL.md`, assetText('145-audio-de-la-pieza.md'));
    const before = read(MANIFEST_PATH) ?? INITIAL_FILES[MANIFEST_PATH];
    if (parseManifest(before).productor?.motion?.includes(AUDIO_SKILL)) return;
    const eol = before.includes('\r\n') ? '\r\n' : '\n';
    const lines = withSectionEntry(before.split(/\r?\n/), 'productor', `- motion: ${AUDIO_SKILL}`);
    if (lines) write(MANIFEST_PATH, lines.join(eol));
  },
};
