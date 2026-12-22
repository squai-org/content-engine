// Los documentos de video con los que nace un perfil, y el sistema de video de fábrica contra el que se ve qué cambió
// la persona. Aparte de las actualizaciones porque también los usa la creación de perfiles.

import { SISTEMA_DE_VIDEO, SQUAI } from '../domain.ts';
import { addValues, valueBlock, withoutValueBlock } from '../valores.ts';
import { GUION_VALUES } from './115-valores-del-guion.ts';
import { DURATION_VALUES } from './120-duracion-por-formato.ts';
import { MUSIC_TEXT, withMusic } from './123-musica-de-la-pieza.ts';
import { GRAPHICS_VALUES } from './130-biblioteca-de-graficos.ts';
import { SUBTITLE_VALUES } from './131-subtitulos-karaoke.ts';
import { PLACEMENT_VALUES } from './132-ubicacion.ts';
import { MIX_VALUES } from './133-diseno-sonoro.ts';
import { MOTION_VALUES } from './136-motion-componentes.ts';
import { assetText } from './assets.ts';

export const DESIGN_DOCUMENT = 'DESIGN.md';

const unix = (text: string) => text.replace(/\r\n/g, '\n');

/** El DESIGN.md inicial de un perfil: el de Squai traslada su marca; los demás parten de uno genérico. */
export function initialDesign(profile: string): string {
  // Con saltos de Unix: el checkout puede traer el asset con CRLF y la comparación con el del perfil fallaría.
  return assetText(profile === SQUAI.id ? '147-design-squai.md' : '147-design.md').replace(/\r\n/g, '\n');
}

/** El sistema de video de fábrica que leía el motor anterior, con todos sus valores: contra él se ve qué cambió la persona. */
export function factoryVideoSystem(): string {
  const base = '# Sistema de video\n\nReglas de formato, texto y movimiento de los reels.\n';
  const values = [GRAPHICS_VALUES, SUBTITLE_VALUES, PLACEMENT_VALUES, MIX_VALUES, MOTION_VALUES].join('\n');
  return addValues(withMusic(addValues(addValues(base, GUION_VALUES), DURATION_VALUES)), values).replace(/\r\n/g, '\n');
}

/** El sistema de video sin los valores ni la regla de música que solo leía el motor anterior. */
export function currentVideoSystem(text: string): string {
  const block = valueBlock(text);
  const prose = unix(withoutValueBlock(text)).replace(MUSIC_TEXT, '');
  if (block === null) return prose;
  const kept = block.split(/\r?\n/).filter((line) => !SISTEMA_DE_VIDEO.retired?.test(line.trim().split(/\s*:/)[0]));
  return `---\n${kept.join('\n')}\n---\n${prose}`;
}

/** Las opciones de marca del video: su sección en DESIGN.md y qué dice cuando el perfil no decidió nada. */
export const BRAND_OPTIONS = {
  graficos: { title: 'Cierre', open: 'Cómo termina el video: la invitación, el logo o nada. Sin indicación, lo decide quien compone.' },
  sonido: { title: 'Efectos de sonido', open: 'Si los videos llevan efectos y cuáles. Sin indicación, lo decide quien compone.' },
  musica: { title: 'Música', open: 'Si los videos llevan música y de qué tipo. Sin indicación, lo decide quien compone.' },
} as const;

/** El DESIGN.md con las secciones que le falten; una que ya tiene se respeta. */
export function withSections(design: string, sections: [title: string, text: string][]): string {
  return sections.reduce(
    (text, [title, content]) => (new RegExp(`^## ${title}\\s*$`, 'm').test(text) ? text : `${text.trimEnd()}\n\n## ${title}\n\n${content}\n`),
    design,
  );
}

/** El DESIGN.md con el que nace un perfil: su marca y las opciones de cierre, sonido y música sin decidir. */
export function designWithOptions(profile: string): string {
  return withSections(initialDesign(profile), Object.values(BRAND_OPTIONS).map(({ title, open }) => [title, open]));
}
