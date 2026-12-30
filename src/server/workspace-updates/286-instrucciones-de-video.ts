import { profileDir, SISTEMA_DE_VIDEO } from '../domain.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';
import { DESIGN_DOCUMENT } from './documentos-de-video.ts';
import { NATIVE_SKILL } from './skills-de-video.ts';

/** Cada archivo con las secciones que gana. Una que ya tiene, con ese título, es de la persona. */
const SECTIONS: [string, string][] = [
  ['.claude/agents/coordinador.md', assetText('286-coordinador.md')],
  [`.claude/skills/${NATIVE_SKILL}/SKILL.md`, assetText('286-composicion.md')],
];

const MARGINS = assetText('286-margenes.md').trimEnd();
/** Lo que decían los documentos de fábrica: los márgenes de una story, también para un reel. Lo que cambió la persona no se toca. */
const BOTH = 'Valen para Reels y Stories.';
const DESIGN: [string, string][] = [
  ['En el lienzo de 1080×1920 deja libres 250px arriba, 340px abajo y 65px a cada lado. Los subtítulos van en la franja de\n1420 a 1500px, con', `${MARGINS}\n\nLos subtítulos de un reel van en la franja de 1160 a 1240px, sin pasar de x 900, con`],
  ['Márgenes que el texto y lo importante no cruzan.', MARGINS],
  ['    arriba: 250\n    abajo: 340\n    lados: 65\n  subtitulos: "franja de 1420 a 1500 px"', '    arriba: 270\n    abajo: 672\n    lados: 65\n  subtitulos: "franja de 1160 a 1240 px"'],
  [BOTH, 'Son los de una story.'],
];
const VIDEO_SYSTEM: [string, string][] = [[BOTH, `Son los de una story; los de un reel están en \`${DESIGN_DOCUMENT}\`.`]];

const unix = (text: string) => text.replace(/\r\n/g, '\n');
const replaced = (text: string, changes: [string, string][]) => changes.reduce((current, [before, after]) => current.replace(before, after), text);

/** Cómo se corrige un video y qué tapa la red quedan escritos donde la persona los lee y los cambia. */
export const instruccionesDeVideo: WorkspaceUpdate = {
  number: 286,
  title: 'Cómo se corrige un video y los márgenes de un reel quedan en la skill, el coordinador y DESIGN.md',
  apply({ profiles, read, write }) {
    for (const [path, text] of SECTIONS) {
      const before = read(path);
      if (before === null) continue;
      const missing = unix(text).trimEnd().split(/\n(?=## )/).filter((section) => !unix(before).split('\n').includes(section.split('\n')[0]));
      if (missing.length) write(path, `${before.trimEnd()}\n\n${missing.map((section) => section.trimEnd()).join('\n\n')}\n`);
    }
    for (const { id } of profiles) {
      for (const [name, changes] of [[DESIGN_DOCUMENT, DESIGN], [SISTEMA_DE_VIDEO.document, VIDEO_SYSTEM]] as const) {
        const path = `${profileDir(id)}/${name}`;
        const before = read(path);
        const after = before && replaced(unix(before), changes);
        if (before && after && after !== unix(before)) write(path, after);
      }
    }
  },
};
