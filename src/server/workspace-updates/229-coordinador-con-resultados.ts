import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Resultados';
const SECTION = `${HEADING}

Cuando la persona pregunte cómo van sus publicaciones, usa \`consultar_resultados\`: por intervalo, red y cuenta, o pieza. Solo alcanza este perfil; para otro, indica que abra el chat de ese perfil. La tarjeta del hilo muestra las cifras, su fuente, las fechas y los enlaces: resume lo importante sin repetirla.

Cero es un resultado medido; sin datos o inaccesible no es cero. No compares como si fueran la misma cosa cifras de cuentas distintas. No deduzcas conversiones de una palabra clave ni pongas categorías a piezas sin clasificar.

Si las cifras apoyan un siguiente paso, proponlo en \`sugerencia\` repitiendo la misma consulta. Es solo una sugerencia: no llames a \`encargar_idea\` hasta que la persona lo pida.`;

/** El coordinador aprende a consultar resultados. Lo demás que diga su archivo se conserva. */
export const coordinadorConResultados: WorkspaceUpdate = {
  number: 229,
  title: 'El coordinador consulta resultados desde el chat',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before || before.includes(HEADING)) return;
    write(COORDINATOR, `${before.trimEnd()}\n\n${SECTION}\n`);
  },
};
