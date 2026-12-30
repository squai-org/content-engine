import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';
import { AUDIO_SKILL, NATIVE_SKILL } from './skills-de-video.ts';

const skill = (name: string) => `.claude/skills/${name}/SKILL.md`;
const SECTION = assetText('288-variar-sonidos.md').trimEnd();
const HEADING = SECTION.split('\n')[0];
/** Frases de fábrica que llevaban a repetir. La que cambió la persona no se toca. */
const AUDIO: [string, string][] = [
  ['y si alcanza no hace falta salir.', 'y si alcanza sin repetir lo que sonó en los últimos videos, no hace falta salir.'],
  ['Solo si Sonidos no tiene algo que sirva.', 'Solo si Sonidos no tiene algo que sirva o si lo que sirve ya sonó en los últimos videos.'],
];
const COMPOSITION: [string, string][] = [
  ['Un efecto sirve cuando acompaña un movimiento que importa; en todos, cansa.', 'Un efecto sirve cuando acompaña un movimiento que importa; en todos, cansa. El encargo dice qué sonó en los últimos videos: en uno nuevo, entre dos efectos que sirvan, usa el que no se oyó.'],
];

const unix = (text: string) => text.replace(/\r\n/g, '\n');
const replaced = (text: string, changes: [string, string][]) => changes.reduce((current, [before, after]) => (current.includes(after) ? current : current.replace(before, after)), text);

/** Cuándo se repite un sonido y cuándo se conserva queda en las skills, donde la persona lo lee y lo cambia. */
export const variarSonidos: WorkspaceUpdate = {
  number: 288,
  title: 'Los videos varían su música y sus efectos, y un ajuste conserva los que tenía: queda en las skills de audio y composición',
  apply({ read, write }) {
    const audio = read(skill(AUDIO_SKILL));
    // Con esa sección, la skill ya dice cómo se varía: es de la persona.
    if (audio !== null && !unix(audio).split('\n').includes(HEADING)) {
      write(skill(AUDIO_SKILL), `${replaced(unix(audio), AUDIO).trimEnd()}\n\n${SECTION}\n`);
    }
    const composition = read(skill(NATIVE_SKILL));
    const after = composition && replaced(unix(composition), COMPOSITION);
    if (composition && after && after !== unix(composition)) write(skill(NATIVE_SKILL), after);
  },
};
