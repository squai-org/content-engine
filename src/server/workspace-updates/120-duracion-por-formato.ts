import { readFileSync } from 'node:fs';
import { profileDir, SISTEMA_DE_VIDEO } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

/** Los rangos iniciales de duración del reel grabado y la story de video, uno por línea: perfiles existentes y nuevos. */
export const DURATION_VALUES = readFileSync(new URL('./assets/120-valores-duracion.md', import.meta.url), 'utf8');

/** El texto que repetía el rango del video grabado: ahora lo nombra por su clave. Solo si sigue como lo dejó la 115. */
const VIDEO_TEXT: [string, string] = [
  'El reel animado, la de `duracion.motion`; 15 a 90 segundos el video grabado',
  'El reel animado, la de `duracion.motion`; el video grabado, la de `duracion.reel-grabado`; la story de video, la de `duracion.story-video`',
];

export const duracionPorFormato: WorkspaceUpdate = {
  number: 120,
  title: 'Rango de duración por formato de video en el sistema de video',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      const path = `${profileDir(id)}/${SISTEMA_DE_VIDEO.document}`;
      const before = read(path);
      const after = addValues((before ?? '# Sistema de video\n').replace(/\r\n/g, '\n').replace(...VIDEO_TEXT), DURATION_VALUES);
      if (after !== before?.replace(/\r\n/g, '\n')) write(path, after);
    }
  },
};
