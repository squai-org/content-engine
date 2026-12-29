import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const PRODUCER = '.claude/agents/productor.md';
const COORDINATOR_HEADING = '## Piezas y recursos citados';
const PRODUCER_HEADING = '## Referencias citadas';

const FOR_COORDINATOR = `${COORDINATOR_HEADING}

La persona cita con \`@\`, con un identificador o con el enlace de una publicación propia. Cada cita trae en \`mencion\` cómo la nombra el mensaje, y en \`cita\` su identidad exacta con la versión. Dos con el mismo título son cosas distintas: guíate por \`mencion\` y no las mezcles.

Di qué se toma de cada una. «Conserva la estructura de A y toma de B solo el fondo» son dos papeles: escribe en la indicación o en el encargo la \`cita\` de A con lo que aporta, y la de B con lo suyo. Quien produce no ve el hilo y solo abre lo que lleve su \`cita\`. Citar algo no es pedir que se copie entero. Si no queda claro para qué la citó y eso cambia el resultado, pregúntalo.

Si una cita trae \`disponible: false\`, dile a la persona cuál es y no la cambies por otra parecida. Si el pedido depende de ella, espera su respuesta; si no, sigue con lo demás y dilo.`;

const FOR_PRODUCER = `${PRODUCER_HEADING}

El encargo puede citar varias piezas y recursos, cada uno con su papel. Toma de cada referencia solo lo que se pide de ella: una mención no obliga a copiar el diseño entero. Si el encargo no dice qué tomar, úsala como guía y no como plantilla.

Una referencia en video se mira con \`fotogramas\`. Elige tú los momentos según lo que buscas, en toda su duración: el ritmo pide varios seguidos, y una composición, el instante en que está completa. Pide más si los primeros no bastan.

Si una referencia no está disponible, trabaja sin ella y no supongas cómo era.`;

/** El coordinador distingue el papel de cada cita, y el productor toma de cada una solo lo pedido. */
export const menciones: WorkspaceUpdate = {
  number: 205,
  title: 'Se pueden citar varias piezas y recursos, cada uno con su papel, y el productor elige qué mirar de un video',
  apply({ read, write }) {
    for (const [path, heading, section] of [[COORDINATOR, COORDINATOR_HEADING, FOR_COORDINATOR], [PRODUCER, PRODUCER_HEADING, FOR_PRODUCER]]) {
      const text = read(path);
      if (text && !text.includes(heading)) write(path, `${text.trimEnd()}\n\n${section}\n`);
    }
  },
};
