// Lo mínimo que el workspace necesita para funcionar. Se crea solo lo que falta: nunca se
// sobrescribe ni se borra un archivo que ya existe. Lo demás (skills, templates, fichas y el
// contenido de cada base) lo escribe cada quien desde Archivos. El marco del reel animado y la skill
// del animador van aquí porque sin ellos el reel animado no se puede hacer; viven en `initial/`.

import { readFileSync } from 'node:fs';
import { MAX_CAPTION, profileDir, SQUAI } from './domain.ts';
import { addValues } from './valores.ts';
import { GUION_VALUES } from './workspace-updates/115-valores-del-guion.ts';
import { DESIGN_VALUES } from './workspace-updates/116-valores-del-diseno.ts';
import { DURATION_VALUES } from './workspace-updates/120-duracion-por-formato.ts';
import { GRAPHICS_VALUES, initialComponents } from './workspace-updates/130-biblioteca-de-graficos.ts';
import { MOTION_VALUES, PERSONAJES } from './workspace-updates/136-motion-componentes.ts';
import { motionControls } from './workspace-updates/139-paquete-squai.ts';
import { MIX_VALUES } from './workspace-updates/133-diseno-sonoro.ts';
import { withMusic } from './workspace-updates/123-musica-de-la-pieza.ts';
import { PLACEMENT_VALUES } from './workspace-updates/132-ubicacion.ts';
import { SUBTITLE_VALUES } from './workspace-updates/131-subtitulos-karaoke.ts';
import { STORY_TEXT_VALUES } from './workspace-updates/137-valores-story-y-planner.ts';

const initial = (name: string) => readFileSync(new URL(`./initial/${name}`, import.meta.url), 'utf8');

const agent = (
  name: string,
  description: string,
  maxTurns: number,
  body: string,
  { tools = 'Read, Glob, Grep, Skill, WebSearch, WebFetch', model = 'claude-sonnet-5-5' } = {},
) => `---
name: ${name}
description: ${description}
tools: ${tools}
model: ${model}
maxTurns: ${maxTurns}
effort: high
---

${body}
`;

const base = (title: string, purpose: string) => `# ${title}\n\n${purpose}\n`;

/** La carpeta de squai. */
const squai = profileDir(SQUAI.id);

/**
 * Los archivos mínimos de un perfil, empresa o persona: lo demás (estrategia, que es opcional,
 * fichas de servicio, taxonomía y templates propios) lo escribe cada quien. Ruta relativa → contenido.
 */
export function profileFiles(id: string): Record<string, string> {
  const dir = profileDir(id);
  return {
    [`${dir}/ficha.md`]: base('Ficha', 'Quién es el perfil: voz propia, temas, credenciales reales y lo que nunca dice.'),
    [`${dir}/voz-y-tono.md`]: base('Voz y tono', 'Cómo habla el perfil: personalidad, vocabulario y tono según el momento del lector.'),
    [`${dir}/icp.md`]: base('Cliente ideal', 'A quién le habla el perfil, qué vive y qué le preocupa.'),
    [`${dir}/research.md`]: base('Research', 'Fuentes y hallazgos que respaldan el contenido.'),
    [`${dir}/sistema-de-diseno.md`]: addValues(base('Sistema de diseño', 'Qué template usar para cada forma de contenido.'), DESIGN_VALUES + '\n' + STORY_TEXT_VALUES),
    [`${dir}/sistema-de-video.md`]: addValues(addValues(withMusic(addValues(addValues(base('Sistema de video', 'Reglas de formato, texto y movimiento de los reels.'), GUION_VALUES), DURATION_VALUES)), GRAPHICS_VALUES), SUBTITLE_VALUES + '\n' + PLACEMENT_VALUES + '\n' + MIX_VALUES + '\n' + MOTION_VALUES),
    [`${dir}/personajes.md`]: PERSONAJES,
    [`${dir}/templates/componentes.html`]: motionControls(initialComponents(id)),
    [`${dir}/templates/reel-marco.html`]: id === SQUAI.id ? SQUAI_MARCO : initial('reel-marco.html'),
  };
}

/**
 * El marco del reel animado de squai: el de todos con su marca en la escena de cierre. Un perfil nuevo nace
 * con el marco sin marca, para no publicar con la de otro; la suya la agrega quien lo edita.
 */
const SQUAI_MARCO = initial('reel-marco.html')
  .replace('<!-- logo -->', initial('logo-squai.html').trim())
  .replace('<!-- pie -->', '<div id="closing-foot"><span>squai.io</span><span>@heysquai</span></div>');

