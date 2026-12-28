import { PROPOSAL_SKILL } from './skills-de-video.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

/**
 * Instala la skill con la que se escribe la preproducción de video: guion, tomas y propuesta de composición. Con ella
 * una sola aprobación deja la pieza lista; revertirla devuelve la preproducción anterior.
 */
export const propuestaDeComposicion: WorkspaceUpdate = {
  number: 148,
  title: 'Preproducción de video: guion, tomas y propuesta de composición con una sola aprobación',
  apply({ write }) {
    write(`.claude/skills/${PROPOSAL_SKILL}/SKILL.md`, assetText('148-propuesta-de-composicion.md'));
  },
};
