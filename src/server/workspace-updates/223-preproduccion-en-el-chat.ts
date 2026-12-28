import { MANIFEST, manifestHeading, parseManifest, STEPS, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';
import { PROPOSAL_SKILL } from './skills-de-video.ts';

const PROPOSAL_PATH = `.claude/skills/${PROPOSAL_SKILL}/SKILL.md`;
const MANIFEST_PATH = `contexto/${MANIFEST}`;

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Guion y propuesta de un video';
const TEACHES = `${HEADING}

Un motion, un reel o una story de video se escriben antes de producirse: guion y propuesta. El hilo los muestra solos en una tarjeta cuando están listos, y la persona los aprueba ahí una sola vez. No repitas su contenido ni pidas otra confirmación. Si los pide en otro hilo, usa \`mostrar_preproduccion\`.

En «Videos en el hilo» está en qué va cada uno. Si quiere cambiar algo antes de aprobar, prepáralo con \`proponer_ajuste\`: el guion y la propuesta se escriben otra vez con esa indicación. No pidas elegir música, efectos ni escenas: eso lo resuelve quien produce.

La voz en off de un motion se decide con \`proponer_voz\`. Un audio adjunto es la voz en off solo si la persona dice que lo es: si no queda claro, pregunta si es la voz del video o una referencia. Lo que dicta con el micrófono ya te llega escrito en el mensaje: es un pedido, no una grabación. Si el video lleva su voz y todavía no está, lo único que falta es ese audio; no pidas nada más.`;

const unix = (text: string) => text.replace(/\r\n/g, '\n');
const same = (one: string, other: string) => unix(one).trim() === unix(other).trim();

/** Antes de la primera sección, qué significan las claves de los pasos. */
const EXPLAINED = [
  '- Los pasos de un video también son claves del productor y dicen qué skill usa cada uno: `preproduccion` (guion y propuesta), `composicion`, `sonido` (buscar el audio y comprobar el del video) y `grabacion` (componer sobre lo que grabó la persona). Si le cambias el nombre a una skill, cámbialo aquí. Un paso sin nada después de los dos puntos no exige ninguna.',
];

/** Una entrada `- clave: a, b` del productor sin las skills que ahora van en su paso; vacía, la línea se va. */
function withoutSteps(line: string): string[] {
  const entry = /^([-*]\s+(?:motion|reel-grabado)\s*:)(.*)$/i.exec(line);
  if (!entry) return [line];
  const names = entry[2].split(',').map((name) => name.trim()).filter(Boolean);
  const rest = names.filter((name) => !(Object.values(STEPS) as string[]).includes(name.replaceAll('`', '')));
  if (rest.length === names.length) return [line];
  return rest.length ? [`${entry[1]} ${rest.join(', ')}`] : [];
}

/** El manifiesto con una línea por paso en la sección del productor. Un paso que ya la tiene queda como está. */
function withSteps(text: string): string {
  const section = parseManifest(text).productor;
  const missing = Object.entries(STEPS).filter(([step]) => section && !section[step]);
  if (!missing.length) return text;
  let agent: string | null = null;
  let lines = unix(text).split('\n').flatMap((line) => {
    agent = manifestHeading(line) ?? agent;
    return agent === 'productor' ? withoutSteps(line) : [line];
  });
  for (const [step, skill] of missing) lines = withSectionEntry(lines, 'productor', `- ${step}: ${skill}`) ?? lines;
  const first = lines.findIndex((line) => line.startsWith('## '));
  let end = first;
  while (end > 0 && !lines[end - 1].trim()) end -= 1;
  return [...lines.slice(0, end), ...EXPLAINED, ...lines.slice(end)].join('\n');
}

/**
 * La skill de la propuesta decide sus partes y el manifiesto dice qué skill usa cada paso de un video. Una skill que alguien
 * cambió no se toca.
 */
export const preproduccionEnElChat: WorkspaceUpdate = {
  number: 223,
  title: 'La skill decide qué partes tiene la propuesta de un video, el manifiesto dice qué skill usa cada paso y el video se aprueba desde el chat',
  apply({ read, write }) {
    const proposal = read(PROPOSAL_PATH);
    if (proposal && same(proposal, assetText('148-propuesta-de-composicion.md'))) write(PROPOSAL_PATH, assetText('223-propuesta-de-composicion.md'));
    const manifest = read(MANIFEST_PATH);
    const after = manifest && withSteps(manifest);
    if (after && after !== manifest) write(MANIFEST_PATH, after);
    const coordinator = read(COORDINATOR);
    if (coordinator && !unix(coordinator).split('\n').includes(HEADING)) write(COORDINATOR, `${coordinator.trimEnd()}\n\n${TEACHES}\n`);
  },
};
