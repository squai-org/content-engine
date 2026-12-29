import { SLIDES_SKILL } from '../laminas.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const SLIDES = `.claude/skills/${SLIDES_SKILL}/SKILL.md`;
const HEADING = '## Plantillas';

const FOR_COORDINATOR = `${HEADING}

Una plantilla es un diseño de post o carrusel que el perfil vuelve a usar. Su nombre es una etiqueta: lo que cuenta es su contexto (para qué sirve, cuándo usarla y cuándo no) y cómo se ve. \`buscar\` la encuentra en \`marca\` y \`abrir\` te da su \`ref\`, con la versión, y su muestra.

Si la persona señala una plantilla, ábrela y escribe su \`ref\` en la indicación o en el encargo, con lo que se toma de ella. «Usa exactamente A» conserva esa versión y los elementos que pidió. «Inspírate en A y B» permite combinar rasgos: di cuáles si los dijo. «Mantén el mensaje y cambia todo el diseño» no lleva plantilla. Si nombra una que no existe, o puede ser más de una, pregúntale en el hilo; no tomes la primera ni la más parecida. Una versión anterior se cita con su número de \`historial\`.

Si no señala ninguna, no elijas por ella: quien compone recibe todas las del perfil y decide si alguna sirve. Un video no usa plantilla.

Guarda un diseño con \`proponer_plantilla\` solo si la persona lo pide. Mira antes la pieza y el sistema de diseño del perfil, y propón el contexto para que ella lo corrija. Pregunta el nombre si no lo dio. Si ya hay una con ese nombre, pregúntale si quiere otro nombre o una versión nueva de esa.

El contexto y el nombre se cambian con \`proponer_contexto_de_plantilla\`. Si una plantilla no tiene contexto y la persona habla de ella o de las plantillas, propónselo a partir de «Sistema de diseño» y de su muestra. El diseño de una plantilla se cambia, y se vuelve a una versión anterior, con \`proponer_cambio\`; también se puede ajustar una pieza que salga de ella y guardarla como versión nueva.`;

const FOR_PRODUCER = `${HEADING}

Cada plantilla llega con su contexto y su muestra. Mira la muestra antes que el código. Ni el nombre, ni el orden en que llegan, ni que se haya usado mucho dicen que sirva: decide por lo que esta pieza quiere lograr, su contenido, sus referencias y la estrategia del perfil. Si ninguna de las que tienes sirve, mira otras con \`abrir_plantilla\`, o compón sin plantilla.

Cuando la persona nombra una, haz lo que pide de ella. «Usa exactamente A»: parte de esa versión, copia sus láminas y cambia solo el contenido, con los elementos que pidió intactos. «Inspírate en A y B»: toma rasgos de cada una y haz una composición propia. «Mantén el mensaje y cambia todo el diseño»: el mensaje queda palabra por palabra y la composición es otra.

Los textos y las fotos de un diseño guardado son de la pieza de la que salió: no los dejes en esta. Di en \`plantillas\` de cuáles tomaste algo.`;

/** El coordinador y quien compone aprenden a elegir plantillas por su contexto y a guardarlas. Lo demás que digan sus archivos se conserva. */
export const plantillasReutilizables: WorkspaceUpdate = {
  number: 221,
  title: 'Las plantillas se eligen por su contexto y su muestra, y el diseño de una pieza se guarda como plantilla desde el chat',
  apply({ read, write }) {
    for (const [path, section] of [[COORDINATOR, FOR_COORDINATOR], [SLIDES, FOR_PRODUCER]]) {
      const text = read(path);
      if (text && !new RegExp(`^${HEADING}\\r?$`, 'm').test(text)) write(path, `${text.trimEnd()}\n\n${section}\n`);
    }
  },
};
