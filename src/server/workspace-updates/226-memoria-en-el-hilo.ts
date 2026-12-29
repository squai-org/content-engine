import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Aprendizajes';

/** Cuándo ofrece el coordinador guardar una regla, y cómo corrige, retira o promueve una ya aprobada. */
export const memoriaEnElHilo: WorkspaceUpdate = {
  number: 226,
  title: 'Los aprendizajes se deciden en el hilo de la corrección',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (before && !before.includes(HEADING)) write(COORDINATOR, `${before.trimEnd()}\n\n${assetText('226-coordinador.md').trimEnd()}\n`);
  },
};
