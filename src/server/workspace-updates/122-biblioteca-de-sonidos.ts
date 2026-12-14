import { readFileSync } from 'node:fs';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

/** Los 6 efectos sintetizados del video de prueba (`scripts/sfx.py` en `feat/video-promo-landing`), 48 kHz mono. */
const EFFECTS = ['pop', 'whoosh', 'step', 'ding', 'sparkle', 'tap'];

/** Ánimos de la lista inicial de temas de Pixabay (docs/musica-pixabay.md). */
const MOODS = [
  'Animado', 'Curioso', 'Enérgico', 'Épico', 'Esperanzador', 'Humorístico', 'Inquieto',
  'Juguetón', 'Misterioso', 'Optimista', 'Relajado', 'Soñador', 'Suspenso', 'Tranquilo',
];

export const bibliotecaDeSonidos: WorkspaceUpdate = {
  number: 122,
  title: 'Biblioteca de sonidos: efectos sintetizados y ánimos',
  apply({ write }) {
    for (const name of EFFECTS) {
      write(`sonidos/efectos/${name}.wav`, readFileSync(new URL(`./assets/efectos/${name}.wav`, import.meta.url)));
    }
    write('sonidos/animos.json', `${JSON.stringify(MOODS, null, 2)}\n`);
  },
};
