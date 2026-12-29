import { assetText } from './assets.ts';
import { SLIDES_SKILL } from '../laminas.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const SLIDES = `.claude/skills/${SLIDES_SKILL}/SKILL.md`;
const HEADING = '## Plantillas';

const FOR_COORDINATOR = assetText('276-coordinador.md').trimEnd();

const FOR_PRODUCER = assetText('276-laminas.md').trimEnd();

/** El coordinador y quien compone aprenden a elegir plantillas por su contexto y a guardarlas. Lo demás que digan sus archivos se conserva. */
export const plantillasReutilizables: WorkspaceUpdate = {
  number: 276,
  title: 'Las plantillas se eligen por su contexto y su muestra, y el diseño de una pieza se guarda como plantilla desde el chat',
  apply({ read, write }) {
    for (const [path, section] of [[COORDINATOR, FOR_COORDINATOR], [SLIDES, FOR_PRODUCER]]) {
      const text = read(path);
      if (text && !new RegExp(`^${HEADING}\\r?$`, 'm').test(text)) write(path, `${text.trimEnd()}\n\n${section}\n`);
    }
  },
};
