import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

/** La skill de edición gana una sección. Si ya tiene una con ese título, es de la persona y no se toca. */
export const ganchoContraintuitivo: WorkspaceUpdate = {
  number: 310,
  title: 'El montaje de YouTube propone un gancho contraintuitivo',
  apply({ read, write }) {
    const skill = '.claude/skills/edicion-youtube/SKILL.md';
    const before = read(skill);
    const section = assetText('310-gancho-contraintuitivo.md').trimEnd();
    if (before === null || before.split(/\r?\n/).includes(section.split(/\r?\n/)[0])) return;
    write(skill, `${before.trimEnd()}\n\n${section}\n`);
  },
};
