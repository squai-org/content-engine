import { profileDir } from '../domain.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const MANIFEST = 'contexto/manifiesto.md';
const SKILL = 'copy-linkedin';
export const LINKEDIN_SKILL = assetText('218-copy-linkedin.md');
/** La skill de texto de LinkedIn de un perfil. */
export const linkedinSkillPath = (profile: string) => `${profileDir(profile)}/skills/${SKILL}/SKILL.md`;

const HEADING = '## Textos y versiones';
const TEXTS = `${HEADING}

Un texto nuevo de LinkedIn se encarga con \`encargar_texto\`. Para cambiar el texto de una pieza que ya existe usa \`corregir_texto\`: cambia un solo canal y guarda otra versión, sin borrar la anterior. Si la pieza sale en varios canales y no se sabe cuál, pregunta. Escribe en el pedido qué se cambia y qué se conserva, con las palabras de la persona: quien corrige no ve la conversación. Si lo que cambia es solo el texto, usa esto y no \`proponer_ajuste\`, que rehace la pieza.

Si la persona cita una versión, parte de esa. «Otra dirección» también es una corrección: di en el pedido qué se mantiene. Un pedido así vale para esa pieza; no cambia la marca.

Para volver a una versión guardada usa \`proponer_version\`. «La anterior» es aquella de la que partió la que está en uso. Queda por confirmar en el hilo.

Cambiar un texto aprobado le quita la aprobación en ese canal: dilo.`;

/** Suma la skill al `texto` de un agente del manifiesto, si la sección existe y todavía no la nombra. */
function withSkill(manifest: string, agent: string): string {
  const lines = manifest.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${agent}`);
  if (start < 0) return manifest;
  const next = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const end = next < 0 ? lines.length : next;
  const entries = lines.slice(start, end);
  if (entries.some((line) => /^- (texto|todos):/.test(line) && line.includes(SKILL))) return manifest;
  const own = entries.findIndex((line) => line.startsWith('- texto:'));
  if (own >= 0) lines[start + own] = `${lines[start + own].trimEnd()}, ${SKILL}`;
  else lines.splice(start + entries.findLastIndex((line) => line.startsWith('- ')) + 1, 0, `- texto: ${SKILL}`);
  return lines.join('\n');
}

/** Lo que se decide al escribir para LinkedIn pasa a una skill de cada perfil, y el coordinador aprende a encargar y corregir textos. */
export const textoDeLinkedin: WorkspaceUpdate = {
  number: 218,
  title: 'Cada perfil decide en una skill cómo escribe en LinkedIn y el coordinador corrige textos por canal',
  apply({ profiles, read, write }) {
    // Una skill general con ese nombre es de quien la escribió: la del perfil la taparía.
    if (read(`.claude/skills/${SKILL}/SKILL.md`) === null) {
      for (const { id } of profiles) if (read(linkedinSkillPath(id)) === null) write(linkedinSkillPath(id), LINKEDIN_SKILL);
    }
    const manifest = read(MANIFEST);
    const added = manifest && ['productor', 'revisor'].reduce(withSkill, manifest);
    if (added && added !== manifest) write(MANIFEST, added);
    const before = read(COORDINATOR);
    if (before && !before.includes(HEADING)) write(COORDINATOR, `${before.trimEnd()}\n\n${TEXTS}\n`);
  },
};
