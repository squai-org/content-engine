import type { Metric, Network } from './api.ts';

/** Lo que da cada red y se puede sumar, con el nombre que ella usa. LinkedIn no informa guardados. */
export const CIFRAS: Record<Network, [Metric, string][]> = {
  instagram: [['views', 'Visualizaciones'], ['likes', 'Me gusta'], ['comments', 'Comentarios'], ['saved', 'Guardados'], ['shares', 'Compartidos']],
  linkedin: [['views', 'Impresiones'], ['likes', 'Reacciones'], ['comments', 'Comentarios'], ['shares', 'Compartidos']],
};
export const UNMEASURED = 'Aún sin cifras';

const plain = new Intl.NumberFormat('es-CO', { useGrouping: 'always' } as Intl.NumberFormatOptions);
export const spokenNumber = (value: number) => plain.format(value);
