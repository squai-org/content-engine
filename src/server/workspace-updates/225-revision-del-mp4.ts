import { assetText } from './assets.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Un video por instantes';

/** El coordinador aprende a pedir los cambios de un video en el instante que señaló la persona. */
export const revisionDelMp4: WorkspaceUpdate = {
  number: 225,
  title: 'Desde el chat se corrige un video en el instante que se señala y se vuelve a una versión anterior',
  apply({ read, write }) {
    const text = read(COORDINATOR);
    if (text && !new RegExp(`^${HEADING}\\r?$`, 'm').test(text)) write(COORDINATOR, `${text.trimEnd()}\n\n${assetText('225-coordinador.md').trimEnd()}\n`);
  },
};
