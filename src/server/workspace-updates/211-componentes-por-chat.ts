import { assetText } from './assets.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Componentes de marca';

const SECTION = assetText('211-coordinador.md').trimEnd();

/** El coordinador aprende a crear, cambiar, retirar y recuperar componentes desde el chat. Lo demás que diga su archivo se conserva. */
export const componentesPorChat: WorkspaceUpdate = {
  number: 211,
  title: 'Los componentes de marca se crean, se cambian y se recuperan desde el chat',
  apply({ read, write }) {
    const text = read(COORDINATOR);
    if (text && !new RegExp(`^${HEADING}\\r?$`, 'm').test(text)) write(COORDINATOR, `${text.trimEnd()}\n\n${SECTION}\n`);
  },
};
