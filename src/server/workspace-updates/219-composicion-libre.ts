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

/**
 * La regla que impedía planificar stories sin una plantilla. En la estrategia de cada perfil se va la línea entera, en las
 * tres formas en que se entregó; el ritmo y el uso de la story ya están en sus otras líneas. En la parrilla queda para qué
 * se planifica. Una frase que la persona cambió no se toca.
 */
const STRATEGY = /^bases\/perfiles\/[^/]+\/estrategia\.md$/;
const STORY_RULES = [
  '- **Sin una plantilla de story en `templates/` no se planifica**; esa semana quedan 4 piezas del motor.',
  '- **Sin una plantilla de story en `templates/` no se planifica** (en diciembre de 2026 producción no la tiene).',
  '- Hoy story no tiene plantilla: **no se planifica hasta que la tenga.**',
];
const WEEKLY_PLAN = /\/skills\/estrategia-parrilla\/SKILL\.md$/;
const STORY_STEP = /Story no se planifica mientras no haya una plantilla para story\. Cuando la haya, (?:úsala|(solo)) para /;

/** El documento sin esa regla, si es de los que la traían. */
function withStories(path: string, text: string): string {
  if (STRATEGY.test(path)) return text.split('\n').filter((line) => !STORY_RULES.includes(line.trimEnd())).join('\n');
  if (WEEKLY_PLAN.test(path)) return text.replace(STORY_STEP, (_, only) => `Story se planifica ${only ? 'solo ' : ''}para `);
  return text;
}

const COORDINATOR = '.claude/agents/coordinador.md';
/** La 216 le hablaba de un dato que ya no existe: ninguna idea espera una plantilla. */
const MISSING_TEMPLATE: [string, string] = [
  'Que falte una plantilla no descarta una idea: «falta_para_producirla» dice qué impide producirla hoy, y es un límite, no una decisión de diseño.',
  'Una idea se puede producir aunque el perfil no tenga plantillas.',
];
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

const CHANGED = [PHOTO_SKILL, PHOTO_REFERENCES, STRATEGY, WEEKLY_PLAN];

/** Las instrucciones dejan de pedir una plantilla, también para planificar una story, y el coordinador aprende a cambiar y recuperar lo que se ve. */
export const composicionLibre: WorkspaceUpdate = {
  number: 219,
  title: 'La plantilla es un punto de partida; desde el chat se cambia y se recupera lo que se ve en una pieza',
  apply({ read, write, list }) {
    const design = read(DESIGN_SKILL);
    const freed = design && replaced(design, TEMPLATE_FIRST);
    if (freed && freed !== design) write(DESIGN_SKILL, freed);
    for (const path of [...list('.claude/skills'), ...list('bases/perfiles')]) {
      if (!CHANGED.some((one) => one.test(path))) continue;
      const before = read(path);
      const after = before && (PHOTO_SKILL.test(path) ? withPhotoNote(before) : PHOTO_REFERENCES.test(path) ? replaced(before, FIXED) : withStories(path, before));
      if (after && after !== before) write(path, after);
    }
    const coordinator = read(COORDINATOR);
    const taught = coordinator && replaced(coordinator, [MISSING_TEMPLATE]);
    const complete = taught && (taught.includes(HEADING) ? taught : `${taught.trimEnd()}\n\n${SECTION}\n`);
    if (complete && complete !== coordinator) write(COORDINATOR, complete);
  },
};
