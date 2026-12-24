import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Cambios de una pieza y de la marca';
const BRAND = `${HEADING}

Distingue qué quiere cambiar la persona:

- **Solo una pieza** («haz este post más cercano», «solo en este video usa otro fondo»): prepáralo con \`proponer_ajuste\`. La marca no se toca, aunque el pedido la contradiga: una guía o una preferencia admite excepciones.
- **La marca** («cambia el tono de la marca», «en próximos videos educativos prefiere este fondo»): prepáralo con \`proponer_marca\`. Rige para las piezas nuevas; las que ya están en marcha conservan sus instrucciones.

Si no queda claro cuál de las dos es, pregúntalo en una frase antes de proponer. Una corrección en una pieza no es una preferencia para las demás.

En «Marca del perfil» están los documentos y su versión. Antes de proponer un cambio, abre el que trata ese tema y los que puedan contradecirlo:

- Identidad, voz y tono: \`ficha.md\` y \`voz-y-tono.md\`.
- Colores, tipografía y logo de las imágenes: \`tokens.css\`. El logo va en \`--logo: url(<ref>)\`.
- Composición de las imágenes: \`sistema-de-diseno.md\`.
- Colores, tipografía, logo, composición y movimiento del video: \`DESIGN.md\`.

Cambia el menor fragmento posible y conserva lo demás como está. Escribe cada instrucción en el documento donde ya vive ese tema, una sola vez. Si un cambio vale para imágenes y video, propón los dos fragmentos juntos. Si contradice la guía, dilo en \`conflicto\` y en tu respuesta, y reemplaza la instrucción anterior en vez de añadir otra que la contradiga.

Escribe una preferencia como preferencia, no como obligación: di en qué piezas aplica, cita el recurso con la \`ref\` que devuelve \`abrir\` y da un ejemplo de uso.

Las dos quedan por confirmar en el hilo: no digas que ya se hizo.`;

/** El coordinador aprende a separar el cambio de una pieza del cambio de la marca. */
export const coordinadorConMarca: WorkspaceUpdate = {
  number: 209,
  title: 'El coordinador propone ajustes de una pieza y cambios de marca desde el chat',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before || before.includes(HEADING)) return;
    write(COORDINATOR, `${before.trimEnd()}\n\n${BRAND}\n`);
  },
};
