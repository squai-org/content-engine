import { GUIDE } from '../domain.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { parseManifest, withSectionEntry } from '../workspace.ts';
import { assetText } from './assets.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Guías de marca';
const MANIFEST_PATH = 'contexto/manifiesto.md';

/** El coordinador recibe guías de marca, y cada agente del manifiesto, la que rige en su perfil. */
export const guiasDeMarca: WorkspaceUpdate = {
  number: 210,
  title: 'La guía de marca que entrega la persona rige en su perfil y conserva el original',
  apply({ read, write }) {
    const coordinator = read(COORDINATOR);
    if (coordinator && !coordinator.includes(HEADING)) write(COORDINATOR, `${coordinator.trimEnd()}\n\n${assetText('210-coordinador.md').trimEnd()}\n`);
    const before = read(MANIFEST_PATH);
    if (!before) return;
    let lines = before.split(/\r?\n/);
    for (const [agent, section] of Object.entries(parseManifest(before))) {
      if (!Object.values(section).flat().includes(GUIDE)) lines = withSectionEntry(lines, agent, `- todos: ${GUIDE}`) ?? lines;
    }
    const after = lines.join(before.includes('\r\n') ? '\r\n' : '\n');
    if (after !== before) write(MANIFEST_PATH, after);
  },
};
