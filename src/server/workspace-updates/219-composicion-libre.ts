import type { WorkspaceUpdate } from '../workspace-updates.ts';

const DESIGN_SKILL = '.claude/skills/diseno-pieza/SKILL.md';
/** Los pasos que hacían de la plantilla el primer paso de cualquier pieza. */
const TEMPLATE_FIRST: [string, string][] = [
  ['revisa los templates disponibles en `templates/`', 'mira las plantillas del perfil, si tiene'],
  ['Elige el template por la forma del contenido, no por costumbre.', 'El diseño nace de la forma del contenido y de la marca. Una plantilla puede ser el punto de partida si sirve para lo que dice esta pieza; si ninguna sirve, compón sin ella.'],
];

/** La guía de foto se escribió para llenar los campos de una plantilla: sirve, pero ya no se entrega así. */
const PHOTO_SKILL = /\/skills\/post-foto-[^/]+\/SKILL\.md$/;
const OLD_FIELDS = /`slides\[0\]\.(?:align|position|photo)`/;
const PHOTO_HEADING = '## Cómo se usa esta guía';
const PHOTO_NOTE = `${PHOTO_HEADING}

La propuesta lleva solo los textos. La foto y el diseño se deciden después, al componer la pieza en su carpeta. Donde esta guía habla de \`template\`, \`photo\`, \`align\`, \`position\` o del JSON, léelo como una decisión de la composición: qué foto, de qué lado va el texto y qué parte de la foto se ve.

La foto es la que subió la persona o la que consigue \`buscar_foto\`. Las medidas, los márgenes y la capa oscura son las de la plantilla: puedes partir de ellas y cambiarlas si la pieza lo pide.`;

/** Lo que las referencias de esa guía daban por fijo. */
const FIXED: [string, string][] = [
  ['Todo lo de esta página es fijo: solo se ajustan `align`, `position` y, con criterio, las opacidades del scrim (ver `composition-and-alignment.md`).', 'Así es la plantilla. Es un punto de partida: cambia lo que la pieza pida.'],
  ['Solo `align` y `position`. El servidor no acepta cambios al scrim, los márgenes, el logo, el handle, las tipografías ni los colores: siguen `template-rules.md`.', 'Cambia lo que la pieza pida. El logo, las tipografías y los colores son de la marca: siguen sus documentos.'],
];
const PHOTO_REFERENCES = /\/skills\/post-foto-[^/]+\/references\/[^/]+\.md$/;

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Lo que se ve en una pieza';
const SECTION = `${HEADING}

Un post, un carrusel o una story se produce con \`proponer_produccion\`, tenga o no plantillas el perfil: quien la hace compone desde su marca.

Con \`proponer_ajuste\` cambia el texto o la composición de una sola pieza. En la indicación di cuál de los dos pide la persona y qué se conserva: si cambia el texto, sigue la composición; si cambia la composición, el diseño o el fondo, sigue el mensaje. Puede cambiar todo el diseño, también lo que no estaba en la plantilla. Cita con su \`ref\` cada recurso que la persona quiera usar.

Para que vuelva a verse como antes usa \`proponer_version_visual\`; la versión de ahora se conserva. \`proponer_version\` es solo para el texto de un canal.

En lo que el hilo ya hizo, \`avisos\` dice qué no se pudo cumplir de un pedido y qué otra salida hay. No digas que se hizo.`;

const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');

const replaced = (text: string, changes: [string, string][]) => changes.reduce((current, [before, after]) => current.replace(before, after), text);

/** La guía de foto con la aclaración después de su título. */
function withPhotoNote(text: string): string {
  if (!OLD_FIELDS.test(text) || text.includes(PHOTO_HEADING)) return text;
  const eol = eolOf(text);
  return text.replace(/^# .+$/m, (title) => `${title}${eol}${eol}${PHOTO_NOTE.replaceAll('\n', eol)}`);
}

/** Las instrucciones dejan de pedir una plantilla, y el coordinador aprende a cambiar y recuperar lo que se ve. */
export const composicionLibre: WorkspaceUpdate = {
  number: 219,
  title: 'La plantilla es un punto de partida; desde el chat se cambia y se recupera lo que se ve en una pieza',
  apply({ read, write, list }) {
    const design = read(DESIGN_SKILL);
    const freed = design && replaced(design, TEMPLATE_FIRST);
    if (freed && freed !== design) write(DESIGN_SKILL, freed);
    for (const path of [...list('.claude/skills'), ...list('bases/perfiles')]) {
      const before = PHOTO_SKILL.test(path) || PHOTO_REFERENCES.test(path) ? read(path) : null;
      const after = before && (PHOTO_SKILL.test(path) ? withPhotoNote(before) : replaced(before, FIXED));
      if (after && after !== before) write(path, after);
    }
    const coordinator = read(COORDINATOR);
    if (coordinator && !coordinator.includes(HEADING)) write(COORDINATOR, `${coordinator.trimEnd()}\n\n${SECTION}\n`);
  },
};
