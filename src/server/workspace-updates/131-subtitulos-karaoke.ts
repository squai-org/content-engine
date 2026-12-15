import { readFileSync } from 'node:fs';
import { profileDir, SISTEMA_DE_VIDEO } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { initialComponents } from './130-biblioteca-de-graficos.ts';

/** La zona segura de Reels y Stories, la franja y las reglas de líneas de los subtítulos: perfiles existentes y nuevos. */
export const SUBTITLE_VALUES = readFileSync(new URL('./assets/131-valores-subtitulos.md', import.meta.url), 'utf8');

const SKILL = readFileSync(new URL('./assets/131-subtitulos-animados.md', import.meta.url), 'utf8');

/**
 * Los márgenes que la story de foto traía con sus propias claves pasan a la zona segura de Reels y Stories: el
 * valor que la persona cambió se conserva y el inicial deja su lugar al nuevo.
 */
const STORY_INITIAL: Record<string, string> = { arriba: '250', abajo: '340', lados: '60' };
const fromStoryZone = (text: string) =>
  text.replace(/^story\.zona_segura\.(arriba|abajo|lados)[ \t]*:[ \t]*(.*?)[ \t]*\n/gm, (_, side: string, value: string) =>
    value === STORY_INITIAL[side] ? '' : `zona_segura.${side}: ${value}\n`,
  );

/** Solo se reemplazan los textos originales; si la persona los cambió, quedan como están. */
const VIDEO_TEXT: [string, string][] = [
  [
    '- Arriba: 290 px libres para el encabezado de la app.\n- Abajo: 460 px libres para el pie, los botones y la descripción.\n- Lados: 90 px.',
    '- Los márgenes `zona_segura.arriba`, `zona_segura.abajo` y `zona_segura.lados` del bloque de valores: lo que tapan el encabezado de la app, el pie con los botones y la descripción, y los bordes. Valen para Reels y Stories.\n- Los subtítulos del reel grabado van en `subtitulos.franja`, con la base en su borde de abajo.',
  ],
];
const GRAPHICS_TEXT: [string, string][] = [
  ['las correcciones y el resaltado de los subtítulos, y los gráficos', 'las correcciones de los subtítulos y los gráficos'],
  ['Corriges palabras, no tiempos.', 'Corriges palabras, no tiempos, como dice la skill `subtitulos-animados`.'],
  ['4. `emphasis`: una sola palabra por frase, la que carga el significado. Nunca artículos ni conectores.\n5. `script`', '4. `script`'],
  ['6. `template`', '5. `template`'],
  ['El CTA y el resaltado de los subtítulos, siempre el principal.', 'El CTA y la palabra que suena en los subtítulos, siempre el principal.'],
];
const DESIGN_TEXT: [string, string][] = [
  ['`story.zona_segura.arriba`, `story.zona_segura.abajo` y `story.zona_segura.lados`', '`zona_segura.arriba`, `zona_segura.abajo` y `zona_segura.lados`'],
];

const replaced = (text: string, pairs: [string, string][]) => pairs.reduce((result, [from, to]) => result.replace(from, to), text);

export const subtitulosKaraoke: WorkspaceUpdate = {
  number: 131,
  title: 'Subtítulos karaoke y zona segura de Reels y Stories',
  apply({ profiles, read, write }) {
    /** Escribe `path` con `change` aplicado, solo si cambia algo más que los saltos de línea. */
    const edit = (path: string, change: (text: string) => string) => {
      const text = read(path)?.replace(/\r\n/g, '\n');
      if (text === undefined || text === null) return;
      const after = change(text);
      if (after !== text) write(path, after);
    };
    for (const { id } of profiles) {
      const dir = profileDir(id);
      const video = `${dir}/${SISTEMA_DE_VIDEO.document}`;
      write(video, addValues(replaced(fromStoryZone((read(video) ?? '# Sistema de video\n').replace(/\r\n/g, '\n')), VIDEO_TEXT), SUBTITLE_VALUES));
      write(`${dir}/templates/componentes.html`, initialComponents(id));
    }
    write('.claude/skills/subtitulos-animados/SKILL.md', SKILL);
    edit('.claude/skills/graficos-sobre-video/SKILL.md', (text) => replaced(text, GRAPHICS_TEXT));
    edit('.claude/skills/diseno-pieza/SKILL.md', (text) => replaced(text, DESIGN_TEXT));
    edit('contexto/manifiesto.md', (text) =>
      text.replace(/^- reel-grabado:[^\n]*/gm, (line) => (line.includes('subtitulos-animados') ? line : `${line}, subtitulos-animados`)),
    );
  },
};
