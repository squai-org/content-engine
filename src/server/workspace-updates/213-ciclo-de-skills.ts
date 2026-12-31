import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
/** Lo que dejó escrito la 212, que ya no es cierto. */
const OLD = '- Una skill instalada llega a los agentes desde el siguiente encargo. Todavía no se puede actualizar ni revertir: dilo si lo pide.';
/** Si ya lo nombra, alguien lo escribió a su manera y se respeta. */
const TOOL = 'proponer_estado_de_skill';

/** El coordinador aprende a actualizar, desactivar y recuperar una skill instalada. Lo que se haya cambiado a mano se conserva. */
export const cicloDeSkills: WorkspaceUpdate = {
  number: 213,
  title: 'Actualizar, desactivar y recuperar una skill instalada desde el chat',
  apply({ read, write }) {
    const coordinator = read(COORDINATOR);
    if (!coordinator || coordinator.includes(TOOL)) return;
    const text = assetText('213-coordinador.md').trimEnd();
    write(COORDINATOR, coordinator.includes(OLD) ? coordinator.replace(OLD, text) : `${coordinator.trimEnd()}\n\n## Skills instaladas\n\n${text}\n`);
  },
};
