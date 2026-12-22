import { bibliotecaDeGraficos } from './130-biblioteca-de-graficos.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { valoresDelGuion } from './115-valores-del-guion.ts';
import { valoresDelDiseno } from './116-valores-del-diseno.ts';
import { reglasEnSkills } from './117-reglas-en-skills.ts';
import { duracionPorFormato } from './120-duracion-por-formato.ts';
import { motion } from './121-motion.ts';
import { bibliotecaDeSonidos } from './122-biblioteca-de-sonidos.ts';
import { musicaDeLaPieza } from './123-musica-de-la-pieza.ts';
import { disenoSonoro } from './133-diseno-sonoro.ts';
import { ubicacion } from './132-ubicacion.ts';
import { subtitulosKaraoke } from './131-subtitulos-karaoke.ts';
import { storyDeFoto } from './134-story-de-foto.ts';
import { motionComponentes } from './136-motion-componentes.ts';
import { valoresStoryYPlanner } from './137-valores-story-y-planner.ts';
import { motionSinVideo } from './138-motion-sin-video.ts';
import { paqueteSquai } from './139-paquete-squai.ts';
import { estilosDeSubtitulos } from './140-estilos-de-subtitulos.ts';
import { zoomDeCamara } from './141-zoom-de-camara.ts';
import { skillsAbiertas } from './142-skills-abiertas.ts';
import { composicionNativa } from './144-composicion-nativa.ts';
import { videoSinPlantilla } from './143-video-sin-plantilla.ts';
import { audioAutonomo } from './145-audio-autonomo.ts';
import { reelNativo } from './146-reel-nativo.ts';
import { marcaDeVideo } from './147-marca-de-video.ts';
import { propuestaDeComposicion } from './148-propuesta-de-composicion.ts';

/** Un módulo por actualización. No modificar números ya desplegados. */
export const WORKSPACE_UPDATES: readonly WorkspaceUpdate[] = [valoresDelGuion, valoresDelDiseno, reglasEnSkills, duracionPorFormato, motion, bibliotecaDeSonidos, musicaDeLaPieza, bibliotecaDeGraficos, subtitulosKaraoke, ubicacion, disenoSonoro, storyDeFoto, motionComponentes, valoresStoryYPlanner, motionSinVideo, paqueteSquai, estilosDeSubtitulos, zoomDeCamara, skillsAbiertas, videoSinPlantilla, composicionNativa, audioAutonomo, reelNativo, marcaDeVideo, propuestaDeComposicion];
