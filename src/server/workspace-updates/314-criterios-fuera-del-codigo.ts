import { SLIDES_SKILL } from '../laminas.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { addSections } from './307-instrucciones-fuera-del-codigo.ts';

const agent = (name: string): [string, string] => [`.claude/agents/${name}.md`, `314-${name}.md`];
const skill = (name: string): [string, string] => [`.claude/skills/${name}/SKILL.md`, `314-${name}.md`];

/** Cada documento con lo que antes le decía el código a quien lo lee. Un especialista propio no: sus instrucciones las escribe la persona. */
const SECTIONS: [string, string][] = [
  ...['coordinador', 'planner', 'productor', 'revisor'].map(agent),
  skill(SLIDES_SKILL),
  skill('edicion-youtube'),
];

/** Cómo se propone, escribe, compone y corrige se lee y se cambia en documentos. */
export const criteriosFueraDelCodigo: WorkspaceUpdate = {
  number: 314,
  title: 'Cómo se propone, escribe, compone y corrige queda en los documentos de cada agente y en sus skills',
  apply: (files) => addSections(files, SECTIONS),
};
