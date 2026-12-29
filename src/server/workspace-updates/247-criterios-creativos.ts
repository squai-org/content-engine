import { INITIAL_FILES } from '../initial-files.ts';
import { profileDir } from '../domain.ts';
import { MANIFEST, parseManifest, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { profileCriteria } from './criterios-del-perfil.ts';
import { assetText } from './assets.ts';

const assignments = [
  ['planner', 'todos', 'investigacion-semanal', 'rendimiento'],
  ['productor', 'todos', 'criterios-de-pieza'],
  ['revisor', 'todos', 'criterios-de-pieza'],
  ['critico', 'post', 'revision-visual'],
];
const same = (text: string) => text.trim().replace(/\r\n/g, '\n');

export const criteriosCreativos: WorkspaceUpdate = {
  number: 247,
  title: 'Investigación, rendimiento, revisión y composición según los documentos del perfil',
  apply({ profiles, read, write }) {
    const performance = '.claude/skills/rendimiento/SKILL.md';
    const previous = read(performance);
    if (previous === null || same(previous) === same(assetText('117-rendimiento.md'))) {
      write(performance, assetText('247-rendimiento.md'));
    }
    if (read('redes/linkedin.md') === null) write('redes/linkedin.md', assetText('247-linkedin.md'));
    for (const { id } of profiles) {
      const dir = profileDir(id);
      const path = `${dir}/templates/tokens.css`;
      const tokens = read(path) ?? '';
      if (!tokens.includes('.story-foto')) write(path, tokens + (tokens ? '\n' : '') + assetText('247-story-foto.css'));
      for (const [file, content] of Object.entries(profileCriteria(id, (path) => read(path) !== null))) {
        if (read(file) === null) write(file, content);
      }
    }
    const path = `contexto/${MANIFEST}`;
    const before = read(path);
    if (before === null) return;
    const manifest = parseManifest(before);
    const defaults = parseManifest(INITIAL_FILES[path]);
    let lines = before.split(/\r?\n/);
    for (const [agent, key, ...names] of assignments) {
      const missing = names.filter((name) => !manifest[agent]?.[key]?.includes(name));
      if (!missing.length) continue;
      const entry = `- ${key}: ${missing.join(', ')}`;
      const updated = withSectionEntry(lines, agent, entry);
      if (updated) lines = updated;
      else {
        const inherited = Object.entries(defaults[agent] ?? {}).map(([key, names]) => `- ${key}: ${names.join(', ')}`);
        lines.push('', `## ${agent}`, '', ...inherited, entry, '');
      }
    }
    const after = lines.join(before.includes('\r\n') ? '\r\n' : '\n');
    if (before !== after) write(path, after);
  },
};
