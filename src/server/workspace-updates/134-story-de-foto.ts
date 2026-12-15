import { readFileSync } from 'node:fs';
import { profileDir, SISTEMA_DE_VIDEO } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

/** Las zonas seguras de la story, en px del lienzo 1080×1920: perfiles existentes y nuevos. */
export const STORY_VALUES = readFileSync(new URL('./assets/134-valores-story.md', import.meta.url), 'utf8');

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
  title: 'Story de foto: zonas seguras en el sistema de video y paso nuevo de diseno-pieza',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      const path = `${profileDir(id)}/${SISTEMA_DE_VIDEO.document}`;
      const before = read(path);
      const after = addValues((before ?? '# Sistema de video\n').replace(/\r\n/g, '\n'), STORY_VALUES);
      if (after !== before?.replace(/\r\n/g, '\n')) write(path, after);
    }
    const skill = read(SKILL)?.replace(/\r\n/g, '\n') ?? SKILL_HEAD;
    if (!skill.includes('## Story de foto')) write(SKILL, `${skill.replace(/\n*$/, '\n')}${STORY_PHOTO_STEP}`);
  },
};
