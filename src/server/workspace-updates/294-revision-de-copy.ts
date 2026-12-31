import { INITIAL_FILES } from '../initial-files.ts';
import { profileDir } from '../domain.ts';
import { MANIFEST, parseManifest, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { COPY_REVIEW, copyReview } from './criterios-del-perfil.ts';

const AGENT = 'critico';
const ENTRY = `- copy: ${COPY_REVIEW}`;

/** Cada perfil gana su documento con los criterios de tono, y el crítico lo recibe al revisar un texto. Sigue apagado. */
export const revisionDeCopy: WorkspaceUpdate = {
  number: 294,
  title: 'Cada perfil tiene un documento con los criterios para revisar el tono de sus textos',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      const path = `${profileDir(id)}/skills/${COPY_REVIEW}/SKILL.md`;
      if (read(path) === null) write(path, copyReview(read));
    }
    const path = `contexto/${MANIFEST}`;
    const before = read(path) ?? INITIAL_FILES[path];
    // Quien ya eligió qué recibe el crítico al revisar un texto se queda con eso.
    if (parseManifest(before)[AGENT]?.copy) return;
    const lines = before.split(/\r?\n/);
    const inherited = Object.entries(parseManifest(INITIAL_FILES[path])[AGENT] ?? {}).map(([key, names]) => `- ${key}: ${names.join(', ')}`);
    const after = withSectionEntry(lines, AGENT, ENTRY) ?? [...lines, '', `## ${AGENT}`, '', ...inherited, ENTRY, ''];
    write(path, after.join(before.includes('\r\n') ? '\r\n' : '\n'));
  },
};
