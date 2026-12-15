// Las capacidades de render que este motor aporta hoy, con los formatos donde las ejecuta y los parámetros que
// lee: las claves del sistema de video que usa cada una (ADR 0001). Una entrada del catálogo que pide otra
// capacidad (zoom, transiciones…) no se ofrece como ejecutable hasta que llegue su adaptador.

import { type CapabilityAdapter, SISTEMA_DE_VIDEO, type ValueType } from './domain.ts';

/** Las claves del sistema de video que empiezan con `prefix`, con su tipo. */
const under = (prefix: string): Record<string, ValueType> =>
  Object.fromEntries(Object.entries(SISTEMA_DE_VIDEO.keys).filter(([key]) => key.startsWith(prefix)));

export const ENGINE_CAPABILITIES: readonly CapabilityAdapter[] = [
  {
    id: 'subtitulos-karaoke',
    description: 'Subtítulos por bloques que marcan la palabra dicha, sobre la transcripción del video grabado.',
    formats: ['reel', 'story'],
    parameters: under('subtitulos.'),
  },
  {
    id: 'graficos-de-biblioteca',
    description: 'Gráficos de la biblioteca de componentes del perfil, anclados a palabras del corte o a segundos del guion.',
    formats: ['reel', 'motion', 'story'],
    parameters: under('graficos.'),
  },
  {
    id: 'musica-de-fondo',
    description: 'Cama musical de la biblioteca de sonidos, con ducking bajo la voz y normalización.',
    formats: ['reel', 'motion', 'story'],
    parameters: under('mezcla.'),
  },
  {
    id: 'efectos-sonoros',
    description: 'Efectos de la biblioteca de sonidos en la entrada de cada gráfico.',
    formats: ['reel', 'motion', 'story'],
    parameters: {},
  },
  {
    id: 'composicion-gsap',
    description: 'Composición HTML animada con GSAP y renderizada con HyperFrames, sin red.',
    formats: ['motion'],
    parameters: {},
  },
];
