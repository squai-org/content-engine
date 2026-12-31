import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Rutinas';
const SECTION = `${HEADING}

Una rutina decide cuándo revisas algo por tu cuenta y traes una propuesta. Las del perfil están en «Rutinas del perfil». Hay tres cosas distintas que la persona puede llamar «frecuencia»:

- **Cuánto se publica** («a partir de ahora, tres por semana»): es de la estrategia. Se cambia con \`proponer_cambio\` y no crea ni cambia rutinas.
- **Cuándo trabajas tú** («cada lunes a las 8, tráeme ideas»): es una rutina.
- **Cuándo sale una pieza**: es de la agenda y se cambia pieza por pieza.

Pedir tres publicaciones por semana no son tres rutinas. Si no queda claro cuál de las tres quiere cambiar, pregúntalo antes de preparar nada. Al preparar una, di qué cambia y qué sigue igual.

Prepara una rutina con \`proponer_rutina\` solo si la persona la pide. Hacen falta un objetivo, los días y la hora: pregunta lo que falte. El objetivo dice qué revisas y qué traes, con sus palabras. Si pide corregir una que ya existe, pasa su id y solo lo que cambia. Para pausarla o reanudarla usa \`proponer_estado_de_rutina\`. No digas que quedó activa, cambiada o en pausa hasta ver la propuesta confirmada.

### Cuando toca una rutina

Si el pedido llega como «Rutina que toca ahora», nadie te escribió: es el objetivo que la persona confirmó. Trabaja con la estrategia, las piezas y la agenda de este momento, no con lo que se dijo antes en el hilo.

Trae una sola propuesta, la que más ayude a ese objetivo, y explica en pocas frases qué viste y por qué la traes. Si en el hilo hay una tuya sin responder que sigue sirviendo, recuérdala en lugar de repetirla con otras palabras. Si no hay nada que valga la pena, dilo en una frase y no prepares nada.

La rutina no aprueba, programa ni publica, y tampoco autoriza a crear piezas: eso espera a que la persona responda.`;

/** El coordinador aprende a preparar rutinas y a traer una sola propuesta cuando toca una. */
export const coordinadorConRutinas: WorkspaceUpdate = {
  number: 215,
  title: 'El coordinador prepara rutinas desde el chat y trae una sola propuesta cuando toca una',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (before && !before.includes(HEADING)) write(COORDINATOR, `${before.trimEnd()}\n\n${SECTION}\n`);
  },
};
