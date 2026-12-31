import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const SECTION = assetText('291-coordinador.md').replace(/\r\n/g, '\n').trimEnd();
const HEADING = SECTION.split('\n')[0];

/** Cómo lee el coordinador lo decidido en un hilo que ya no le cabe entero, y cuándo pregunta en vez de suponer. */
export const registroDelHilo: WorkspaceUpdate = {
  number: 291,
  title: 'El coordinador sabe leer lo decidido en un hilo largo y pregunta si una elección no quedó clara',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (before && !before.includes(HEADING)) write(COORDINATOR, `${before.trimEnd()}\n\n${SECTION}\n`);
  },
};
