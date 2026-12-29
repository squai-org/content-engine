import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';
import { MANIFEST, parseManifest, withSectionEntry } from '../workspace.ts';

export const youtube: WorkspaceUpdate = {
  number: 268,
  title: 'Edición de videos largos desde los adjuntos del hilo',
  apply({ read, write }) {
    const skill = '.claude/skills/edicion-youtube/SKILL.md';
    if (read(skill) === null) write(skill, assetText('268-edicion-youtube.md'));
    const manifest = 'contexto/' + MANIFEST;
    const text = read(manifest);
    if (text && !parseManifest(text).productor?.youtube) {
      const lines = withSectionEntry(text.split(/\r?\n/), 'productor', '- youtube: edicion-youtube, DESIGN.md, marca-video, hyperframes, hyperframes-cli');
      if (lines) write(manifest, lines.join('\n'));
    }
    const agent = '.claude/agents/coordinador.md';
    const coordinator = read(agent);
    if (coordinator && !coordinator.includes('editar_youtube')) {
      write(agent, coordinator.trimEnd() + '\n\n' + assetText('268-coordinador-youtube.md'));
    }
  },
};
