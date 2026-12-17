// Las capacidades de render que este motor aporta hoy, con los formatos donde las ejecuta y los parámetros que
// lee: las claves del sistema de video que la skill elegida puede fijar (ADR 0001). Lo demás del sistema de video
// (zona segura, botones, duración, guion y niveles de la voz) son límites técnicos del perfil, no de una skill. Una
// entrada del catálogo que pide otra capacidad no se ofrece como ejecutable hasta que llegue su
// adaptador.

import { type CapabilityAdapter, SISTEMA_DE_VIDEO, type ValueType } from './domain.ts';

/** Las claves del sistema de video con su tipo: las que empiezan con un prefijo terminado en punto y las exactas. */
const keys = (...names: string[]): Record<string, ValueType> =>
  Object.fromEntries(Object.entries(SISTEMA_DE_VIDEO.keys).filter(([key]) => names.some((name) => (name.endsWith('.') ? key.startsWith(name) : key === name))));

export const ENGINE_CAPABILITIES: readonly CapabilityAdapter[] = [
  // Los subtítulos siguen los tiempos por palabra de una voz: la del video grabado o la voz en off del motion. Un
  // motion sin voz no los tiene, así que ninguna opción de subtítulos se ejecuta en él.
  {
    id: 'subtitulos-karaoke',
    description: 'Subtítulos por bloques que marcan la palabra dicha, sobre los tiempos por palabra de la voz.',
    formats: ['reel', 'story', 'motion'],
    parameters: keys('subtitulos.'),
    resources: ['voz'],
  },
  {
    id: 'subtitulos-editorial',
    description: 'Subtítulos por frases sobre una banda, sin resaltar palabras, con los tiempos por palabra de la voz.',
    formats: ['reel', 'story', 'motion'],
    parameters: keys('subtitulos.'),
    resources: ['voz'],
  },
  {
    id: 'graficos-de-biblioteca',
    description: 'Gráficos de la biblioteca de componentes del perfil, anclados a palabras del corte o a segundos del guion.',
    formats: ['reel', 'motion', 'story'],
    parameters: keys('graficos.', 'ubicacion.cta_y', 'ubicacion.cta_segundos', 'ubicacion.rebote', 'ubicacion.flote', 'motion.altura_personaje', 'motion.piezas_sin_repetir'),
  },
  {
    id: 'musica-de-fondo',
    description: 'Cama musical de la biblioteca de sonidos, con ducking bajo la voz y normalización.',
    formats: ['reel', 'motion', 'story'],
    parameters: keys('musica.', 'mezcla.cama-db', 'mezcla.ducking-db', 'mezcla.ataque-s', 'mezcla.recuperacion-s', 'mezcla.pausa-s', 'mezcla.entrada-s', 'mezcla.salida-s'),
  },
  {
    id: 'efectos-sonoros',
    description: 'Efectos de la biblioteca de sonidos en la entrada de cada gráfico.',
    formats: ['reel', 'motion', 'story'],
    parameters: keys('mezcla.efectos-db'),
  },
  {
    id: 'zoom-de-camara',
    description:
      'Acercamientos sobre el video grabado, suaves o puntuales, hacia un punto o el rostro; gráficos y subtítulos quedan en su lugar. ' +
      'En motion no hay video que acercar: escalar la composición recortaría el contenido protegido.',
    formats: ['reel', 'story'],
    parameters: keys('camara.'),
  },
  {
    id: 'paneles-comparativos',
    description: 'Dos paneles horizontales para contrastar conceptos con los colores del perfil.',
    formats: ['motion'],
    parameters: {},
  },
  {
    id: 'barrido-doble',
    description: 'Dos bandas de color cubren el cambio de beat sin tapar los subtítulos.',
    formats: ['motion'],
    parameters: {},
  },
  {
    id: 'entrada-por-palabras',
    description: 'Entrada escalonada de las palabras de los chips o del guion sin gráficos.',
    formats: ['motion'],
    parameters: {},
  },
  {
    id: 'composicion-gsap',
    description: 'Composición HTML animada con GSAP y renderizada con HyperFrames, sin red.',
    formats: ['motion'],
    parameters: {},
  },
];
