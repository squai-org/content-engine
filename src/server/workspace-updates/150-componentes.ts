import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { profileDir, SQUAI } from '../domain.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { BRAND_SKILL } from './147-marca-de-video.ts';
import { assetText } from './assets.ts';

const SQUAI_COMPONENTS = fileURLToPath(new URL('./assets/150-componentes/', import.meta.url));

/** Los componentes iniciales de Squai: nombre del archivo → código, con saltos de Unix. */
export function squaiComponents(): Record<string, string> {
  return Object.fromEntries(
    readdirSync(SQUAI_COMPONENTS).filter((name) => name.endsWith('.html')).sort()
      .map((name) => [name, readFileSync(`${SQUAI_COMPONENTS}${name}`, 'utf8').replace(/\r\n/g, '\n')]),
  );
}

const same = (a: string | null, b: string) => a !== null && a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim();

/**
 * Da a Squai sus componentes de marca en Biblioteca → Componentes y enseña a la skill de marca a consultarlos primero.
 * Los demás perfiles no reciben componentes. Respeta un componente o una skill que la persona ya cambió.
 */
export const componentesDeMarca: WorkspaceUpdate = {
  number: 150,
  title: 'Componentes reutilizables de marca en Biblioteca, con los de Squai',
  apply({ profiles, read, write }) {
    if (profiles.some(({ id }) => id === SQUAI.id)) {
      for (const [name, code] of Object.entries(squaiComponents())) {
        const path = `${profileDir(SQUAI.id)}/componentes/${name}`;
        if (read(path) === null) write(path, code);
      }
    }
    const brand = `.claude/skills/${BRAND_SKILL}/SKILL.md`;
    const current = read(brand);
    if (current === null || same(current, assetText('147-marca-video.md'))) write(brand, assetText('150-marca-video.md'));
  },
};
