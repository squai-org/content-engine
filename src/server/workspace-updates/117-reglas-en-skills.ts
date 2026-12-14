import { readFileSync } from 'node:fs';
import { INITIAL_FILES } from '../initial-files.ts';
import { MANIFEST, parseManifest } from '../workspace.ts';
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

const HEADING = /^##\s+(\S+)\s*$/;

/**
 * El manifiesto con una línea `- clave: skills` más por cada entrada que le falta, al final de la sección
 * de su agente: el manifiesto suma las líneas repetidas de una clave, así que lo que ya tenía queda igual.
 * Un agente sin sección recibía la del manifiesto inicial: se escribe esa sección con lo nuevo.
 */
export function withSkillEntries(text: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const initial = parseManifest(INITIAL_FILES[MANIFEST_PATH]);
  for (const [agent, key, skills] of ENTRIES) {
    const missing = skills.filter((skill) => !parseManifest(lines.join('\n'))[agent]?.[key]?.includes(skill));
    if (!missing.length) continue;
    const entry = `- ${key}: ${missing.join(', ')}`;
    const start = lines.findIndex((line) => HEADING.exec(line)?.[1].toLowerCase() === agent);
    if (start < 0) {
      const inherited = Object.entries(initial[agent] ?? {}).map(([name, values]) => `- ${name}: ${values.join(', ')}`);
      while (lines.length && !lines.at(-1)?.trim()) lines.pop();
      lines.push('', `## ${agent}`, '', ...inherited, entry, '');
      continue;
    }
    const next = lines.findIndex((line, index) => index > start && HEADING.test(line));
    let end = next < 0 ? lines.length : next;
    while (end > start + 1 && !lines[end - 1].trim()) end -= 1;
    lines.splice(end, 0, entry);
  }
  return lines.join(eol);
}

export const reglasEnSkills: WorkspaceUpdate = {
  number: 117,
  title: 'Reglas de los prompts a las skills',
  apply({ read, write }) {
    for (const skill of SKILLS) {
      write(`.claude/skills/${skill}/SKILL.md`, readFileSync(new URL(`./assets/117-${skill}.md`, import.meta.url), 'utf8'));
    }
    write(MANIFEST_PATH, withSkillEntries(read(MANIFEST_PATH) ?? INITIAL_FILES[MANIFEST_PATH]));
  },
};
