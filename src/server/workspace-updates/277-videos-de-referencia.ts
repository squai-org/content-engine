import { INITIAL_FILES } from '../initial-files.ts';
import { MANIFEST, parseManifest, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';
import { VIDEO_ANALYSIS } from './skills-de-video.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Videos de referencia';

/** Las dos skills para analizar un video adjunto y quién recibe cada una. Lo que ya esté escrito se conserva. */
export const videosDeReferencia: WorkspaceUpdate = {
  number: 277,
  title: 'Resumir un video adjunto y analizar su producción, con sus dos skills',
  apply({ read, write }) {
    for (const { skill } of Object.values(VIDEO_ANALYSIS)) {
      const path = `.claude/skills/${skill}/SKILL.md`;
      if (read(path) === null) write(path, assetText(`277-${skill}.md`));
    }
    const coordinator = read(COORDINATOR);
    if (coordinator && !coordinator.split(/\r?\n/).includes(HEADING)) write(COORDINATOR, `${coordinator.trimEnd()}\n\n${assetText('277-coordinador.md')}`);

    const path = `contexto/${MANIFEST}`;
    const before = read(path);
    if (before === null) return;
    const defaults = parseManifest(INITIAL_FILES[path]);
    let lines = before.split(/\r?\n/);
    for (const [kind, { agent, skill, documents }] of Object.entries(VIDEO_ANALYSIS)) {
      if (parseManifest(lines.join('\n'))[agent]?.[kind]) continue;
      const entry = `- ${kind}: ${[skill, ...documents].join(', ')}`;
      const updated = withSectionEntry(lines, agent, entry);
      if (updated) lines = updated;
      // Una sección nueva reemplaza a la inicial: nace con lo que ese agente ya recibía.
      else lines.push('', `## ${agent}`, '', ...Object.entries(defaults[agent] ?? {}).map(([key, names]) => `- ${key}: ${names.join(', ')}`), entry, '');
    }
    const after = lines.join(before.includes('\r\n') ? '\r\n' : '\n');
    if (before !== after) write(path, after);
  },
};
