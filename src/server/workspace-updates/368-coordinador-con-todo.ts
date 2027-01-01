import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';

/** El coordinador declara las herramientas de consultar de Claude Code y tiene tiempo para usarlas. Lo que cambió la persona se respeta. */
export const coordinadorConTodo: WorkspaceUpdate = {
  number: 368,
  title: 'El coordinador puede buscar en la web, abrir sus guías y tardar hasta 20 minutos en responder',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before) return;
    const [, header = ''] = /^---\r?\n([\s\S]*?)\r?\n---/.exec(before) ?? [];
    const opened = header.replace(/^tools: Read$/m, 'tools: Read, Glob, Grep, Skill, WebSearch, WebFetch').replace(/^maxMinutes: 5$/m, 'maxMinutes: 20');
    if (opened !== header) write(COORDINATOR, before.replace(header, () => opened));
  },
};
