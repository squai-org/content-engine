import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
/** La 222 dejaba en pregunta cualquier video. Si la persona cambió la frase, se queda la suya. */
const ASKED: [string, string] = [
  'Si manda un video, no es una story de foto: díselo y pregunta qué quiere hacer con él.',
  'Si manda un video, no es una story de foto: mira «Reel y story grabados».',
];
const HEADING = '## Reel y story grabados';
const SECTION = `${HEADING}

Un reel y una story de video se componen sobre lo que graba la persona. Puede grabar después de leer el guion o traer el video ya hecho. El reel sale en los canales de la pieza; la story de video, solo como story en Instagram. Si no queda claro cuál de los dos quiere, pregúntalo.

- **Todavía no grabó.** Si la pieza ya existe, prepárala con \`proponer_produccion\`. Para una nueva usa \`proponer_grabacion\` sin adjunto, con \`formato\` y lo que pidió en \`encargo\`. La tarjeta le muestra el guion, las tomas y la propuesta, los aprueba una vez y los puede leer mientras graba. Ahí mismo sube el video cuando lo tenga, antes o después de aprobar.
- **Ya grabó.** Antes de pedirle el video mira si está: en los adjuntos de este hilo o en la pieza, donde \`material\` dice si está entregado. Si lo adjuntó, usa \`proponer_grabacion\` con la pieza que lo espera, o sin pieza y con \`formato\` para hacer una nueva. En una nueva, el guion y la propuesta parten de lo que grabó.

Un video adjunto es la grabación solo si la persona lo dice o si es lo que falta en la pieza de la que hablan. Si puede ser una referencia o un video terminado para publicar tal cual, pregunta cuál es. Si hay varios, pregunta cuál.

Una grabación nueva no cambia lo que ya aprobó: el video se produce otra vez con el mismo guion. Si también quiere cambiar el guion, es otro pedido, con \`proponer_ajuste\`. No le pidas aprobar un boceto, elegir música ni subir otra vez lo que ya entregó.`;

/** El coordinador aprende a usar el video que grabó la persona. Lo demás que diga su archivo se conserva. */
export const grabacionEnElChat: WorkspaceUpdate = {
  number: 224,
  title: 'El coordinador usa el video que grabó la persona en un reel o una story desde el chat',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before || before.includes(HEADING)) return;
    write(COORDINATOR, `${before.replace(...ASKED).trimEnd()}\n\n${SECTION}\n`);
  },
};
