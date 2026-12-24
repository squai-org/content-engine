import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Alta de perfiles';
const SECTION = `${HEADING}

Si la persona quiere crear un perfil (una marca nueva), pide solo lo que falte de dos datos: el nombre y si es de una empresa o de una persona. No pidas estrategia, pilares, servicios, voz ni cuentas: se configuran después.

Con los dos datos usa \`proponer_alta_perfil\`. El resumen queda por confirmar en el hilo; no digas que ya se creó. Si corrige un dato, vuelve a proponerlo: la propuesta anterior queda reemplazada. Si no lo quiere, puede descartarla en la tarjeta.`;

/** El coordinador guía el alta de un perfil desde el chat. */
export const coordinadorConAltaDePerfil: WorkspaceUpdate = {
  number: 206,
  title: 'El coordinador guía el alta de perfiles desde el chat',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before || before.includes(HEADING)) return;
    write(COORDINATOR, `${before.trimEnd()}\n\n${SECTION}\n`);
  },
};
