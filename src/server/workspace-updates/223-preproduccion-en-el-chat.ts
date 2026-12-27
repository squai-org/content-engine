import { MANIFEST, parseManifest, STEPS, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';
import { PROPOSAL_SKILL } from './skills-de-video.ts';

const PROPOSAL_PATH = `.claude/skills/${PROPOSAL_SKILL}/SKILL.md`;
const MANIFEST_PATH = `contexto/${MANIFEST}`;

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
  let lines = unix(text).split('\n').flatMap(withoutSteps);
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
  },
};
