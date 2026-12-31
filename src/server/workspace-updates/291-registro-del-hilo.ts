import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Cuando el hilo es largo';

/** Cómo lee el coordinador lo decidido en un hilo que ya no le cabe entero, y cuándo pregunta. Lo que ya esté escrito se conserva. */
export const registroDelHilo: WorkspaceUpdate = {
  number: 291,
  title: 'El coordinador lee lo decidido en un hilo largo y pregunta si una elección no quedó clara',
  apply({ read, write }) {
    const coordinator = read(COORDINATOR);
    if (coordinator && !coordinator.split(/\r?\n/).includes(HEADING)) write(COORDINATOR, `${coordinator.trimEnd()}\n\n${assetText('291-coordinador.md')}`);
  },
};
