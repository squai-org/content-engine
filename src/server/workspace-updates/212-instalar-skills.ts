import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Instalar skills';

/** El coordinador aprende cuándo proponer instalar una skill. Lo que ya esté escrito se conserva. */
export const instalarSkills: WorkspaceUpdate = {
  number: 212,
  title: 'Instalar una skill desde el chat, con revisión y confirmación',
  apply({ read, write }) {
    const coordinator = read(COORDINATOR);
    if (coordinator && !coordinator.split(/\r?\n/).includes(HEADING)) write(COORDINATOR, `${coordinator.trimEnd()}\n\n${assetText('212-coordinador.md')}`);
  },
};
