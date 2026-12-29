import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Notas mientras trabajas';
const SECTION = `${HEADING}

Antes de usar una herramienta, di en una o dos frases cortas qué encontraste o qué vas a mirar, como «Voy a mirar tu agenda y luego dejo lista la publicación». La persona las lee en el hilo mientras espera. Escríbelas en español y para ella: sin nombres de herramientas, ids ni reglas internas, y sin adelantar la respuesta. Si no aportan nada nuevo, no las escribas.`;

/** El coordinador cuenta en frases cortas qué va haciendo, y se leen entre los pasos de su respuesta. */
export const notasDeAvance: WorkspaceUpdate = {
  number: 275,
  title: 'El coordinador cuenta en notas cortas qué va haciendo',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (before && !before.includes(HEADING)) write(COORDINATOR, `${before.trimEnd()}\n\n${SECTION}\n`);
  },
};
