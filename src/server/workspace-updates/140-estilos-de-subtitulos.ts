import { readFileSync } from 'node:fs';
import { profileDir } from '../domain.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

/** Lo que agrega la hoja de estilos de la biblioteca: la banda del estilo editorial. */
const STYLE_ANCHOR = '.caption .word { display: inline-block; }';
const EDITORIAL_STYLE = `${STYLE_ANCHOR}
/* Subtítulos editoriales: el bloque entero en papel sobre una banda de tinta, sin contorno ni palabra encendida; se lee
   sobre el video y sobre el fondo de papel del motion. La letra sale del alto de la franja y baja si la frase no entra
   entre los márgenes: la banda no pasa de lo reservado. */
.caption.editorial .line { gap: 0 0.3em; font-size: 50px; line-height: 1.2; color: var(--paper); -webkit-text-stroke: 0; padding: 10px 28px 14px; border-radius: 18px; background: var(--ink); box-shadow: var(--soft); filter: none; }`;

/** El dibujo de los subtítulos de la biblioteca antes de los estilos: solo karaoke. */
const KARAOKE_ONLY = `// Subtítulos: los bloques de una línea que arma el servidor con las reglas del sistema de video. Un bloque cuyo fin
// es el inicio del siguiente cambia directo; si no, queda 0,45 s tras su última palabra y se desvanece.
const captions = document.getElementById("captions");
const SAFE = PLAN.safe || { left: 0, right: 1080 };
const BASE = PLAN.captions ? PLAN.captions.bottom : 1920;
EDIT.captions.forEach((caption, index) => {
  const next = EDIT.captions[index + 1];
  const direct = !!next && caption.end >= next.start;
  const end = direct ? caption.end : Math.min(caption.end + 0.45, next ? next.start - 0.02 : Infinity, DATA.duration);
  const start = Math.max(0, caption.start - 0.06);
  const box = h(\`<div class="caption"><div class="line"></div></div>\`);
  Object.assign(box.style, { left: \`\${SAFE.left}px\`, right: \`\${1080 - SAFE.right}px\`, bottom: \`\${1920 - BASE}px\` });
  const line = box.querySelector(".line");
  captions.append(box);
  tl.set(box, { visibility: "visible" }, start);
  tl.fromTo(box, { y: 26, scale: 0.88, autoAlpha: 0 }, { y: 0, scale: 1, autoAlpha: 1, duration: 0.36, ease: "back.out(1.7)" }, start);
  if (!direct) tl.to(box, { autoAlpha: 0, duration: 0.12 }, end - 0.12);
  tl.set(box, { visibility: "hidden" }, end);
  // Karaoke: la palabra que se dice se enciende en el acento principal, sube 3 px y crece 5 %, hasta que empieza la siguiente.
  caption.words.forEach((wordIndex, k) => {`;

const WITH_STYLES = `// Subtítulos: los bloques de una línea que arma el servidor con las reglas de la opción elegida, dibujados en su
// estilo (EDIT.style). Un bloque cuyo fin es el inicio del siguiente cambia directo; si no, queda 0,45 s tras su
// última palabra y se desvanece. Karaoke enciende la palabra que se dice; editorial muestra el bloque entero.
const captions = document.getElementById("captions");
const SAFE = PLAN.safe || { left: 0, right: 1080 };
const BASE = PLAN.captions ? PLAN.captions.bottom : 1920;
const EDITORIAL = EDIT.style === "editorial";
const BAND = PLAN.captions ? PLAN.captions.bottom - PLAN.captions.top : 84;
const bands = [];
// La banda editorial entra en la franja (alto) y entre los márgenes (ancho): la letra baja hasta que entra.
function fitBands() {
  for (const line of bands) {
    line.style.fontSize = \`\${Math.min(50, (BAND - 24) / 1.2)}px\`;
    const width = line.offsetWidth;
    if (width > SAFE.right - SAFE.left) line.style.fontSize = \`\${parseFloat(line.style.fontSize) * (SAFE.right - SAFE.left) / width}px\`;
  }
}
EDIT.captions.forEach((caption, index) => {
  const next = EDIT.captions[index + 1];
  const direct = !!next && caption.end >= next.start;
  const end = direct ? caption.end : Math.min(caption.end + 0.45, next ? next.start - 0.02 : Infinity, DATA.duration);
  const start = Math.max(0, caption.start - 0.06);
  const box = h(\`<div class="caption\${EDITORIAL ? " editorial" : ""}"><div class="line"></div></div>\`);
  Object.assign(box.style, { left: \`\${SAFE.left}px\`, right: \`\${1080 - SAFE.right}px\`, bottom: \`\${1920 - BASE}px\` });
  const line = box.querySelector(".line");
  captions.append(box);
  tl.set(box, { visibility: "visible" }, start);
  if (EDITORIAL) {
    line.textContent = caption.words.map((wordIndex) => EDIT.words[wordIndex].text).join(" ");
    bands.push(line);
    tl.fromTo(box, { y: 14, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.22, ease: "power2.out" }, start);
  } else {
    tl.fromTo(box, { y: 26, scale: 0.88, autoAlpha: 0 }, { y: 0, scale: 1, autoAlpha: 1, duration: 0.36, ease: "back.out(1.7)" }, start);
  }
  if (!direct) tl.to(box, { autoAlpha: 0, duration: 0.12 }, end - 0.12);
  tl.set(box, { visibility: "hidden" }, end);
  if (EDITORIAL) return;
  // Karaoke: la palabra que se dice se enciende en el acento principal, sube 3 px y crece 5 %, hasta que empieza la siguiente.
  caption.words.forEach((wordIndex, k) => {`;

