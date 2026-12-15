import { assetText } from './assets.ts';
import { profileDir, SISTEMA_DE_VIDEO } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { initialComponents } from './130-biblioteca-de-graficos.ts';

export const PLACEMENT_VALUES = assetText('132-ubicacion.md');

export const ubicacion: WorkspaceUpdate = {
  number: 132,
  title: 'Ubicación de gráficos y duración del CTA',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      write(profileDir(id) + '/templates/componentes.html', initialComponents(id));
      const path = profileDir(id) + '/' + SISTEMA_DE_VIDEO.document;
      write(path, addValues(read(path) ?? '# Sistema de video\n', PLACEMENT_VALUES));
    }
  },
};
