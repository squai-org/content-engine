import { assetText } from './assets.ts';
import { INITIAL_FILES } from '../initial-files.ts';
import { MANIFEST, parseManifest, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const MANIFEST_PATH = `contexto/${MANIFEST}`;

/** Las instrucciones que vivían en los prompts: cómo escribir, planificar y revisar. */
const SKILLS = ['fichas-de-servicio', 'palabra-de-cta', 'aprendizajes', 'rendimiento', 'pase-visual'];

/** Quién recibe cada skill por el manifiesto: agente, clave y skills, en el orden en que se agregan. */
const ENTRIES: [agent: string, key: string, skills: string[]][] = [
  ['planner', 'todos', ['fichas-de-servicio', 'rendimiento']],
  ['productor', 'todos', ['fichas-de-servicio', 'palabra-de-cta']],
  ['productor', 'reel-grabado', ['aprendizajes', 'pase-visual']],
  ['revisor', 'todos', ['fichas-de-servicio', 'palabra-de-cta', 'aprendizajes']],
  ['revisor', 'reel-grabado', ['pase-visual']],
  ['animador', 'reel', ['aprendizajes', 'pase-visual']],
];

/**
 * El manifiesto con una línea `- clave: skills` más por cada entrada que le falta, al final de la sección
 * de su agente: el manifiesto suma las líneas repetidas de una clave, así que lo que ya tenía queda igual.
 * Un agente sin sección recibía la del manifiesto inicial: se escribe esa sección con lo nuevo.
 */
export function withSkillEntries(text: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let lines = text.split(/\r?\n/);
  const initial = parseManifest(INITIAL_FILES[MANIFEST_PATH]);
  for (const [agent, key, skills] of ENTRIES) {
    const missing = skills.filter((skill) => !parseManifest(lines.join('\n'))[agent]?.[key]?.includes(skill));
    if (!missing.length) continue;
    const entry = `- ${key}: ${missing.join(', ')}`;
    const added = withSectionEntry(lines, agent, entry);
    if (added) {
      lines = added;
      continue;
    }
    const inherited = Object.entries(initial[agent] ?? {}).map(([name, values]) => `- ${name}: ${values.join(', ')}`);
    while (lines.length && !lines.at(-1)?.trim()) lines.pop();
    lines.push('', `## ${agent}`, '', ...inherited, entry, '');
  }
  return lines.join(eol);
}

export const reglasEnSkills: WorkspaceUpdate = {
  number: 117,
  title: 'Reglas de los prompts a las skills',
  apply({ read, write }) {
    for (const skill of SKILLS) {
      write(`.claude/skills/${skill}/SKILL.md`, assetText(`117-${skill}.md`));
    }
    write(MANIFEST_PATH, withSkillEntries(read(MANIFEST_PATH) ?? INITIAL_FILES[MANIFEST_PATH]));
  },
};
