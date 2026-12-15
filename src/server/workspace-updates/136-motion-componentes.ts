import { readFileSync } from 'node:fs';
import { profileDir } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { initialComponents } from './130-biblioteca-de-graficos.ts';

export const MOTION_VALUES = readFileSync(new URL('./assets/136-valores-motion.md', import.meta.url), 'utf8');
export const PERSONAJES = readFileSync(new URL('./assets/136-personajes.md', import.meta.url), 'utf8');

export const motionComponentes: WorkspaceUpdate = {
  number: 136,
  title: 'Motion con componentes, personajes de marca y cierre por pieza',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      const dir = profileDir(id);
      const video = dir + '/sistema-de-video.md';
      const guide = (read(video) ?? '').replace(/^.*reel-marco\.html.*$/gm, '')
        .replace(/; el marco agrega .*?palabra de CTA/g, '; compón el cierre con el logo y la palabra de CTA si la hay')
        .replace(/^.*(?:El marco es mínimo|el marco hace el cambio|inserta en el marco|como máximo uno por reel).*$/gm, '');
      write(video, addValues(guide, MOTION_VALUES));
      if (!read(dir + '/personajes.md')) write(dir + '/personajes.md', PERSONAJES);
      write(dir + '/templates/componentes.html', initialComponents(id));
    }
    const script = '.claude/skills/video-reel/SKILL.md';
    const text = read(script);
    if (text) write(script, text
      .replace(/^- .characters.:.*$/gm, '- characters: identificadores del catálogo del mensaje. Vacío si no aparece nadie.')
      .replace(/^En .template. escribe el nombre del marco.*$/gm, 'En template usa componentes.html para motion.'));
    write('.claude/skills/animador-reel/SKILL.md', readFileSync(new URL('../initial/animador-reel.md', import.meta.url)));
    const agent = '.claude/agents/animador.md';
    const old = read(agent);
    if (old) write(agent, old.replace(/^description:.*$/m, 'description: Compone el motion con la biblioteca del perfil.')
      .replace(/Eres el animador de la marca\.[\s\S]*/, 'Compón el plan de gráficos del motion según animador-reel, incluido el cierre. No escribas archivos.\n'));
    const manifest = 'contexto/manifiesto.md';
    write(manifest, (read(manifest) ?? '').replace(/^- motion:.*animador-reel.*$/gm,
      line => line.includes('diseno-sonoro') ? line : line + ', diseno-sonoro'));
  },
};
