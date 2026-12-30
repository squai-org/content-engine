import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const RECEIVES = 'Recibes la estrategia, las fichas de servicio y las piezas del perfil';
const HEADING = '## Estrategia, fichas y referencias por confirmar';
const SECTION = `${HEADING}

De la estrategia y las fichas recibes dónde están, no su texto. Ábrelas con \`buscar\` y \`abrir\` cuando la respuesta o el encargo dependan de ellas. No respondas de memoria ni supongas lo que dicen.

Cuando la persona decida sobre algo de «Referencias por confirmar», prepáralo así:

- Un servicio que corresponde a una ficha que ya existe: \`proponer_resolver_pendientes\` con \`enlazar\`. Si varias fichas pueden ser, pregunta cuál.
- Un dato que no quiere usar: \`proponer_resolver_pendientes\` con \`descartar\`.
- Un dato que quiere usar y la estrategia no incluye: \`proponer_cambio\` en la estrategia, con el nombre tal como está.
- Un servicio sin ficha que quiere conservar: \`proponer_cambio\` para crearla, solo con lo que diga la persona.

Hasta que confirme, vale lo vigente: no digas que ya se resolvió.`;

/** El coordinador abre la estrategia y las fichas en vez de recibirlas, y resuelve lo que quedó por confirmar. */
export const coordinadorResuelvePendientes: WorkspaceUpdate = {
  number: 234,
  title: 'El coordinador abre la estrategia y las fichas cuando las necesita, y resuelve desde el chat lo que falta confirmar',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before) return;
    const text = before.replace(RECEIVES, 'Recibes dónde están la estrategia y las fichas de servicio, y las piezas del perfil');
    const after = text.includes(HEADING) ? text : `${text.trimEnd()}\n\n${SECTION}\n`;
    if (after !== before) write(COORDINATOR, after);
  },
};
