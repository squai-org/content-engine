import { readFileSync } from 'node:fs';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const hyperframes = 'HeyGen · HyperFrames 0.9.38 · 1ec03c4e190fb7262c8ad65884dfd576a81f1ebd';
const community = 'HyperFrames Community Skills · vox-explainer · ba7a0bb6d3567d124c51f6074625043bfe0b32eb';
const editing = 'Frank Heijdenrijk · Video Editing Skill · f94d0517d717de281ee23569094aac616d32f4ef';
const video = 'reel, story, motion';

const entries = [
  ['enfasis-editorial', 'subtitulos', 'subtitulos-editorial', video, hyperframes,
    'Frases de dos o tres palabras sobre una banda de contraste.',
    `parametros.subtitulos.palabras: 3
parametros.subtitulos.pausa_segundos: 0,15
parametros.subtitulos.franja: 1380 a 1500`,
    'Para una voz rápida, separa ideas por puntuación. Conserva las pausas y los tiempos de la voz. La banda presenta el grupo completo.'],
  ['comparacion-vertical', 'composicion', 'composicion-gsap, paneles-comparativos', 'motion', community,
    'Dos paneles para explicar una diferencia.',
    '',
    'Contrasta dos estados del mismo dato. Coloca la referencia arriba y el cambio abajo, a cada lado de la mitad del lienzo. Con gráficos usa un chip por dato.'],
  ['barrido-bicolor', 'transiciones', 'barrido-doble', 'motion', hyperframes,
    'Dos bandas de color cruzan la pantalla entre beats.',
    'seleccion: manual',
    'Úsalo para separar capítulos de un motion con varios beats. Deja respirar el texto antes y después de cada corte.'],
  ['corte-con-zoom', 'camara', 'zoom-de-camara', 'reel, story', editing,
    'Corte directo a un plano un 10 % más cercano.',
    `parametros.camara.escala_maxima: 1,1
parametros.camara.rampa_segundos: 0`,
    'En una toma continua, alterna el plano original con un zoom puntual de 1,1 al rostro al cambiar de idea. Evita acercar si ya cambió la toma.'],
  ['rotulo-de-dato', 'graficos', 'graficos-de-biblioteca', video, community,
    'Rótulos sin rebote que identifican el dato explicado.',
    `parametros.graficos.minimos: 1
parametros.graficos.cierre.logo: no
parametros.graficos.cta.obligatorio: no
parametros.graficos.cta.centrado: no
parametros.graficos.personajes.restringir: no
parametros.ubicacion.rebote: 1
parametros.ubicacion.flote: 0`,
    'Señala la evidencia en pantalla con un chip corto junto al dato cuando se menciona. Conserva el contexto visible y usa una unidad de medida común al comparar.'],
  ['acento-sonoro', 'sonido', 'efectos-sonoros', video, hyperframes,
    'Un efecto breve acompaña la aparición de un gráfico.',
    `recursos: efectos
parametros.mezcla.efectos-db: -9,1`,
    'Asigna sfx al rótulo que marca el cambio de idea. Prefiere un toque corto de la biblioteca y deja los demás gráficos en silencio.'],
  ['musica-entre-frases', 'musica', 'musica-de-fondo', video, hyperframes,
    'La música baja al hablar y recupera volumen entre frases.',
    `recursos: musica
parametros.mezcla.cama-db: -14
parametros.mezcla.ducking-db: -10
parametros.mezcla.ataque-s: 0,15
parametros.mezcla.recuperacion-s: 0,4
parametros.mezcla.pausa-s: 0,25`,
    'Elige una base instrumental con pulso constante. Deja pausas para oír el tema entre frases. Sin voz se conserva la base con fundidos.'],
  ['tipografia-por-palabras', 'animaciones', 'entrada-por-palabras', 'motion', hyperframes,
    'Tipografía cinética con entrada escalonada de palabras.',
    '',
    'Usa frases breves. Con gráficos, escribe la frase en un chip. Sin gráficos, el texto del beat entra palabra por palabra.'],
] as const;

export const skillsAbiertas: WorkspaceUpdate = {
  number: 142,
  title: 'Skills abiertas de video y muestras locales (ADR 0004)',
  apply({ read, write }) {
    for (const [id, category, capabilities, formats, origin, description, parameters, instructions] of entries) {
      const dir = 'catalogo/' + id;
      if (read(dir + '/SKILL.md') !== null || read(dir + '/ejemplo.mp4') !== null) {
        throw new Error(`La carpeta ${dir} ya tiene una entrada. Conserva la propia con otro nombre antes de actualizar.`);
      }
      write(dir + '/SKILL.md', `---
name: ${id}
version: 1.0.0
categoria: ${category}
description: ${description}
capacidades: ${capabilities}
formatos: ${formats}
origen: ${origin}
licencia: ${origin === editing ? 'MIT' : 'Apache-2.0'}
ejemplo: ejemplo.mp4
${parameters}
---

${instructions}
`);
      write(dir + '/ejemplo.mp4', readFileSync(new URL(`./assets/142-${id}.mp4`, import.meta.url)));
    }
  },
};
