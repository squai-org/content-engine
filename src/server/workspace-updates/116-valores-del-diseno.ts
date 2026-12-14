import { readFileSync } from 'node:fs';
import { profileDir, SISTEMA_DE_DISENO } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

/** Los valores iniciales de copy y láminas, uno por línea: los mismos para los perfiles existentes y los nuevos. */
export const DESIGN_VALUES = readFileSync(new URL('./assets/116-valores-sistema-de-diseno.md', import.meta.url), 'utf8');

const BLOCK = 'el bloque de valores de `sistema-de-diseno.md` (llega en el mensaje)';

/**
 * Los textos que repetían los números de copy y láminas y ahora remiten al bloque de valores, por archivo. Se
 * reemplazan solo si siguen como los dejó el workspace; un texto que la persona ya cambió queda igual.
 */
const GENERIC_TEXT: Record<string, [string, string][]> = {
  'copy-instagram/SKILL.md': [
    [
      '5. Máximo un emoji y solo al final. Máximo cinco hashtags, al final.',
      `5. Los emojis que admite el copy los dice ${BLOCK}; si lleva, solo al final. Máximo cinco hashtags, al final.`,
    ],
  ],
  'diseno-pieza/SKILL.md': [
    ['5. Carrusel: entre 4 y 8 láminas. La primera', `5. Carrusel: las láminas que dice ${BLOCK}. La primera`],
    ['7. Sin emojis en la pieza visual.', `7. Los emojis de la pieza visual, los que admite ${BLOCK}.`],
  ],
};

/** Las skills de los templates de squai: están en la carpeta del perfil o, si no se movieron, en las genéricas. */
const TEMPLATE_TEXT: Record<string, [string, string][]> = {
  'carrusel-squai/SKILL.md': [
    ['9. Entre 4 y 8 tarjetas. Seis es la medida habitual.', `9. Las tarjetas que dice ${BLOCK}. Seis es la medida habitual.`],
  ],
  'post-foto-squai/SKILL.md': [
    ['con **un solo** resaltado de 1 a 3 palabras escrito `[[así]]`.', `con el resaltado que dice ${BLOCK}, escrito \`[[así]]\`.`],
  ],
  'post-foto-squai/references/template-rules.md': [
    [
      '- **Un solo resaltado por título, de 1 a 3 palabras**: la que lleva la idea o el dolor. El servidor rechaza el título sin resaltado, con dos o con uno de más de tres palabras.',
      `- **Resaltado del título**: lo que lleva la idea o el dolor. Cuántos y de cuántas palabras lo dice ${BLOCK}; el servidor rechaza el título que no lo cumple.`,
    ],
  ],
};

const STRATEGY_TEXT: [string, string][] = [
  [
    '- Cero emojis en la pieza visual y máximo uno al final del copy.',
    '- Los emojis de la pieza visual y del copy, los que admite el bloque de valores de `sistema-de-diseno.md`; en el copy, solo al final.',
  ],
];

function replaced(text: string, pairs: [string, string][]): string {
  const lf = text.replace(/\r\n/g, '\n');
  return pairs.reduce((current, [before, after]) => current.replace(before, after), lf);
}

export const valoresDelDiseno: WorkspaceUpdate = {
  number: 116,
  title: 'Bloque de valores de copy y láminas en el sistema de diseño',
  apply({ profiles, read, write }) {
    const edit = (path: string, change: (text: string | null) => string | null) => {
      const before = read(path);
      const after = change(before);
      if (after !== null && after !== before?.replace(/\r\n/g, '\n')) write(path, after);
    };
    const replace = (path: string, pairs: [string, string][]) => edit(path, (text) => (text === null ? null : replaced(text, pairs)));
    for (const { id } of profiles) {
      const dir = profileDir(id);
      edit(`${dir}/${SISTEMA_DE_DISENO.document}`, (text) => addValues(text?.replace(/\r\n/g, '\n') ?? '# Sistema de diseño\n', DESIGN_VALUES));
      replace(`${dir}/estrategia.md`, STRATEGY_TEXT);
      for (const [file, pairs] of Object.entries(TEMPLATE_TEXT)) replace(`${dir}/skills/${file}`, pairs);
    }
    for (const [file, pairs] of Object.entries({ ...GENERIC_TEXT, ...TEMPLATE_TEXT })) replace(`.claude/skills/${file}`, pairs);
  },
};
