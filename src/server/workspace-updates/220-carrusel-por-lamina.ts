import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Un carrusel por láminas';
const SECTION = `${HEADING}

Un cambio puede ser de algunas láminas o de todo el carrusel, y la persona confirma uno de los dos. «Cambia solo la portada» lleva su número en \`laminas\`: las demás láminas y el copy no se tocan. «Reorganiza el carrusel», o quitar, sumar o mover láminas, lleva \`laminas\` vacío: puede cambiar cuántas son, su orden y todo el diseño, y combinar varias referencias. En la indicación di qué se conserva.

\`lamina_citada\` es la que la persona miraba al escribir. Si pide un cambio sin decir dónde, es de esa; si nombra otra o habla del conjunto, vale lo que dice.

El copy de un canal no es de ninguna lámina: se cambia con \`corregir_texto\`.`;

/** El coordinador aprende a distinguir un cambio de unas láminas de uno de todo el carrusel. */
export const carruselPorLamina: WorkspaceUpdate = {
  number: 220,
  title: 'Desde el chat se corrige una lámina sin tocar las demás, o se rehace el carrusel entero',
  apply({ read, write }) {
    const text = read(COORDINATOR);
    if (text && !text.includes(HEADING)) write(COORDINATOR, `${text.trimEnd()}\n\n${SECTION}\n`);
  },
};
