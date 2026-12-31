import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';
import { VIDEO_ANALYSIS } from './skills-de-video.ts';

/** Cada documento con lo que gana: lo que antes le decía el código a quien lo lee. */
const SECTIONS: [string, string][] = [
  ['.claude/agents/coordinador.md', '307-coordinador.md'],
  // Quienes buscan en la web. Un especialista propio no: sus instrucciones las escribe la persona.
  ...['planner', 'productor', 'revisor', 'explorador'].map((agent): [string, string] => [`.claude/agents/${agent}.md`, '307-web.md']),
  ...Object.values(VIDEO_ANALYSIS).map(({ skill }): [string, string] => [`.claude/skills/${skill}/SKILL.md`, `307-${skill}.md`]),
];

/** Añade a cada documento las secciones que no tiene. Una que ya tiene, con ese título, es de la persona. */
export function addSections({ read, write }: Parameters<WorkspaceUpdate['apply']>[0], documents: [string, string][]): void {
  for (const [path, asset] of documents) {
    const before = read(path);
    if (before === null) continue;
    const lines = before.split(/\r?\n/);
    const missing = assetText(asset).replace(/\r\n/g, '\n').trimEnd().split(/\n(?=## )/).filter((section) => !lines.includes(section.split('\n')[0]));
    if (missing.length) write(path, `${before.trimEnd()}\n\n${missing.map((section) => section.trimEnd()).join('\n\n')}\n`);
  }
}

/** Cómo actuar cuando falta un dato queda escrito donde la persona lo lee y lo cambia. */
export const instruccionesFueraDelCodigo: WorkspaceUpdate = {
  number: 307,
  title: 'Qué hacer cuando no se puede leer, ver u oír algo queda en los documentos de cada agente y en las skills de video',
  apply: (files) => addSections(files, SECTIONS),
};
