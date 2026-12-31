import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Especialistas propios';
const ATTENDANTS = 'contexto/encargos.md';

/** Cuándo encarga el coordinador a un especialista del perfil, cómo da de alta uno y dónde dice quién atiende cada encargo. */
export const especialistasPropios: WorkspaceUpdate = {
  number: 214,
  title: 'Especialistas propios de cada perfil y quién atiende cada encargo',
  apply({ read, write }) {
    if (read(ATTENDANTS) === null) write(ATTENDANTS, assetText('214-encargos.md'));
    const before = read(COORDINATOR);
    if (before && !before.includes(HEADING)) write(COORDINATOR, `${before.trimEnd()}\n\n${assetText('214-coordinador.md').trimEnd()}\n`);
  },
};
