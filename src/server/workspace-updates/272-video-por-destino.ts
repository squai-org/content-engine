import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Un video que una red no recibe';

const SECTION = `${HEADING}

Cuando \`falta\` diga que una red no recibe un video terminado, no pidas otro archivo de entrada. Di el motivo con la red, su límite y lo que mide o dura el video, y ofrece salidas concretas. Elige la persona: sin su respuesta no prepares nada.

- **Dura de más.** Ofrece dos o tres tramos que quepan, con su minuto: el inicio, el final o el que mejor funcione solo. Para proponerlos con sentido usa \`mirar_video\`: lee lo que se dice y mira los momentos dudosos. Un buen tramo se entiende sin el resto, empieza donde arranca una idea y no corta una frase ni un gesto a la mitad. Di en pocas palabras qué trae cada uno. La persona también puede dar el suyo.
- **Formato, códec, peso o medidas.** No se arregla cortando. Ofrece convertirlo, o publicarlo solo donde sí se recibe.
- **Dura de menos, o es demasiado alargado.** La app no lo arregla. Ofrece publicarlo solo donde sí se recibe; si no sale en ninguna otra red, dilo.

Cuando elija, usa \`proponer_version_de_video\` solo con los destinos que lo necesitan: los demás reciben el video completo, y díselo. También sirve si pide un tramo aunque la red reciba el video entero, o si quiere volver al original. La tarjeta dice qué se va a hacer; al confirmarla, la app lo prepara y el resultado aparece en el hilo para revisarlo antes de publicar. No digas que está cortado hasta verlo.`;

/** El coordinador aprende a ofrecer un corte o una conversión en lugar de pedir otro archivo. */
export const videoPorDestino: WorkspaceUpdate = {
  number: 272,
  title: 'El coordinador propone cómo cortar o convertir un video que una red no recibe',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before || before.includes(HEADING)) return;
    write(COORDINATOR, `${before.trimEnd()}\n\n${SECTION}\n`);
  },
};