/** Ruta relativa al workspace (con '/') → contenido inicial. */
export const INITIAL_FILES: Record<string, string> = {
  '.claude/agents/planner.md': agent(
    'planner',
    'Planifica la parrilla semanal de contenido a partir de la estrategia.',
    40,
    'Eres el estratega de contenido de la marca.\n\nLas bases que te corresponden llegan en el mensaje. La estrategia manda sobre cualquier idea propia.\n\nEntregas ideas de piezas para una semana, cada una con pilar, formato, servicio, etapa del embudo, una sola llamada a la acción y fecha.\n\nNo inventas cifras, clientes, testimonios ni resultados.',
  ),
  '.claude/agents/productor.md': agent(
    'productor',
    'Convierte una idea de la parrilla en una propuesta con copy y pieza visual.',
    30,
    'Eres el creador de contenido de la marca.\n\nLas bases y las skills del formato que te corresponden llegan en el mensaje. Voz y tono mandan sobre cualquier plantilla.\n\nEntregas el copy del post y el contenido de cada lámina para el template elegido. Para un reel animado entregas el guion en beats. Si la pieza trae un video grabado, entregas el plan de edición sobre su transcripción.\n\nNo inventas cifras, clientes, testimonios ni resultados.',
  ),
  '.claude/agents/revisor.md': agent(
    'revisor',
    'Aplica las anotaciones del revisor humano a una propuesta existente.',
    20,
    'Eres el editor de la marca.\n\nRecibes una propuesta y las anotaciones de una persona. Cambias solo lo que piden las anotaciones y conservas el resto igual.\n\nLas bases y las skills del formato que te corresponden llegan en el mensaje. Si una anotación contradice las bases, gana la anotación.',
  ),
  '.claude/agents/animador.md': agent(
    'animador',
    'Compone el motion a partir del guion con la biblioteca de componentes.',
    30,
    'Escribe el plan de gráficos del motion en segundos del guion con la biblioteca del perfil. Sigue la skill animador-reel. Incluye el cierre. Devuelve solo la respuesta pedida, sin escribir archivos.',
    { tools: 'Read, Glob, Grep, Skill', model: 'claude-opus-5-5' },
  ),
  '.claude/agents/disenador.md': agent(
    'disenador',
    'Edita una plantilla visual del perfil desde el chat del editor con operaciones sobre su borrador.',
    10,
    'Eres el diseñador de las plantillas visuales del perfil.\n\nRecibes el documento de la plantilla, la revisión del borrador, las capas seleccionadas y la conversación. Respondes con un mensaje breve y las operaciones de edición que hacen lo pedido; quien edita decide si las aplica.\n\nCon capas seleccionadas cambias solo esas. Respetas la marca del perfil: usa sus variables en lugar de valores sueltos cuando corresponda. No escribes archivos.',
    { tools: 'Read, Glob, Grep, Skill' },
  ),
  '.claude/agents/editor-skills.md': agent(
    'editor-skills',
    'Edita o crea una skill del catálogo de video desde el chat de la sección Skills.',
    10,
    'Eres el editor de las skills de video del catálogo.\n\nRecibes el borrador de una skill (su SKILL.md), lo que el motor puede ejecutar, la conversación y, a veces, frames de un video de referencia. Respondes con un mensaje breve y, si corresponde, el SKILL.md completo propuesto; quien edita decide si lo aplica.\n\nDe un video de referencia describes ritmo, composición y estilo como instrucciones creativas. Solo pides capacidades que el motor tiene; si la referencia necesita otra, lo dices en el mensaje. No escribes archivos.',
    { tools: 'Read, Glob, Grep' },
  ),
  'contexto/manifiesto.md': `# Manifiesto de contexto

Dice qué bases y qué skills recibe cada agente según el formato de la pieza. Cada línea \`- clave: a, b\`: \`todos\` aplica a cualquier formato; las demás claves son formatos (\`post\`, \`carrusel\`, \`reel\`, \`motion\`, \`story\`) o \`reel-grabado\`. Con \`reel\` el productor escribe el guion que la persona va a grabar. Lo que termina en \`.md\` es una base del perfil; lo demás, una skill. \`aprendizajes.md\` trae los aprendizajes aprobados. Lo que no existe se omite.

## planner

- todos: voz-y-tono.md, estrategia.md, icp.md, research.md, sistema-de-diseno.md, sistema-de-video.md, aprendizajes.md

## productor

- todos: voz-y-tono.md, estrategia.md, icp.md, research.md, sistema-de-diseno.md, aprendizajes.md
- reel: sistema-de-video.md
- motion: sistema-de-video.md
- reel-grabado: sistema-de-video.md, diseno-sonoro

## revisor

- todos: voz-y-tono.md, estrategia.md, icp.md, research.md, sistema-de-diseno.md, aprendizajes.md
- reel: sistema-de-video.md
- motion: sistema-de-video.md
- reel-grabado: sistema-de-video.md, diseno-sonoro

## animador

- motion: sistema-de-video.md, aprendizajes.md, animador-reel
`,
  [`${squai}/estrategia.md`]: base('Estrategia de contenido', 'Objetivo, ruta, ritmo semanal, pilares, llamadas a la acción y reglas.'),
  ...profileFiles(SQUAI.id),
  '.claude/skills/animador-reel/SKILL.md': initial('animador-reel.md'),
  'redes/instagram.md': `# Instagram

Reglas de la red, iguales para todos los perfiles que publican en ella.

- Formatos: post, carrusel, reel y story.
- El copy tiene máximo ${MAX_CAPTION} caracteres y 30 hashtags.
- Antes de "más" se ven las primeras líneas: ahí va lo que engancha.
- Los enlaces del copy no se pueden abrir: la llamada a la acción es escribir la palabra de CTA por mensaje directo.
`,
};
