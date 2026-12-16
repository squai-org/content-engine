import { readFileSync } from 'node:fs';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const DIR = 'catalogo/zoom-al-rostro';

// Una opción de cámara para todos los perfiles, sin estética de marca: en automático el productor la elige según la
// idea y la persona puede fijarla o desactivarla por perfil, red, formato o pieza (ADR 0004).
export const zoomDeCamara: WorkspaceUpdate = {
  number: 141,
  title: 'Zoom de cámara sobre el video grabado (ADR 0004)',
  apply({ read, write }) {
    if (read(DIR + '/SKILL.md') !== null || read(DIR + '/ejemplo.png') !== null) {
      throw new Error(`La carpeta ${DIR} ya tiene una entrada. Conserva la propia con otro nombre antes de actualizar.`);
    }
    write(DIR + '/SKILL.md', `---
name: zoom-al-rostro
version: 1
categoria: camara
description: Zoom al rostro en los énfasis
capacidades: zoom-de-camara
formatos: reel, story
origen: content-engine
licencia: Uso interno
ejemplo: ejemplo.png
parametros.camara.escala_maxima: 1,3
parametros.camara.rampa_segundos: 0,4
---

Acerca la cámara a quien habla solo en los momentos que lo piden: la frase del gancho, una cifra o la idea central.
Usa un acercamiento suave para acompañar una explicación de varias palabras y uno puntual para remarcar una palabra.
Enfoca el rostro salvo que la idea señale otra parte del cuadro. Deja al menos una frase entre dos acercamientos y
ninguno durante el cierre con la llamada a la acción.
`);
    write(DIR + '/ejemplo.png', readFileSync(new URL('./assets/141-camara.png', import.meta.url)));
  },
};