const FIT_ANCHOR = '\ntl.set({}, {}, DATA.duration);';
const FIT = '\nfitBands();\ndocument.fonts.ready.then(fitBands);' + FIT_ANCHOR;

/**
 * La biblioteca de componentes con el estilo editorial además del karaoke. Solo cambia los fragmentos conocidos:
 * una plantilla propia que ya los cambió queda como está y sigue dibujando karaoke.
 */
export function captionStyles(html: string): string {
  const crlf = html.includes('\r\n');
  const text = html.replace(/\r\n/g, '\n');
  if (text.includes('const EDITORIAL = EDIT.style') || !text.includes(KARAOKE_ONLY) || !text.includes(STYLE_ANCHOR) || !text.includes(FIT_ANCHOR)) return html;
  const updated = text.replace(STYLE_ANCHOR, EDITORIAL_STYLE).replace(KARAOKE_ONLY, WITH_STYLES).replace(FIT_ANCHOR, FIT);
  return crlf ? updated.replace(/\n/g, '\r\n') : updated;
}

const OPTION_PARAMETERS: Record<string, string> = {
  'subtitulos-karaoke': '',
  'subtitulos-editorial': `parametros.subtitulos.franja: 1400 a 1500
parametros.subtitulos.palabras: 6
parametros.subtitulos.caracteres: 28
parametros.subtitulos.caracteres_maximos: 34
parametros.subtitulos.conector_hasta_caracteres: 30
parametros.subtitulos.pausa_segundos: 0,5
parametros.subtitulos.cambio_directo_segundos: 0,6
`,
};

const OPTIONS = [
  ['subtitulos-karaoke', 'Bloques breves que encienden la palabra que se dice. Para piezas habladas con ritmo rápido.',
    'Úsala cuando la voz lleva la pieza y conviene seguirla palabra a palabra: frases cortas, ritmo rápido, énfasis en lo que se dice. Corriges las palabras que el transcriptor oyó mal y no tocas los tiempos: el servidor corta los bloques y la plantilla enciende cada palabra al decirla.'],
  ['subtitulos-editorial', 'Frases completas sobre una banda, sin resaltar palabras. Para piezas reflexivas o con mucho gráfico.',
    'Úsala cuando la pieza explica con calma o lleva muchos gráficos y el resaltado palabra a palabra competiría con ellos: la frase entera se lee de una vez, en papel sobre una banda de tinta. Corriges las palabras que el transcriptor oyó mal y no tocas los tiempos; la puntuación del guion decide dónde se corta cada frase.'],
] as const;

/** El texto de la skill de los subtítulos que afirmaba un solo estilo: el estilo pasa a ser el de la opción elegida. */
const SKILL_STYLE = [
  '- Sin caja ni fondo: texto en el papel del perfil con contorno de tinta, en la letra de la plantilla. La palabra que se dice se enciende en el acento principal del servicio (karaoke): no hay palabras clave resaltadas.',
  '- El estilo (karaoke, que enciende la palabra que se dice, o editorial, la frase entera sobre una banda) y las reglas de líneas son los de la opción de subtítulos aprobada: sus instrucciones y parámetros llegan con las skills de la pieza. No hay palabras clave resaltadas.',
] as const;

/**
 * Los estilos de subtítulos del catálogo (ADR 0004): karaoke y editorial para reel, story y motion con voz, la
 * biblioteca que dibuja los dos y la skill que ya no fija uno. El motion de los perfiles que existen sigue sin
 * subtítulos hasta que la persona los active: antes no los tenía.
 */
export const estilosDeSubtitulos: WorkspaceUpdate = {
  number: 140,
  title: 'Estilos de subtítulos karaoke y editorial (ADR 0004)',
  apply({ profiles, read, write, preferences }) {
    for (const [id, description, instructions] of OPTIONS) {
      const dir = 'catalogo/' + id;
      if (read(dir + '/SKILL.md') !== null || read(dir + '/ejemplo.png') !== null) {
        throw new Error(`La carpeta ${dir} ya tiene una entrada. Conserva la propia con otro nombre antes de actualizar.`);
      }
      write(dir + '/SKILL.md', `---
name: ${id}
version: 1.0.0
categoria: subtitulos
description: ${description}
capacidades: ${id}
formatos: reel, story, motion
origen: Content Engine
licencia: Uso interno
ejemplo: ejemplo.png
${OPTION_PARAMETERS[id]}---

${instructions}
`);
      write(dir + '/ejemplo.png', readFileSync(new URL(`./assets/140-${id}.png`, import.meta.url)));
    }
    for (const { id } of profiles) {
      const path = profileDir(id) + '/templates/componentes.html';
      const html = read(path);
      if (html !== null && captionStyles(html) !== html) write(path, captionStyles(html));
      const current = preferences.read(id);
      if (!current.formats.motion?.subtitulos) {
        preferences.write(id, { ...current, formats: { ...current.formats, motion: { ...current.formats.motion, subtitulos: 'desactivado' } } });
      }
    }
    const skill = '.claude/skills/subtitulos-animados/SKILL.md';
    const text = read(skill);
    if (text?.includes(SKILL_STYLE[0])) write(skill, text.replace(SKILL_STYLE[0], SKILL_STYLE[1]));
  },
};
