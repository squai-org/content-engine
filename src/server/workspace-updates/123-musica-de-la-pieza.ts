import { readFileSync } from 'node:fs';
import { profileDir, SISTEMA_DE_VIDEO } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

/** Cuántos temas propone el productor como música de la pieza: perfiles existentes y nuevos. */
export const MUSIC_VALUES = readFileSync(new URL('./assets/123-valores-musica.md', import.meta.url), 'utf8');

/** La regla que explica el documento, sin repetir el número. */
export const MUSIC_TEXT = `
## Música de la pieza

Toda pieza de video lleva música de fondo. En la preproducción el productor propone \`musica.propuestas\` temas de la biblioteca de sonidos, según el ánimo y la duración de la pieza; la persona los escucha en la tarjeta y elige uno, o sube otro tema. La pieza no se produce sin una música elegida.
`;

/** El documento con el valor en su bloque y la sección que lo explica, si todavía no la tiene. */
export function withMusic(text: string): string {
  const values = addValues(text.replace(/\r\n/g, '\n'), MUSIC_VALUES);
  return values.includes('## Música de la pieza') ? values : `${values.replace(/\n*$/, '\n')}${MUSIC_TEXT}`;
}

export const musicaDeLaPieza: WorkspaceUpdate = {
  number: 123,
  title: 'Propuestas de música de la pieza en el sistema de video',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      const path = `${profileDir(id)}/${SISTEMA_DE_VIDEO.document}`;
      const before = read(path);
      const after = withMusic(before ?? '# Sistema de video\n');
      if (after !== before?.replace(/\r\n/g, '\n')) write(path, after);
    }
  },
};
