import { readFileSync } from 'node:fs';
import { profileDir, SISTEMA_DE_VIDEO } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

/** Los valores iniciales del guion del motion, uno por línea: los mismos para los perfiles existentes y los nuevos. */
export const GUION_VALUES = readFileSync(new URL('./assets/115-valores-sistema-de-video.md', import.meta.url), 'utf8');

/**
 * Los textos que repetían los números del guion y ahora los explican sin repetirlos: el bloque de valores manda.
 * Se reemplazan solo si siguen como los dejó el workspace inicial; un texto que la persona ya cambió queda igual.
 */
const VIDEO_TEXT: [string, string][] = [
  [
    '| Instagram Reels | 1080×1920, 9:16 | 30 a 45 segundos el reel animado; 15 a 90 el video grabado | MP4, H.264, 30 fps, AAC |',
    '| Instagram Reels | 1080×1920, 9:16 | El reel animado, la de `duracion.motion`; 15 a 90 segundos el video grabado | MP4, H.264, 30 fps, AAC |',
  ],
  [
    'La estructura, las palabras por beat y la duración están en la skill video-reel; el servidor las valida.',
    'Los números del guion están en el bloque de valores al inicio de este documento: el ritmo de lectura, los segundos mínimos, las palabras del gancho y de cada beat, las variantes con su orden de roles y la duración del reel animado. El servidor calcula y valida con ellos y se los da al productor; este texto explica las reglas sin repetirlos. La skill video-reel dice cómo escribir cada beat.',
  ],
  [
    '- El gancho se entiende completo en los primeros 3 segundos: máximo 6 palabras, sin pregunta retórica.',
    '- El gancho se entiende completo en los primeros segundos: pocas palabras (`guion.palabras_maximas_del_gancho`) y, salvo que `guion.gancho_puede_ser_pregunta` lo permita, sin pregunta retórica.',
  ],
  ['- Máximo 10 palabras por beat y una idea por beat.', '- Una idea por beat, sin pasar de `guion.palabras_maximas_por_beat`.'],
  [
    '- El cierre lleva el color del servicio y dura al menos 3 segundos.',
    '- El cierre lleva el color del servicio y dura al menos `guion.segundos_minimos_del_cierre`.',
  ],
];

const REEL_SKILL = '.claude/skills/video-reel/SKILL.md';
const REEL_TEXT: [string, string][] = [
  [
    'El reel animado explica un tema en 30 a 45 segundos, sin voz en off:',
    'El reel animado explica un tema en la duración del bloque de valores de `sistema-de-video.md`, sin voz en off:',
  ],
  [
    `Elige una en \`variant\` según el tema. Los roles van en este orden; los marcados (opcional) pueden faltar y los marcados (uno o más) pueden repetirse en beats seguidos, para que algo cambie en pantalla cada 2 a 4 segundos.

| Variante | Cuándo | Orden de roles |
| --- | --- | --- |
| \`concepto\` | Explicar qué es algo y cómo funciona | gancho → tension (opcional, uno o más) → definicion (uno o más) → mecanismo (uno o más) → ejemplo (opcional, uno o más) → remate → cierre |
| \`mito-verdad\` | Corregir una creencia (pilar anti-humo) | gancho → mito (uno o más) → verdad (uno o más) → mecanismo (opcional, uno o más) → ejemplo (opcional, uno o más) → remate → cierre |
| \`antes-despues\` | Un cambio de hábito o de instrucción, como contraste | gancho → tension (opcional, uno o más) → antes (uno o más) → despues (uno o más) → ejemplo (opcional, uno o más) → remate → cierre |`,
    `Elige una en \`variant\` según el tema. Las variantes y el orden de roles de cada una están en el bloque de valores de \`sistema-de-video.md\` y llegan en el mensaje; los roles opcionales pueden faltar y los que se repiten pueden ir en beats seguidos, para que algo cambie en pantalla cada pocos segundos.

| Variante | Cuándo |
| --- | --- |
| \`concepto\` | Explicar qué es algo y cómo funciona |
| \`mito-verdad\` | Corregir una creencia (pilar anti-humo) |
| \`antes-despues\` | Un cambio de hábito o de instrucción, como contraste |`,
  ],
  [
    'El gancho, máximo 6 palabras y nunca una pregunta retórica: afírmalo. Los demás beats, máximo 10 palabras.',
    'El gancho y los demás beats tienen el máximo de palabras que llega en el mensaje; el gancho se afirma, sin pregunta retórica salvo que el sistema de video lo permita.',
  ],
  [
    `El servidor calcula los segundos de cada beat; no los escribas:

- 1 s de entrada más el texto a 1,5 palabras por segundo, con un mínimo de 3,5 s;
- +1 s si el beat es un mecanismo o lleva personaje;
- el cierre dura al menos 5 s.

La suma tiene que quedar entre 30 y 45 segundos.`,
    `El servidor calcula los segundos de cada beat con el ritmo del bloque de valores de \`sistema-de-video.md\`, que llega en el mensaje; no los escribas: unos segundos de entrada más el texto al ritmo de lectura, con un mínimo por beat; más tiempo si el beat es un mecanismo o lleva personaje; el cierre tiene su propio mínimo.

La suma tiene que quedar dentro de la duración del reel animado.`,
  ],
];

function replaced(text: string, pairs: [string, string][]): string {
  const lf = text.replace(/\r\n/g, '\n');
  return pairs.reduce((current, [before, after]) => current.replace(before, after), lf);
}

export const valoresDelGuion: WorkspaceUpdate = {
  number: 115,
  title: 'Bloque de valores del guion del motion en el sistema de video',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      const path = `${profileDir(id)}/${SISTEMA_DE_VIDEO.document}`;
      const before = read(path);
      const after = addValues(replaced(before ?? '# Sistema de video\n', VIDEO_TEXT), GUION_VALUES);
      if (after !== before?.replace(/\r\n/g, '\n')) write(path, after);
    }
    const skill = read(REEL_SKILL);
    if (skill !== null) {
      const after = replaced(skill, REEL_TEXT);
      if (after !== skill.replace(/\r\n/g, '\n')) write(REEL_SKILL, after);
    }
  },
};
