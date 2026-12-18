import { profileDir } from '../domain.ts';
import { videoComponents } from '../initial-files.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

/** Las actualizaciones históricas instalan la biblioteca aun al arrancar un workspace vacío. */
export const videoSinPlantilla: WorkspaceUpdate = {
  number: 143,
  title: 'Composición de video desde el motor y las skills del perfil',
  apply({ profiles, read, write, remove }) {
    for (const { id } of profiles) {
      const path = profileDir(id) + '/templates/componentes.html';
      // Solo la copia exacta de fábrica. El lote conserva el original para revertir.
      if (read(path) === videoComponents(id)) remove(path);
    }
    const path = '.claude/skills/video-reel/SKILL.md';
    const skill = read(path);
    const instruction = 'En template usa componentes.html para motion.';
    if (skill?.includes(instruction)) write(path, skill.replace(instruction, 'El motor compone el motion según las skills elegidas.'));
  },
};
