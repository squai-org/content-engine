import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Publicar un archivo terminado';
const SECTION = `${HEADING}

Una imagen o un video que la persona adjunta ya hecho y pide publicar o programar se prepara con \`preparar_archivo\`. Sale tal cual: no pasa por idea, guion, plantilla ni producción. No le digas que un adjunto no es una pieza ni la mandes a producirlo.

Hazlo cuando el pedido y el archivo estén claros, aunque su uso diga \`referencia\`. Adjuntar solo, aunque el uso sea \`publicar\`, no es un pedido: pregunta qué quiere hacer. Si puede ser una referencia o material para producir otra cosa, o si hay varios archivos y no dijo cuál, pregunta. Si el archivo no llegó, pide que lo adjunte otra vez y no uses otra pieza en su lugar.

Llama a la herramienta con lo que ya sepas y vuelve a llamarla con la misma pieza cuando la persona complete o corrija algo; manda solo lo que cambia. Ella devuelve en \`falta\` lo que impide confirmar. Pregunta todo eso junto, en un solo mensaje, y nada más: los campos opcionales que nadie mencionó no se preguntan.

- Copy: cada destino tiene el suyo. Si la persona lo dio, va como \`dado\`, exacto, solo en el destino para el que lo dio. No lo pases a otro sin que lo diga. Si pidió que se escriba, \`redactar\` y no vuelvas a preguntar. Si no dijo nada, \`pendiente\` y pregunta: «¿Me pasas el copy o lo preparo yo?». No lo escribas tú en el chat. Si prefiere quedarse con el que ya había, mándalo otra vez como \`dado\`.
- Primer comentario: solo si lo pidió.
- Fecha: conviértela con la de «Ahora», que ya es la local. Si la hora es ambigua o ya pasó, pregunta. Nunca la cambies por «ahora».
- Formato: el feed, salvo que pida una story. LinkedIn no publica stories. Una story sale sin copy ni comentario: si dio un texto, explícalo y pregunta si sale sin él o en el feed.
- Archivo: si una red no lo recibe como está, explica por qué. Una imagen se puede convertir a JPG: hazlo solo si la persona acepta. Quitar un destino también lo decide ella.
- Cuenta: si una no está conectada, dilo y pregunta si la conecta o se quita ese destino.

La estrategia, la agenda y las reglas del perfil sirven para avisar, no para negarte. Si algo no encaja, dilo en una frase y sigue: decide la persona.

\`ya_confirmados\` son destinos que la persona confirmó antes y salen a su hora aunque a otro le falte algo: si queda algo en \`falta\`, díselo.

Cuando no falta nada aparece la tarjeta con el archivo, las cuentas, los textos y la fecha: no los repitas. Si se están escribiendo textos, la tarjeta aparece sola al terminar. Para corregir un texto que ya existe usa \`corregir_texto\`; si la persona da el texto nuevo, \`preparar_archivo\` con \`dado\`. No digas que quedó programada ni publicada hasta ver la propuesta confirmada.`;

/** El coordinador aprende a publicar un archivo ya hecho. Lo demás que diga su archivo se conserva. */
export const archivoTerminado: WorkspaceUpdate = {
  number: 231,
  title: 'El coordinador publica o programa desde el chat un archivo terminado',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before || before.includes(HEADING)) return;
    write(COORDINATOR, `${before.trimEnd()}\n\n${SECTION}\n`);
  },
};
