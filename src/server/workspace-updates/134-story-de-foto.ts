import { readFileSync } from 'node:fs';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

/** El paso nuevo de la skill diseno-pieza: cómo componer el texto sobre la foto de una story. */
export const STORY_PHOTO_STEP = readFileSync(new URL('./assets/134-paso-story-de-foto.md', import.meta.url), 'utf8');

const SKILL = '.claude/skills/diseno-pieza/SKILL.md';
const SKILL_HEAD = `---
name: diseno-pieza
description: Estructura del contenido visual de posts, carruseles, stories y reels.
---

# Pieza visual
`;

export const storyDeFoto: WorkspaceUpdate = {
  number: 134,
  // La zona segura de la story es la de Reels y Stories, que trae la actualización 131.
  title: 'Story de foto: paso nuevo de diseno-pieza',
  apply({ read, write }) {
    const skill = read(SKILL)?.replace(/\r\n/g, '\n') ?? SKILL_HEAD;
    if (!skill.includes('## Story de foto')) write(SKILL, `${skill.replace(/\n*$/, '\n')}${STORY_PHOTO_STEP}`);
  },
};
