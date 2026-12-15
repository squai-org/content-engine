import { readFileSync } from 'node:fs';
import { profileDir, SISTEMA_DE_DISENO } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

/** El tamaño del texto de la story de foto, uno por línea: perfiles existentes y nuevos. */
export const STORY_TEXT_VALUES = readFileSync(new URL('./assets/137-valores-story-de-foto.md', import.meta.url), 'utf8');

/**
 * Los números de diseño y del planner que seguían en el código. Los de la story de foto van al bloque de valores
 * del sistema de diseño de cada perfil. Cuántos horarios libres recibe el planner por pieza es un número de la
 * planificación, que vive en la base: su valor inicial (`assets/137-planificacion.json`) lo suma
 * `INITIAL_PLANNING` a todo perfil que no lo guardó.
 */
export const valoresStoryYPlanner: WorkspaceUpdate = {
  number: 137,
  title: 'Tamaño del texto de la story de foto en el sistema de diseño',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      const path = `${profileDir(id)}/${SISTEMA_DE_DISENO.document}`;
      const before = read(path);
      const after = addValues(before?.replace(/\r\n/g, '\n') ?? '# Sistema de diseño\n', STORY_TEXT_VALUES);
      if (after !== before?.replace(/\r\n/g, '\n')) write(path, after);
    }
  },
};
