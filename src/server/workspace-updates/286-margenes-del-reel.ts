import { profileDir, SISTEMA_DE_VIDEO } from '../domain.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const VALUES = 'zona_segura.reel_arriba: 270\nzona_segura.reel_abajo: 672\n';

/** Lo que decían los documentos de fábrica: los márgenes de una story, también para el reel. Lo que la persona cambió queda igual. */
const TEXT: [string, string][] = [
  [
    'lo que tapan el encabezado de la app, el pie con los botones y la descripción, y los bordes. Valen para Reels y Stories.',
    'lo que tapan el encabezado de la app, el pie con los botones y la descripción, y los bordes. Son los de una story. En un reel, arriba y abajo valen `zona_segura.reel_arriba` y `zona_segura.reel_abajo`, porque la red tapa más.',
  ],
  ['  zona-segura:\n    arriba: 250\n    abajo: 340\n    lados: 65\n  subtitulos: "franja de 1420 a 1500 px"', '  zona-segura:\n    arriba: 270\n    abajo: 672\n    lados: 65\n  subtitulos: "franja de 1160 a 1240 px"'],
  [
    'En el lienzo de 1080×1920 deja libres 250px arriba, 340px abajo y 65px a cada lado. Los subtítulos van en la franja de\n1420 a 1500px, con',
    'En un reel de 1080×1920 deja libres 270px arriba, 672px abajo y 65px a cada lado. En una story, 250px arriba y 340px\nabajo. Los subtítulos del reel van en la franja de 1160 a 1240px, sin pasar de x 900, con',
  ],
];

/** Un reel tapa más que una story: Meta pide dejar libre el 14 % de arriba y el 35 % de abajo. */
export const margenesDelReel: WorkspaceUpdate = {
  number: 286,
  title: 'El reel tiene sus propios márgenes: Instagram tapa más que en una story',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      for (const document of [SISTEMA_DE_VIDEO.document, 'DESIGN.md']) {
        const path = `${profileDir(id)}/${document}`;
        const before = read(path)?.replace(/\r\n/g, '\n');
        if (!before) continue;
        let after = TEXT.reduce((text, [from, to]) => text.replace(from, to), before);
        if (document === SISTEMA_DE_VIDEO.document && !/^zona_segura\.reel_/m.test(after)) {
          after = after.replace(/^zona_segura\.lados[ \t]*:.*\n/m, (line) => line + VALUES);
        }
        if (after !== before) write(path, after);
      }
    }
  },
};
