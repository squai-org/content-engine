import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
/** La 219 mandaba cualquier story por la producción de siempre. Si la persona cambió la frase, se queda la suya. */
const PRODUCED: [string, string] = [
  'Un post, un carrusel o una story se produce con `proponer_produccion`,',
  'Un post, un carrusel o una story de video se produce con `proponer_produccion`,',
];
const HEADING = '## Stories de foto';
const SECTION = `${HEADING}

Una story de foto es una foto de la persona con el texto encima, si lo lleva. Se hace con \`proponer_story_de_foto\`: quien la hace mira la foto y decide dónde y cómo va el texto. No pidas plantilla, música ni copy.

Antes de pedir la foto mira si ya la tienes: en los adjuntos de este hilo o en la pieza, donde \`material\` dice si está entregada. Si la hay, úsala. Si no, pide solo la foto. Si hay varias y no queda claro cuál es, pregunta cuál. La foto con la que pide la story es su material aunque su uso diga \`referencia\`: la tarjeta se la muestra antes de hacerla. Si la mandó solo como ejemplo, no la uses.

En \`encargo\` va lo que pidió la persona, con sus palabras, y el texto exacto si lo dio. Si no dijo qué debe decir la story, no se lo preguntes ni lo escribas tú: quien la hace lo propone y ella lo revisa en la imagen.

Para cambiar el texto o cómo se ve usa \`proponer_ajuste\` y di qué se conserva. Para cambiar la foto, \`proponer_story_de_foto\` con la pieza y el adjunto nuevo.

Si manda un video, no es una story de foto: díselo y pregunta qué quiere hacer con él.`;

/** El coordinador aprende a hacer una story con la foto que manda la persona. Lo demás que diga su archivo se conserva. */
export const storiesDeFoto: WorkspaceUpdate = {
  number: 222,
  title: 'El coordinador hace y corrige stories de foto desde el chat',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before || before.includes(HEADING)) return;
    write(COORDINATOR, `${before.replace(...PRODUCED).trimEnd()}\n\n${SECTION}\n`);
  },
};
