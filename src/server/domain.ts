export const STATUSES = [
  'idea',
  'preproduccion',
  'esperando-material',
  'produciendo',
  'revision',
  'ajustes',
  'aprobada',
  'publicando',
  'publicada',
  'error',
] as const;
export type Status = (typeof STATUSES)[number];

/** Un día en milisegundos. */
export const DAY_MS = 86_400_000;

/** `reel`: el video que graba la persona; `motion`: el video animado que producen los agentes sin grabación. */
export const FORMATS = ['post', 'carrusel', 'reel', 'motion', 'story', 'texto'] as const;
export type Format = (typeof FORMATS)[number];

/** El formato sale como video: el reel grabado y el motion. */
export const isVideoFormat = (format: Format): boolean => format === 'reel' || format === 'motion';

/** El formato lleva una pieza visual con su plantilla: todos menos el texto, que es solo copy. */
export const isVisual = (format: Format): boolean => format !== 'texto';

/** Un formato para el que no hay plantilla utilizable; `footage` es la de video grabado (el reel). */
export type MissingTemplate = { format: Format; footage: boolean };

/** Fuentes del carrusel HTML. La base identifica el archivo activo y la revisión identifica el borrador. */
export type CarouselSource = {
  active: string;
  base: string;
  revision: number;
  content: string;
  original: string;
  stale: boolean;
};

/**
 * La plantilla que necesita una pieza: la de su formato; con `footage`, la de video grabado (el reel); con
 * `backdrop`, una con foto de fondo porque la persona subió la foto (post).
 */
export type TemplateNeed = { format: Format; footage?: boolean; backdrop?: boolean };

/** La plantilla que falta, para el mensaje: "post con foto de fondo". */
export const needLabel = ({ format, footage, backdrop }: TemplateNeed): string =>
  `${format}${footage ? ' con video grabado' : backdrop ? ' con foto de fondo' : ''}`;

/** Lo más que pesa una foto de fondo, subida por la persona o bajada de Pexels. */
export const PHOTO_MAX_BYTES = 15 * 1024 * 1024;
export const PHOTO_TOO_BIG = `La foto pesa más de ${PHOTO_MAX_BYTES / 1024 / 1024} MB.`;

export const RESOURCE_KINDS = ['fuente', 'logo', 'imagen', 'svg', 'icono', 'ilustracion'] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];
export type ResourcePack = { name: string; source: string; terms: string };
/** Una versión concreta. El id permanece al sustituir el archivo. */
export type VisualResource = {
  id: string;
  version: number;
  kind: ResourceKind;
  name: string;
  mime: string;
  pack?: ResourcePack;
};
export const resourceKey = ({ id, version }: VisualResource) => `${id}-v${version}`;
export const isResourceKey = (value: string) => /^[\da-f-]{36}-v\d+$/.test(value);

export const ACTIONS = ['plan', 'produce', 'revise', 'report'] as const;
export type Action = (typeof ACTIONS)[number];
/** Las acciones que corren sobre una pieza; planear y el informe semanal son de toda la semana. */
export type PieceAction = Exclude<Action, 'plan' | 'report'>;

/** Si la acción trabaja sobre una pieza (producir o ajustar); el planner y el informe semanal no tienen pieza. */
export function isPieceAction(action: Action): action is PieceAction {
  return action !== 'plan' && action !== 'report';
}

export const SLIDE_ALIGNS = ['left', 'right', 'center'] as const;
export type SlideAlign = (typeof SLIDE_ALIGNS)[number];
/** Una lámina. `photo`, `align` y `position` son de las plantillas con foto de fondo: la foto, de qué lado va el texto y qué parte de la foto se ve. */
export type Slide = {
  kicker: string;
  title: string;
  body: string;
  note?: string;
  source?: string;
  photo?: string;
  align?: SlideAlign;
  position?: string;
  /** Story de foto: dónde va el texto sobre la foto, en px del lienzo 1080×1920, y su tono (claro sobre panel oscuro u oscuro sobre panel claro). */
  box?: Box;
  tone?: TextTone;
  /** Los campos propios de la plantilla visual, por id: los que declara su `<meta name="campos">`. */
  fields?: Record<string, string>;
  /** El diseño de la plantilla visual que eligió el productor para la lámina (id de la lámina del diseño); sin él, el de su lugar. */
  design?: string;
};
/** El tono del texto sobre la foto de una story: claro sobre un panel oscuro u oscuro sobre uno claro, para el contraste. */
export const TEXT_TONES = ['claro', 'oscuro'] as const;
export type TextTone = (typeof TEXT_TONES)[number];
export type Word = { text: string; start: number; end: number };
/** Un rectángulo libre en px del lienzo 1080×1920 donde la plantilla del reel grabado encaja un texto. */
export type Box = { x: number; y: number; w: number; h: number };
/**
 * Un gráfico del plan del reel grabado: su tipo y los campos que ese tipo declara en la biblioteca de
 * componentes (la plantilla del workspace). `from`, `to` y los demás campos de tipo palabra son índices de
 * la transcripción. `box` lo pone el paso de ubicación; sin él, el gráfico va en su `x`/`y`.
 */
export type Graphic = { kind: string; from: number; to: number; box?: Box } & Record<string, unknown>;
/** Cómo entra y sale un acercamiento: `suave` se acerca y se aleja de a poco; `puntual` salta al encuadre y vuelve de golpe. */
export const CAMERA_TRANSITIONS = ['suave', 'puntual'] as const;
export type CameraTransition = (typeof CAMERA_TRANSITIONS)[number];
/** Un punto del lienzo 1080×1920 que queda fijo al acercar. */
export type Point = { x: number; y: number };
/**
 * Un acercamiento de la cámara sobre el video grabado (no sobre los gráficos). `from` y `to` son índices de la
 * transcripción, como en los gráficos; `focus`, el punto que queda fijo, o `rostro` para la cara que el motor
 * detecta en ese momento; `scale`, cuánto se acerca (mayor que 1).
 */
export type CameraMove = { from: number; to: number; focus: Point | 'rostro'; scale: number; transition: CameraTransition };
/** Un acercamiento en segundos del video editado, con su foco resuelto y lo que tarda en entrar y salir si es suave. */
export type TimedCameraMove = { from: number; to: number; focus: Point; scale: number; transition: CameraTransition; ramp: number };
/** El encuadre de un instante: la escala alrededor de un punto fijo del lienzo. Escala 1 es el original. */
export type Framing = Point & { scale: number };

/** El plan del reel grabado: el corte, las correcciones de los subtítulos, los gráficos y los acercamientos de cámara. */
export type EditPlan = {
  trim: { start: number; end: number };
  fixes: { from: number; to: number; text: string }[];
  graphics: Graphic[];
  /** Sin acercamientos (o en planes anteriores a la cámara) el video conserva su encuadre original. */
  camera?: CameraMove[];
};
/**
 * Cómo se dibujan los subtítulos, según la capacidad de render de la opción elegida (ADR 0004): `karaoke` enciende
 * la palabra que se dice; `editorial` muestra el bloque entero sobre una banda, sin resaltar palabras.
 */
export const CAPTION_STYLES = { 'subtitulos-karaoke': 'karaoke', 'subtitulos-editorial': 'editorial' } as const;
export type CaptionStyle = (typeof CAPTION_STYLES)[keyof typeof CAPTION_STYLES];
/**
 * Los subtítulos del video editado: las palabras corregidas, en segundos desde el corte, y sus bloques de una
 * línea. Un bloque termina (`end`) donde empieza el siguiente si el cambio es directo; si no, en su última palabra.
 * Las palabras van siempre, también sin subtítulos: la mezcla baja la música bajo ellas. `style` dice cómo dibujar
 * los bloques y solo va con ellos.
 */
export type Edit = {
  words: Word[];
  captions: { start: number; end: number; words: number[] }[];
  style?: CaptionStyle;
};
export type Transcript = { duration: number; words: Word[] };
/** Una regla de una base que el agente aplicó; `base` es la ruta de la base en el workspace, como `bases/voz-y-tono.md`. */
export type AppliedRule = { base: string; rule: string };
/**
 * El rol narrativo de un beat del guion de un motion. Los roles y las variantes los declara el bloque de
 * valores del sistema de video del perfil; el código solo conoce el gancho, que abre, el cierre, que termina, y el
 * mecanismo, que suma segundos.
 */
export type BeatRole = string;
export type GuionVariant = string;
/**
 * Un beat del guion: su rol, el texto en pantalla (con `[[ ]]` para el resaltado), la intención visual
 * y los personajes que aparecen. El cierre lleva además la llamada a la acción corta. `seconds` lo
 * calcula el servidor.
 */
export type Beat = { role: BeatRole; text: string; visual: string; characters: string[]; cta: string; seconds: number };
/** El guion de un motion: su variante narrativa y sus beats, en orden. */
export type Guion = { variant: GuionVariant; beats: Beat[] };
/**
 * `guion`: el de un motion, que reemplaza a las láminas (`slides` queda vacío). `composition`: la
 * lista JSON de gráficos de la biblioteca de componentes que escribió el animador para ese guion; en las versiones
 * anteriores, el HTML, SVG y GSAP que el servidor insertaba en el marco.
 */
export type Scene = { number: number; at: number; asset: string };
export type Sketch = { id: string; scenes: Scene[]; approved: boolean; notes: Annotation[] };
/** Un fromTo de GSAP sobre una capa de tamaño fijo. El reloj siempre es el del guion. */
export type AnimationLayer = {
  html: string; css: string; icon: string; w: number; h: number;
  from: { x: number; y: number }; to: { x: number; y: number }; ease: string;
};
export type AnimationArtifact = {
  beat: number;
  duration: number;
  timeline: (AnimationLayer & { png: string })[];
  resources: string[];
  limits: { layers: number; bytes: number; seconds: number; validationMs: number; renderMs: number };
};
export type CustomAnimation = { reason: string; artifact: AnimationArtifact; hash: string; accepted: boolean };
export type Spec = {
  sketch?: Sketch;
  template: string;
  slides: Slide[];
  script: string;
  edit?: EditPlan;
  rules?: AppliedRule[];
  guion?: Guion;
  composition?: string;
  /** La propuesta de motion es independiente de la selección de skills. Un fallo conserva solo el motivo. */
  animation?: CustomAnimation | { problem: string };
  /** Lo que eligió el productor en la preproducción para cada función con opciones ejecutables. */
  skill_proposals?: Partial<Record<SkillCategory, SkillProposal>>;
  /** La selección de skills aprobada, una por función: revisión, boceto y producción parten de ella. */
  skills?: SkillChoice[];
};

/**
 * A qué parte de la pieza apunta una anotación; un número es el beat N del guion en un motion y la
 * lámina N en las demás piezas, desde 1. Un canal (`perfil/red`) es el copy de ese canal; `copy`, todos.
 */
export type AnnotationTarget = 'musica' | 'general' | 'copy' | 'guion' | number | ChannelId;
export type Annotation = { target: AnnotationTarget; text: string };
/** Lo que se puede regenerar solo, sin producir de nuevo la propuesta: el copy o la lámina N, desde 1. */
export type RegenerationTarget = 'copy' | number;

export type Item = {
  id: string;
  title: string;
  message: string;
  pillar: string;
  format: Format;
  service: string;
  funnel: string;
  cta: string;
  hook: string;
  situation: string;
  /** La palabra que el lector escribe para pedir más información; identifica la pieza al atribuir conversaciones. */
  cta_word: string;
  /** Conversaciones o inscripciones que generó la pieza; las carga una persona a mano. Null mientras no se registren. */
  conversions: number | null;
  /** El perfil dueño: el perfil cuya estrategia, taxonomía y templates rigen la pieza. */
  profile_id: string;
  scheduled_at: string | null;
  status: Status;
  /**
   * Cuándo se aprobó la preproducción (guion, mensaje, copy y campos); null mientras no se aprueba. Producir
   * la primera versión exige esta aprobación: sin ella, producir la pieza es preproducirla.
   */
  approved_at: string | null;
  /** La duración objetivo de una pieza de video, en segundos, dentro del rango de su formato; null sin proponer. */
  target_seconds: number | null;
  /** La música de la pieza: el tema de la biblioteca de sonidos que eligió la persona; null sin elegir. */
  music_id: string | null;
  /** Los temas que el productor propuso en la preproducción y los que subió la persona desde la pieza, por id. */
  music_options: string[];
  spec: Spec | null;
  assets: string[];
  annotations: Annotation[];
  iteration: number;
  error: string | null;
  footage: string;
  /** El material de una story: la foto que sube la persona o su video grabado (el selector de la story). */
  story_material: StoryMaterial;
  /** El motion con voz en off: la persona graba su voz leyendo el guion y el video sigue sus tiempos. */
  voiceover: boolean;
  /** «Qué no tapar»: objetos del video grabado que los textos no deben tapar, en texto libre. Vacío = solo los rostros. */
  keep_visible: string;
  /** Las excepciones de esta pieza a las preferencias de skills del perfil: no cambian otras piezas. */
  skill_overrides: SkillPreferences;
  /**
   * La huella de los insumos con que se aprobó la pieza: producir, revisar y reproducir leen de ellos y no del perfil
   * actual. Null antes de aprobar y en las piezas aprobadas antes de conservarlos, que leen el perfil actual.
   */
  insumos: string | null;
  /**
   * Cuándo terminó la vida de la pieza: publicada en todos sus canales. Pasado `FIN_DE_VIDA_MS` se borran sus insumos y
   * todo lo que generó salvo el archivo que usan sus publicaciones. Null mientras sigue viva.
   */
  finished_at: string | null;
  /** Cuándo se borraron sus insumos y archivos intermedios: desde entonces sus versiones no se reproducen. */
  cleaned_at: string | null;
  created_at: string;
  updated_at: string;
};

/** Lo que espera una pieza terminada antes de borrar sus insumos y archivos intermedios: reintentos y restauraciones. */
export const FIN_DE_VIDA_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Un recurso del perfil tal como quedó en los insumos: su versión, la huella de sus bytes y si estaba en la biblioteca
 * (`listed`) o solo lo nombraba una plantilla.
 */
export type InsumoRecurso = { resource: VisualResource; sha256: string; listed: boolean };

/**
 * Los insumos de producción de una pieza aprobada (ADR 0004): lo que lee la producción del perfil dueño, fijado por
 * huella SHA-256 en la carpeta de insumos de la pieza, que no rota con el historial de edición. Su huella es la de este documento, así
 * que el mismo contenido da siempre los mismos insumos. Cada uno es de un solo perfil: no resuelve recursos ajenos.
 */
export type Insumos = {
  profile: string;
  /** Cada archivo que lee la producción, por `tipo/nombre` (`templates/tokens.css`, `bases/sistema-de-video.md`). */
  files: Record<string, string>;
  /** Las skills de las plantillas del perfil, para distinguirlas de las genéricas de formato. */
  profile_skills: string[];
  /** El documento de la versión activa de cada plantilla visual, por el nombre de su HTML. */
  visual: Record<string, string>;
  /** Los recursos de la biblioteca y los que nombran las plantillas, por `<id>-v<n>`. */
  resources: Record<string, InsumoRecurso>;
  /** La declaración de cada adaptador de render del motor, por id. */
  adapters: Record<string, string>;
};

/** Una versión de la pieza con su plan final y los insumos con que se produjo: lo que se reproduce sin Claude. */
export type ItemVersion = {
  iteration: number;
  spec: Spec;
  insumos: string | null;
  music_id: string | null;
  /**
   * La huella de lo que vuelve a dibujar la versión sin Claude cuando su plan solo no alcanza: la composición final del
   * reel grabado o la foto de fondo de la story, con sus archivos copiados en los insumos de la pieza.
   */
  replay: string | null;
  created_at: string;
};

/**
 * Lo que guarda una versión para reproducirse: la composición final (con los archivos que lee como `insumo:<archivo>`)
 * o la foto de fondo de la story (el texto, su caja y su tono van en el plan).
 */
export type Reproduccion = { compose?: unknown; frames?: number; backdrop?: string };

/** El material de una story: una foto que sube la persona, con el texto que agrega el productor, o un video grabado. */
export const STORY_MATERIALS = ['foto', 'video'] as const;
export type StoryMaterial = (typeof STORY_MATERIALS)[number];
export const isStoryMaterial = (value: unknown): value is StoryMaterial => STORY_MATERIALS.includes(value as StoryMaterial);

type MaterialOf = Pick<Item, 'format' | 'footage'> & Partial<Pick<Item, 'story_material' | 'voiceover'>>;

/**
 * El selector de la story, único para la de foto y la de video: qué material lleva; null si no es story. Sin
 * elegir, foto.
 */
export const storyMaterial = (item: MaterialOf): StoryMaterial | null =>
  item.format === 'story' ? (item.story_material ?? 'foto') : null;

/**
 * El material de la pieza es una foto de fondo (`material-foto.<jpg|png|webp>`) o un video grabado. Se
 * distingue por el archivo y no por el formato: al cambiar el formato el material queda en la pieza.
 */
export const isBackdropFile = (asset: string): boolean => /\.(?:jpe?g|png|webp)$/i.test(asset);

/** La voz en off es un archivo de audio: un video o una foto que quedaron de otro formato no cuentan como voz. */
const isAudioFile = (asset: string): boolean => /\.(?:mp3|wav|m4a|ogg|aac|flac)$/i.test(asset);

/** Los formatos que admiten una foto de fondo subida por la persona: el post y la story de foto. */
export const takesBackdrop = (item: MaterialOf): boolean => item.format === 'post' || storyMaterial(item) === 'foto';

/** Un post o una story de foto con foto de fondo subida por la persona. */
export const hasBackdrop = (item: MaterialOf): boolean => takesBackdrop(item) && isBackdropFile(item.footage);

/**
 * La story de foto: el productor compone el texto encima de la foto que sube la persona, sin plantilla ni
 * música, cuidando el contraste, las zonas seguras de la story y los rostros.
 */
export const composesOnPhoto = (item: MaterialOf): boolean => storyMaterial(item) === 'foto';

/**
 * La story de foto con su foto ya subida se puede aprobar tal cual: la persona solo refina la información y se
 * publica la foto sola, sin que el productor componga encima.
 */
export const publishesPhotoAsIs = (item: MaterialOf): boolean => composesOnPhoto(item) && hasBackdrop(item);

/**
 * La pieza se edita sobre un video que graba la persona: el reel y la story de video siguen el mismo flujo
 * (guion para grabar, música, espera del video, plan de edición, subtítulos, ubicación y mezcla).
 */
export const recordsVideo = (item: MaterialOf): boolean => item.format === 'reel' || storyMaterial(item) === 'video';

/**
 * El formato como el que se produce la pieza visual: la story de video se produce como un reel (guion sin láminas,
 * plantilla de video grabado, mismo lienzo 9:16) y se publica como story.
 */
export const producedAs = (item: MaterialOf): Format => (recordsVideo(item) ? 'reel' : item.format);

/** Un reel o una story de video con su video grabado ya subido: se edita sobre ese video. */
export const hasRecordedVideo = (item: MaterialOf): boolean =>
  recordsVideo(item) && !!item.footage && !isBackdropFile(item.footage) && !isAudioFile(item.footage);

/**
 * El motion con voz en off: la persona graba su voz leyendo el guion por beats y el animador sigue sus tiempos. Sin
 * voz, el motion va con texto en pantalla, música y efectos. Sigue siendo motion: no se vuelve reel.
 */
export const takesVoice = (item: MaterialOf): boolean => item.format === 'motion' && item.voiceover === true;

/** Un motion con voz con su voz en off ya subida. */
export const hasVoice = (item: MaterialOf): boolean => takesVoice(item) && isAudioFile(item.footage);

/** El material que la persona aporta a la pieza: el video grabado del reel, la foto de la story o la voz del motion. */
export type MaterialNeed = 'video' | 'foto' | 'voz';

/**
 * El material que necesita la pieza, o null si se produce sin material de la persona. Es la única fuente de esa
 * decisión: el reel y la story de video se graban; la story de foto lleva la foto de la persona; el motion con voz,
 * la voz en off; el motion sin voz, el post, el carrusel y el texto no esperan material.
 */
export const materialNeed = (item: MaterialOf): MaterialNeed | null =>
  recordsVideo(item) ? 'video' : composesOnPhoto(item) ? 'foto' : takesVoice(item) ? 'voz' : null;

/** Los selectores de la pieza que deciden su material: el de la story y la voz en off del motion. */
type MaterialChoice = Pick<Item, 'story_material' | 'voiceover'>;
const MATERIAL_CHOICES: readonly MaterialChoice[] = [
  ...STORY_MATERIALS.map((story_material) => ({ story_material, voiceover: false })),
  { story_material: 'foto', voiceover: true },
];

/**
 * Los selectores con que el formato se produce sobre ese material de la persona (la story de un video es story
 * de video); null si el formato no se produce sobre él.
 */
export const materialChoice = (format: Format, need: MaterialNeed): MaterialChoice | null =>
  MATERIAL_CHOICES.find((choice) => materialNeed({ format, footage: '', ...choice }) === need) ?? null;

/** Los formatos que se producen sobre ese material de la persona: una pieza que nace de él toma uno de estos. */
export const formatsFor = (need: MaterialNeed): Format[] => FORMATS.filter((format) => materialChoice(format, need) !== null);

/**
 * Le falta a la pieza el material que necesita. Cuenta solo el del tipo pedido: una foto de fondo que quedó de
 * otro formato no es el video del reel, y un video no es la foto de la story.
 */
export const missingMaterial = (item: MaterialOf): boolean => {
  const need = materialNeed(item);
  return need === 'video' ? !hasRecordedVideo(item) : need === 'foto' ? !hasBackdrop(item) : need === 'voz' ? !hasVoice(item) : false;
};

/** La clave del rango de duración del formato de video de la pieza en el sistema de video; null si no es de video. */
export const durationKey = (item: MaterialOf): string | null =>
  item.format === 'reel'
    ? 'duracion.reel-grabado'
    : item.format === 'motion'
      ? 'duracion.motion'
      : storyMaterial(item) === 'video'
        ? 'duracion.story-video'
        : null;

/** Toda pieza de video lleva música de fondo, que elige la persona en la preproducción; las imágenes, no. */
export const carriesMusic = (item: MaterialOf): boolean => durationKey(item) !== null;

/**
 * La preproducción es obligatoria cuando la pieza necesita material o lleva música: nadie graba ni se produce
 * sin un guion aprobado y una música elegida. En las demás, la automatización «Aprobar preproducción» decide si
 * se detiene a aprobar.
 */
export const preproductionRequired = (item: MaterialOf): boolean =>
  materialNeed(item) !== null || carriesMusic(item);

/**
 * Criterios del diseño para post o carrusel. Los demás formatos se componen sin elegir plantilla.
 */
export const templateNeed = (item: MaterialOf): TemplateNeed => ({
  format: producedAs(item),
  footage: recordsVideo(item),
  backdrop: item.format === 'post' && hasBackdrop(item),
});

/** La anotación que deja el servidor cuando la persona cambia la foto de fondo de una pieza ya producida. */
export const RECOMPOSE: Annotation = { target: 'general', text: 'Cambió la foto de fondo: recomponer' };

export const isRecompose = (annotation: Annotation): boolean =>
  annotation.target === RECOMPOSE.target && annotation.text === RECOMPOSE.text;

/** Los ajustes solo recomponen la foto nueva: no hay otra anotación que permita tocar el copy. */
export const onlyRecompose = (annotations: Annotation[]): boolean => annotations.length > 0 && annotations.every(isRecompose);

export type ItemEvent = { id: number; item_id: string; at: string; kind: string; detail: string };

/** El evento del historial con las cifras sin respaldo que quedaron en una versión de la pieza. */
export const FIGURES_EVENT = 'cifras';

/**
 * Las cifras sin respaldo de la versión actual, o null si no tiene. `events` va del más nuevo al
 * más viejo: el evento de cifras queda justo antes de la propuesta o los ajustes que cierran esa versión.
 */
export function currentFigures(events: ItemEvent[]): string | null {
  const version = events.findIndex((event) => event.kind === 'propuesta' || event.kind === 'ajustes');
  // Entre las cifras de la preproducción y su versión quedan la aprobación y el paso de etapa.
  const previous = version < 0 ? undefined : events.slice(version + 1).find((event) => !STAGE_EVENTS.includes(event.kind));
  return previous?.kind === FIGURES_EVENT ? previous.detail : null;
}

/** Los eventos de la preproducción: llegar a ella, aprobarla y pasar de etapa. */
const STAGE_EVENTS = ['preproduccion', 'aprobacion', 'estado'];

export const JOB_STATUSES = ['queued', 'running', 'done', 'failed', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** Lo que costó y consumió una ejecución de Claude Code, tal como lo informa su línea `result`. */
export type Usage = {
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  turns: number;
  duration_ms: number;
  /** Id de la sesión de Claude Code; en una ejecución con varios intentos, el del último. */
  session_id: string;
};

/** La ejecución falla de una vez: la cola no la reintenta, porque reintentarla no cambiaría el resultado. */
export class FinalError extends Error {}

/**
 * El agente se cortó por un tope (turnos o presupuesto). La ejecución falla de una vez: reintentar
 * volvería a gastar hasta el mismo tope.
 */
export class LimitReachedError extends FinalError {}

export type Job = Usage & {
  id: string;
  action: Action;
  agent: string;
  item_id: string | null;
  /**
   * En una regeneración (`revise`), la parte que el revisor regenera; en una producción, la versión guardada que se
   * reproduce; null en cualquier otra ejecución.
   */
  target: RegenerationTarget | null;
  status: JobStatus;
  attempts: number;
  run_after: string;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  item_title?: string | null;
};

export type JobEvent = { id: number; job_id: string; at: string; kind: string; name: string; body: string };

export type Hook = {
  id: string;
  name: string;
  trigger: 'status' | 'weekly';
  status: Status | null;
  weekday: number | null;
  time: string | null;
  action: Action;
  agent: string;
  enabled: boolean;
  last_fired: string | null;
};

/** Lo que el ciclo de vida permite hacer con una pieza en su estado actual. */
export type Allowed = {
  moves: Status[];
  runs: PieceAction[];
  content: boolean;
  format: boolean;
  date: boolean;
  footage: boolean;
  /** Se puede regenerar solo una lámina o el copy. */
  regenerate: boolean;
  conversions: boolean;
  /** La preproducción está lista para aprobarse. */
  approve: boolean;
  /** La preproducción de una story con su foto se aprueba tal cual: se publica la foto sola, sin producirla. */
  as_is: boolean;
  /** Se elige la música de la pieza o se sube otro tema desde ella: lleva música y está en preproducción. */
  music: boolean;
  /** Se cambian las skills de la pieza: es de video y está en preproducción. */
  skills: boolean;
};

/** Una pieza tal como la entrega la API. */
export type ItemView = Item & {
  allowed: Allowed;
  /** No hay plantilla utilizable para producir la pieza: la producción no se encola. */
  missing_template: boolean;
  /**
   * Las versiones guardadas con su plan y sus insumos, de la primera a la última: las que se reproducen sin Claude. Una
   * pieza aprobada antes de conservar sus insumos no tiene; produce y ajusta con el perfil actual (`perfil_actual`).
   */
  versions: Pick<ItemVersion, 'iteration' | 'created_at'>[];
  /** Aprobada sin insumos conservados: la producción lee el perfil actual y sus versiones no se reproducen igual. */
  perfil_actual: boolean;
  /** El rango de duración del formato de video de la pieza, si es de video y su perfil lo define. */
  duration_range: Range | null;
  /** Los temas entre los que se elige la música de la pieza: los propuestos, los subidos desde ella y el elegido. */
  music_choices: Music[];
  /** Las skills de la pieza por función: en preproducción, como quedarían al aprobar; después, las aprobadas. */
  skills: SkillChoice[] | null;
  /** El nombre del perfil dueño. */
  owner: string;
  /** Solo en el detalle, para editar con las opciones del perfil dueño. */
  taxonomy?: Taxonomy;
  /** Dónde sale la pieza: un canal por publicación, con su estado. */
  active_channels: ItemChannel[];
  events?: ItemEvent[];
  jobs?: Job[];
  /** Uso acumulado de las ejecuciones de la pieza. */
  cost?: Usage;
  /** Las publicaciones de la pieza, una por canal activo. */
  publications?: Publication[];
  /** Los canales donde la pieza puede salir, activos o no. */
  channels?: ChannelOption[];
};

export type MediaInsight = {
  id: string;
  caption: string;
  type: string;
  permalink: string;
  thumbnail: string;
  timestamp: string;
  likes: number;
  comments: number;
  reach: number | null;
  saved: number | null;
  shares: number | null;
  views: number | null;
};

/** Lo que una publicación movió: me gusta, comentarios, guardados y compartidos. */
export function interactionsOf(media: MediaInsight): number {
  return media.likes + media.comments + (media.saved ?? 0) + (media.shares ?? 0);
}

export const PERFORMANCE_DIMENSIONS = ['hook', 'situation', 'pillar', 'format', 'cta'] as const;
export type PerformanceDimension = (typeof PERFORMANCE_DIMENSIONS)[number];
/**
 * Cómo se mide el rendimiento reciente, de la planificación del perfil: cuántos días mira hacia atrás desde la
 * fecha de publicación en Instagram, cuántas piezas van en las mejores y en las peores, y con menos de cuántas
 * piezas medidas en esos días avisa que la muestra es chica (para otro período el umbral se escala).
 */
export type PerformanceSettings = Pick<Planning, 'performance_days' | 'performance_ranking' | 'performance_min_sample'>;

/** Las piezas publicadas que comparten un valor (`''` si no lo definen) y lo que sumaron en Instagram. */
export type PerformanceGroup = {
  value: string;
  pieces: number;
  interactions: number;
  /** Guardados más compartidos. */
  saves_shares: number;
  reach: number;
  conversions: number;
};
/** Una pieza publicada con su tasa: (guardados + compartidos) / alcance. */
export type RankedPiece = Pick<Item, 'id' | 'title' | 'format' | 'pillar' | 'cta' | 'hook' | 'situation' | 'conversions'> & {
  permalink: string;
  saved: number;
  shares: number;
  saves_shares: number;
  reach: number;
  rate: number;
};
/**
 * El rendimiento reciente: lo que lee el planner y muestra Analítica. Cuenta las piezas publicadas
 * en los últimos `days` días que tienen métricas de Instagram.
 */
export type Performance = {
  days: number;
  pieces: number;
  /** Las de mejor tasa, de la mejor hacia abajo. */
  best: RankedPiece[];
  /** Las de peor tasa sin repetir las mejores, de la peor hacia arriba. */
  worst: RankedPiece[];
  groups: Record<PerformanceDimension, PerformanceGroup[]>;
  /** Lo que sumaron en Instagram todas las piezas medidas. */
  totals: { reach: number; saved: number; shares: number };
  /** Piezas publicadas en el período (por su fecha programada) que no tienen métricas de Instagram. */
  unmeasured: number;
  /** Conversiones cargadas y en cuántas piezas se cargaron (un 0 cuenta; sin cargar, no). */
  conversions: { total: number; pieces: number };
  /** El aviso de muestra chica; vacío si hay piezas suficientes. */
  warning: string;
};

/** Guardados y compartidos sobre alcance; 0 sin alcance. */
function rateOf(savesShares: number, reach: number): number {
  return reach > 0 ? savesShares / reach : 0;
}

/**
 * Cruza las piezas con las métricas de Instagram por el permalink de sus publicaciones y calcula el rendimiento de las
 * publicadas en los últimos `days` días (por defecto, los de `settings`): las mejores y peores por (guardados +
 * compartidos) / alcance, los agregados por gancho, situación, pilar, formato y CTA (de la mejor a
 * la peor tasa), las conversiones registradas y el aviso de muestra chica. Sin alcance, la pieza
 * cuenta en los agregados pero no entra al ranking.
 */
export function performanceOf(
  items: Item[],
  links: PublishedLink[],
  media: MediaInsight[],
  now: Date,
  settings: PerformanceSettings,
  days = settings.performance_days,
): Performance {
  const since = now.getTime() - days * DAY_MS;
  const metricsOf = (item: Item) =>
    media.find((entry) => links.some((link) => link.item_id === item.id && link.permalink === entry.permalink));
  const published = items.flatMap((item) => {
    const metrics = metricsOf(item);
    return metrics && new Date(metrics.timestamp).getTime() >= since ? [{ item, metrics }] : [];
  });
  const unmeasured = items.filter((item) => {
    const at = item.scheduled_at ? new Date(item.scheduled_at).getTime() : NaN;
    return item.status === 'publicada' && !metricsOf(item) && at >= since && at <= now.getTime();
  }).length;
  const ranked = published
    .filter(({ metrics }) => metrics.reach)
    .map(({ item, metrics }): RankedPiece => {
      const saved = metrics.saved ?? 0;
      const shares = metrics.shares ?? 0;
      const savesShares = saved + shares;
      const reach = metrics.reach ?? 0;
      return {
        id: item.id,
        title: item.title,
        permalink: metrics.permalink,
        saved,
        shares,
        format: item.format,
        pillar: item.pillar,
        cta: item.cta,
        hook: item.hook,
        situation: item.situation,
        saves_shares: savesShares,
        reach,
        rate: rateOf(savesShares, reach),
        conversions: item.conversions,
      };
    })
    .sort((a, b) => b.rate - a.rate);
  const byDimension = (dimension: PerformanceDimension): PerformanceGroup[] => {
    const groups = new Map<string, PerformanceGroup>();
    for (const { item, metrics } of published) {
      const group = groups.get(item[dimension]) ?? {
        value: item[dimension],
        pieces: 0,
        interactions: 0,
        saves_shares: 0,
        reach: 0,
        conversions: 0,
      };
      group.pieces += 1;
      group.interactions += interactionsOf(metrics);
      group.saves_shares += (metrics.saved ?? 0) + (metrics.shares ?? 0);
      group.reach += metrics.reach ?? 0;
      group.conversions += item.conversions ?? 0;
      groups.set(group.value, group);
    }
    return [...groups.values()].sort((a, b) => rateOf(b.saves_shares, b.reach) - rateOf(a.saves_shares, a.reach));
  };
  const registered = published.filter(({ item }) => item.conversions !== null);
  const pieces = published.length;
  const sum = (field: 'reach' | 'saved' | 'shares') => published.reduce((acc, { metrics }) => acc + (metrics[field] ?? 0), 0);
  const minSample = Math.ceil((settings.performance_min_sample * days) / settings.performance_days);
  const ranking = settings.performance_ranking;
  return {
    days,
    pieces,
    best: ranked.slice(0, ranking),
    worst: ranked.slice(ranking).slice(-ranking).reverse(),
    groups: Object.fromEntries(PERFORMANCE_DIMENSIONS.map((dimension) => [dimension, byDimension(dimension)])) as Performance['groups'],
    totals: { reach: sum('reach'), saved: sum('saved'), shares: sum('shares') },
    unmeasured,
    conversions: {
      total: registered.reduce((sum, { item }) => sum + (item.conversions ?? 0), 0),
      pieces: registered.length,
    },
    warning:
      pieces < minSample
        ? `Muestra chica: ${pieces} ${pieces === 1 ? 'pieza publicada' : 'piezas publicadas'} con métricas en los últimos ${days} días. Tómalo como indicio, no como regla.`
        : '',
  };
}

/** Una tasa como porcentaje con coma decimal: "4,0 %". */
export function percent(rate: number): string {
  return `${(rate * 100).toFixed(1).replace('.', ',')} %`;
}

/** Una pieza del ranking en una línea: tasa, formato, título (o el enlace), métricas, etiquetas y conversiones. */
export function rankedLine(piece: RankedPiece, title = piece.title): string {
  const details = [
    `guardados ${piece.saved}`,
    `compartidos ${piece.shares}`,
    `alcance ${piece.reach}`,
    piece.hook && `gancho: ${piece.hook}`,
    piece.situation && `situación: ${piece.situation}`,
    piece.pillar && `pilar: ${piece.pillar}`,
    piece.cta && `CTA: ${piece.cta}`,
    piece.conversions !== null && `conversiones: ${piece.conversions}`,
  ].filter(Boolean);
  return `- ${[percent(piece.rate), piece.format, title, ...details].join(' · ')}`;
}

/** Las conversiones registradas del período en una frase. */
export function conversionsSummary(performance: Performance): string {
  const { total, pieces } = performance.conversions;
  return pieces
    ? `Conversiones registradas: ${total} en ${pieces} ${pieces === 1 ? 'pieza' : 'piezas'}.`
    : 'Conversiones registradas: ninguna todavía.';
}

export type Insights = {
  fetchedAt: number;
  username: string;
  followers: number;
  mediaCount: number;
  media: MediaInsight[];
  warning: string;
};

/** Lo que devuelve GET /api/insights: la analítica de Instagram y el rendimiento de las piezas. */
export type InsightsView = Insights & { performance: Performance };

export type Taxonomy = {
  pillars: string[];
  services: string[];
  funnel: string[];
  ctas: string[];
  /** CTA que piden palabra por mensaje directo. Si falta la lista, ninguna la pide. */
  ctasWithWord?: string[];
  hooks: string[];
  situations: string[];
};

export function requiresCtaWord(taxonomy: Taxonomy, cta: string): boolean {
  const value = cta.trim();
  return !!value && taxonomy.ctas.includes(value) && (taxonomy.ctasWithWord?.includes(value) ?? false);
}

export type Slot = { weekday: number; time: string };
/**
 * La planificación de un perfil: cuántas piezas y en qué horarios, y los números del planner y del análisis.
 * Con qué valores nace un perfil lo dice el documento de la actualización 117, no el código.
 */
export type Planning = {
  pieces: number;
  slots: Slot[];
  /** Tope de piezas por planificación: no se guarda una cantidad mayor ni se crean más ideas. */
  max_pieces: number;
  /** Cuántos títulos recientes recibe el planner para no repetirlos. */
  recent_titles: number;
  performance_days: number;
  performance_ranking: number;
  performance_min_sample: number;
  /** Cuántos días mira hacia atrás el informe semanal. */
  report_days: number;
  /** Cuántos horarios libres recibe el planner por pieza para ubicar una pieza que nace del material. */
  piece_slots: number;
};
/** Los números de la planificación, que se editan como enteros mayores que 0. */
export const PLANNING_NUMBERS = [
  'max_pieces',
  'recent_titles',
  'performance_days',
  'performance_ranking',
  'performance_min_sample',
  'report_days',
  'piece_slots',
] as const satisfies readonly (keyof Planning)[];

/** Lo que devuelve GET /api/status. Las fechas de las piezas se leen y se escriben en `timezone`. */
export type AppStatus = {
  instagram: boolean;
  timezone: string;
  taxonomy: Taxonomy;
  planning: Planning;
  paused: string;
};

/** Un error de lo que mandó la persona (datos inválidos): responde 400 y no es un fallo del servidor. */
/** Un pedido inválido (400), sobre algo que no existe (404) o que choca con lo que ya existe (409). */
export class InputError extends Error {
  readonly code: 400 | 404 | 409;
  constructor(message: string, code: 400 | 404 | 409 = 400) {
    super(message);
    this.code = code;
  }
}

/**
 * Las únicas herramientas que puede usar un agente: leer, buscar y la web. El contenido de la web
 * no es confiable, así que nunca escribir archivos ni ejecutar comandos (ver SEGURIDAD.md).
 */
export const SAFE_TOOLS = ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Skill'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Lo que el frontmatter de un agente fija para su ejecución; lo inválido se omite. */
export type AgentSettings = { tools: string[]; model?: string; maxTurns?: number; effort?: string };

export const LOG_LEVELS = ['info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Un registro: un evento del servidor, con la pieza, la ejecución o el request a los que toca. */
export type LogEntry = {
  id: number;
  at: string;
  level: LogLevel;
  event: string;
  message: string;
  item_id: string | null;
  job_id: string | null;
  request_id: string | null;
  details: Record<string, unknown> | null;
};

/** Los filtros de GET /api/logs. Las fechas son ISO; sin límite se devuelven los más recientes. */
export type LogQuery = {
  level?: LogLevel;
  q?: string;
  item?: string;
  job?: string;
  from?: string;
  to?: string;
  limit?: number;
};

/** Un registro como una línea de texto plano, con sus referencias y detalles: lo que se pega para depurar. */
export function logLine(entry: LogEntry): string {
  const refs = (
    [
      ['pieza', entry.item_id],
      ['ejecución', entry.job_id],
      ['request', entry.request_id],
    ] as const
  )
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}=${value}`);
  const details = entry.details ? JSON.stringify(entry.details) : '';
  return [entry.at, entry.level.toUpperCase(), entry.event, entry.message, ...refs, details]
    .filter(Boolean)
    .join(' | ');
}

export type ServerSample = { at: number; cpu: number; memory: number };

/** Lo que devuelve GET /api/server: el uso de la máquina frente a la capa gratuita. */
export type ServerSnapshot = {
  limits: { ocpu: number; memoryGb: number; storageGb: number; egressTb: number };
  cpu: { used: number; cores: number; load: number };
  memory: { used: number; total: number };
  disk: { total: number; used: number; media: number; workspace: number; database: number };
  egress: { month: string; bytes: number };
  uptime: number;
  jobsToday: number;
  warnings: string[];
  history: ServerSample[];
};

/** Las redes donde un perfil puede tener canal. */
export const NETWORKS = ['instagram', 'linkedin'] as const;
export type Network = (typeof NETWORKS)[number];
export const NETWORK_LABEL: Record<Network, string> = { instagram: 'Instagram', linkedin: 'LinkedIn' };
export function isNetwork(value: string): value is Network {
  return (NETWORKS as readonly string[]).includes(value);
}

/** Una cuenta de una red tal como la entrega su conexión: con qué token se publica y hasta cuándo. */
export type Account = { accountId: string; username: string; avatar: string; token: string; expiresAt: number | null };
/** Qué canal: el perfil y la red. La misma forma en canales, publicaciones y lo que llega por la API. */
export type ChannelKey = { profile_id: string; network: Network };
/** Un canal: un perfil en una red, es decir, una cuenta conectada. Desconectado queda sin token. */
export type Channel = Account & ChannelKey & { id: number };

/**
 * Si una pieza del perfil dueño puede activar un canal del otro perfil: los suyos siempre, y una pieza
 * de empresa también los de personas, para amplificarla.
 */
export function canActivate(owner: Pick<ProfileIdentity, 'id' | 'type'>, channelOwner: Pick<ProfileIdentity, 'id' | 'type'>): boolean {
  return channelOwner.id === owner.id || (owner.type === 'empresa' && channelOwner.type === 'persona');
}

/** Cómo se nombra un canal en los prompts, las anotaciones y los copies: `perfil/red`. */
export type ChannelId = `${string}/${string}`;
const CHANNEL_ID = /^[a-z0-9-]+\/[a-z]+$/;
export const channelId = (channel: ChannelKey): ChannelId => `${channel.profile_id}/${channel.network}`;
/** El copy y el primer comentario de una pieza en un canal, como los escribe el productor. */
export type ChannelCopy = { channel: string; copy: string; first_comment: string };

/** Estados de una publicación, independientes del estado de la pieza. */
export const PUBLICATION_STATUSES = ['programada', 'publicando', 'publicada', 'esperando-reconexion', 'error'] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];
/** El envío de una pieza a un canal (el perfil en la red), con su propio copy, primer comentario y estado. */
export type Publication = {
  item_id: string;
  profile_id: string;
  network: Network;
  copy: string;
  first_comment: string;
  status: PublicationStatus;
  permalink: string | null;
  error: string | null;
  attempts: number;
  created_at: string;
  updated_at: string;
};

/** Dónde quedó publicada una pieza en un canal. */
export type PublishedLink = { item_id: string; permalink: string };

/** Un canal activo de la pieza tal como lo muestra la parrilla: de quién es, su cuenta y cómo va su publicación. */
export type ItemChannel = {
  profile_id: string;
  profile_name: string;
  network: Network;
  username: string;
  avatar: string;
  status: PublicationStatus;
};

/** Filtro de la parrilla: un perfil (sus piezas y las que salen en sus canales), una red, o un canal (ambos). */
export type GridFilter = { profile?: string; network?: Network };

export function inGrid(item: Pick<ItemView, 'profile_id' | 'active_channels'>, filter: GridFilter): boolean {
  const { profile, network } = filter;
  const channels = item.active_channels;
  if (network) return channels.some((channel) => channel.network === network && (!profile || channel.profile_id === profile));
  if (profile) return item.profile_id === profile || channels.some((channel) => channel.profile_id === profile);
  return true;
}

/** El canal tiene token y no venció: se puede publicar y leer su analítica. */
export function isConnected(channel: Pick<Channel, 'token' | 'expiresAt'>, now: Date): boolean {
  return channel.token !== '' && (channel.expiresAt === null || channel.expiresAt > now.getTime());
}

/** Lo que devuelve GET /api/profiles/:id/channels por cada red: si se puede conectar y cómo está el canal. */
export type ChannelInfo = {
  network: Network;
  /** El servidor tiene la app de la red para conectar cuentas. */
  configured: boolean;
  /** Sin configurar, qué falta para poder conectar; vacío si nada. */
  setup: string;
  redirectUri: string;
  connected: boolean;
  /** La cuenta del canal; null si el perfil nunca conectó esa red. */
  username: string | null;
  avatar: string;
  expiresAt: number | null;
  /** Publicaciones del canal esperando reconexión: salen al reconectarlo. */
  waiting: number;
  /** El canal espera la aprobación de la red: no se conecta ni se activa. */
  pending: boolean;
};

/**
 * El LinkedIn de una empresa espera que LinkedIn apruebe la Community Management API: mientras tanto no se
 * conecta ni una pieza sale en él.
 */
export function awaitingApproval(profile: Pick<ProfileIdentity, 'type'>, network: Network): boolean {
  return network === 'linkedin' && profile.type === 'empresa';
}

/** Un dato de la app de una red que el admin carga en Ajustes: el secret se guarda pero nunca sale por la API. */
export type AppField = { key: string; label: string; secret: boolean };
/** Una app de una red como la ve Ajustes: de cada dato, el valor solo si no es secreto y si está cargado. */
export type AppView = { id: string; label: string; fields: (AppField & { value?: string; configured: boolean })[] };

export const AWAITING_APPROVAL = 'El LinkedIn de una empresa está pendiente de aprobación de LinkedIn.';

/**
 * Estados de un aprendizaje: lo propone el revisor (pendiente) y una persona lo aprueba, lo
 * descarta o lo fusiona con uno aprobado. Uno aprobado se inyecta hasta que se promueve a una base
 * o skill, o se archiva.
 */
export const LEARNING_STATUSES = ['pendiente', 'aprobado', 'promovido', 'archivado', 'descartado', 'fusionado'] as const;
export type LearningStatus = (typeof LEARNING_STATUSES)[number];
/** A qué piezas aplica un aprendizaje: a todas, a las de un formato o a las de un servicio. */
export const LEARNING_SCOPES = ['global', 'formato', 'servicio'] as const;
export type LearningScope = { kind: (typeof LEARNING_SCOPES)[number]; value: string };
export type Learning = {
  id: number;
  text: string;
  scope: LearningScope;
  /** Los perfiles a cuyas piezas llega; vacío, a las de todos. */
  profiles: string[];
  status: LearningStatus;
  /** La pieza cuyo ajuste lo originó; null si se importó de la base de antes. */
  item_id: string | null;
  item_title: string | null;
  /** La base o skill a la que se promovió, como `bases/voz-y-tono.md`. */
  promoted_to: string;
  /** El aprendizaje aprobado con el que se fusionó. */
  merged_into: number | null;
  created_at: string;
  updated_at: string;
};

/**
 * Quién escribió una versión de un archivo del workspace. `previa` es lo que había antes del primer
 * cambio con historial; `migracion`, lo que ajustó el servidor al mover el archivo a su perfil;
 * `copia`, lo que llegó al crear un perfil copiando la configuración de otro; `plantilla`, el HTML que
 * compila una plantilla visual al publicar o restaurar una versión.
 */
export type VersionOrigin =
  | 'actualizacion'
  | 'archivos'
  | 'inicial'
  | 'semilla'
  | 'aprendizaje'
  | 'planner'
  | 'informe'
  | 'restauracion'
  | 'previa'
  | 'migracion'
  | 'copia'
  | 'plantilla'
  | 'skills'
  | 'marca';
/** De qué perfil y qué versión de su archivo salió una copia; sin `version` si el original no tenía historial. */
export type VersionSource = { profile: string; version?: number };
/** Las etiquetas de un tema de la biblioteca de sonidos: el enlace de origen respalda la licencia. */
export type MusicTags = { title: string; mood: string; bpm: number | null; duration: number | null; source: string };
/** Un tema de música de la biblioteca de sonidos, compartida entre perfiles. `file` es su asset en medios. */
export type MusicTrack = MusicTags & { id: string; file: string; created_at: string };
export type Music = MusicTrack & { url: string };
export type SoundEffect = { name: string; url: string };
/** La biblioteca de sonidos que ve la vista Sonidos: la lista de ánimos, los temas y los efectos. */
export type SoundLibrary = { moods: string[]; music: Music[]; effects: SoundEffect[] };
export type WorkspaceUpdateInfo = { number: number; title: string; applied: string; manual: string[]; reverted: string | null };
/** Una versión guardada de una base, skill, plantilla o agente (sin su contenido). */
export type FileVersion = {
  id: number;
  at: string;
  origin: VersionOrigin;
  size: number;
  source?: VersionSource;
  update?: number;
  deleted?: boolean;
  encoding?: 'base64';
};
export type DiffLine = { op: 'same' | 'add' | 'remove'; text: string };

export const PROFILE_TYPES = ['empresa', 'persona'] as const;
export type ProfileType = (typeof PROFILE_TYPES)[number];
/** Quién habla: una empresa o una persona, con toda su configuración en `bases/perfiles/<id>/`. */
export type ProfileIdentity = { id: string; name: string; type: ProfileType };
/**
 * Un perfil con lo que sale de sus canales: la foto es el avatar del primer canal conectado ('' sin
 * canales) y está activo si tiene al menos un canal conectado.
 */
export type Profile = ProfileIdentity & { avatar: string; active: boolean };
/** Los perfiles que tiene en cuenta el planner y los activos, los únicos que se le pueden elegir. */
export type PlannerProfiles = { profiles: string[]; options: Profile[] };

/** El perfil de Squai: dueño de las piezas de antes de los perfiles y de las rutas que no nombran perfil. */
export const SQUAI: ProfileIdentity = { id: 'squai', name: 'Squai', type: 'empresa' };

/**
 * Lo que publica LinkedIn: el texto solo, el post con su imagen, el reel y el motion como video y el carrusel como
 * documento PDF. Una story nunca sale ahí.
 */
const LINKEDIN_FORMATS: Format[] = ['texto', 'post', 'reel', 'motion', 'carrusel'];

/** La red admite el formato: Instagram todos menos el texto y LinkedIn los suyos. */
export function formatFits(format: Format, network: Network): boolean {
  return network === 'linkedin' ? LINKEDIN_FORMATS.includes(format) : format !== 'texto';
}

/** Un canal donde la pieza puede salir, con lo que hace falta para mostrarlo en su detalle. */
export type ChannelOption = ChannelKey & {
  profile_name: string;
  username: string;
  avatar: string;
  connected: boolean;
};

/** Carpeta del workspace con la configuración de cada perfil. */
export const PROFILES_DIR = 'bases/perfiles';
/** La carpeta de un perfil: sus bases, fichas, taxonomía, templates, skills de sus templates y research. */
export function profileDir(id: string): string {
  return `${PROFILES_DIR}/${id}`;
}

/** Un texto como nombre de archivo o carpeta: "José Rico" → "jose-rico"; vacío si no queda nada. */
export function slug(text: string): string {
  return withoutAccents(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function isStatus(value: unknown): value is Status {
  return STATUSES.includes(value as Status);
}

export function isFormat(value: unknown): value is Format {
  return FORMATS.includes(value as Format);
}

/** Una hora del día como "HH:MM", de 00:00 a 23:59. */
export function isTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** La fecha, el día de la semana (0 = domingo) y la hora que marca el reloj en `timezone`. */
export function localClock(now: Date, timezone: string): { date: string; weekday: number; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
    time: `${get('hour')}:${get('minute')}`,
  };
}

/** El lunes a las 00:00 de la semana en curso, en el reloj de `timezone`. */
export function weekStart(now: Date, timezone: string): Date {
  const { date, weekday } = localClock(now, timezone);
  const monday = new Date(Date.parse(`${date}T00:00:00Z`) - ((weekday + 6) % 7) * DAY_MS);
  return zonedToUtc(monday.toISOString().slice(0, 10), '00:00', timezone);
}

/**
 * El instante en que el reloj de `timezone` marca la fecha `date` (YYYY-MM-DD) a la hora `time` (HH:MM).
 * En un cambio de horario: si esa hora se repite, el primer instante; si no existe, se corre hacia adelante.
 */
export function zonedToUtc(date: string, time: string, timezone: string): Date {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const offset = (instant: number) => {
    const clock = localClock(new Date(instant), timezone);
    return Date.parse(`${clock.date}T${clock.time}:00Z`) - instant;
  };
  // Hay a lo sumo un cambio de horario por día: los desfases de un día antes y uno después cubren ambos lados.
  const before = wall - offset(wall - DAY_MS);
  const after = wall - offset(wall + DAY_MS);
  const matches = (instant: number) => {
    const clock = localClock(new Date(instant), timezone);
    return clock.date === date && clock.time === time;
  };
  const valid = [before, after].filter(matches);
  // Sin coincidencia la hora cae en el salto; con el desfase de antes del salto queda corrida hacia adelante.
  return new Date(valid.length ? Math.min(...valid) : before);
}

/** Cuántos días hacia adelante se buscan horarios libres en la planificación. */
export const SLOT_HORIZON_DAYS = 28;

/**
 * Los próximos horarios de la planificación que no ocupa ninguna pieza (`taken`, instantes ISO), del más
 * cercano al más lejano, hasta `limit`, dentro de los próximos SLOT_HORIZON_DAYS días.
 */
export function freeSlots(slots: Slot[], taken: string[], now: Date, timezone: string, limit = Number.POSITIVE_INFINITY): string[] {
  const busy = new Set(taken.map((iso) => iso.slice(0, 16)));
  const free: string[] = [];
  for (let offset = 0; offset < SLOT_HORIZON_DAYS && free.length < limit; offset += 1) {
    const clock = localClock(new Date(now.getTime() + offset * DAY_MS), timezone);
    const times = slots
      .filter((slot) => slot.weekday === clock.weekday)
      .map((slot) => slot.time)
      .sort();
    for (const time of times) {
      const candidate = zonedToUtc(clock.date, time, timezone);
      if (candidate > now && !busy.has(candidate.toISOString().slice(0, 16)) && free.length < limit) free.push(candidate.toISOString());
    }
  }
  return free;
}

/** Un instante como "YYYY-MM-DDTHH:MM" del reloj de `timezone`, el valor de un input datetime-local. */
export function toZonedInput(iso: string | null, timezone: string): string {
  if (!iso) return '';
  const clock = localClock(new Date(iso), timezone);
  return `${clock.date}T${clock.time}`;
}

/** Lo inverso de toZonedInput: el instante ISO que marca ese reloj en `timezone`, o null si está vacío. */
export function fromZonedInput(value: string, timezone: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  return match ? zonedToUtc(match[1], match[2], timezone).toISOString() : null;
}

const FORMAT_ALIASES: Record<string, Format> = {
  carousel: 'carrusel',
  imagen: 'post',
  image: 'post',
  texto: 'texto',
  text: 'texto',
  historia: 'story',
  historias: 'story',
  stories: 'story',
  video: 'reel',
  reels: 'reel',
  animado: 'motion',
  animacion: 'motion',
  'animación': 'motion',
  'reel animado': 'motion',
};

export function normalizeFormat(value: unknown): Format | null {
  const key = String(value ?? '').trim().toLowerCase();
  if (isFormat(key)) return key;
  return FORMAT_ALIASES[key] ?? null;
}

/** Una pieza nueva ya normalizada: lo que crean la persona (POST /api/items) y el planner. */
export type NewItem = {
  title: string;
  message: string;
  pillar: string;
  format: Format;
  service: string;
  funnel: string;
  cta: string;
  hook: string;
  situation: string;
  scheduled_at: string | null;
  first_comment: string;
  keep_visible: string;
  /** El selector de la story: foto (sin elegir) o video. */
  story_material: StoryMaterial;
  /** El motion con voz en off (sin elegir, sin voz). */
  voiceover: boolean;
};

export type NewItemResult =
  | { ok: true; item: NewItem }
  | { ok: false; field: 'title' | 'format' | 'scheduled_at'; error: string };

/** El gancho y la situación solo valen si están en la taxonomía; cualquier otro valor se descarta. */
export function inTaxonomy(list: string[], value: string): string {
  return list.includes(value.trim()) ? value.trim() : '';
}

/**
 * Valida y normaliza una pieza nueva. El título es obligatorio; el formato admite alias
 * ("video" es reel) y sin formato es post; la fecha, si viene, tiene que ser válida;
 * el gancho y la situación se descartan si no están en la taxonomía.
 */
export function normalizeNewItem(input: unknown, taxonomy: Taxonomy): NewItemResult {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const text = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string) : '');
  const title = text('title').trim();
  if (!title) return { ok: false, field: 'title', error: 'El título es obligatorio.' };
  const blank = (value: unknown) => value === undefined || value === null || String(value).trim() === '';
  const format = blank(raw.format) ? 'post' : normalizeFormat(raw.format);
  if (!format) return { ok: false, field: 'format', error: `El formato "${raw.format}" no existe.` };
  let scheduled_at: string | null = null;
  if (!blank(raw.scheduled_at)) {
    const date = new Date(typeof raw.scheduled_at === 'string' ? raw.scheduled_at : Number.NaN);
    if (Number.isNaN(date.getTime())) return { ok: false, field: 'scheduled_at', error: 'Fecha inválida.' };
    scheduled_at = date.toISOString();
  }
  return {
    ok: true,
    item: {
      title,
      message: text('message'),
      pillar: text('pillar'),
      format,
      service: text('service'),
      funnel: text('funnel'),
      cta: text('cta'),
      hook: inTaxonomy(taxonomy.hooks, text('hook')),
      situation: inTaxonomy(taxonomy.situations, text('situation')),
      scheduled_at,
      first_comment: text('first_comment'),
      keep_visible: text('keep_visible').trim(),
      story_material: isStoryMaterial(raw.story_material) ? raw.story_material : 'foto',
      voiceover: raw.voiceover === true,
    },
  };
}

const EMOJI = /\p{Extended_Pictographic}/gu;
export const MAX_CAPTION = 2200;
const MAX_HASHTAGS = 30;

export function proposalViolations(format: Format, copy: string, slides: Slide[], rules: DesignRules): string[] {
  return [...copyViolations(copy, rules), ...slideViolations(format, slides, rules)];
}

/** "un emoji", "2 emojis": la cantidad con su palabra, en singular si es una. */
function counted(count: number, one: string, many: string): string {
  return count === 1 ? one : `${count} ${many}`;
}

/** Las reglas del copy de un canal: los límites de la red y los emojis del sistema de diseño; vacío si sirve. */
export function copyViolations(copy: string, rules: DesignRules): string[] {
  const problems: string[] = [];
  if (!copy.trim()) problems.push('El copy está vacío.');
  if (copy.length > MAX_CAPTION) problems.push(`El copy supera ${MAX_CAPTION} caracteres.`);
  if ((copy.match(EMOJI) ?? []).length > rules.copyEmojis) {
    problems.push(rules.copyEmojis ? `El copy admite máximo ${counted(rules.copyEmojis, 'un emoji', 'emojis')}.` : 'El copy no admite emojis.');
  }
  if ((copy.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > MAX_HASHTAGS) {
    problems.push(`El copy supera ${MAX_HASHTAGS} hashtags.`);
  }
  return problems;
}

/** Los emojis del texto de la pieza visual (láminas o guion), según el sistema de diseño. */
export function visualEmojiViolations(text: string, rules: DesignRules): string[] {
  if ((text.match(EMOJI) ?? []).length <= rules.visualEmojis) return [];
  return [rules.visualEmojis ? `La pieza visual admite máximo ${counted(rules.visualEmojis, 'un emoji', 'emojis')}.` : 'La pieza visual no admite emojis.'];
}

/** Las reglas de la pieza visual: los emojis y la cantidad de láminas del formato, y un título por lámina. */
export function slideViolations(format: Format, slides: Slide[], rules: DesignRules): string[] {
  const visualText = slides
    .map((slide) => `${slide.kicker} ${slide.title} ${slide.body} ${slide.note ?? ''} ${slide.source ?? ''}`)
    .join(' ');
  const problems = visualEmojiViolations(visualText, rules);
  const count = rules.slides[format];
  if (count && (slides.length < count.min || slides.length > count.max)) {
    problems.push(
      count.min === count.max
        ? `Un ${format} necesita exactamente ${counted(count.min, 'una lámina', 'láminas')}.`
        : `Un ${format} necesita entre ${count.min} y ${count.max} láminas.`,
    );
  }
  if (format === 'texto' && slides.length) problems.push('Un texto es solo copy: no lleva láminas.');
  if (slides.some((slide) => !slide.title.trim())) problems.push('Cada lámina necesita título.');
  return problems;
}

const PEXELS_PHOTO = /^https:\/\/images\.pexels\.com\/photos\/\d+\//;
const PHOTO_POSITION = /^(?:center|(\d{1,3})% center)$/;

/**
 * Reglas de las láminas de una plantilla con foto de fondo: alineación, posición de la foto, foto de
 * Pexels (o, en su lugar, la foto de fondo subida: `backdrop`) y el resaltado del título del sistema de diseño.
 */
export function photoViolations(slides: Slide[], backdrop: boolean, rules: DesignRules): string[] {
  const problems: string[] = [];
  for (const slide of slides) {
    if (!slide.align || !SLIDE_ALIGNS.includes(slide.align)) {
      problems.push(`La lámina necesita alineación: ${SLIDE_ALIGNS.join(', ')}.`);
    }
    const percent = PHOTO_POSITION.exec(slide.position ?? '')?.[1];
    if (!PHOTO_POSITION.test(slide.position ?? '') || (percent !== undefined && Number(percent) > 100)) {
      problems.push('La posición de la foto es "center" o "N% center" (N de 0 a 100).');
    }
    if (!backdrop && !PEXELS_PHOTO.test(slide.photo ?? '')) {
      problems.push('La foto es una URL images.pexels.com/photos/<id>/... que apareció en los resultados.');
    }
    problems.push(...highlightViolations(slide.title, rules));
  }
  return problems;
}

/** Cuántos resaltados lleva el título con foto y de cuántas palabras, como se los pide la regla. */
function highlightRule(rules: DesignRules): string {
  const { highlights, highlightWords } = rules;
  const amount = highlights === 1 ? 'un solo resaltado' : `${highlights} resaltados`;
  return `${amount} de ${highlightWords.min} a ${highlightWords.max} palabras`;
}

/** El título de una lámina con foto lleva los resaltados del sistema de diseño, cada uno de las palabras que dice. */
export function highlightViolations(title: string, rules: DesignRules): string[] {
  const highlights = [...title.matchAll(/\[\[(.+?)\]\]/g)];
  if (highlights.length !== rules.highlights) {
    return [`El título lleva ${rules.highlights === 1 ? 'un solo resaltado' : `${rules.highlights} resaltados`}, escrito [[así]].`];
  }
  const { min, max } = rules.highlightWords;
  if (highlights.some(([, text]) => {
    const count = text.trim().split(/\s+/).length;
    return count < min || count > max;
  })) {
    return [`El resaltado del título es de ${min} a ${max} palabras.`];
  }
  return [];
}

/**
 * Las reglas de copy y láminas que llegan al agente: las mismas con las que el servidor valida. `photo`
 * suma la del título con foto, para los formatos que pueden llevarla.
 */
export function designBrief(format: Format, rules: DesignRules, photo: boolean): string {
  const count = rules.slides[format];
  return [
    'Reglas del sistema de diseño:',
    `- El copy lleva ${rules.copyEmojis ? `máximo ${counted(rules.copyEmojis, 'un emoji', 'emojis')}` : 'ningún emoji'}.`,
    format === 'texto' ? '' : `- La pieza visual ${rules.visualEmojis ? `lleva máximo ${counted(rules.visualEmojis, 'un emoji', 'emojis')}` : 'no lleva emojis'}.`,
    count ? `- Un ${format} lleva ${count.min === count.max ? counted(count.min, 'una lámina', 'láminas') : `de ${count.min} a ${count.max} láminas`}.` : '',
    photo ? `- Con plantilla de foto de fondo, el título lleva ${highlightRule(rules)}, escrito [[así]].` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** El texto sin tildes ni otras marcas diacríticas: "Situación" → "Situacion". */
export function withoutAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '');
}

/** La palabra de CTA como se guarda y se compara: sin tildes ni mayúsculas, en mayúsculas. */
export function normalizeCtaWord(word: string): string {
  return withoutAccents(word)
    .trim()
    .toUpperCase();
}

/** Las reglas aplicadas que informó el agente, sin las entradas mal formadas. */
export function appliedRules(value: unknown): AppliedRule[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const base = typeof entry?.base === 'string' ? entry.base.trim() : '';
    const rule = typeof entry?.rule === 'string' ? entry.rule.trim() : '';
    return base && rule ? [{ base, rule }] : [];
  });
}

/** Un archivo de Archivos: de qué tipo, cómo se llama y de qué perfil es (sin perfil, de squai). */
export type FileLink = { kind: 'bases' | 'servicios' | 'redes'; name: string; profile?: string };

/**
 * La base de una regla aplicada como archivo de Archivos: una base o ficha de servicio de un perfil, o las reglas
 * de una red. Las rutas de antes de los perfiles (`bases/x.md`) son de squai. null si la ruta no es de esas.
 */
export function ruleFile(path: string): FileLink | null {
  const network = /^redes\/([a-z0-9][a-z0-9-]*\.md)$/.exec(path);
  if (network) return { kind: 'redes', name: network[1] };
  const base = /^bases\/(?:perfiles\/([a-z0-9][a-z0-9-]*)\/)?(servicios\/)?([a-z0-9][a-z0-9-]*\.md)$/.exec(path);
  if (!base) return null;
  const [, profile, service, name] = base;
  return { kind: service ? 'servicios' : 'bases', name, ...(profile ? { profile } : {}) };
}

/** Solo una CTA marcada exige una palabra, única entre las piezas recientes. */
export function ctaWordViolations(word: string, recent: string[], rules: DesignRules, required: boolean): string[] {
  if (!required) return [];
  const normalized = normalizeCtaWord(word);
  if (!normalized) return ['Falta la palabra de CTA.'];
  if (/\s/.test(normalized)) return ['La palabra de CTA es una sola palabra.'];
  if (recent.some((other) => normalizeCtaWord(other) === normalized)) {
    return [`La palabra de CTA ${normalized} ya se usó en las últimas ${rules.ctaWordWindow} piezas; elige otra.`];
  }
  return [];
}

/**
 * Los tipos de un valor: `numero` (1,5 o 1.5), `si-no`, `lista` (separada por comas), `rango` (`30 a 45`) y
 * `orden` (una lista cuyos pasos pueden llevar `?` si pueden faltar, `+` si se repiten o `*` si las dos).
 */
export type ValueType = 'numero' | 'si-no' | 'lista' | 'rango' | 'orden';
export type Range = { min: number; max: number };
/** Un paso de un `orden`: su nombre, si puede faltar y si puede repetirse seguido. */
export type OrderStep = { name: string; optional: boolean; repeat: boolean };

/**
 * Lo que lleva el bloque de valores de un documento del perfil. Una clave que termina en `.*` admite
 * cualquier nombre después del punto (`guion.orden.*` → `guion.orden.concepto`). `check` revisa lo que un
 * valor dice de otro; solo mira los valores presentes.
 */
export type ValueSchema = {
  document: string;
  keys: Record<string, ValueType>;
  check?: (values: Values) => string[];
};

/** Los valores de un documento, ya validados. Pedir uno que falta lanza un error con su nombre y su documento. */
export type Values = {
  has(key: string): boolean;
  /** Las claves presentes que empiezan con `prefix`, sin el prefijo: `names('guion.orden.')` → `['concepto', …]`. */
  names(prefix: string): string[];
  number(key: string): number;
  flag(key: string): boolean;
  list(key: string): string[];
  range(key: string): Range;
  order(key: string): OrderStep[];
  /** Falla como un valor que falta: para una clave con `.*` de la que no hay ninguna. */
  missing(key: string): never;
};

/**
 * El bloque de valores del sistema de video de cada perfil (`sistema-de-video.md`): el ritmo, las palabras, las
 * variantes y la duración del guion del motion. El documento explica la regla sin repetir los números.
 */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export const SISTEMA_DE_VIDEO: ValueSchema = {
  document: 'sistema-de-video.md',
  keys: {
    'guion.palabras_por_segundo': 'numero',
    'guion.segundos_de_entrada': 'numero',
    'guion.segundos_minimos_por_beat': 'numero',
    'guion.segundos_extra_con_personaje_o_mecanismo': 'numero',
    'guion.segundos_minimos_del_cierre': 'numero',
    'guion.palabras_maximas_del_gancho': 'numero',
    'guion.palabras_maximas_por_beat': 'numero',
    'guion.gancho_puede_ser_pregunta': 'si-no',
    'guion.roles': 'lista',
    'guion.orden.*': 'orden',
    'duracion.motion': 'rango',
    'duracion.reel-grabado': 'rango',
    'duracion.story-video': 'rango',
    'mezcla.cama-db': 'numero',
    'mezcla.ducking-db': 'numero',
    'mezcla.ataque-s': 'numero',
    'mezcla.recuperacion-s': 'numero',
    'mezcla.pausa-s': 'numero',
    'mezcla.entrada-s': 'numero',
    'mezcla.salida-s': 'numero',
    'mezcla.efectos-db': 'numero',
    'mezcla.voz-hz': 'numero',
    'mezcla.lufs': 'numero',
    'mezcla.pico-db': 'numero',
    'musica.propuestas': 'numero',
    'graficos.acento.principal.*': 'lista',
    'graficos.acento.secundario': 'lista',
    'graficos.proporcion_secundario': 'numero',
    'graficos.ritmo_segundos': 'rango',
    'graficos.color.papel': 'lista',
    'graficos.color.tinta': 'lista',
    'graficos.sticker.factor': 'numero',
    'graficos.sticker.margen': 'numero',
    'graficos.sticker.desplazamiento': 'numero',
    'graficos.personajes.excluidos': 'lista',
    'graficos.personajes.criatura.*': 'lista',
    'graficos.minimos': 'numero',
    'graficos.cierre.logo': 'si-no',
    'graficos.cta.obligatorio': 'si-no',
    'graficos.cta.centrado': 'si-no',
    'graficos.personajes.restringir': 'si-no',
    'zona_segura.arriba': 'numero',
    'zona_segura.abajo': 'numero',
    'zona_segura.lados': 'numero',
    'ubicacion.botones_x': 'numero',
    'ubicacion.botones_y': 'numero',
    'ubicacion.cta_y': 'numero',
    'ubicacion.cta_segundos': 'numero',
    'motion.partes_excluidas': 'lista',
    'motion.altura_personaje': 'numero',
    'motion.piezas_sin_repetir': 'numero',
    'ubicacion.rebote': 'numero',
    'ubicacion.flote': 'numero',
    'subtitulos.franja': 'rango',
    'subtitulos.palabras': 'numero',
    'subtitulos.caracteres': 'numero',
    'subtitulos.caracteres_maximos': 'numero',
    'subtitulos.pausa_segundos': 'numero',
    'subtitulos.conector_hasta_caracteres': 'numero',
    'subtitulos.cambio_directo_segundos': 'numero',
    'subtitulos.conectores': 'lista',
    'camara.escala_maxima': 'numero',
    'camara.rampa_segundos': 'numero',
  },
  check(values) {
    const problems: string[] = [];
    const colors = [
      ...values.names('graficos.acento.principal.').map((name) => `graficos.acento.principal.${name}`),
      'graficos.acento.secundario',
      'graficos.color.papel',
      'graficos.color.tinta',
    ];
    for (const key of colors) {
      if (values.has(key) && (values.list(key).length !== 1 || !HEX_COLOR.test(values.list(key)[0]))) problems.push(`${key} es un color, como #8A8EF9.`);
    }
    if (values.has('graficos.proporcion_secundario') && !(values.number('graficos.proporcion_secundario') >= 0 && values.number('graficos.proporcion_secundario') <= 1)) {
      problems.push('graficos.proporcion_secundario va de 0 a 1.');
    }
    for (const key of ['graficos.sticker.factor', 'graficos.sticker.margen', 'graficos.sticker.desplazamiento']) {
      if (values.has(key) && values.number(key) < 0) problems.push(`${key} no es negativo.`);
    }
    if (values.has('guion.palabras_por_segundo') && values.number('guion.palabras_por_segundo') <= 0) {
      problems.push('guion.palabras_por_segundo es mayor que 0.');
    }
    for (const key of ['zona_segura.arriba', 'zona_segura.abajo', 'zona_segura.lados']) {
      if (values.has(key) && !(values.number(key) >= 0 && values.number(key) < 900)) problems.push(`${key} va de 0 a 900 px.`);
    }
    for (const key of ['ubicacion.botones_x', 'ubicacion.botones_y', 'ubicacion.cta_y', 'ubicacion.flote']) {
      const max = key === 'ubicacion.botones_x' ? CANVAS.width : CANVAS.height;
      if (values.has(key) && (!Number.isInteger(values.number(key)) || values.number(key) < 0 || values.number(key) > max)) {
        problems.push(`${key} debe ser un entero de 0 a ${max} px.`);
      }
    }
    if (values.has('ubicacion.rebote') && values.number('ubicacion.rebote') < 1) problems.push('ubicacion.rebote es un factor de al menos 1.');
    for (const key of ['motion.altura_personaje', 'motion.piezas_sin_repetir']) {
      if (values.has(key) && (!Number.isInteger(values.number(key)) || values.number(key) <= 0)) problems.push(key + ' debe ser un entero positivo.');
    }
    if (values.has('graficos.minimos') && !(Number.isSafeInteger(values.number('graficos.minimos')) && values.number('graficos.minimos') >= 0)) {
      problems.push('graficos.minimos es un entero desde 0.');
    }
    if (values.has('ubicacion.cta_segundos') && values.number('ubicacion.cta_segundos') <= 0) problems.push('ubicacion.cta_segundos debe ser positivo.');
    if (values.has('subtitulos.franja')) {
      const band = values.range('subtitulos.franja');
      if (!(band.min >= 0 && band.max <= CANVAS.height)) problems.push(`subtitulos.franja va de 0 a ${CANVAS.height} px.`);
    }
    for (const key of ['subtitulos.palabras', 'subtitulos.caracteres', 'subtitulos.caracteres_maximos', 'subtitulos.conector_hasta_caracteres']) {
      if (values.has(key) && !(Number.isSafeInteger(values.number(key)) && values.number(key) >= 1)) problems.push(`${key} es un entero positivo.`);
    }
    for (const key of ['subtitulos.pausa_segundos', 'subtitulos.cambio_directo_segundos']) {
      if (values.has(key) && values.number(key) < 0) problems.push(`${key} no es negativo.`);
    }
    for (const key of ['mezcla.ataque-s', 'mezcla.recuperacion-s', 'mezcla.entrada-s', 'mezcla.salida-s', 'mezcla.voz-hz']) {
      if (values.has(key) && values.number(key) <= 0) problems.push(`${key} es mayor que 0.`);
    }
    if (values.has('mezcla.pausa-s') && values.number('mezcla.pausa-s') < 0) problems.push('mezcla.pausa-s no es negativa.');
    if (values.has('camara.escala_maxima') && !(values.number('camara.escala_maxima') > 1 && values.number('camara.escala_maxima') <= 3)) {
      problems.push('camara.escala_maxima va de más de 1 a 3.');
    }
    if (values.has('camara.rampa_segundos') && values.number('camara.rampa_segundos') < 0) problems.push('camara.rampa_segundos no es negativa.');
    for (const key of ['mezcla.ducking-db', 'mezcla.pico-db']) {
      if (values.has(key) && values.number(key) > 0) problems.push(`${key} no supera 0 dB.`);
    }
    if (values.has('musica.propuestas')) {
      const count = values.number('musica.propuestas');
      if (!Number.isSafeInteger(count) || count < 1) problems.push('musica.propuestas es un entero positivo.');
    }
    if (!values.has('guion.roles')) return problems;
    const roles = values.list('guion.roles');
    for (const role of [HOOK, CLOSING]) if (!roles.includes(role)) problems.push(`guion.roles incluye ${role}.`);
    for (const variant of values.names('guion.orden.')) {
      const unknown = values.order(`guion.orden.${variant}`).filter((step) => !roles.includes(step.name));
      if (unknown.length) problems.push(`guion.orden.${variant} usa roles que no están en guion.roles: ${unknown.map((step) => step.name).join(', ')}.`);
    }
    return problems;
  },
};

/** Los formatos cuya cantidad de láminas dice el sistema de diseño: un texto no lleva láminas. */
const SLIDE_FORMATS: readonly Format[] = FORMATS.filter((format) => format !== 'texto');

/**
 * El bloque de valores del sistema de diseño de cada perfil (`sistema-de-diseno.md`): los emojis del copy y de
 * la pieza visual, las láminas de cada formato, el resaltado del título con foto, cuántas piezas recientes no
 * repiten la palabra de CTA y el tamaño del texto de la story de foto. Los límites de cada red siguen en el código.
 */
export const SISTEMA_DE_DISENO: ValueSchema = {
  document: 'sistema-de-diseno.md',
  keys: {
    'copy.emojis_maximos': 'numero',
    'visual.emojis_maximos': 'numero',
    'laminas.*': 'rango',
    'titulo_con_foto.resaltados': 'numero',
    'titulo_con_foto.palabras_por_resaltado': 'rango',
    'cta.piezas_sin_repetir_palabra': 'numero',
    'story_foto.texto_ancho_minimo': 'numero',
    'story_foto.texto_alto_minimo': 'numero',
    'story_foto.texto_alto_sin_ubicacion': 'numero',
  },
  check(values) {
    const problems: string[] = [];
    for (const format of values.names('laminas.')) {
      if (!SLIDE_FORMATS.includes(format as Format)) {
        problems.push(`laminas.${format} no es un formato con láminas: ${SLIDE_FORMATS.join(', ')}.`);
      }
    }
    for (const key of ['copy.emojis_maximos', 'visual.emojis_maximos', 'titulo_con_foto.resaltados', 'cta.piezas_sin_repetir_palabra']) {
      if (values.has(key) && (!Number.isInteger(values.number(key)) || values.number(key) < 0)) problems.push(`${key} es un entero desde 0.`);
    }
    if (values.has('titulo_con_foto.palabras_por_resaltado') && values.range('titulo_con_foto.palabras_por_resaltado').min < 1) {
      problems.push('titulo_con_foto.palabras_por_resaltado empieza en 1 palabra o más.');
    }
    for (const key of ['story_foto.texto_ancho_minimo', 'story_foto.texto_alto_minimo', 'story_foto.texto_alto_sin_ubicacion']) {
      if (values.has(key) && (!Number.isInteger(values.number(key)) || values.number(key) < 1)) problems.push(`${key} es un entero positivo, en px.`);
    }
    if (
      values.has('story_foto.texto_alto_minimo') &&
      values.has('story_foto.texto_alto_sin_ubicacion') &&
      values.number('story_foto.texto_alto_sin_ubicacion') < values.number('story_foto.texto_alto_minimo')
    ) {
      problems.push('story_foto.texto_alto_sin_ubicacion no es menor que story_foto.texto_alto_minimo.');
    }
    return problems;
  },
};

/** Las reglas de copy y láminas de un perfil, leídas del bloque de valores de su sistema de diseño. */
export type DesignRules = {
  copyEmojis: number;
  visualEmojis: number;
  /** Las láminas de cada formato que el documento limita; el que no aparece no tiene límite. */
  slides: Partial<Record<Format, Range>>;
  highlights: number;
  highlightWords: Range;
  ctaWordWindow: number;
};

export function designRules(values: Values): DesignRules {
  const formats = values.names('laminas.');
  if (!formats.length) values.missing('laminas.*');
  return {
    copyEmojis: values.number('copy.emojis_maximos'),
    visualEmojis: values.number('visual.emojis_maximos'),
    slides: Object.fromEntries(formats.map((format) => [format, values.range(`laminas.${format}`)])),
    highlights: values.number('titulo_con_foto.resaltados'),
    highlightWords: values.range('titulo_con_foto.palabras_por_resaltado'),
    ctaWordWindow: values.number('cta.piezas_sin_repetir_palabra'),
  };
}

/** Los bloques de valores que se validan al guardar su documento desde Archivos. */
export const VALUE_SCHEMAS: readonly ValueSchema[] = [SISTEMA_DE_VIDEO, SISTEMA_DE_DISENO];

/** Los roles que el código reconoce por nombre: el gancho abre, el cierre termina y el mecanismo suma segundos. */
const HOOK = 'gancho';
const CLOSING = 'cierre';
const MECHANISM = 'mecanismo';

/** Las reglas del guion del motion de un perfil, leídas del bloque de valores de su sistema de video. */
export type GuionRules = {
  wordsPerSecond: number;
  entrySeconds: number;
  minBeatSeconds: number;
  extraSeconds: number;
  minClosingSeconds: number;
  maxHookWords: number;
  maxBeatWords: number;
  hookMayAsk: boolean;
  roles: string[];
  /** El orden de roles de cada variante. */
  variants: Record<string, OrderStep[]>;
  seconds: Range;
};

/**
 * Las reglas del guion; falla con el nombre del valor y el documento si falta alguno, también la duración de
 * `durationKey` (la del formato de video de la pieza: la del reel grabado, si el guion es para grabar).
 */
export function guionRules(values: Values, durationKey = 'duracion.motion'): GuionRules {
  const variants = Object.fromEntries(values.names('guion.orden.').map((name) => [name, values.order(`guion.orden.${name}`)]));
  if (!Object.keys(variants).length) values.missing('guion.orden.<variante>');
  return {
    wordsPerSecond: values.number('guion.palabras_por_segundo'),
    entrySeconds: values.number('guion.segundos_de_entrada'),
    minBeatSeconds: values.number('guion.segundos_minimos_por_beat'),
    extraSeconds: values.number('guion.segundos_extra_con_personaje_o_mecanismo'),
    minClosingSeconds: values.number('guion.segundos_minimos_del_cierre'),
    maxHookWords: values.number('guion.palabras_maximas_del_gancho'),
    maxBeatWords: values.number('guion.palabras_maximas_por_beat'),
    hookMayAsk: values.flag('guion.gancho_puede_ser_pregunta'),
    roles: values.list('guion.roles'),
    variants,
    seconds: values.range(durationKey),
  };
}

/** Las palabras de un texto, sin contar las marcas de resaltado. */
const wordCount = (text: string): number => text.replace(/\[\[|\]\]/g, '').split(/\s+/).filter(Boolean).length;
const tenths = (value: number) => Math.round(value * 10) / 10;

/**
 * Los segundos de un beat: la entrada más su texto al ritmo de lectura, con un mínimo; más los segundos extra si
 * muestra un mecanismo o un personaje. El cierre lee además la llamada a la acción y la palabra de CTA, y tiene
 * su propio mínimo.
 */
export function beatSeconds(beat: Pick<Beat, 'role' | 'text' | 'characters' | 'cta'>, rules: GuionRules): number {
  const words = spokenWords(beat);
  const reading = Math.max(rules.minBeatSeconds, rules.entrySeconds + words / rules.wordsPerSecond);
  const seconds = reading + (beat.role === MECHANISM || beat.characters.length ? rules.extraSeconds : 0);
  return tenths(beat.role === CLOSING ? Math.max(rules.minClosingSeconds, seconds) : seconds);
}

/** Las palabras que se dicen en el beat: su texto y, en el cierre, la llamada a la acción y la palabra de CTA. */
const spokenWords = (beat: Pick<Beat, 'role' | 'text' | 'cta'>): number =>
  wordCount(beat.text) + (beat.role === CLOSING ? wordCount(beat.cta) + 1 : 0);

/** Una palabra como se compara entre el guion y la voz: sin tildes, mayúsculas ni signos. */
const spokenToken = (text: string): string => withoutAccents(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Las palabras que se dicen en el beat, listas para comparar con la voz. */
const spokenTokens = (beat: Pick<Beat, 'role' | 'text' | 'cta'>): string[] =>
  `${beat.text} ${beat.role === CLOSING ? beat.cta : ''}`.replace(/\[\[|\]\]/g, '').split(/\s+/).map(spokenToken).filter(Boolean);

/**
 * Para cada palabra del guion, la palabra de la voz que la dice: la subsecuencia común más larga, que salta
 * muletillas, palabras cambiadas y omitidas; -1 si la voz no la dice.
 */
function alignWords(script: string[], voice: string[]): number[] {
  const common = Array.from({ length: script.length + 1 }, () => new Array<number>(voice.length + 1).fill(0));
  for (let i = script.length - 1; i >= 0; i--) {
    for (let j = voice.length - 1; j >= 0; j--) {
      common[i][j] = script[i] === voice[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const said = new Array<number>(script.length).fill(-1);
  for (let i = 0, j = 0; i < script.length && j < voice.length; ) {
    if (script[i] === voice[j]) said[i++] = j++;
    else if (common[i + 1][j] >= common[i][j + 1]) i++;
    else j++;
  }
  return said;
}

/**
 * Los beats del guion con los tiempos reales de la voz en off que los lee. El texto del guion se alinea con la
 * transcripción: cada beat empieza en la palabra de la voz que dice su primera palabra o, si la voz la cambió, en
 * la que ocupa su lugar antes de la primera que reconoce; el primero, al inicio. Un beat del que la voz no dice
 * ninguna palabra reconocible se ubica entre las palabras reconocidas que lo rodean, en proporción a las palabras
 * del guion. La voz define la duración: el último termina cuando ella, redondeado hacia arriba a la décima para no
 * cortarla. La voz trae al menos una palabra.
 */
export function voicedBeats(beats: Beat[], voice: Transcript): Beat[] {
  const end = Math.ceil(voice.duration * 10) / 10;
  const { words } = voice;
  const script = beats.map(spokenTokens);
  const total = script.flat();
  const anchors = alignWords(total, words.map((word) => spokenToken(word.text)))
    .map((word, position) => ({ word, position }))
    .filter(({ word }) => word >= 0);
  let from = 0;
  let previous = 0;
  const starts = beats.map((_, index) => {
    const to = from + script[index].length;
    const before = anchors.findLast(({ position }) => position < from) ?? { word: -1, position: -1 };
    const own = anchors.find(({ position }) => position >= from && position < to);
    const after = anchors.find(({ position }) => position >= to) ?? { word: words.length, position: total.length };
    const word = own
      ? Math.max(before.word + 1, own.word - (own.position - from))
      : before.word + 1 + Math.round(((from - before.position - 1) * (after.word - before.word - 1)) / Math.max(1, after.position - before.position - 1));
    from = to;
    if (index === 0) return 0;
    previous = Math.max(previous, Math.min(end, tenths(words[Math.min(words.length - 1, word)].start)));
    return previous;
  });
  return beats.map((beat, index) => ({ ...beat, seconds: tenths((starts[index + 1] ?? end) - starts[index]) }));
}

export const decimal = (value: number) => String(Math.round(value * 100) / 100).replace('.', ',');

/**
 * El ritmo del guion como se le dice al agente: el servidor es dueño del tiempo y esta regla sale de los mismos
 * valores que `beatSeconds`, así una skill desactualizada del workspace no la contradice.
 */
export function guionTimingBrief(rules: GuionRules): string {
  const longest = tenths(rules.entrySeconds + rules.maxBeatWords / rules.wordsPerSecond);
  const fewest = Math.max(1, Math.ceil(rules.seconds.min / Math.max(longest, rules.minBeatSeconds)));
  const most = Math.max(fewest, Math.floor(rules.seconds.max / rules.minBeatSeconds));
  return [
    `Duración del motion. El servidor calcula los segundos de cada beat y esta regla manda sobre cualquier skill o base que diga otra cosa: ${decimal(rules.entrySeconds)} s de entrada más el texto a ${decimal(rules.wordsPerSecond)} palabras por segundo, mínimo ${decimal(rules.minBeatSeconds)} s; +${decimal(rules.extraSeconds)} s si el beat es un mecanismo o lleva personaje; el cierre cuenta también su \`cta\` y la palabra de CTA, y dura al menos ${decimal(rules.minClosingSeconds)} s.`,
    `La suma va de ${decimal(rules.seconds.min)} a ${decimal(rules.seconds.max)} s. Un beat de ${rules.maxBeatWords} palabras dura ${decimal(longest)} s, así que caben unos ${fewest} a ${most} beats: cuenta antes de entregar. Si te pasas, quita beats opcionales, junta beats o recorta palabras (cada palabra son ${decimal(1 / rules.wordsPerSecond)} s).`,
    guionWordsBrief(rules),
  ].join(' ');
}

/** Las palabras del guion como se le dicen al agente, desde los mismos valores con que se validan. */
function guionWordsBrief(rules: GuionRules): string {
  const question = rules.hookMayAsk ? '' : ' y nunca es una pregunta retórica';
  const orders = Object.entries(rules.variants).map(([variant, steps]) => `${variant}: ${orderLabel(steps)}`);
  return `El gancho lleva máximo ${rules.maxHookWords} palabras${question}; los demás beats, máximo ${rules.maxBeatWords}. Variantes y orden de roles: ${orders.join('; ')}.`;
}

/**
 * Con una duración objetivo el guion se ajusta a ella y no al rango del formato: medio beat mínimo hacia cada
 * lado, lo que deja margen para que la suma de beats llegue.
 */
export function withTargetSeconds(rules: GuionRules, target: number | null): GuionRules {
  if (target === null) return rules;
  const slack = rules.minBeatSeconds / 2;
  return { ...rules, seconds: { min: tenths(target - slack), max: tenths(target + slack) } };
}

/** La duración del guion: la suma de sus beats. */
const guionSeconds = (guion: Guion): number => tenths(guion.beats.reduce((sum, beat) => sum + beat.seconds, 0));

/**
 * El guion que devolvió el agente, con las entradas mal formadas vacías y los segundos de cada beat
 * calculados aquí: el agente no los decide.
 */
export function normalizeGuion(input: unknown, rules: GuionRules): Guion {
  const raw = (input ?? {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const beats = (Array.isArray(raw.beats) ? raw.beats : []).map((entry): Beat => {
    const beat = (entry ?? {}) as Record<string, unknown>;
    const characters = (Array.isArray(beat.characters) ? beat.characters : []).map(text).filter(Boolean);
    const shaped = { role: text(beat.role), text: text(beat.text), visual: text(beat.visual), characters, cta: text(beat.cta) };
    return { ...shaped, seconds: beatSeconds(shaped, rules) };
  });
  return { variant: text(raw.variant), beats };
}

function followsOrder(roles: BeatRole[], steps: OrderStep[]): boolean {
  let next = 0;
  for (const step of steps) {
    let count = 0;
    while (next < roles.length && roles[next] === step.name && (count === 0 || step.repeat)) {
      next += 1;
      count += 1;
    }
    if (!count && !step.optional) return false;
  }
  return next === roles.length;
}

const orderLabel = (steps: OrderStep[]) =>
  steps.map((step) => `${step.name}${step.optional ? ' (opcional)' : ''}${step.repeat ? ' (uno o más)' : ''}`).join(' → ');

/**
 * El guion de la pieza como se lee en la revisión: los beats de un motion, uno por párrafo con
 * su rol y sus segundos, o el texto de `script` si la pieza no tiene beats.
 */
export function guionText(spec: Pick<Spec, 'script' | 'guion'>): string {
  if (!spec.guion) return spec.script;
  return spec.guion.beats
    .map((beat, index) => [`${index + 1}. ${beat.role} · ${beat.seconds} s`, beat.text, beat.cta && `→ ${beat.cta}`].filter(Boolean).join('\n'))
    .join('\n\n');
}

/** Las reglas del guion de un motion; vacío si sirve. */
export function guionViolations(guion: Guion, rules: GuionRules): string[] {
  const problems: string[] = [];
  const order = Object.hasOwn(rules.variants, guion.variant) ? rules.variants[guion.variant] : undefined;
  if (!order) problems.push(`La variante del guion es una de: ${Object.keys(rules.variants).join(', ')}.`);
  const unknown = guion.beats.filter((beat) => !rules.roles.includes(beat.role));
  if (unknown.length) problems.push(`Roles que no existen: ${unknown.map((beat) => `"${beat.role}"`).join(', ')}. Usa: ${rules.roles.join(', ')}.`);
  const roles = guion.beats.map((beat) => beat.role);
  if (roles.at(-1) !== CLOSING) problems.push(`El último beat del guion es siempre ${CLOSING}.`);
  if (order && !followsOrder(roles, order)) {
    problems.push(`El guion ${guion.variant} va en este orden: ${orderLabel(order)}. Llegó: ${roles.join(' → ') || 'nada'}.`);
  }
  guion.beats.forEach((beat, index) => {
    const label = `El beat ${index + 1} (${beat.role})`;
    const count = wordCount(beat.text);
    if (!count) problems.push(`${label} necesita text.`);
    if (beat.role === HOOK) {
      if (count > rules.maxHookWords) problems.push(`${label} tiene ${count} palabras; el gancho admite máximo ${rules.maxHookWords}.`);
      if (!rules.hookMayAsk && /[¿?]/.test(beat.text)) problems.push(`${label} es una pregunta; el gancho no es una pregunta retórica: afírmalo.`);
    } else if (count > rules.maxBeatWords) {
      problems.push(`${label} tiene ${count} palabras; cada beat admite máximo ${rules.maxBeatWords}.`);
    }
    if (beat.role === CLOSING && !beat.cta) problems.push(`${label} necesita cta: la llamada a la acción corta.`);
  });
  const seconds = guionSeconds(guion);
  const { min, max } = rules.seconds;
  if (seconds < min || seconds > max) {
    const gap = seconds > max ? `Sobran ${tenths(seconds - max)} s.` : `Faltan ${tenths(min - seconds)} s.`;
    const perBeat = guion.beats.map((beat, index) => `${index + 1} ${beat.role} ${beat.seconds} s`).join(' · ');
    problems.push(`El guion dura ${seconds} s; tiene que durar entre ${decimal(min)} y ${decimal(max)} s. ${gap} Segundos por beat: ${perBeat}. Ajusta los beats.`);
  }
  return problems;
}

const MAX_COMPOSITION_BYTES = 200 * 1024;
/** Los únicos hosts a los que un motion puede pedir algo: las fuentes de Google. */
export const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
/** Los espacios de nombres de SVG no piden nada a la red. */
const XML_NAMESPACES = /^https?:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink|1999\/xhtml)$/;
/** Lo que abre una conexión desde el código de la composición, con el motivo que se le da al animador. */
const FORBIDDEN_CODE: [RegExp, string][] = [
  [/\bfetch\s*\(/, 'fetch'],
  [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
  [/\bWebSocket\b/, 'WebSocket'],
  [/\bEventSource\b/, 'EventSource'],
  [/\bsendBeacon\b/, 'sendBeacon'],
  [/\b(?:importScripts|(?:Shared)?Worker)\s*\(/, 'Worker e importScripts'],
  [/\bimport\s*\(|\bimport\s*[{*"']|\bimport\s+\w+\s+from\b|@import\b/, 'import'],
];

/**
 * Las reglas de la composición que escribe el animador para el marco; vacío si sirve. Es HTML de un
 * agente: sin scripts externos, sin red (salvo las fuentes de Google) y de tamaño acotado.
 */
export function compositionViolations(composition: unknown): string[] {
  if (typeof composition !== 'string' || !composition.trim()) {
    return ['La composición está vacía: escribe el HTML, SVG y GSAP del reel.'];
  }
  const problems: string[] = [];
  const kilobytes = Math.ceil(Buffer.byteLength(composition) / 1024);
  if (kilobytes * 1024 > MAX_COMPOSITION_BYTES) {
    problems.push(`La composición pesa ${kilobytes} KB; el máximo es ${MAX_COMPOSITION_BYTES / 1024} KB. Simplifícala.`);
  }
  if (/<script\b[^>]*\bsrc\s*=/i.test(composition)) {
    problems.push('La composición usa <script src>: solo se admite código en línea dentro de <script>. El marco ya trae GSAP.');
  }
  const hosts = new Set<string>();
  for (const [url] of composition.matchAll(/(?:https?:)?\/\/[^\s"'<>()\\]+/gi)) {
    const host = url.replace(/^(?:https?:)?\/\//i, '').split(/[/?#:]/)[0].toLowerCase();
    if (!FONT_HOSTS.has(host) && !XML_NAMESPACES.test(url)) hosts.add(host || url);
  }
  if (hosts.size) {
    problems.push(`La composición usa una URL externa (${[...hosts].join(', ')}): solo se admiten las fuentes de Google; dibuja todo en SVG o CSS.`);
  }
  for (const [pattern, name] of FORBIDDEN_CODE) {
    if (pattern.test(composition)) problems.push(`La composición usa ${name}: no puede abrir conexiones ni cargar código; todo va en línea.`);
  }
  return problems;
}

const MIN_CUT_SECONDS = 3;
const round = (value: number) => Math.round(value * 100) / 100;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function normalizePlan(input: Partial<EditPlan>, transcript: Transcript): EditPlan {
  const last = transcript.words.length - 1;
  const index = (value: unknown) => Math.min(last, Math.max(0, Math.round(Number(value) || 0)));
  let start = Math.max(0, Number(input.trim?.start) || 0);
  let end = Math.min(transcript.duration, Number(input.trim?.end) || transcript.duration);
  if (end - start < MIN_CUT_SECONDS) {
    start = 0;
    end = transcript.duration;
  }
  return {
    trim: { start: round(start), end: round(end) },
    fixes: (Array.isArray(input.fixes) ? input.fixes : [])
      .map((fix) => ({ from: index(fix.from), to: index(fix.to), text: String(fix.text ?? '').trim() }))
      .filter((fix) => fix.to >= fix.from),
    // Los gráficos quedan como los escribió el productor: la biblioteca de componentes los valida.
    graphics: (Array.isArray(input.graphics) ? input.graphics : []).filter(isRecord) as Graphic[],
    // Los acercamientos también: los valida la skill de cámara.
    ...(Array.isArray(input.camera) ? { camera: input.camera.filter(isRecord) as CameraMove[] } : {}),
  };
}

/** Los textos de un gráfico, también los de sus listas: lo que se lee en pantalla. */
export function graphicTexts(graphic: Record<string, unknown>): string[] {
  return Object.entries(graphic).flatMap(([key, value]) => {
    if (key === 'text' && typeof value === 'string') return [value];
    return Array.isArray(value) ? value.filter(isRecord).flatMap(graphicTexts) : [];
  });
}

/** Las reglas del plan de un reel grabado que no dependen de la biblioteca de componentes, sin su copy. */
export function planViolations(plan: EditPlan, rules: DesignRules): string[] {
  return visualEmojiViolations(plan.graphics.flatMap(graphicTexts).join(' '), rules);
}

/** Las palabras del video con las correcciones aplicadas, cada una con el índice de la palabra original. */
function fixedWords(transcript: Transcript, plan: EditPlan): (Word & { origin: number })[] {
  const fixed = new Map<number, EditPlan['fixes'][number]>();
  for (const fix of plan.fixes) fixed.set(fix.from, fix);
  const all: (Word & { origin: number })[] = [];
  for (let index = 0; index < transcript.words.length; index += 1) {
    const fix = fixed.get(index);
    if (!fix) {
      all.push({ ...transcript.words[index], origin: index });
      continue;
    }
    const replaced = transcript.words.slice(fix.from, fix.to + 1);
    const tokens = fix.text.split(/\s+/).filter(Boolean);
    // La corrección cambia solo el texto: con la misma cantidad de palabras cada una conserva su tiempo de Whisper.
    if (tokens.length === replaced.length) {
      tokens.forEach((text, position) => all.push({ text, start: replaced[position].start, end: replaced[position].end, origin: fix.from }));
    } else {
      // Con otra cantidad, las nuevas se reparten dentro del tramo original según su largo, sin huecos ni solapes.
      const from = replaced[0].start;
      const span = replaced[replaced.length - 1].end - from;
      const total = tokens.reduce((sum, text) => sum + text.length, 0);
      let spent = 0;
      for (const text of tokens) {
        const start = from + (span * spent) / total;
        spent += text.length;
        all.push({ text, start: round(start), end: round(from + (span * spent) / total), origin: fix.from });
      }
    }
    index = fix.to;
  }
  return all;
}

/**
 * El segundo del video editado (desde el corte) en que empieza (`start`) o termina (`end`) la palabra `index`
 * de la transcripción, con las correcciones aplicadas. Puede quedar fuera del corte: negativo o más allá del final.
 */
export function wordClock(transcript: Transcript, plan: EditPlan): (index: number, edge?: 'start' | 'end') => number {
  const all = fixedWords(transcript, plan);
  return (index, edge = 'start') => {
    const word =
      edge === 'start'
        ? (all.find((entry) => entry.origin >= index) ?? all[all.length - 1])
        : ([...all].reverse().find((entry) => entry.origin <= index) ?? all[0]);
    return round((word?.[edge] ?? plan.trim.start) - plan.trim.start);
  };
}

/**
 * Las reglas de líneas de los subtítulos del sistema de video del perfil: cada bloque es una sola línea de hasta
 * `words` palabras o `chars` caracteres y nunca más de `maxChars`; corta en la puntuación y en las pausas de más de
 * `pause` s; no termina en un conector (`connectors`) mientras tenga menos de `connectorChars` caracteres; el
 * cambio es directo si el siguiente empieza en menos de `directSwitch` s. `style` es cómo los dibuja la plantilla
 * (karaoke o editorial); no cambia los bloques, que salen de los parámetros de la opción elegida.
 */
export type CaptionRules = {
  style: CaptionStyle;
  words: number;
  chars: number;
  maxChars: number;
  pause: number;
  connectorChars: number;
  directSwitch: number;
  connectors: string[];
};

export function captionRules(values: Values, style: CaptionStyle = 'karaoke'): CaptionRules {
  return {
    style,
    words: values.number('subtitulos.palabras'),
    chars: values.number('subtitulos.caracteres'),
    maxChars: values.number('subtitulos.caracteres_maximos'),
    pause: values.number('subtitulos.pausa_segundos'),
    connectorChars: values.number('subtitulos.conector_hasta_caracteres'),
    directSwitch: values.number('subtitulos.cambio_directo_segundos'),
    connectors: values.list('subtitulos.conectores').map((word) => word.toLowerCase()),
  };
}

/** Los bloques de una línea de los subtítulos, según las reglas de líneas. */
function captionBlocks(words: Word[], rules: CaptionRules): Edit['captions'] {
  const connectors = new Set(rules.connectors);
  const captions: Edit['captions'] = [];
  let group: number[] = [];
  const text = (indexes: number[]) => indexes.map((index) => words[index].text).join(' ');
  words.forEach((word, index) => {
    group.push(index);
    const next = words[index + 1];
    const current = text(group);
    const longer = next ? current.length + 1 + next.text.length : Infinity;
    const pause = next ? next.start - word.end : Infinity;
    const full = group.length >= rules.words || longer > rules.chars;
    const hanging = connectors.has(word.text.toLowerCase()) && current.length < rules.connectorChars;
    if (/[.,!?;:…]$/.test(word.text) || pause > rules.pause || longer > rules.maxChars || (full && !hanging)) {
      captions.push({ start: words[group[0]].start, end: word.end, words: group });
      group = [];
    }
  });
  captions.forEach((caption, index) => {
    const next = captions[index + 1];
    if (next && next.start - caption.end < rules.directSwitch) caption.end = next.start;
  });
  return captions;
}

/** El corte del video con sus palabras y, si la pieza lleva subtítulos (`rules`), sus bloques; sin ellos, ninguno. */
export function buildEdit(transcript: Transcript, plan: EditPlan, rules: CaptionRules | null): { duration: number; edit: Edit } {
  const all = fixedWords(transcript, plan);
  const { start, end } = plan.trim;
  const duration = round(end - start);
  // Una palabra en el borde del corte se queda si su mitad está dentro; su tiempo no pasa de los bordes.
  const words = all
    .filter((word) => (word.start + word.end) / 2 >= start && (word.start + word.end) / 2 <= end)
    .map((word) => ({
      text: word.text,
      start: round(Math.max(0, word.start - start)),
      end: round(Math.min(duration, word.end - start)),
    }));
  return { duration, edit: rules ? { words, captions: captionBlocks(words, rules), style: rules.style } : { words, captions: [] } };
}

/**
 * Un gráfico del reel grabado que se ubica según el video (\`grafico-N\`, el gráfico N del plan, desde 1). \`from\`
 * y \`to\`, su tiempo en pantalla en segundos del video subido (antes del corte); \`min\`, el rectángulo mínimo
 * que su tipo declara en la biblioteca de componentes.
 */
export type Placeable = { element: string; kind: string; text: string; from: number; to: number; min: { w: number; h: number } };

/** El nombre con que el paso de ubicación y las anotaciones nombran el gráfico N del plan (desde 1). */
export const graphicElement = (index: number) => `grafico-${index + 1}`;

/**
 * Los gráficos del plan que se ubican, en orden de aparición: los de los tipos que declaran un rectángulo
 * mínimo (\`boxes\`, por tipo) y que quedan dentro del corte.
 */
export function placeables(transcript: Transcript, plan: EditPlan, boxes: (graphic: Graphic) => { w: number; h: number } | undefined): Placeable[] {
  const { start, end } = plan.trim;
  const clock = wordClock(transcript, plan);
  return plan.graphics
    .flatMap((graphic, index): Placeable[] => {
      const min = boxes(graphic);
      if (!min) return [];
      const from = round(start + Math.max(0, clock(Number(graphic.from) || 0)));
      const to = round(Math.min(end, start + clock(Number(graphic.to) || 0, 'end')));
      if (to <= from) return [];
      const text = graphicTexts(graphic).join(' · ') || String(graphic.icon ?? graphic.src ?? graphic.kind);
      return [{ element: graphicElement(index), kind: graphic.kind, text, from, to, min }];
    })
    .sort((a, b) => a.from - b.from);
}

/**
 * Un instante del video (`at`, en segundos) que se mira para ubicar el texto `element`; con `framing`, como queda
 * con el acercamiento de la cámara en ese instante.
 */
export type FrameInstant = { element: string; at: number; framing?: Framing };

/** Los 3 instantes que se miran de cada texto: inicio, mitad y final de su tiempo en pantalla. */
export function placementInstants(elements: Placeable[]): FrameInstant[] {
  return elements.flatMap(({ element, from, to }) => [from, round((from + to) / 2), to].map((at) => ({ element, at })));
}

/** El lienzo del reel, en px. */
export const CANVAS = { width: 1080, height: 1920 };
/** La zona segura de Reels y Stories, por sus bordes en px del lienzo 1080×1920. */
export type SafeZone = { left: number; right: number; top: number; bottom: number };
/**
 * Lo que se reserva en el lienzo de un video: la zona segura y la columna de botones de la red, que valen siempre, y
 * lo que depende de las funciones de la pieza: la franja de subtítulos solo si los lleva (la base de los subtítulos
 * es su borde de abajo), el centro del CTA si sus gráficos lo fijan y el rebote y el flote de sus gráficos.
 */
export type VideoZone = {
  safe: SafeZone;
  captions: { top: number; bottom: number } | null;
  buttons: { left: number; top: number };
  ctaY: number | null;
  bounce: number;
  float: number;
};

/** La zona segura del sistema de video del perfil: lo que tapan arriba, abajo y a los lados los controles de la red. */
export function safeZone(values: Values): SafeZone {
  const sides = values.number('zona_segura.lados');
  return {
    left: sides,
    right: CANVAS.width - sides,
    top: values.number('zona_segura.arriba'),
    bottom: CANVAS.height - values.number('zona_segura.abajo'),
  };
}

/** Lo técnico del lienzo, sin funciones: la zona segura y los botones; nada se mueve ni hay franja. */
export function screenZone(values: Values): VideoZone {
  return {
    safe: safeZone(values),
    captions: null,
    buttons: { left: values.number('ubicacion.botones_x'), top: values.number('ubicacion.botones_y') },
    ctaY: null,
    bounce: 1,
    float: 0,
  };
}

/**
 * La zona de una pieza con lo que tiene activo: la franja de `subtitulos.franja` si lleva subtítulos y, si lleva
 * gráficos, su rebote, su flote y el centro del CTA (`ubicacion.cta_y`, si la skill lo fija).
 */
export function videoZone(values: Values, on: { subtitulos: boolean; graficos: boolean }): VideoZone {
  const zone = screenZone(values);
  if (on.subtitulos) {
    const band = values.range('subtitulos.franja');
    zone.captions = { top: band.min, bottom: band.max };
  }
  if (!on.graficos) return zone;
  return {
    ...zone,
    ctaY: (!values.has('graficos.cta.centrado') || values.flag('graficos.cta.centrado')) && values.has('ubicacion.cta_y') ? values.number('ubicacion.cta_y') : null,
    bounce: values.number('ubicacion.rebote'),
    float: values.number('ubicacion.flote'),
  };
}

export type PlacedBox = Box & { element: string };

/**
 * Una cara detectada en un frame, en px del lienzo: su caja y sus 6 puntos en el orden de BlazeFace
 * (ojo derecho, ojo izquierdo, nariz, boca, oreja derecha, oreja izquierda).
 */
export type Face = { box: Box; points: { x: number; y: number }[] };
/** Las caras de un frame del texto `element`, tomado en el segundo `at` del video. */
export type FacesAt = FrameInstant & { faces: Face[] };
/** Los puntos de la cara que ningún rectángulo puede contener (por índice) y su nombre en el motivo. */
const GUARDED_POINTS: [number[], string][] = [
  [[0, 1], 'ojos'],
  [[2], 'nariz'],
  [[3], 'boca'],
];

/** Las partes protegidas de la cara (ojos, nariz, boca) que caen dentro del rectángulo. */
function coveredParts(box: Box, face: Face): string[] {
  const inside = (point: { x: number; y: number } | undefined) =>
    !!point && point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h;
  return GUARDED_POINTS.filter(([indexes]) => indexes.some((index) => inside(face.points[index]))).map(([, name]) => name);
}

/** Las partes en una frase: «a, b y c». */
export function enumerated(parts: string[]): string {
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}` : (parts[0] ?? '');
}

/** Los rectángulos de la respuesta, en enteros, por elemento; lo que no es un rectángulo se descarta. */
export function placedBoxes(input: unknown): Map<string, Box> {
  const boxes = new Map<string, Box>();
  for (const entry of Array.isArray(input) ? (input as Partial<PlacedBox>[]) : []) {
    const [x, y, w, h] = [entry?.x, entry?.y, entry?.w, entry?.h].map(Number);
    if (typeof entry?.element !== 'string' || ![x, y, w, h].every(Number.isFinite)) continue;
    boxes.set(entry.element, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  }
  return boxes;
}

/** La caja máxima durante el rebote centrado y el flote vertical. */
export function motionBox(box: Box, { bounce, float }: VideoZone): Box {
  const w = box.w * bounce;
  const h = box.h * bounce + 2 * float;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** Valida el área animada contra el perfil y toda la cara en cada fotograma. */
export function boxViolations(elements: Placeable[], boxes: Map<string, Box>, zone: VideoZone, frames: FacesAt[] = []): string[] {
  const { safe, captions } = zone;
  const problems: string[] = [];
  for (const { element, min, kind } of elements) {
    const box = boxes.get(element);
    if (!box) {
      problems.push(`Falta el rectángulo de \`${element}\`.`);
      continue;
    }
    const area = motionBox(box, zone);
    const { x, y, w, h } = area;
    if (x + w > zone.buttons.left && y + h > zone.buttons.top) {
      problems.push(`El rectángulo de \`${element}\` toca la columna de botones (x ≥ ${zone.buttons.left}, y ≥ ${zone.buttons.top}).`);
    }
    if (kind === 'cta' && zone.ctaY !== null && (box.x + box.w / 2 !== CANVAS.width / 2 || box.y + box.h / 2 !== zone.ctaY)) {
      problems.push(`El CTA de \`${element}\` debe estar centrado en (${CANVAS.width / 2}, ${zone.ctaY}).`);
    }
    if (x < safe.left || x + w > safe.right || y < safe.top || y + h > safe.bottom) {
      problems.push(`El rectángulo de \`${element}\` sale de la zona segura: x entre ${safe.left} y ${safe.right}, y entre ${safe.top} y ${safe.bottom}.`);
    }
    if (captions && y < captions.bottom && y + h > captions.top) {
      problems.push(`El rectángulo de \`${element}\` toca la franja de subtítulos (y ${captions.top}–${captions.bottom}).`);
    }
    if (box.w < min.w || box.h < min.h) {
      problems.push(`El rectángulo de \`${element}\` mide ${box.w}×${box.h}: el mínimo es ${min.w}×${min.h}.`);
    }
    for (const frame of frames.filter((entry) => entry.element === element)) {
      for (const face of frame.faces) {
        const parts = coveredParts(area, face);
        const rect = face.box;
        if (parts.length || (x < rect.x + rect.w && x + w > rect.x && y < rect.y + rect.h && y + h > rect.y)) {
          problems.push(`El rectángulo de \`${element}\` tapa ${parts.length ? enumerated(parts) + ' de ' : ''}una cara en el frame de ${frame.at.toFixed(2)} s.`);
        }
      }
    }
  }
  return problems;
}

/**
 * El rectángulo del texto de una story de foto según el sistema de diseño del perfil: su tamaño mínimo, para que
 * se lea, y el alto con que va arriba, en la zona segura, cuando no se pudo ubicar.
 */
export type StoryTextRules = { min: { w: number; h: number }; fallbackHeight: number };

export function storyTextRules(values: Values): StoryTextRules {
  return {
    min: { w: values.number('story_foto.texto_ancho_minimo'), h: values.number('story_foto.texto_alto_minimo') },
    fallbackHeight: values.number('story_foto.texto_alto_sin_ubicacion'),
  };
}

/**
 * Lo que incumple el rectángulo del texto de una story de foto: fuera del lienzo o de las zonas seguras de la
 * story, más chico que el mínimo o encima de ojos, nariz o boca de una cara de la foto; vacío si sirve.
 */
export function photoTextViolations(box: Box | undefined, safe: SafeZone, min: StoryTextRules['min'], faces: Face[] = []): string[] {
  if (!box) return ['Falta el rectángulo del texto.'];
  const problems: string[] = [];
  const { x, y, w, h } = box;
  if (x < safe.left || x + w > safe.right || y < safe.top || y + h > safe.bottom) {
    problems.push(`El rectángulo del texto sale de las zonas seguras de la story: x entre ${safe.left} y ${safe.right}, y entre ${safe.top} y ${safe.bottom}.`);
  }
  if (w < min.w || h < min.h) {
    problems.push(`El rectángulo del texto mide ${w}×${h}: el mínimo es ${min.w}×${min.h}.`);
  }
  for (const face of faces) {
    const parts = coveredParts(box, face);
    if (parts.length) problems.push(`El rectángulo del texto tapa ${enumerated(parts)} de una cara de la foto.`);
  }
  return problems;
}

/** El plan con el rectángulo de cada gráfico ubicado; sin `boxes`, sin rectángulos (cada gráfico en su x/y). */
export function withBoxes(plan: EditPlan, boxes: Map<string, Box> = new Map()): EditPlan {
  return {
    ...plan,
    graphics: plan.graphics.map(({ box: _box, ...graphic }, index) => {
      const box = boxes.get(graphicElement(index));
      return (box ? { ...graphic, box } : graphic) as Graphic;
    }),
  };
}

/** Los rectángulos que ya lleva el plan, por elemento (`grafico-N`): lo inverso de `withBoxes`. */
export function planBoxes(plan: EditPlan): Map<string, Box> {
  const boxes = new Map<string, Box>();
  plan.graphics.forEach((graphic, index) => {
    if (graphic.box) boxes.set(graphicElement(index), graphic.box);
  });
  return boxes;
}

/** Si dos juegos de rectángulos ubican igual cada elemento. */
export function sameBoxes(a: Map<string, Box>, b: Map<string, Box>): boolean {
  if (a.size !== b.size) return false;
  for (const [element, box] of a) {
    const other = b.get(element);
    if (!other || other.x !== box.x || other.y !== box.y || other.w !== box.w || other.h !== box.h) return false;
  }
  return true;
}

export function isVideo(asset: string): boolean {
  return /\.(mp4|mov)$/i.test(asset);
}

/** Mayor tabla que arma la diferencia por líneas; por encima se muestra todo como reemplazado. */
const MAX_DIFF_CELLS = 4_000_000;

/** Diferencia línea a línea entre dos textos (subsecuencia común más larga). */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const same = (lines: string[]) => lines.map((text): DiffLine => ({ op: 'same', text }));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const middle: DiffLine[] = [];
  if (midA.length * midB.length > MAX_DIFF_CELLS) {
    middle.push(...midA.map((text): DiffLine => ({ op: 'remove', text })));
    middle.push(...midB.map((text): DiffLine => ({ op: 'add', text })));
  } else {
    // lcs[i][j]: largo de la subsecuencia común de midA[i..] y midB[j..].
    const lcs = Array.from({ length: midA.length + 1 }, () => new Array<number>(midB.length + 1).fill(0));
    for (let i = midA.length - 1; i >= 0; i--) {
      for (let j = midB.length - 1; j >= 0; j--) {
        lcs[i][j] = midA[i] === midB[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < midA.length || j < midB.length) {
      if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
        middle.push({ op: 'same', text: midA[i++] });
        j++;
      } else if (j < midB.length && (i === midA.length || lcs[i][j + 1] > lcs[i + 1][j])) {
        middle.push({ op: 'add', text: midB[j++] });
      } else {
        middle.push({ op: 'remove', text: midA[i++] });
      }
    }
  }
  return [...same(a.slice(0, start)), ...middle, ...same(a.slice(endA))];
}

function isAnnotationTarget(value: unknown): value is AnnotationTarget {
  return (
    value === 'general' ||
    value === 'copy' ||
    value === 'guion' ||
    value === 'musica' ||
    (typeof value === 'string' && CHANNEL_ID.test(value)) ||
    (Number.isInteger(value) && (value as number) >= 1)
  );
}

/**
 * Las anotaciones que manda la persona, sin las vacías. Un texto suelto es una anotación
 * general, como antes de que existieran los destinos. Null si alguna no tiene forma válida.
 */
export function normalizeAnnotations(input: unknown): Annotation[] | null {
  if (typeof input === 'string') return input.trim() ? [{ target: 'general', text: input.trim() }] : [];
  if (!Array.isArray(input)) return null;
  const annotations: Annotation[] = [];
  for (const entry of input) {
    const { target, text } = (entry ?? {}) as Record<string, unknown>;
    if (!isAnnotationTarget(target) || typeof text !== 'string') return null;
    if (text.trim()) annotations.push({ target, text: text.trim() });
  }
  return annotations;
}

/**
 * Qué cuenta un número de anotación: el beat del guion de un motion, el gráfico del plan de un reel
 * grabado o la lámina de las demás piezas.
 */
export type AnnotationUnit = 'Escena' | 'Beat' | 'Gráfico' | 'Lámina';

export const annotationUnit = (item: { spec: Pick<Spec, 'guion' | 'edit'> | null }): AnnotationUnit =>
  item.spec?.guion ? 'Beat' : item.spec?.edit ? 'Gráfico' : 'Lámina';

/** Cuántas partes anotables por número tiene la pieza: beats, gráficos o láminas. */
export function annotatableParts(item: { spec: Pick<Spec, 'guion' | 'edit' | 'slides'> | null }): number {
  const unit = annotationUnit(item);
  if (unit === 'Beat') return item.spec?.guion?.beats.length ?? 0;
  if (unit === 'Gráfico') return item.spec?.edit?.graphics?.length ?? 0;
  return item.spec?.slides.length ?? 0;
}

export function annotationLabel(target: AnnotationTarget, unit: AnnotationUnit = 'Lámina'): string {
  if (target === 'musica') return 'Música';
  if (typeof target === 'number') return `${unit} ${target}`;
  if (target === 'general' || target === 'copy' || target === 'guion') return { general: 'General', copy: 'Copy', guion: 'Guion' }[target];
  return `Copy de ${target}`;
}

/** Las anotaciones como lista, una por línea: "- Lámina 2: texto". */
export function annotationList(annotations: Annotation[], unit: AnnotationUnit = 'Lámina'): string {
  return annotations.map(({ target, text }) => `- ${annotationLabel(target, unit)}: ${text}`).join('\n');
}

/** Si alguna anotación pide cambiar el texto o la estructura de un motion: la del copy, la del guion o la de un beat. Las generales las clasifica el revisor. */
export const asksText = (annotations: Annotation[]): boolean => annotations.some((annotation) => annotation.target !== 'general');

/**
 * Los beats (desde 1) que cambiaron de una versión a otra sin que una anotación los pidiera. Una
 * anotación general o del guion vale para todo el guion: con ella ningún cambio sobra. Los segundos
 * los calcula el servidor, así que no cuentan.
 */
export function unrequestedBeatChanges(before: Beat[], after: Beat[], annotations: Annotation[]): number[] {
  if (annotations.some((annotation) => annotation.target === 'general' || annotation.target === 'guion')) return [];
  const targets = new Set(annotations.map((annotation) => annotation.target));
  const text = (beat?: Beat) => (beat ? JSON.stringify([beat.role, beat.text, beat.visual, beat.characters, beat.cta]) : '');
  const changed: number[] = [];
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    if (!targets.has(index + 1) && text(before[index]) !== text(after[index])) changed.push(index + 1);
  }
  return changed;
}

/**
 * Las láminas (desde 1) que cambiaron de una versión a otra sin que una anotación las pidiera.
 * Una anotación general de la persona vale para toda la pieza: con ella ningún cambio sobra. La de
 * recomponer (foto nueva) solo deja cambiar la composición de cada lámina, no su texto.
 */
export function unrequestedSlideChanges(before: Slide[], after: Slide[], annotations: Annotation[]): number[] {
  const recompose = annotations.some(isRecompose);
  const asked = annotations.filter((annotation) => !isRecompose(annotation));
  if (asked.some((annotation) => annotation.target === 'general')) return [];
  const targets = new Set(asked.map((annotation) => annotation.target));
  const composition = (slide: Slide) => (recompose ? [] : [slide.photo ?? '', slide.align ?? '', slide.position ?? '']);
  const text = (slide?: Slide) =>
    slide ? JSON.stringify([slide.kicker, slide.title, slide.body, slide.note ?? '', slide.source ?? '', ...composition(slide)]) : '';
  const changed: number[] = [];
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    if (!targets.has(index + 1) && text(before[index]) !== text(after[index])) changed.push(index + 1);
  }
  return changed;
}

export function isRegenerationTarget(value: unknown): value is RegenerationTarget {
  return value === 'copy' || (Number.isInteger(value) && (value as number) >= 1);
}

/**
 * La propuesta actual con solo `target` tomado de la respuesta del revisor: el resto queda tal
 * cual, aunque el revisor lo haya reescrito. Si no devolvió esa lámina, queda la actual. La
 * palabra de CTA va con los copies, que la piden en su cierre: regenerar una lámina no la toca.
 */
export function withRegenerated<T extends { copies: ChannelCopy[]; cta_word: string; slides: Slide[] }>(
  current: T,
  output: { copies: ChannelCopy[]; cta_word: string; slides: Slide[] },
  target: RegenerationTarget,
): T {
  if (target === 'copy') return { ...current, copies: output.copies, cta_word: output.cta_word };
  const slides = current.slides.map((slide, index) => (index === target - 1 ? (output.slides[index] ?? slide) : slide));
  return { ...current, slides };
}

// El catálogo de skills por función (ADR 0004): lo que comparten el servidor y la web.

/** Las funciones por las que se elige una skill de video. */
export const SKILL_CATEGORIES = {
  subtitulos: 'Subtítulos',
  composicion: 'Composición',
  transiciones: 'Transiciones',
  camara: 'Cámara y zoom',
  graficos: 'Gráficos',
  sonido: 'Efectos sonoros',
  musica: 'Música',
  animaciones: 'Animaciones',
} as const;
export type SkillCategory = keyof typeof SKILL_CATEGORIES;

/**
 * Lo que el motor sabe hacer al renderizar, aportado por un adaptador: en qué formatos y con qué parámetros. Los
 * parámetros son claves del bloque de valores (ADR 0001) con su tipo, las mismas del sistema de video.
 */
export type CapabilityAdapter = {
  id: string;
  description: string;
  formats: readonly Format[];
  parameters: Record<string, ValueType>;
  /** Lo que la pieza tiene que traer para que el adaptador funcione: toda opción que lo usa lo pide. */
  resources?: readonly SkillResource[];
};

/**
 * Los recursos que una entrada del catálogo puede pedir en `recursos`, con lo que falta si la pieza no los tiene: el
 * motor los comprueba en el perfil y en la biblioteca de sonidos antes de aprobar.
 */
export const SKILL_RESOURCES = {
  logo: 'el logo del perfil en su biblioteca de componentes',
  voz: 'una voz con tiempos por palabra (la del video grabado o la voz en off del motion)',
  musica: 'un tema en la biblioteca de sonidos',
  efectos: 'efectos en la biblioteca de sonidos',
} as const;
export type SkillResource = keyof typeof SKILL_RESOURCES;

/** Una entrada leída. Lo que falta queda vacío y su motivo va en `reasons` de la opción. */
export type CatalogEntry = {
  id: string;
  version: string;
  category: string;
  description: string;
  formats: string[];
  /** Las capacidades de render que necesita: sin ellas las instrucciones no tienen efecto. */
  capabilities: string[];
  resources: string[];
  /** Las opciones de marca requieren una elección explícita. */
  manual?: boolean;
  /** `clave → valor` del bloque de valores, sin el prefijo `parametros.`; los tipa el adaptador que los lee. */
  parameters: Record<string, string>;
  origin: string;
  license: string;
  /** El archivo del ejemplo local, junto al SKILL.md. */
  example: string;
  /** Las instrucciones creativas: el texto del SKILL.md después del bloque. */
  instructions: string;
  path: string;
};

/** Una entrada con lo que el motor puede hacer con ella: dónde se ofrece y por qué no en el resto. */
export type CatalogOption = CatalogEntry & { executable: Format[]; reasons: string[] };

/** Lo que devuelve GET /api/catalogo: las funciones, las capacidades del motor y cada entrada con lo que se ofrece. */
export type SkillCatalogView = {
  categories: { id: string; label: string }[];
  capabilities: Omit<CapabilityAdapter, 'parameters'>[];
  options: CatalogOption[];
};

// La selección de skills de cada pieza de video (ADR 0004): preferencias por nivel y lo que queda por función.

/** Los formatos con preferencias de skills propias: el reel, el motion y la story (de video), cada uno por su lado. */
export const SKILL_FORMATS = ['reel', 'motion', 'story'] as const;
export type SkillFormat = (typeof SKILL_FORMATS)[number];

/**
 * El formato con que la pieza elige sus skills, o null si no es de video. La story de video elige como story
 * aunque se produzca como reel: cambiar una preferencia del reel no la toca.
 */
export const skillFormat = (item: MaterialOf): SkillFormat | null =>
  durationKey(item) ? (item.format as SkillFormat) : null;

/**
 * Cómo se decide una función: `automatico` deja elegir al productor entre las opciones ejecutables según la
 * idea, `fijo:<id>` usa esa opción del catálogo y `desactivado` omite la función.
 */
export type SkillMode = 'automatico' | 'desactivado' | `fijo:${string}`;
export const isSkillMode = (value: unknown): value is SkillMode =>
  value === 'automatico' || value === 'desactivado' || (typeof value === 'string' && /^fijo:[a-z0-9][a-z0-9-]*$/.test(value));

/** Lo que dice un nivel de cada función. Una función que no nombra hereda del nivel siguiente. */
export type SkillPreferences = Partial<Record<SkillCategory, SkillMode>>;

/** Las preferencias de un perfil: por formato de video y, para cada red, por formato. */
export type ProfileSkillPreferences = {
  formats: Partial<Record<SkillFormat, SkillPreferences>>;
  networks: Partial<Record<Network, Partial<Record<SkillFormat, SkillPreferences>>>>;
};

/** Quién decidió la función, de mayor a menor prioridad: la pieza, sus redes, el perfil dueño o el productor. */
export type SkillSource = 'pieza' | 'red' | 'perfil' | 'productor';

/** La opción que el productor eligió en la preproducción para una función, según la idea, y por qué. */
export type SkillProposal = { option: string; reason: string };

/**
 * Lo que queda de una función en la pieza: su modo, de dónde sale, la opción con su versión, sus parámetros y sus
 * instrucciones, y el motivo. Se guarda en el plan al aprobar y no cambia aunque cambie el catálogo.
 */
export type SkillChoice = {
  category: SkillCategory;
  mode: SkillMode;
  source: SkillSource;
  /** La opción del catálogo; null si la función queda fuera. */
  option: string | null;
  version: string;
  /**
   * Las capacidades de render de la opción al aprobar: el adaptador que la dibuja. Las selecciones anteriores a los
   * estilos de subtítulos no lo guardan; su único adaptador de subtítulos era el karaoke.
   */
  capabilities?: string[];
  parameters: Record<string, string>;
  instructions: string;
  reason: string;
  /** Por qué la pieza no se aprueba así: una opción fija que el motor no ejecuta o redes que piden distinto. */
  problem: string | null;
};

// ---- Plantilla visual ----

/**
 * El documento de una plantilla visual (ADR 0003): el original que se edita, del que sale el HTML/CSS que usan
 * la vista previa y la producción. Formato → variantes → láminas → capas; el orden de las capas es el de
 * pintado (la última queda encima) y cada capa y lámina tiene un id estable que lienzo y chat usan para
 * referirse a ella. Son funciones puras: leen documentos y operaciones de fuera, los aplican y compilan.
 */

/** Versión del esquema del documento. Un cambio incompatible sube el número y migra los guardados. */
export const TEMPLATE_SCHEMA = 1;

/**
 * Una propiedad vinculada a la marca del perfil: el nombre de una variable de `tokens.css` (`fondo` →
 * `var(--fondo)`). Sin `local` hereda: cambiar la marca cambia los usos futuros. Con `local` es una excepción de
 * la plantilla que no sigue a la marca; «Restaurar herencia» quita solo `local` y la propiedad vuelve a heredar.
 */
export type BrandRef<T = string> = { brand: string; local?: T };
/** El valor de una propiedad: propio de la plantilla (sin vínculo) o vinculado a la marca del perfil. */
export type Value<T> = T | BrandRef<T>;

/** Los campos de la lámina que el productor ya escribe en cada pieza (`Slide`). */
export const SLIDE_FIELDS = ['kicker', 'title', 'body', 'note', 'source'] as const;
export type SlideField = (typeof SLIDE_FIELDS)[number];

/** Qué guarda un campo dinámico: texto (con `[[ ]]` para resaltar), una llamada a la acción o una imagen (su URL). */
export const FIELD_KINDS = ['texto', 'cta', 'imagen'] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
/**
 * Un campo dinámico de la plantilla: lo completa el productor en cada lámina y lo muestran sus capas. El id es
 * estable (renombrar no lo cambia) y es el marcador `{{id}}` del HTML compilado. Uno obligatorio vacío se avisa.
 */
export type FieldDef = { id: string; name: string; kind: FieldKind; required: boolean };
/** Los campos de un documento que no declara los suyos: los que el productor ya escribe, con el título obligatorio. */
export const DEFAULT_FIELDS: readonly FieldDef[] = [
  { id: 'kicker', name: 'Antetítulo', kind: 'texto', required: false },
  { id: 'title', name: 'Título', kind: 'texto', required: true },
  { id: 'body', name: 'Texto de apoyo', kind: 'texto', required: false },
  { id: 'note', name: 'Nota', kind: 'texto', required: false },
  { id: 'source', name: 'Fuente', kind: 'texto', required: false },
];

/** Los tipos de lámina que trae el editor; un tipo propio es cualquier otro id, con su nombre. */
export const SLIDE_KINDS = ['portada', 'desarrollo', 'comparacion', 'estadisticas', 'cierre'] as const;
export const SLIDE_KIND_LABEL: Record<(typeof SLIDE_KINDS)[number], string> = {
  portada: 'Portada',
  desarrollo: 'Desarrollo',
  comparacion: 'Comparación',
  estadisticas: 'Estadísticas',
  cierre: 'Cierre',
};
/** Los formatos que diseña una plantilla visual: el post, de una lámina, y el carrusel, de varias. */
export const TEMPLATE_FORMATS = ['post', 'carrusel'] as const;
export type TemplateFormat = (typeof TEMPLATE_FORMATS)[number];

/**
 * Posición y tamaño de una capa en px, en el espacio de su padre: la lámina, o el grupo o contenedor que la
 * contiene (su esquina superior izquierda es el 0,0). `rotation` en grados alrededor de su centro.
 */
export type Geometry = { x: number; y: number; width: number; height: number; rotation: number };
export const TEXT_ALIGNS = ['left', 'center', 'right'] as const;
export type TextStyle = {
  color: Value<string>;
  font: Value<string>;
  /** Tamaño de letra en px. */
  size: number;
  weight: number;
  align: (typeof TEXT_ALIGNS)[number];
};
/** Lo que muestra una capa de texto: un campo dinámico de la lámina (el id de un `FieldDef`) o un texto fijo. */
export type TextContent = { field: string } | { text: string };

/** Etiquetas de un SVG estático: formas, degradados y texto, sin scripts, estilos, enlaces ni HTML. */
export const SVG_TAGS = [
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'defs', 'clipPath',
  'linearGradient', 'radialGradient', 'stop', 'title', 'desc', 'text', 'tspan',
] as const;
export type SvgTag = (typeof SVG_TAGS)[number];
/** Atributos de un SVG estático: geometría y pintura. Ninguno carga una URL externa ni ejecuta código. */
export const SVG_ATTRIBUTES = [
  'xmlns', 'xmlns:xlink', 'version', 'viewBox', 'preserveAspectRatio', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'd', 'points', 'fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width',
  'stroke-linecap', 'stroke-linejoin', 'stroke-opacity', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'id',
  'transform', 'opacity', 'clip-path', 'clip-rule', 'offset', 'stop-color', 'stop-opacity', 'gradientUnits',
  'gradientTransform', 'font-size', 'text-anchor',
] as const;
/** Un nodo de un SVG estático. Solo `text`, `tspan`, `title` y `desc` llevan texto entre sus hijos. */
export type SvgNode = { tag: SvgTag; attributes: Record<string, string>; children?: (SvgNode | string)[] };

/** Etiquetas de un bloque HTML: texto, listas, tablas, imágenes y cajas; nada que ejecute, cargue o envíe. */
export const BLOCK_TAGS = [
  'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'b', 'i', 'u', 's', 'small', 'mark', 'sup',
  'sub', 'br', 'hr', 'ul', 'ol', 'li', 'blockquote', 'figure', 'figcaption', 'img', 'table', 'thead', 'tbody', 'tfoot',
  'tr', 'td', 'th', 'caption', 'section', 'article', 'header', 'footer', 'aside',
] as const;
export type BlockTag = (typeof BLOCK_TAGS)[number];
/** Atributos de un bloque HTML. `src` solo admite una imagen en línea (data:) o un recurso del perfil. */
export const BLOCK_ATTRIBUTES = [
  'class', 'id', 'style', 'title', 'alt', 'src', 'width', 'height', 'colspan', 'rowspan', 'role', 'aria-label', 'aria-hidden',
  'lang', 'dir',
] as const;
/**
 * Un nodo de un bloque HTML, guardado como árbol como el SVG: al compilar solo salen etiquetas y atributos de
 * la lista, con sus valores escapados. Un `svg` dentro del bloque es un SVG estático.
 */
export type BlockNode = { tag: BlockTag; attributes: Record<string, string>; children?: BlockContent[] };
/** Lo que lleva un bloque HTML o uno de sus nodos: nodos, SVG estáticos y texto. */
export type BlockContent = BlockNode | SvgNode | string;

/**
 * Lo que comparte toda capa. `locked` la deja fija en el lienzo (no se selecciona ni se arrastra ahí) y
 * `hidden` la saca del HTML; ausentes, la capa es editable y visible.
 */
type LayerBase = { id: string; name: string; geometry: Geometry; locked?: true; hidden?: true };
export type TextLayer = LayerBase & { type: 'text'; content: TextContent; style: TextStyle };
export const IMAGE_FITS = ['cover', 'contain'] as const;
/**
 * Una imagen de los recursos del perfil, `recurso:<id>-v<n>`, o la de un campo de imagen (`field`) que completa
 * el productor; sin ninguno es un hueco a la espera de una.
 */
export type ImageLayer = LayerBase & { type: 'image'; resource?: string; field?: string; fit: (typeof IMAGE_FITS)[number] };
export const SHAPES = ['rect', 'ellipse'] as const;
/** Un rectángulo (con `radius` en sus esquinas) o una elipse, rellenos de un color. */
export type ShapeLayer = LayerBase & { type: 'shape'; shape: (typeof SHAPES)[number]; fill: Value<string>; radius: number };
/** Un SVG estático guardado como árbol de nodos permitidos: así no hay HTML que pueda colarse al compilar. */
export type SvgLayer = LayerBase & { type: 'svg'; svg: SvgNode };
/** Capas que se mueven, giran y escalan juntas. Su caja es la que encierra a sus hijas; sin hijas desaparece. */
export type GroupLayer = LayerBase & { type: 'group'; children: Layer[] };
/** Una caja con fondo opcional (`null`, transparente) que recorta a sus hijas; redimensionarla no las escala. */
export type ContainerLayer = LayerBase & { type: 'container'; fill: Value<string> | null; radius: number; children: Layer[] };
/**
 * Un ajuste local de una instancia sobre una capa de su componente: lo que nombra gana; lo demás sigue al
 * maestro. El estilo se ajusta propiedad por propiedad.
 */
export type Override = { content?: TextContent; style?: Partial<TextStyle>; fill?: Value<string> | null; resource?: string; hidden?: boolean };
/**
 * Una instancia vinculada de un componente maestro: dibuja sus capas en su caja, del tamaño del maestro, con
 * los ajustes locales de `overrides` (por id de capa del maestro). Editar el maestro cambia todas sus instancias.
 */
export type InstanceLayer = LayerBase & { type: 'instance'; component: string; overrides?: Record<string, Override> };
/**
 * Un bloque HTML personalizado: código propio (marcado y CSS) dentro de una caja que se mueve y redimensiona
 * como cualquier capa. Es opaco para el editor: sus nodos no son capas. Compila aislado en su propia raíz de
 * sombra, así su CSS no sale de la caja ni el de la página entra; hereda las variables de la marca. No lleva
 * campos de la lámina: sus llaves salen como texto.
 */
export type HtmlLayer = LayerBase & { type: 'html'; html: BlockContent[]; css: string };
export type Layer = TextLayer | ImageLayer | ShapeLayer | SvgLayer | GroupLayer | ContainerLayer | InstanceLayer | HtmlLayer;
export type LayerType = Layer['type'];
export const LAYER_TYPES = ['text', 'image', 'shape', 'svg', 'group', 'container', 'instance', 'html'] as const satisfies readonly LayerType[];
/** Una capa que contiene capas. */
export type ParentLayer = GroupLayer | ContainerLayer;
/**
 * Una lámina: su tipo (`portada`, `desarrollo`… o uno propio) y su nombre, si los tiene, su fondo y sus capas.
 * Las láminas de un post no necesitan tipo.
 */
export type SlideDesign = { id: string; kind?: string; name?: string; background: Value<string>; layers: Layer[] };
/** El componente maestro: un marco de `width` × `height` con sus capas, que se reutiliza en instancias vinculadas. */
export type ComponentMaster = { id: string; name: string; width: number; height: number; layers: Layer[] };
export type Variant = { id: string; slides: SlideDesign[] };
export type FormatDesign = { format: TemplateFormat; width: number; height: number; variants: Variant[] };
/** El contenido de muestra de cada lámina, por id de lámina y de campo: se edita aparte del diseño y no se compila. */
export type Samples = Record<string, Record<string, string>>;
/**
 * `fields`: los campos dinámicos (sin la lista, los de `DEFAULT_FIELDS`). `components`: los maestros.
 * `samples`: el contenido de muestra con que se ve el diseño en el editor.
 */
export type TemplateDocument = {
  schema: typeof TEMPLATE_SCHEMA;
  formats: FormatDesign[];
  fields?: FieldDef[];
  components?: ComponentMaster[];
  samples?: Samples;
};

/**
 * Cambios a las propiedades de una capa: geometría y estilo se mezclan con los actuales, propiedad por propiedad.
 * Cada tipo admite los suyos (ver `CHANGES`); `locked`/`hidden` en false y `resource` en null los quitan.
 * Cambiar el ancho o el alto de un grupo escala a sus hijas en la misma proporción.
 */
export type LayerChanges = {
  name?: string;
  geometry?: Partial<Geometry>;
  locked?: boolean;
  hidden?: boolean;
  content?: TextContent;
  style?: Partial<TextStyle>;
  shape?: ShapeLayer['shape'];
  fill?: Value<string> | null;
  radius?: number;
  resource?: string | null;
  /** El campo de imagen que muestra una capa de imagen; null la deja con su recurso. */
  field?: string | null;
  fit?: ImageLayer['fit'];
  svg?: SvgNode;
  html?: BlockContent[];
  css?: string;
};
/** Lo que cambia `slide-update` en una lámina. */
export type SlideChanges = { kind?: string; name?: string; background?: Value<string> };
/** Lo que cambia `component-update` en un maestro: sus instancias toman el tamaño nuevo. */
export type ComponentChanges = { name?: string; width?: number; height?: number };
/**
 * Una operación del puerto de edición. Lienzo y Claude las emiten contra una revisión del borrador; las de
 * una misma intervención se aplican juntas y dejan una sola revisión nueva. `parent` es el id de una lámina o
 * de un grupo o contenedor; `index`, la posición entre sus hijas en orden de pintado (0 queda al fondo).
 * `move` reordena o cambia de padre sin mover la capa en la lámina. `group` junta capas hermanas en un grupo
 * nuevo con el id que elige quien edita; `ungroup` deja las hijas del grupo en su lugar. `replace` recompone
 * el documento. `parent` también puede ser un componente maestro: así se editan sus capas.
 *
 * Las láminas se crean (con sus capas y su muestra, al duplicar), borran, reordenan y cambian con `slide-*`;
 * `fields` reemplaza la lista de campos y `sample`, la muestra de una lámina. Los maestros se crean, cambian y
 * borran con `component-*`, y `override` deja (o con null quita) el ajuste local de una instancia sobre una
 * capa de su maestro.
 */
export type Operation =
  | { op: 'update'; layer: string; changes: LayerChanges }
  | { op: 'create'; parent: string; index?: number; layer: Layer }
  | { op: 'delete'; layer: string }
  | { op: 'move'; layer: string; parent: string; index: number }
  | { op: 'group'; layers: string[]; id: string; name: string }
  | { op: 'ungroup'; layer: string }
  | { op: 'replace'; document: TemplateDocument }
  | { op: 'slide-create'; slide: SlideDesign; index?: number; sample?: Record<string, string> }
  | { op: 'slide-delete'; slide: string }
  | { op: 'slide-move'; slide: string; index: number }
  | { op: 'slide-update'; slide: string; changes: SlideChanges }
  | { op: 'fields'; fields: FieldDef[] }
  | { op: 'sample'; slide: string; values: Record<string, string> }
  | { op: 'component-create'; component: ComponentMaster }
  | { op: 'component-update'; component: string; changes: ComponentChanges }
  | { op: 'component-delete'; component: string }
  | { op: 'override'; layer: string; target: string; changes: Override | null };

const STARTER_SIZE = { width: 1080, height: 1350 };

function textLayer(id: string, name: string, field: string, geometry: Omit<Geometry, 'rotation'>, size: number, weight = 700): TextLayer {
  return {
    id,
    type: 'text',
    name,
    geometry: { ...geometry, rotation: 0 },
    content: { field },
    style: { color: { brand: 'texto' }, font: { brand: 'fuente' }, size, weight, align: 'left' },
  };
}

/** El diseño con que empieza una lámina de cada tipo; un tipo propio empieza como el desarrollo. */
const STARTER_LAYERS: Record<(typeof SLIDE_KINDS)[number], (id: (base: string) => string) => Layer[]> = {
  portada: (id) => [
    textLayer(id('antetitulo'), 'Antetítulo', 'kicker', { x: 96, y: 360, width: 888, height: 80 }, 36),
    textLayer(id('titulo'), 'Título', 'title', { x: 96, y: 480, width: 888, height: 390 }, 88),
  ],
  desarrollo: (id) => [
    textLayer(id('titulo'), 'Título', 'title', { x: 96, y: 160, width: 888, height: 300 }, 64),
    textLayer(id('apoyo'), 'Texto de apoyo', 'body', { x: 96, y: 520, width: 888, height: 600 }, 40, 400),
  ],
  comparacion: (id) => [
    textLayer(id('titulo'), 'Título', 'title', { x: 96, y: 140, width: 888, height: 240 }, 60),
    textLayer(id('apoyo'), 'Texto de apoyo', 'body', { x: 96, y: 440, width: 888, height: 700 }, 40, 400),
  ],
  estadisticas: (id) => [
    textLayer(id('titulo'), 'Título', 'title', { x: 96, y: 260, width: 888, height: 420 }, 120, 800),
    textLayer(id('fuente'), 'Fuente', 'source', { x: 96, y: 1140, width: 888, height: 80 }, 28, 400),
  ],
  cierre: (id) => [
    textLayer(id('titulo'), 'Título', 'title', { x: 96, y: 420, width: 888, height: 360 }, 80),
    textLayer(id('nota'), 'Nota', 'note', { x: 96, y: 860, width: 888, height: 160 }, 36, 400),
  ],
};

const isBuiltinKind = (kind: string): kind is (typeof SLIDE_KINDS)[number] => (SLIDE_KINDS as readonly string[]).includes(kind);

/** El nombre de un tipo de lámina para mostrar: el suyo, el del tipo que trae el editor o el id. */
export const slideLabel = (slide: Pick<SlideDesign, 'kind' | 'name'>): string =>
  slide.name ?? (slide.kind ? (isBuiltinKind(slide.kind) ? SLIDE_KIND_LABEL[slide.kind] : slide.kind) : 'Lámina');

/** Una lámina nueva de tipo `kind` (uno de los que trae el editor o uno propio, con `name`), con ids libres en el documento. */
export function starterSlide(document: TemplateDocument, kind: string, name?: string): SlideDesign {
  const taken = idsOf(document);
  const id = (base: string) => freshId(taken, base);
  return {
    id: id('lamina'),
    kind,
    ...(name !== undefined && { name }),
    background: { brand: 'fondo' },
    layers: STARTER_LAYERS[isBuiltinKind(kind) ? kind : 'desarrollo'](id),
  };
}

/**
 * La plantilla con la que nace una plantilla visual: un post con el título del productor sobre el fondo de
 * marca o un carrusel con portada, desarrollo y cierre.
 */
export function starterDocument(format: TemplateFormat = 'post'): TemplateDocument {
  if (format === 'carrusel') {
    const document: TemplateDocument = {
      schema: TEMPLATE_SCHEMA,
      formats: [{ format, ...STARTER_SIZE, variants: [{ id: 'base', slides: [] }] }],
    };
    for (const kind of ['portada', 'desarrollo', 'cierre']) slidesOf(document).push(starterSlide(document, kind));
    return document;
  }
  return {
    schema: TEMPLATE_SCHEMA,
    formats: [
      {
        format: 'post',
        ...STARTER_SIZE,
        variants: [
          {
            id: 'base',
            slides: [
              {
                id: 'lamina-1',
                background: { brand: 'fondo' },
                layers: [textLayer('titulo', 'Título', 'title', { x: 96, y: 480, width: 888, height: 390 }, 88)],
              },
            ],
          },
        ],
      },
    ],
  };
}

/** Las láminas del documento, en orden: las de la variante base de su formato. */
export function slidesOf(document: TemplateDocument): SlideDesign[] {
  return document.formats[0].variants[0].slides;
}

/** La primera lámina: la única de un post. */
export function mainSlide(document: TemplateDocument): SlideDesign {
  return slidesOf(document)[0];
}

/** Los campos dinámicos del documento: los suyos o, si no declara ninguno, los de siempre del productor. */
export function fieldsOf(document: TemplateDocument): readonly FieldDef[] {
  return document.fields ?? DEFAULT_FIELDS;
}

/** Lo que el editor muestra en el lienzo: una lámina o el marco de un componente maestro, con su tamaño y sus capas. */
export type Page = { id: string; kind: 'slide' | 'component'; width: number; height: number; background: Value<string> | null; layers: Layer[] };

/** La lámina o el maestro `id` como página del lienzo; null si no existe. */
export function pageOf(document: TemplateDocument, id: string): Page | null {
  const slide = slidesOf(document).find((candidate) => candidate.id === id);
  if (slide) {
    const { width, height } = document.formats[0];
    return { id, kind: 'slide', width, height, background: slide.background, layers: slide.layers };
  }
  const master = document.components?.find((candidate) => candidate.id === id);
  return master ? { id, kind: 'component', width: master.width, height: master.height, background: null, layers: master.layers } : null;
}

/** Las hijas de una capa, vacío si no contiene capas. */
export function childrenOf(layer: Layer): Layer[] {
  return layer.type === 'group' || layer.type === 'container' ? layer.children : [];
}

/**
 * Dónde está una capa: su padre (lámina, maestro o capa), sus hermanas con su posición y la cadena de capas que
 * la contienen, de afuera hacia adentro.
 */
export type LayerPlace = {
  layer: Layer;
  parent: SlideDesign | ComponentMaster | ParentLayer;
  siblings: Layer[];
  index: number;
  ancestors: ParentLayer[];
};

/** Las láminas y los maestros: lo que contiene capas en el primer nivel. */
function roots(document: TemplateDocument): (SlideDesign | ComponentMaster)[] {
  return [...slidesOf(document), ...(document.components ?? [])];
}

/** La capa `id` del documento y su lugar, o null si no existe. */
export function findLayer(document: TemplateDocument, id: string): LayerPlace | null {
  const search = (parent: LayerPlace['parent'], siblings: Layer[], ancestors: ParentLayer[]): LayerPlace | null => {
    for (const [index, layer] of siblings.entries()) {
      if (layer.id === id) return { layer, parent, siblings, index, ancestors };
      if (layer.type === 'group' || layer.type === 'container') {
        const found = search(layer, layer.children, [...ancestors, layer]);
        if (found) return found;
      }
    }
    return null;
  };
  for (const root of roots(document)) {
    const found = search(root, root.layers, []);
    if (found) return found;
  }
  return null;
}

/** Las capas de `layers` y sus descendientes, de afuera hacia adentro. */
function allLayers(layers: Layer[]): Layer[] {
  return layers.flatMap((layer) => [layer, ...allLayers(childrenOf(layer))]);
}

function eachLayer(layers: Layer[], visit: (layer: Layer) => void): void {
  for (const layer of layers) {
    visit(layer);
    eachLayer(childrenOf(layer), visit);
  }
}

/** Los ids de láminas, maestros y capas del documento: comparten un mismo espacio. */
function idsOf(document: TemplateDocument): Set<string> {
  const ids = new Set<string>();
  for (const root of roots(document)) {
    ids.add(root.id);
    eachLayer(root.layers, (layer) => ids.add(layer.id));
  }
  return ids;
}

/** Un id que no está en `taken`, derivado de `base`, y lo reserva. */
export function freshId(taken: Set<string>, base: string): string {
  const stem = base.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-\d+$/, '').slice(0, 30) || 'capa';
  let id = stem;
  for (let next = 2; taken.has(id); next++) id = `${stem}-${next}`;
  taken.add(id);
  return id;
}

/** Un id que todavía no usa ninguna lámina, maestro ni capa del documento, derivado de `base` (`texto`, `texto-2`…). */
export function freshLayerId(document: TemplateDocument, base: string): string {
  return freshId(idsOf(document), base);
}

/** Un id de campo libre derivado de su nombre: minúsculas, números y guion bajo, como el marcador `{{id}}`. */
export function freshFieldId(document: TemplateDocument, name: string): string {
  const taken = new Set([...fieldsOf(document).map((field) => field.id), ...RESERVED_FIELDS]);
  const stem =
    name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 30) || 'campo';
  let id = stem;
  for (let next = 2; taken.has(id); next++) id = `${stem}_${next}`;
  return id;
}

function copyWith(taken: Set<string>, layer: Layer): Layer {
  const clone = { ...structuredClone(layer), id: freshId(taken, layer.id) } as Layer;
  if (clone.type === 'group' || clone.type === 'container') clone.children = childrenOf(layer).map((child) => copyWith(taken, child));
  return clone;
}

/** Una copia de `layer` y sus hijas con ids nuevos en el documento: lo que crea «Duplicar». */
export function copyLayer(document: TemplateDocument, layer: Layer): Layer {
  return copyWith(idsOf(document), layer);
}

/** Una copia de la lámina `slide` con ids nuevos y los mismos campos: lo que crea «Duplicar lámina». */
export function copySlide(document: TemplateDocument, slide: SlideDesign): SlideDesign {
  const taken = idsOf(document);
  return { ...structuredClone(slide), id: freshId(taken, slide.id), layers: slide.layers.map((layer) => copyWith(taken, layer)) };
}


// ---- Lectura de lo que llega de fuera ----

function invalidDocument(reason: string): never {
  throw new InputError(`Documento inválido: ${reason}`);
}

function recordIn(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalidDocument(`${where} debe ser un objeto.`);
  return value as Record<string, unknown>;
}

function listIn(value: unknown, where: string, count?: { min: number; max: number }): unknown[] {
  if (!Array.isArray(value)) invalidDocument(`${where} debe ser una lista.`);
  if (count && (value.length < count.min || value.length > count.max)) {
    invalidDocument(count.min === count.max ? `${where} debe tener ${count.min}.` : `${where} debe tener entre ${count.min} y ${count.max}.`);
  }
  return value;
}

function numberIn(value: unknown, where: string, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    invalidDocument(`${where} debe ser un número${integer ? ' entero' : ''} entre ${min} y ${max}.`);
  }
  return value;
}

function textIn(value: unknown, where: string, max: number, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) {
    invalidDocument(`${where} debe ser un texto${empty ? '' : ' no vacío'} de hasta ${max} caracteres.`);
  }
  return value;
}

function oneOf<T extends string>(value: unknown, where: string, options: readonly T[]): T {
  if (!options.includes(value as T)) invalidDocument(`${where} debe ser ${options.join(', ')}.`);
  return value as T;
}

export const TOKEN_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Una familia tipográfica sin nada que pueda cerrar la regla CSS: letras, números, espacios, comas, comillas simples y guiones. */
export const FONT_FAMILY = /^[\p{L}\p{N} ,'-]{1,120}$/u;
/** Una versión de un recurso del perfil: solo hexadecimales, guiones y dígitos, nada que cierre un atributo HTML. */
export const RESOURCE_REF = /^recurso:[\da-f][\da-f-]{0,63}-v\d{1,9}$/;
/** El id de un campo: es su marcador `{{id}}`, así que solo lleva lo que lee ese marcador. */
export const FIELD_ID = /^[a-z][a-z0-9_]{0,39}$/;
/**
 * Los marcadores que llena la producción por su cuenta (`buildSlideHtml`, `buildCompositionHtml`): un campo propio
 * no puede llamarse así. Los de `SLIDE_FIELDS` sí, porque son esos mismos campos.
 */
const RESERVED_FIELDS = [
  'tokens', 'index', 'total', 'position', 'design', 'service', 'seconds', 'lang', 'align', 'image_position', 'image',
  'composition', 'fonts', 'data', 'duration', 'footage', 'media_start',
];
/** Cuántos campos, láminas, maestros y caracteres de muestra admite un documento. */
const DOCUMENT_LIMITS = { fields: 40, slides: 20, components: 50, sample: 5000 };

function uniqueId(value: unknown, where: string, seen: Set<string>): string {
  if (typeof value !== 'string' || !TOKEN_ID.test(value)) invalidDocument(`${where}: el id debe ser minúsculas, números y guiones.`);
  if (seen.has(value)) invalidDocument(`${where}: el id «${value}» está repetido.`);
  seen.add(value);
  return value;
}

/** Un valor local que pasa `local` o una referencia a la marca del perfil. */
function brandOr<T>(value: unknown, where: string, local: (value: unknown) => T): Value<T> {
  if (typeof value === 'object' && value !== null && 'brand' in value) {
    const brand = (value as BrandRef).brand;
    if (typeof brand !== 'string' || !TOKEN_ID.test(brand)) invalidDocument(`${where}: la referencia de marca debe nombrar una variable de tokens.css.`);
    const own = (value as { local?: unknown }).local;
    return own === undefined ? { brand } : { brand, local: local(own) };
  }
  return local(value);
}

function colorIn(value: unknown, where: string): Value<string> {
  return brandOr(value, where, (local) => {
    if (typeof local !== 'string' || !HEX_COLOR.test(local)) invalidDocument(`${where} debe ser un color #rrggbb o de la marca.`);
    return local;
  });
}

function fontIn(value: unknown, where: string): Value<string> {
  return brandOr(value, where, (local) => {
    if (typeof local !== 'string' || !FONT_FAMILY.test(local)) invalidDocument(`${where} debe ser una familia tipográfica o de la marca.`);
    return local;
  });
}

export const MAX_COORDINATE = 20000;
export const FORMAT_SIZE = { min: 100, max: 4000 };
/** Cuántas capas admite un documento y cuántos grupos o contenedores caben uno dentro de otro. */
const LAYER_LIMITS = { count: 500, depth: 8 };
/** Cuánto admite un SVG: nodos, anidamiento y largo de un atributo o texto (un trazo largo cabe). */
const SVG_LIMITS = { nodes: 5000, depth: 16, value: 100_000 };
export const SVG_TEXT_TAGS: readonly SvgTag[] = ['text', 'tspan', 'title', 'desc'];
/** Los colores de un SVG: hexadecimales, nombres, rgb/hsl o una referencia a un degradado del mismo SVG. */
const SVG_PAINT = /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([\d., %+-]+\)|url\(#[\w-]+\))$/i;
const SVG_PAINT_ATTRIBUTES = ['fill', 'stroke', 'clip-path', 'stop-color'];

function geometryIn(value: unknown, where: string): Geometry {
  const box = recordIn(value, where);
  return {
    x: numberIn(box.x, `${where}: x`, -MAX_COORDINATE, MAX_COORDINATE),
    y: numberIn(box.y, `${where}: y`, -MAX_COORDINATE, MAX_COORDINATE),
    width: numberIn(box.width, `${where}: el ancho`, 1, MAX_COORDINATE),
    height: numberIn(box.height, `${where}: el alto`, 1, MAX_COORDINATE),
    rotation: numberIn(box.rotation, `${where}: la rotación`, -360, 360),
  };
}

/** Lo que lleva la lectura de un documento: ids tomados, capas contadas, los campos y las instancias por revisar al final. */
type Seen = { ids: Set<string>; layers: number; fields: Map<string, FieldDef>; instances: InstanceLayer[] };

function fieldIn(id: string, where: string, seen: Seen, kinds: readonly FieldKind[]): string {
  const field = seen.fields.get(id) ?? invalidDocument(`${where}: el campo «${id}» no existe.`);
  if (!kinds.includes(field.kind)) {
    invalidDocument(`${where}: el campo «${field.name}» es de ${field.kind === 'imagen' ? 'imagen: muéstralo en una capa de imagen' : 'texto: muéstralo en una capa de texto'}.`);
  }
  return id;
}

function textContentIn(value: unknown, where: string, seen: Seen): TextContent {
  const source = recordIn(value, where);
  if ('field' in source) return { field: fieldIn(String(source.field), where, seen, ['texto', 'cta']) };
  return { text: textIn(source.text, `${where}: el texto`, 2000) };
}

function textStyleIn(value: unknown, where: string): TextStyle {
  const source = recordIn(value, where);
  if (!TEXT_ALIGNS.includes(source.align as TextStyle['align'])) invalidDocument(`${where}: la alineación debe ser ${TEXT_ALIGNS.join(', ')}.`);
  const weight = numberIn(source.weight, `${where}: el peso`, 100, 900, true);
  if (weight % 100) invalidDocument(`${where}: el peso debe ser múltiplo de 100.`);
  return {
    color: colorIn(source.color, `${where}: el color`),
    font: fontIn(source.font, `${where}: la fuente`),
    size: numberIn(source.size, `${where}: el tamaño`, 1, 1000),
    weight,
    align: source.align as TextStyle['align'],
  };
}

/** El SVG si solo trae etiquetas y atributos permitidos, con colores simples; si no, el motivo. */
function svgIn(value: unknown, where: string): SvgNode {
  let nodes = 0;
  const node = (entry: unknown, depth: number): SvgNode => {
    const source = recordIn(entry, `${where}: un nodo`);
    if (++nodes > SVG_LIMITS.nodes) invalidDocument(`${where}: admite hasta ${SVG_LIMITS.nodes} nodos.`);
    if (depth > SVG_LIMITS.depth) invalidDocument(`${where}: admite hasta ${SVG_LIMITS.depth} niveles.`);
    if (!SVG_TAGS.includes(source.tag as SvgTag)) invalidDocument(`${where}: la etiqueta «${String(source.tag)}» no es de un SVG estático.`);
    const tag = source.tag as SvgTag;
    const attributes: Record<string, string> = {};
    for (const [name, text] of Object.entries(recordIn(source.attributes, `${where}: los atributos de ${tag}`))) {
      if (!(SVG_ATTRIBUTES as readonly string[]).includes(name)) invalidDocument(`${where}: el atributo «${name}» no es de un SVG estático.`);
      attributes[name] = textIn(text, `${where}: el atributo ${name}`, SVG_LIMITS.value, true);
      if (SVG_PAINT_ATTRIBUTES.includes(name) && !SVG_PAINT.test(attributes[name].trim())) {
        invalidDocument(`${where}: ${name} debe ser un color o un degradado del mismo SVG.`);
      }
    }
    if (source.children === undefined) return { tag, attributes };
    const children = listIn(source.children, `${where}: los hijos de ${tag}`).map((child) => {
      if (typeof child !== 'string') return node(child, depth + 1);
      if (!SVG_TEXT_TAGS.includes(tag)) invalidDocument(`${where}: ${tag} no lleva texto.`);
      return textIn(child, `${where}: el texto de ${tag}`, SVG_LIMITS.value, true);
    });
    return children.length ? { tag, attributes, children } : { tag, attributes };
  };
  const root = node(value, 0);
  if (root.tag !== 'svg') invalidDocument(`${where}: la raíz debe ser svg.`);
  return root;
}

/** Cuánto admite un bloque HTML: nodos, anidamiento y largo de su CSS, de un atributo o de un texto. */
const BLOCK_LIMITS = { nodes: 5000, depth: 32, value: 100_000 };
/** Etiquetas sin contenido. */
const VOID_TAGS: readonly BlockTag[] = ['br', 'hr', 'img'];
/** Una imagen en línea o un recurso del perfil: lo único que un bloque puede mostrar sin pedirlo a la red. */
const LOCAL_IMAGE = /^(?:data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml);base64,[\w+/=]+|recurso:[\da-f][\da-f-]{0,63}-v\d{1,9})$/i;
/** Lo que en CSS carga algo de afuera o ejecuta código, además de `url(` hacia otro lado. */
const CSS_LOADERS = /@import|@namespace|image-set|\bimage\(|cross-fade|element\(|\bsrc\(|expression\(|behavior|-moz-binding|javascript:/;
const CSS_URL = /url\(\s*(['"]?)([^'")\s]*)/g;

/**
 * CSS de un bloque o de un atributo `style`: sin `<` (no puede cerrar su etiqueta), sin barras invertidas (no
 * puede disfrazar una función), sin campos de la lámina y sin cargar nada de la red; `url()` solo lleva una
 * imagen o fuente en línea o un recurso del perfil.
 */
function cssIn(value: unknown, where: string): string {
  const css = textIn(value, where, BLOCK_LIMITS.value, true);
  if (/[<\\]/.test(css)) invalidDocument(`${where} no admite «<» ni barras invertidas.`);
  if (/\{\{|\}\}/.test(css)) invalidDocument(`${where} no lleva campos de la lámina.`);
  const plain = css.toLowerCase().replace(/\/\*[\s\S]*?\*\//g, '');
  const loader = CSS_LOADERS.exec(plain);
  if (loader) invalidDocument(`${where}: «${loader[0]}» no se admite; un bloque no carga nada de la red.`);
  for (const [, , target] of plain.matchAll(CSS_URL)) {
    if (!/^data:(?:image|font)\//.test(target) && !LOCAL_IMAGE.test(target)) {
      invalidDocument(`${where}: url() solo admite una imagen o fuente en línea (data:) o un recurso del perfil.`);
    }
  }
  return css;
}

/** El marcado de un bloque si solo trae etiquetas y atributos permitidos y no carga nada de la red; si no, el motivo. */
function blockIn(value: unknown, where: string): BlockContent[] {
  let nodes = 0;
  const node = (entry: unknown, depth: number): BlockContent => {
    if (++nodes > BLOCK_LIMITS.nodes) invalidDocument(`${where}: admite hasta ${BLOCK_LIMITS.nodes} nodos.`);
    if (depth > BLOCK_LIMITS.depth) invalidDocument(`${where}: admite hasta ${BLOCK_LIMITS.depth} niveles.`);
    if (typeof entry === 'string') return textIn(entry, `${where}: un texto`, BLOCK_LIMITS.value, true);
    const source = recordIn(entry, `${where}: un nodo`);
    if (source.tag === 'svg') return svgIn(source, `${where}: un SVG`);
    if (!BLOCK_TAGS.includes(source.tag as BlockTag)) invalidDocument(`${where}: la etiqueta «${String(source.tag)}» no se admite en un bloque HTML.`);
    const tag = source.tag as BlockTag;
    const attributes: Record<string, string> = {};
    for (const [name, text] of Object.entries(recordIn(source.attributes, `${where}: los atributos de ${tag}`))) {
      if (!(BLOCK_ATTRIBUTES as readonly string[]).includes(name)) invalidDocument(`${where}: el atributo «${name}» no se admite en un bloque HTML.`);
      attributes[name] = name === 'style' ? cssIn(text, `${where}: el estilo de ${tag}`) : textIn(text, `${where}: el atributo ${name}`, BLOCK_LIMITS.value, true);
      if (name === 'src' && !LOCAL_IMAGE.test(attributes.src)) {
        invalidDocument(`${where}: src solo admite una imagen en línea (data:image) o un recurso del perfil.`);
      }
    }
    if (source.children === undefined) return { tag, attributes };
    const children = listIn(source.children, `${where}: los hijos de ${tag}`).map((child) => node(child, depth + 1));
    if (children.length && VOID_TAGS.includes(tag)) invalidDocument(`${where}: ${tag} no lleva contenido.`);
    return children.length ? { tag, attributes, children } : { tag, attributes };
  };
  return listIn(value, `${where}: el marcado`).map((entry) => node(entry, 0));
}

/** Si `css` sirve como CSS de un bloque: no carga nada de la red ni puede cerrar su etiqueta. */
export function isSafeCss(css: string): boolean {
  try {
    cssIn(css, 'El CSS');
    return true;
  } catch {
    return false;
  }
}

/** Una marca del editor: presente solo cuando vale true. */
function flagIn(value: unknown, where: string): true | undefined {
  if (value === undefined || value === false) return undefined;
  if (value !== true) invalidDocument(`${where} debe ser true o false.`);
  return true;
}

function resourceIn(value: unknown, where: string): string {
  if (typeof value !== 'string' || !RESOURCE_REF.test(value)) invalidDocument(`${where}: el recurso debe ser recurso:<id>-v<n>.`);
  return value;
}

function layerIn(value: unknown, where: string, seen: Seen, depth: number): Layer {
  const source = recordIn(value, where);
  const id = uniqueId(source.id, where, seen.ids);
  const at = `la capa ${id}`;
  if (++seen.layers > LAYER_LIMITS.count) invalidDocument(`el documento admite hasta ${LAYER_LIMITS.count} capas.`);
  const type = oneOf(source.type, `${at}: el tipo`, LAYER_TYPES);
  const locked = flagIn(source.locked, `${at}: bloqueada`);
  const hidden = flagIn(source.hidden, `${at}: oculta`);
  const base = {
    id,
    type,
    name: textIn(source.name, `${at}: el nombre`, 80),
    geometry: geometryIn(source.geometry, `${at}`),
    ...(locked && { locked }),
    ...(hidden && { hidden }),
  };
  const children = (min: number) => {
    if (depth >= LAYER_LIMITS.depth) invalidDocument(`${at}: admite hasta ${LAYER_LIMITS.depth} niveles de capas anidadas.`);
    return listIn(source.children, `Las capas de ${at}`, { min, max: LAYER_LIMITS.count }).map((entry) => layerIn(entry, 'Una capa', seen, depth + 1));
  };
  const radius = () => numberIn(source.radius, `${at}: el radio`, 0, MAX_COORDINATE);
  switch (type) {
    case 'text':
      return { ...base, type, content: textContentIn(source.content, `${at}: el contenido`, seen), style: textStyleIn(source.style, `${at}: el estilo`) };
    case 'image': {
      const resource = source.resource === undefined ? undefined : resourceIn(source.resource, at);
      const field = source.field === undefined ? undefined : fieldIn(String(source.field), at, seen, ['imagen']);
      if (resource && field) invalidDocument(`${at}: muestra un recurso o un campo de imagen, no los dos.`);
      return { ...base, type, ...(resource !== undefined && { resource }), ...(field !== undefined && { field }), fit: oneOf(source.fit, `${at}: el ajuste`, IMAGE_FITS) };
    }
    case 'shape':
      return { ...base, type, shape: oneOf(source.shape, `${at}: la forma`, SHAPES), fill: colorIn(source.fill, `${at}: el relleno`), radius: radius() };
    case 'svg':
      return { ...base, type, svg: svgIn(source.svg, `${at}: el SVG`) };
    case 'html':
      return { ...base, type, html: blockIn(source.html, `${at}: el bloque`), css: cssIn(source.css, `${at}: el CSS del bloque`) };
    case 'group':
      return { ...base, type, children: children(1) };
    case 'container':
      return {
        ...base,
        type,
        fill: source.fill === null ? null : colorIn(source.fill, `${at}: el relleno`),
        radius: radius(),
        children: children(0),
      };
    case 'instance': {
      if (typeof source.component !== 'string' || !TOKEN_ID.test(source.component)) invalidDocument(`${at}: la instancia debe nombrar un componente.`);
      const layer: InstanceLayer = { ...base, type, component: source.component };
      // Los ajustes se leen al final, cuando ya se conocen todos los maestros.
      if (source.overrides !== undefined) layer.overrides = recordIn(source.overrides, `${at}: los ajustes`) as Record<string, Override>;
      seen.instances.push(layer);
      return layer;
    }
  }
}

/** Lo que una instancia puede ajustar en cada tipo de capa de su maestro, además de ocultarla. */
const OVERRIDES: Record<LayerType, (keyof Override)[]> = {
  text: ['content', 'style'],
  image: ['resource'],
  shape: ['fill'],
  container: ['fill'],
  svg: [],
  group: [],
  instance: [],
  html: [],
};

/** Los ajustes de una instancia sobre las capas de `master` que existen; los de capas que ya no están se descartan. */
function overridesIn(instance: InstanceLayer, master: ComponentMaster, seen: Seen): Record<string, Override> {
  const at = `la capa ${instance.id}`;
  const result: Record<string, Override> = {};
  for (const [target, entry] of Object.entries(instance.overrides ?? {})) {
    const found = allLayers(master.layers).find((layer) => layer.id === target);
    if (!found) continue;
    const source = recordIn(entry, `${at}: el ajuste de ${target}`);
    const allowed = ['hidden', ...OVERRIDES[found.type]];
    for (const key of Object.keys(source)) if (!allowed.includes(key)) invalidDocument(`${at}: no se puede ajustar ${key} en la capa ${target}.`);
    const where = `${at}: el ajuste de ${target}`;
    const override: Override = {};
    if ('content' in source) override.content = textContentIn(source.content, where, seen);
    if ('style' in source && found.type === 'text') {
      const partial = recordIn(source.style, `${where}: el estilo`);
      const merged = textStyleIn({ ...found.style, ...partial }, `${where}: el estilo`);
      override.style = Object.fromEntries(Object.keys(partial).filter((key) => key in merged).map((key) => [key, merged[key as keyof TextStyle]]));
    }
    if ('fill' in source) {
      override.fill = source.fill === null && found.type === 'container' ? null : colorIn(source.fill, `${where}: el relleno`);
    }
    if ('resource' in source) override.resource = resourceIn(source.resource, where);
    if ('hidden' in source) {
      if (typeof source.hidden !== 'boolean') invalidDocument(`${where}: oculta debe ser true o false.`);
      override.hidden = source.hidden;
    }
    if (Object.keys(override).length) result[target] = override;
  }
  return result;
}

/** Los componentes que `layers` usa en instancias, a cualquier profundidad. */
function usedComponents(layers: Layer[]): string[] {
  const used: string[] = [];
  eachLayer(layers, (layer) => layer.type === 'instance' && used.push(layer.component));
  return used;
}

/** Rechaza un componente que se contiene a sí mismo, directamente o a través de otros, con el camino del ciclo. */
function checkCycles(components: ComponentMaster[]): void {
  const byId = new Map(components.map((component) => [component.id, component]));
  const done = new Set<string>();
  const visit = (id: string, path: string[]): void => {
    if (path.includes(id)) {
      const cycle = [...path.slice(path.indexOf(id)), id].map((each) => byId.get(each)?.name ?? each);
      invalidDocument(`el componente «${cycle[0]}» no puede contenerse a sí mismo: ${cycle.join(' → ')}.`);
    }
    if (done.has(id)) return;
    for (const next of usedComponents(byId.get(id)?.layers ?? [])) visit(next, [...path, id]);
    done.add(id);
  };
  for (const component of components) visit(component.id, []);
}

function fieldsIn(value: unknown): FieldDef[] {
  const ids = new Set<string>();
  return listIn(value, 'Los campos', { min: 0, max: DOCUMENT_LIMITS.fields }).map((entry): FieldDef => {
    const source = recordIn(entry, 'Un campo');
    const id = source.id;
    if (typeof id !== 'string' || !FIELD_ID.test(id)) invalidDocument('Un campo: el id debe empezar con una letra y llevar minúsculas, números y guion bajo.');
    if (ids.has(id)) invalidDocument(`el campo «${id}» está repetido.`);
    if (RESERVED_FIELDS.includes(id)) invalidDocument(`el campo «${id}» usa un nombre reservado de la producción.`);
    ids.add(id);
    const kind = oneOf(source.kind, `el campo ${id}: el tipo`, FIELD_KINDS);
    if ((SLIDE_FIELDS as readonly string[]).includes(id) && kind !== 'texto') invalidDocument(`el campo ${id} es de texto: lo escribe el productor.`);
    if (typeof source.required !== 'boolean') invalidDocument(`el campo ${id}: obligatorio debe ser true o false.`);
    return { id, name: textIn(source.name, `el campo ${id}: el nombre`, 60), kind, required: source.required };
  });
}

/** La muestra de las láminas y campos que existen; la de los borrados se descarta. */
function samplesIn(value: unknown, slides: SlideDesign[], fields: Map<string, FieldDef>): Samples {
  const result: Samples = {};
  for (const [slide, entry] of Object.entries(recordIn(value, 'La muestra'))) {
    if (!slides.some((candidate) => candidate.id === slide)) continue;
    const values: Record<string, string> = {};
    for (const [field, text] of Object.entries(recordIn(entry, `La muestra de ${slide}`))) {
      if (fields.has(field)) values[field] = textIn(text, `la muestra de ${slide}: ${field}`, DOCUMENT_LIMITS.sample, true);
    }
    if (Object.keys(values).length) result[slide] = values;
  }
  return result;
}

/**
 * El documento de `value` si es válido, con solo lo que el esquema conoce; si no, `InputError` con el primer
 * motivo. El esquema 1 tiene un formato (post, de una lámina, o carrusel, de varias) con una variante base;
 * las capas de grupos y contenedores se anidan hasta `LAYER_LIMITS.depth` niveles. Un componente no puede
 * contenerse a sí mismo. La muestra y los ajustes de instancias sobre láminas, campos o capas que ya no existen
 * se descartan.
 */
export function parseDocument(value: unknown): TemplateDocument {
  const source = recordIn(value, 'El documento');
  if (source.schema !== TEMPLATE_SCHEMA) invalidDocument(`la versión de esquema debe ser ${TEMPLATE_SCHEMA}.`);
  const fields = source.fields === undefined ? undefined : fieldsIn(source.fields);
  const seen: Seen = {
    ids: new Set<string>(),
    layers: 0,
    fields: new Map((fields ?? DEFAULT_FIELDS).map((field) => [field.id, field])),
    instances: [],
  };
  const layersIn = (value: unknown, where: string) =>
    listIn(value, where, { min: 0, max: LAYER_LIMITS.count }).map((entry) => layerIn(entry, 'Una capa', seen, 0));
  const components =
    source.components === undefined
      ? undefined
      : listIn(source.components, 'Los componentes', { min: 0, max: DOCUMENT_LIMITS.components }).map((entry): ComponentMaster => {
          const component = recordIn(entry, 'Un componente');
          const id = uniqueId(component.id, 'Un componente', seen.ids);
          return {
            id,
            name: textIn(component.name, `el componente ${id}: el nombre`, 80),
            width: numberIn(component.width, `el componente ${id}: el ancho`, 1, MAX_COORDINATE),
            height: numberIn(component.height, `el componente ${id}: el alto`, 1, MAX_COORDINATE),
            layers: layersIn(component.layers, `Las capas del componente ${id}`),
          };
        });
  const formats = listIn(source.formats, 'formats', { min: 1, max: 1 }).map((entry): FormatDesign => {
    const format = recordIn(entry, 'El formato');
    const kind = oneOf(format.format, 'el formato', TEMPLATE_FORMATS);
    const variants = listIn(format.variants, 'Las variantes', { min: 1, max: 1 }).map((entry): Variant => {
      const variant = recordIn(entry, 'La variante');
      if (variant.id !== 'base') invalidDocument('la única variante es base.');
      const count = kind === 'post' ? { min: 1, max: 1 } : { min: 1, max: DOCUMENT_LIMITS.slides };
      const slides = listIn(variant.slides, `Las láminas del ${kind}`, count).map((entry): SlideDesign => {
        const slide = recordIn(entry, 'La lámina');
        const id = uniqueId(slide.id, 'La lámina', seen.ids);
        if (slide.kind !== undefined && (typeof slide.kind !== 'string' || !TOKEN_ID.test(slide.kind))) {
          invalidDocument(`la lámina ${id}: el tipo debe ser minúsculas, números y guiones.`);
        }
        return {
          id,
          ...(slide.kind !== undefined && { kind: slide.kind as string }),
          ...(slide.name !== undefined && { name: textIn(slide.name, `la lámina ${id}: el nombre`, 60) }),
          background: colorIn(slide.background, `la lámina ${id}: el fondo`),
          layers: layersIn(slide.layers, `Las capas de la lámina ${id}`),
        };
      });
      return { id: 'base', slides };
    });
    return {
      format: kind,
      width: numberIn(format.width, 'el ancho del formato', FORMAT_SIZE.min, FORMAT_SIZE.max, true),
      height: numberIn(format.height, 'el alto del formato', FORMAT_SIZE.min, FORMAT_SIZE.max, true),
      variants,
    };
  });
  const masters = new Map((components ?? []).map((component) => [component.id, component]));
  for (const layer of seen.instances) {
    const master = masters.get(layer.component) ?? invalidDocument(`la capa ${layer.id}: no existe el componente ${layer.component}.`);
    const overrides = overridesIn(layer, master, seen);
    if (Object.keys(overrides).length) layer.overrides = overrides;
    else delete layer.overrides;
  }
  if (components) checkCycles(components);
  const document: TemplateDocument = { schema: TEMPLATE_SCHEMA, formats };
  if (fields) document.fields = fields;
  if (components) document.components = components;
  if (source.samples !== undefined) document.samples = samplesIn(source.samples, formats[0].variants[0].slides, seen.fields);
  return document;
}

// ---- Geometría entre padres ----

function turn(point: Point, degrees: number): Point {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

/** Un punto del espacio de la capa con caja `box`, en el espacio de su padre. */
function outOf(box: Geometry, point: Point): Point {
  const turned = turn({ x: point.x - box.width / 2, y: point.y - box.height / 2 }, box.rotation);
  return { x: box.x + box.width / 2 + turned.x, y: box.y + box.height / 2 + turned.y };
}

/** Un punto del espacio del padre, en el de la capa con caja `box`. */
function into(box: Geometry, point: Point): Point {
  const turned = turn({ x: point.x - box.x - box.width / 2, y: point.y - box.y - box.height / 2 }, -box.rotation);
  return { x: turned.x + box.width / 2, y: turned.y + box.height / 2 };
}

/** Un ángulo en (-180, 180]. */
const angle = (degrees: number) => round(degrees - 360 * Math.ceil((degrees - 180) / 360));

/** Las esquinas de la caja de una capa, en el espacio de su padre. */
function corners(geometry: Geometry): Point[] {
  const { width, height } = geometry;
  return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: 0, y: height }, { x: width, y: height }].map((point) => outOf(geometry, point));
}

/**
 * La geometría de una capa que pasa de los padres `from` a los padres `to` (cajas de afuera hacia adentro,
 * desde el mismo espacio común) sin moverse en la lámina: su centro y su giro se convierten, su tamaño no.
 */
function rehome(geometry: Geometry, from: Geometry[], to: Geometry[]): Geometry {
  let center = { x: geometry.x + geometry.width / 2, y: geometry.y + geometry.height / 2 };
  let rotation = geometry.rotation;
  for (const box of [...from].reverse()) {
    center = outOf(box, center);
    rotation += box.rotation;
  }
  for (const box of to) {
    center = into(box, center);
    rotation -= box.rotation;
  }
  return { ...geometry, x: round(center.x - geometry.width / 2), y: round(center.y - geometry.height / 2), rotation: angle(rotation) };
}

/** Escala las hijas de una capa (y sus descendientes) al cambiar su tamaño en `sx` × `sy`. */
function scaleChildren(layer: Layer, sx: number, sy: number): void {
  for (const child of childrenOf(layer)) {
    const { x, y, width, height } = child.geometry;
    child.geometry = { ...child.geometry, x: round(x * sx), y: round(y * sy), width: round(width * sx), height: round(height * sy) };
    scaleChildren(child, sx, sy);
  }
}

/** Debajo de esta diferencia, en px, la caja de un grupo ya encierra a sus hijas. */
const FIT_TOLERANCE = 0.05;

/**
 * Ajusta la caja de cada grupo a la de sus hijas sin moverlas en la lámina, de adentro hacia afuera, y quita
 * los grupos que quedaron vacíos. Así un grupo siempre gira y se selecciona alrededor de lo que contiene.
 */
function fitGroups(layers: Layer[]): Layer[] {
  return layers.flatMap((layer): Layer[] => {
    if (layer.type === 'container') layer.children = fitGroups(layer.children);
    if (layer.type !== 'group') return [layer];
    layer.children = fitGroups(layer.children);
    if (!layer.children.length) return [];
    const points = layer.children.flatMap((child) => corners(child.geometry));
    const [minX, minY] = [Math.min(...points.map((p) => p.x)), Math.min(...points.map((p) => p.y))];
    const [width, height] = [Math.max(...points.map((p) => p.x)) - minX, Math.max(...points.map((p) => p.y)) - minY];
    const box = layer.geometry;
    if ([minX, minY, width - box.width, height - box.height].every((delta) => Math.abs(delta) < FIT_TOLERANCE)) return [layer];
    // El origen nuevo deja cada hija donde estaba: G' = G + C − C' + R(d + C' − C).
    const shift = turn({ x: minX + width / 2 - box.width / 2, y: minY + height / 2 - box.height / 2 }, box.rotation);
    layer.geometry = {
      ...box,
      x: round(box.x + box.width / 2 - width / 2 + shift.x),
      y: round(box.y + box.height / 2 - height / 2 + shift.y),
      width: round(width),
      height: round(height),
    };
    for (const child of layer.children) child.geometry = { ...child.geometry, x: round(child.geometry.x - minX), y: round(child.geometry.y - minY) };
    return [layer];
  });
}

/**
 * Deja el documento coherente tras una operación: cada grupo encierra a sus hijas y cada instancia tiene el
 * tamaño de su maestro.
 */
function normalize(document: TemplateDocument): void {
  for (const root of roots(document)) root.layers = fitGroups(root.layers);
  const masters = new Map((document.components ?? []).map((component) => [component.id, component]));
  for (const root of roots(document)) {
    for (const layer of allLayers(root.layers)) {
      const master = layer.type === 'instance' ? masters.get(layer.component) : undefined;
      if (master) layer.geometry = { ...layer.geometry, width: master.width, height: master.height };
    }
  }
  for (const root of roots(document)) root.layers = fitGroups(root.layers);
}

// ---- Puerto de edición ----

/** Las propiedades que `update` cambia en cada tipo de capa, además de nombre, geometría y marcas. */
const CHANGES: Record<LayerType, (keyof LayerChanges)[]> = {
  text: ['content', 'style'],
  image: ['resource', 'field', 'fit'],
  shape: ['shape', 'fill', 'radius'],
  svg: ['svg'],
  group: [],
  container: ['fill', 'radius'],
  instance: [],
  html: ['html', 'css'],
};
const COMMON_CHANGES: (keyof LayerChanges)[] = ['name', 'geometry', 'locked', 'hidden'];

function placed(document: TemplateDocument, id: unknown): LayerPlace {
  const place = typeof id === 'string' ? findLayer(document, id) : null;
  return place ?? invalidDocument(`no existe la capa ${String(id)}.`);
}

/** Las capas hijas de la lámina, maestro o capa `id`, con la cadena de capas que las contienen. */
function inside(document: TemplateDocument, id: unknown): { layers: Layer[]; ancestors: ParentLayer[] } {
  const root = roots(document).find((candidate) => candidate.id === id);
  if (root) return { layers: root.layers, ancestors: [] };
  const { layer, ancestors } = placed(document, id);
  if (layer.type !== 'group' && layer.type !== 'container') invalidDocument(`la capa ${layer.id} no contiene capas.`);
  return { layers: layer.children, ancestors: [...ancestors, layer] };
}

function positionIn(value: unknown, length: number): number {
  return value === undefined ? length : numberIn(value, 'la posición', 0, length, true);
}

function update(target: Layer, changes: Record<string, unknown>): void {
  const allowed = [...COMMON_CHANGES, ...CHANGES[target.type]];
  for (const key of Object.keys(changes)) {
    if (!allowed.includes(key as keyof LayerChanges)) invalidDocument(`la capa ${target.id} (${target.type}) no tiene ${key}.`);
  }
  const layer = target as Record<string, unknown>;
  for (const key of ['name', 'content', 'shape', 'fill', 'radius', 'fit', 'svg', 'html', 'css']) if (key in changes) layer[key] = changes[key];
  for (const key of ['resource', 'field']) {
    if (!(key in changes)) continue;
    if (changes[key] === null) delete layer[key];
    else layer[key] = changes[key];
  }
  for (const key of ['locked', 'hidden']) {
    if (!(key in changes)) continue;
    if (typeof changes[key] !== 'boolean') invalidDocument(`la capa ${target.id}: ${key} debe ser true o false.`);
    if (changes[key]) layer[key] = true;
    else delete layer[key];
  }
  if ('style' in changes && target.type === 'text') Object.assign(target.style, recordIn(changes.style, 'El estilo'));
  if ('geometry' in changes) {
    const before = { ...target.geometry };
    Object.assign(target.geometry, recordIn(changes.geometry, 'La geometría'));
    const { width, height } = target.geometry;
    if (target.type === 'group' && (width !== before.width || height !== before.height)) scaleChildren(target, width / before.width, height / before.height);
  }
}

/** Aplica una operación a `document`, ya válido, modificándolo. */
function apply(document: TemplateDocument, operation: Record<string, unknown>): void {
  switch (operation.op) {
    case 'update':
      update(placed(document, operation.layer).layer, recordIn(operation.changes, 'Los cambios'));
      return;
    case 'create': {
      const { layers } = inside(document, operation.parent);
      layers.splice(positionIn(operation.index, layers.length), 0, structuredClone(recordIn(operation.layer, 'La capa nueva')) as Layer);
      return;
    }
    case 'delete': {
      const { siblings, index } = placed(document, operation.layer);
      siblings.splice(index, 1);
      return;
    }
    case 'move': {
      const place = placed(document, operation.layer);
      const target = inside(document, operation.parent);
      if (target.ancestors.includes(place.layer as ParentLayer)) invalidDocument(`la capa ${place.layer.id} no puede quedar dentro de sí misma.`);
      if (target.layers !== place.siblings) {
        const boxes = (ancestors: ParentLayer[]) => ancestors.map((ancestor) => ancestor.geometry);
        place.layer.geometry = rehome(place.layer.geometry, boxes(place.ancestors), boxes(target.ancestors));
      }
      place.siblings.splice(place.index, 1);
      target.layers.splice(numberIn(operation.index, 'la posición', 0, target.layers.length, true), 0, place.layer);
      return;
    }
    case 'group': {
      const ids = listIn(operation.layers, 'Las capas del grupo', { min: 1, max: LAYER_LIMITS.count });
      const places = ids.map((id) => placed(document, id));
      const { siblings } = places[0];
      if (places.some((place) => place.siblings !== siblings)) invalidDocument('solo se agrupan capas con el mismo padre.');
      const chosen = new Set(places.map((place) => place.layer));
      const members = siblings.filter((layer) => chosen.has(layer));
      const points = members.flatMap((layer) => corners(layer.geometry));
      const [x, y] = [round(Math.min(...points.map((p) => p.x))), round(Math.min(...points.map((p) => p.y)))];
      const geometry = { x, y, width: round(Math.max(...points.map((p) => p.x)) - x), height: round(Math.max(...points.map((p) => p.y)) - y), rotation: 0 };
      const top = Math.max(...places.map((place) => place.index));
      const at = siblings.slice(0, top).filter((layer) => !chosen.has(layer)).length;
      const children = members.map((layer) => ({ ...layer, geometry: { ...layer.geometry, x: round(layer.geometry.x - x), y: round(layer.geometry.y - y) } }));
      const remaining = siblings.filter((layer) => !chosen.has(layer));
      siblings.splice(0, siblings.length, ...remaining);
      siblings.splice(at, 0, { id: operation.id as string, type: 'group', name: operation.name as string, geometry, children });
      return;
    }
    case 'ungroup': {
      const { layer, siblings, index } = placed(document, operation.layer);
      if (layer.type !== 'group') invalidDocument(`la capa ${layer.id} no es un grupo.`);
      siblings.splice(index, 1, ...layer.children.map((child) => ({ ...child, geometry: rehome(child.geometry, [layer.geometry], []) })));
      return;
    }
    default:
      applyStructure(document, operation);
  }
}

/** Las capas que muestran cada campo, en láminas, maestros y ajustes de instancias. */
export function fieldUses(document: TemplateDocument): Map<string, string[]> {
  const uses = new Map<string, string[]>();
  const use = (field: string | undefined, layer: string) => field && uses.set(field, [...(uses.get(field) ?? []), layer]);
  for (const root of roots(document)) {
    for (const layer of allLayers(root.layers)) {
      if (layer.type === 'text' && 'field' in layer.content) use(layer.content.field, layer.id);
      if (layer.type === 'image') use(layer.field, layer.id);
      for (const override of Object.values(layer.type === 'instance' ? (layer.overrides ?? {}) : {})) {
        if (override.content && 'field' in override.content) use(override.content.field, layer.id);
      }
    }
  }
  return uses;
}

function slideAt(document: TemplateDocument, id: unknown): { slides: SlideDesign[]; index: number } {
  const slides = slidesOf(document);
  const index = slides.findIndex((slide) => slide.id === id);
  if (index === -1) invalidDocument(`no existe la lámina ${String(id)}.`);
  return { slides, index };
}

function masterOf(document: TemplateDocument, id: unknown): ComponentMaster {
  return document.components?.find((component) => component.id === id) ?? invalidDocument(`no existe el componente ${String(id)}.`);
}

function allowedKeys(changes: Record<string, unknown>, allowed: string[], where: string): void {
  for (const key of Object.keys(changes)) if (!allowed.includes(key)) invalidDocument(`${where} no tiene ${key}.`);
}

/** Las operaciones sobre láminas, campos, muestra y componentes. */
function applyStructure(document: TemplateDocument, operation: Record<string, unknown>): void {
  switch (operation.op) {
    case 'slide-create': {
      const slides = slidesOf(document);
      const slide = structuredClone(recordIn(operation.slide, 'La lámina nueva')) as SlideDesign;
      slides.splice(positionIn(operation.index, slides.length), 0, slide);
      if (operation.sample !== undefined) document.samples = { ...document.samples, [slide.id]: recordIn(operation.sample, 'La muestra') as Record<string, string> };
      return;
    }
    case 'slide-delete': {
      const { slides, index } = slideAt(document, operation.slide);
      if (slides.length === 1) invalidDocument('la plantilla necesita al menos una lámina.');
      slides.splice(index, 1);
      return;
    }
    case 'slide-move': {
      const { slides, index } = slideAt(document, operation.slide);
      const [slide] = slides.splice(index, 1);
      slides.splice(numberIn(operation.index, 'la posición', 0, slides.length, true), 0, slide);
      return;
    }
    case 'slide-update': {
      const { slides, index } = slideAt(document, operation.slide);
      const changes = recordIn(operation.changes, 'Los cambios');
      allowedKeys(changes, ['kind', 'name', 'background'], `la lámina ${slides[index].id}`);
      const slide = slides[index] as Record<string, unknown>;
      for (const [key, value] of Object.entries(changes)) {
        if (value === null && key !== 'background') delete slide[key];
        else slide[key] = value;
      }
      return;
    }
    case 'fields': {
      const next = listIn(operation.fields, 'Los campos').map((entry) => recordIn(entry, 'Un campo'));
      const uses = fieldUses(document);
      for (const field of fieldsOf(document)) {
        const kept = next.find((entry) => entry.id === field.id);
        const layers = uses.get(field.id);
        if (layers && !kept) invalidDocument(`el campo «${field.name}» lo usan las capas ${[...new Set(layers)].join(', ')}: cámbialas antes de quitarlo.`);
      }
      document.fields = next as FieldDef[];
      return;
    }
    case 'sample':
      slideAt(document, operation.slide);
      document.samples = { ...document.samples, [String(operation.slide)]: recordIn(operation.values, 'La muestra') as Record<string, string> };
      return;
    case 'component-create':
      document.components = [...(document.components ?? []), structuredClone(recordIn(operation.component, 'El componente nuevo')) as ComponentMaster];
      return;
    case 'component-update': {
      const master = masterOf(document, operation.component);
      const changes = recordIn(operation.changes, 'Los cambios');
      allowedKeys(changes, ['name', 'width', 'height'], `el componente ${master.id}`);
      Object.assign(master, changes);
      return;
    }
    case 'component-delete': {
      const master = masterOf(document, operation.component);
      const instances = roots(document).flatMap((root) =>
        allLayers(root.layers).flatMap((layer) => (layer.type === 'instance' && layer.component === master.id ? [`${layer.id} (${root.id})`] : [])),
      );
      if (instances.length) invalidDocument(`el componente «${master.name}» tiene instancias: ${instances.join(', ')}. Bórralas antes.`);
      document.components = document.components?.filter((component) => component !== master);
      return;
    }
    case 'override': {
      const { layer } = placed(document, operation.layer);
      if (layer.type !== 'instance') invalidDocument(`la capa ${layer.id} no es una instancia.`);
      const target = String(operation.target);
      if (!allLayers(masterOf(document, layer.component).layers).some((each) => each.id === target)) {
        invalidDocument(`la capa ${target} no está en el componente ${layer.component}.`);
      }
      const overrides = { ...layer.overrides };
      if (operation.changes === null) delete overrides[target];
      else {
        const changes = recordIn(operation.changes, 'El ajuste') as Override;
        const before = overrides[target] ?? {};
        overrides[target] = { ...before, ...changes, ...((before.style || changes.style) && { style: { ...before.style, ...changes.style } }) };
      }
      layer.overrides = overrides;
      return;
    }
    default:
      invalidDocument('la operación no existe: update, create, delete, move, group, ungroup, replace, slide-*, fields, sample, component-* u override.');
  }
}

export class OperationError extends InputError {
  readonly index: number;
  constructor(index: number, cause: InputError) {
    super(cause.message, cause.code);
    this.index = index;
  }
}

/**
 * Aplica las operaciones de una intervención, en orden, y devuelve el documento resultante ya validado. No
 * modifica `document`. Una operación mal formada o un resultado inválido lanzan `InputError` con el motivo.
 * Al final, la caja de cada grupo vuelve a encerrar a sus hijas, los grupos vacíos desaparecen y cada
 * instancia toma el tamaño de su maestro.
 */
export function applyOperations(document: TemplateDocument, operations: unknown): TemplateDocument {
  const steps = Array.isArray(operations) ? operations : invalidDocument('las operaciones deben ser una lista.');
  if (!steps.length) invalidDocument('la intervención no trae operaciones.');
  let next = parseDocument(document);
  for (const [index, entry] of steps.entries()) {
    try {
      const operation = recordIn(entry, 'La operación');
      if (operation.op === 'replace') {
        next = parseDocument(operation.document);
      } else {
        apply(next, operation);
        // Los árboles nuevos aún no son capas fiables. Valida sus hijos antes de recorrerlos para ajustar grupos.
        if (operation.op === 'create' || operation.op === 'slide-create' || operation.op === 'component-create') next = parseDocument(next);
        normalize(next);
        next = parseDocument(next);
      }
      if (index === steps.length - 1) {
        normalize(next);
        next = parseDocument(next);
      }
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      throw new OperationError(index, error);
    }
  }
  return next;
}

// ---- Compilación a HTML/CSS ----

function cssValue(value: Value<string>): string {
  return typeof value === 'string' ? value : (value.local ?? `var(--${value.brand})`);
}

const LITERAL_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '{': '&#123;', '}': '&#125;' };

/** Texto como HTML inerte: escapado y sin llaves que el productor lea como un campo o los tokens. */
const escapeLiteral = (value: string) => value.replace(/[&<>"'{}]/g, (char) => LITERAL_ENTITIES[char]);

/** Texto fijo de una capa como HTML: escapado y con saltos de línea. */
function literalHtml(value: string): string {
  return escapeLiteral(value).replace(/\n/g, '<br>');
}

/** El SVG estático como marcado: solo etiquetas y atributos de la lista, con todos los valores escapados. */
export function svgMarkup(node: SvgNode | string): string {
  if (typeof node === 'string') return escapeLiteral(node);
  const attributes = Object.entries(node.attributes).map(([name, value]) => ` ${name}="${escapeLiteral(value)}"`).join('');
  return `<${node.tag}${attributes}>${(node.children ?? []).map(svgMarkup).join('')}</${node.tag}>`;
}

/** El marcado de un bloque HTML: solo etiquetas y atributos de la lista, con todos los valores y textos escapados. */
export function blockMarkup(nodes: BlockContent[]): string {
  return nodes
    .map((node) => {
      if (typeof node === 'string' || node.tag === 'svg' || !(BLOCK_TAGS as readonly string[]).includes(node.tag)) return svgMarkup(node as SvgNode | string);
      const block = node as BlockNode;
      const attributes = Object.entries(block.attributes).map(([name, value]) => ` ${name}="${escapeLiteral(value)}"`).join('');
      return VOID_TAGS.includes(block.tag) ? `<${block.tag}${attributes}>` : `<${block.tag}${attributes}>${blockMarkup(block.children ?? [])}</${block.tag}>`;
    })
    .join('');
}

/** Las capas visibles, de atrás hacia adelante, con sus descendientes visibles. */
function visible(layers: Layer[]): Layer[] {
  return layers.filter((layer) => !layer.hidden);
}

/** Una capa del maestro con el ajuste local de la instancia: lo que el ajuste nombra gana. */
function overridden(layer: Layer, override: Override | undefined): Layer {
  if (!override) return layer;
  const next = { ...layer } as Record<string, unknown>;
  if (override.content && layer.type === 'text') next.content = override.content;
  if (override.style && layer.type === 'text') next.style = { ...layer.style, ...override.style };
  if ('fill' in override) next.fill = override.fill;
  if (override.resource) {
    next.resource = override.resource;
    delete next.field;
  }
  if (override.hidden === true) next.hidden = true;
  if (override.hidden === false) delete next.hidden;
  return next as Layer;
}

/**
 * Las capas que dibuja una instancia: las de su maestro con sus ajustes locales y con ids `instancia:capa`, para
 * que dos instancias del mismo maestro no choquen en el HTML. Una instancia anidada se resuelve al dibujarla.
 */
export function instanceLayers(document: TemplateDocument, instance: InstanceLayer): Layer[] {
  const master = document.components?.find((component) => component.id === instance.component);
  const rename = (layer: Layer): Layer => {
    const next = { ...overridden(layer, instance.overrides?.[layer.id]), id: `${instance.id}:${layer.id}` } as Layer;
    if (next.type === 'group' || next.type === 'container') next.children = next.children.map(rename);
    return next;
  };
  return (master?.layers ?? []).map(rename);
}

/** Las hijas que dibuja una capa: las suyas o, en una instancia, las de su maestro. */
function drawnChildren(document: TemplateDocument, layer: Layer): Layer[] {
  return layer.type === 'instance' ? instanceLayers(document, layer) : childrenOf(layer);
}

/** Las capas que se dibujan, con las de cada instancia ya resueltas, de afuera hacia adentro. */
export function drawnLayers(document: TemplateDocument, layers: Layer[]): Layer[] {
  return visible(layers).flatMap((layer) => [layer, ...drawnLayers(document, drawnChildren(document, layer))]);
}

function layerHtml(document: TemplateDocument, layer: Layer): string {
  const inner =
    layer.type === 'text'
      ? 'field' in layer.content
        ? `{{${layer.content.field}}}`
        : literalHtml(layer.content.text)
      : layer.type === 'image'
        ? layer.field
          ? `<img src="{{${layer.field}}}" alt="">`
          : layer.resource
            ? `<img src="${layer.resource}" alt="">`
            : ''
        : layer.type === 'svg'
          ? svgMarkup(layer.svg)
          : layer.type === 'html'
            ? `<template shadowrootmode="open">${layer.css ? `<style>${layer.css}</style>` : ''}${blockMarkup(layer.html)}</template>`
            : visible(drawnChildren(document, layer)).map((child) => layerHtml(document, child)).join('');
  return `<div class="capa" data-capa="${layer.id}">${inner}</div>`;
}

function layerCss(document: TemplateDocument, layer: Layer): string[] {
  const { x, y, width, height, rotation } = layer.geometry;
  const own = (() => {
    switch (layer.type) {
      case 'text': {
        const { color, font, size, weight, align } = layer.style;
        return ` color: ${cssValue(color)}; font-family: ${cssValue(font)}; font-size: ${round(size)}px; font-weight: ${weight}; text-align: ${align};`;
      }
      case 'shape':
        return ` background: ${cssValue(layer.fill)}; border-radius: ${layer.shape === 'ellipse' ? '50%' : `${round(layer.radius)}px`};`;
      case 'container':
        return `${layer.fill === null ? '' : ` background: ${cssValue(layer.fill)};`}${layer.radius ? ` border-radius: ${round(layer.radius)}px;` : ''} overflow: hidden;`;
      case 'html':
        // El bloque es el bloque contenedor de todo lo suyo, aun lo fijo, y no pinta fuera de su caja.
        return ' contain: layout paint;';
      default:
        return '';
    }
  })();
  const rule = [
    `[data-capa="${layer.id}"] {`,
    `left: ${round(x)}px; top: ${round(y)}px; width: ${round(width)}px; height: ${round(height)}px;`,
    rotation ? ` transform: rotate(${round(rotation)}deg);` : '',
    own,
    ' }',
  ].join('');
  const fit = layer.type === 'image' && layer.fit === 'contain' ? [`[data-capa="${layer.id}"] > img { object-fit: contain; }`] : [];
  return [rule, ...fit, ...visible(drawnChildren(document, layer)).flatMap((child) => layerCss(document, child))];
}

/** Reglas que solo hacen falta si el documento tiene capas de ese tipo. */
const TYPE_CSS: Partial<Record<LayerType, string>> = {
  image: '.capa > img { display: block; width: 100%; height: 100%; object-fit: cover; }',
  svg: '.capa > svg { display: block; width: 100%; height: 100%; }',
};
/** Un campo de imagen vacío no muestra el ícono de imagen rota. */
const EMPTY_IMAGE_CSS = '.capa > img[src=""] { visibility: hidden; }';

/** Dónde va cada lámina de la pieza: `{{position}}` de `buildSlideHtml`. */
export type SlidePosition = 'single' | 'first' | 'middle' | 'last';

/**
 * Lo que la página de una plantilla visual puede pedir: sin scripts, imágenes en línea (los recursos del perfil
 * llegan embebidos) y solo las fuentes de Google. Cubre a los bloques HTML aunque algo se colara en su marcado.
 */
export const TEMPLATE_POLICY =
  "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src data: https://fonts.gstatic.com; img-src data:; base-uri 'none'; form-action 'none'";

/**
 * El diseño con que se produce una lámina de la pieza según su lugar: la portada abre, el cierre termina y el
 * desarrollo va en el medio; sin esos tipos, la primera, la última y la segunda lámina del diseño.
 */
export function designFor(document: TemplateDocument, position: SlidePosition): SlideDesign {
  const slides = slidesOf(document);
  const of = (kind: string) => slides.find((slide) => slide.kind === kind);
  if (position === 'first' || position === 'single') return of('portada') ?? slides[0];
  if (position === 'last') return of('cierre') ?? slides[slides.length - 1];
  return of('desarrollo') ?? slides[slides.length >= 3 ? 1 : 0];
}

/** Los marcadores de lo que se dibuja: la página entera, con su fondo, y sus capas. */
function pageParts(document: TemplateDocument, layers: Layer[]) {
  const drawn = drawnLayers(document, layers);
  const types = new Set(drawn.map((layer) => layer.type));
  const css = [
    ...Object.entries(TYPE_CSS).flatMap(([type, rule]) => (types.has(type as LayerType) ? [rule] : [])),
    ...(drawn.some((layer) => layer.type === 'image' && layer.field) ? [EMPTY_IMAGE_CSS] : []),
  ];
  return { css, rules: visible(layers).flatMap((layer) => layerCss(document, layer)), html: visible(layers).map((layer) => layerHtml(document, layer)) };
}

function pageHtml(document: TemplateDocument, size: { width: number; height: number }, background: string, css: string[], body: string, bodyAttributes = ''): string {
  const own = fieldsOf(document).filter((field) => !(SLIDE_FIELDS as readonly string[]).includes(field.id));
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${TEMPLATE_POLICY}">
<meta name="size" content="${size.width}x${size.height}">
<meta name="formats" content="${document.formats[0].format}">
<meta name="generator" content="plantilla-visual/${document.schema}">
${own.length ? `<meta name="campos" content="${own.map((field) => field.id).join(',')}">\n` : ''}<style>
{{tokens}}
* { box-sizing: border-box; margin: 0; }
body { position: relative; width: ${size.width}px; height: ${size.height}px; overflow: hidden; background: ${background}; }
.capa { position: absolute; line-height: 1.1; overflow-wrap: break-word; }
mark { background: none; color: var(--acento, inherit); }
${css.join('\n')}
</style>
</head>
<body${bodyAttributes}>
${body}
</body>
</html>
`;
}

/**
 * La página de la lámina o el maestro `id`, sola: la que muestra el lienzo y la vista previa de esa lámina,
 * con sus campos como marcadores por llenar. Es la misma lámina que dibuja `compileDocument`.
 */
export function compilePage(document: TemplateDocument, id: string): string {
  const page = pageOf(document, id) ?? invalidDocument(`no existe la lámina ${id}.`);
  const { css, rules, html } = pageParts(document, page.layers);
  return pageHtml(document, page, page.background === null ? 'transparent' : cssValue(page.background), [...css, ...rules], html.join('\n'));
}

/**
 * El HTML/CSS de la plantilla: el mismo para la vista previa y la producción. Las propiedades de marca quedan
 * como variables CSS que resuelve `{{tokens}}` del perfil al renderizar, y cada campo dinámico como su
 * marcador `{{campo}}`, que llena el productor; los campos propios se declaran en `<meta name="campos">`.
 * Cada capa lleva su id en `data-capa` y anida a sus hijas, así su geometría es relativa a su padre como en el
 * documento; una instancia anida las capas de su maestro. Las capas ocultas no salen. Un carrusel de varias
 * láminas las lleva todas y cada lámina de la pieza muestra la que eligió el productor (`{{design}}`) o, sin
 * elección, la de su lugar (`designFor`).
 */
export function compileDocument(document: TemplateDocument): string {
  const slides = slidesOf(document);
  if (slides.length === 1) return compilePage(document, slides[0].id);
  const parts = slides.map((slide) => ({ slide, ...pageParts(document, slide.layers) }));
  const positions: SlidePosition[] = ['single', 'first', 'middle', 'last'];
  const placed = positions.map((position) => `body[data-diseno=""][data-posicion="${position}"] [data-lamina="${designFor(document, position).id}"]`);
  const chosen = slides.map((slide) => `body[data-diseno="${slide.id}"] [data-lamina="${slide.id}"]`);
  const css = [
    '.lamina { position: absolute; inset: 0; display: none; }',
    `${[...placed, ...chosen].join(', ')} { display: block; }`,
    ...new Set(parts.flatMap((part) => part.css)),
    ...parts.flatMap(({ slide, rules }) => [`[data-lamina="${slide.id}"] { background: ${cssValue(slide.background)}; }`, ...rules]),
  ];
  const body = parts.map(({ slide, html }) => `<section class="lamina" data-lamina="${slide.id}">\n${html.join('\n')}\n</section>`).join('\n');
  return pageHtml(document, document.formats[0], cssValue(slides[0].background), css, body, ' data-posicion="{{position}}" data-diseno="{{design}}"');
}

/**
 * Los campos obligatorios que la lámina `slide` muestra (también en sus instancias) y que `values` deja vacíos:
 * lo que falta para producirla.
 */
export function missingFields(document: TemplateDocument, slide: SlideDesign, values: Record<string, string>): FieldDef[] {
  return shownFields(document, slide).filter((field) => field.required && !values[field.id]?.trim());
}

/** Los campos que muestra la lámina `slide`, también en sus instancias, en el orden de los campos del documento. */
export function shownFields(document: TemplateDocument, slide: SlideDesign): FieldDef[] {
  const shown = new Set(
    drawnLayers(document, slide.layers).flatMap((layer) =>
      layer.type === 'text' && 'field' in layer.content ? [layer.content.field] : layer.type === 'image' && layer.field ? [layer.field] : [],
    ),
  );
  return fieldsOf(document).filter((field) => shown.has(field.id));
}

// ---- Producción con una plantilla visual ----

/** El lugar de la lámina `index` en una pieza de `total` láminas. */
export function slidePosition(index: number, total: number): SlidePosition {
  if (total === 1) return 'single';
  return index === 0 ? 'first' : index === total - 1 ? 'last' : 'middle';
}

/** Los valores de los campos de una lámina de la pieza: los del productor y los propios. */
export function slideValues(slide: Slide): Record<string, string> {
  const { kicker, title, body, note = '', source = '' } = slide;
  return { ...slide.fields, kicker, title, body, note, source };
}

/**
 * El diseño de la lámina `index` de una pieza de `total`: el que eligió el productor (`design`) si la plantilla
 * lo tiene; si no, el de su lugar (`designFor`).
 */
export function pieceDesign(document: TemplateDocument, slide: Pick<Slide, 'design'>, index: number, total: number): SlideDesign {
  return slidesOf(document).find((design) => design.id === slide.design) ?? designFor(document, slidePosition(index, total));
}

/**
 * Lo que incumplen las láminas de la pieza con la plantilla visual: un diseño que la plantilla no tiene y, en el
 * diseño de cada lámina, los campos obligatorios que quedaron vacíos.
 */
export function pieceDesignViolations(document: TemplateDocument, slides: Slide[]): string[] {
  const designs = slidesOf(document);
  const options = designs.map((design) => `${design.id} (${slideLabel(design)})`).join(', ');
  return slides.flatMap((slide, index) => {
    if (slide.design && !designs.some((design) => design.id === slide.design)) {
      return [`Lámina ${index + 1}: la plantilla no tiene el diseño «${slide.design}»; usa ${options}.`];
    }
    const design = pieceDesign(document, slide, index, slides.length);
    const missing = missingFields(document, design, slideValues(slide));
    return missing.length ? [`Lámina ${index + 1} (${slideLabel(design)}): falta ${missing.map((field) => field.name).join(', ')}.`] : [];
  });
}

// ---- Destinos de una plantilla visual ----

/** Los márgenes de la zona segura de un destino, como fracción del ancho (izquierda, derecha) o del alto (arriba, abajo). */
export type Margins = { top: number; right: number; bottom: number; left: number };
/**
 * Dónde sale una plantilla visual: una red en un formato, con la proporción ancho/alto que admite y la zona
 * segura donde el contenido no queda tapado ni recortado (la grilla del perfil en Instagram, la barra y el
 * contador del documento en LinkedIn). Son límites de cada red: viven en el código, separados de la marca.
 */
export type Destination = { network: Network; format: TemplateFormat; ratio: Range; margins: Margins };

const DESTINATIONS: readonly Destination[] = [
  { network: 'instagram', format: 'post', ratio: { min: 0.8, max: 1.91 }, margins: { top: 0.05, right: 0.06, bottom: 0.05, left: 0.06 } },
  { network: 'instagram', format: 'carrusel', ratio: { min: 0.8, max: 1.91 }, margins: { top: 0.05, right: 0.06, bottom: 0.07, left: 0.06 } },
  { network: 'linkedin', format: 'post', ratio: { min: 0.8, max: 1.91 }, margins: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 } },
  { network: 'linkedin', format: 'carrusel', ratio: { min: 0.5625, max: 1.91 }, margins: { top: 0.08, right: 0.06, bottom: 0.09, left: 0.06 } },
];

/** Los destinos del formato: las redes donde sale (`formatFits`). */
export function destinationsOf(format: TemplateFormat): Destination[] {
  return DESTINATIONS.filter((destination) => destination.format === format && formatFits(format, destination.network));
}

/** La zona segura del destino en px de una lámina de `width`×`height`. */
export function safeArea({ margins }: Destination, width: number, height: number): Box {
  const x = Math.round(width * margins.left);
  const y = Math.round(height * margins.top);
  return { x, y, w: Math.round(width * (1 - margins.right)) - x, h: Math.round(height * (1 - margins.bottom)) - y };
}

/**
 * Un aviso local de la plantilla visual, sin llamar a Claude: una medida que un destino no admite, una capa con
 * contenido fuera de la zona segura de un destino o una skill de generación que cambió de versión. `fix`: la
 * intervención que lo corrige en el borrador; la versión activa no cambia hasta publicar.
 */
export type TemplateWarning = {
  kind: 'medida' | 'margen' | 'skill';
  message: string;
  slide?: string;
  layer?: string;
  networks?: Network[];
  fix?: Operation[];
};

/** La versión de una skill de generación con que se probó una versión de la plantilla: su versión en el historial y su contenido. */
export type SkillStamp = { name: string; version: number | null; hash: string };

const labelOf = (networks: Network[]) => networks.map((network) => NETWORK_LABEL[network]).join(' y ');

/** Si la capa lleva contenido: texto, imagen, SVG, instancia o bloque, o un grupo o contenedor que los tiene. */
function carriesContent(document: TemplateDocument, layer: Layer): boolean {
  if (layer.type === 'shape') return false;
  if (layer.type === 'group' || layer.type === 'container') return visible(layer.children).some((child) => carriesContent(document, child));
  return true;
}

/** La caja que ocupa la capa en su lámina, girada, alineada a los ejes. */
function occupied({ x, y, width, height, rotation }: Geometry): Box {
  const radians = (rotation * Math.PI) / 180;
  const w = Math.abs(width * Math.cos(radians)) + Math.abs(height * Math.sin(radians));
  const h = Math.abs(width * Math.sin(radians)) + Math.abs(height * Math.cos(radians));
  return { x: x + width / 2 - w / 2, y: y + height / 2 - h / 2, w, h };
}

const within = (box: Box, area: Box) => box.x >= area.x - 0.5 && box.y >= area.y - 0.5 && box.x + box.w <= area.x + area.w + 0.5 && box.y + box.h <= area.y + area.h + 0.5;

/** La geometría que deja la capa dentro de `area`: la mueve y, si no gira, la achica si no cabe. Null si girada no cabe. */
function fitted(geometry: Geometry, area: Box): Partial<Geometry> | null {
  const box = occupied(geometry);
  if (geometry.rotation % 360 !== 0 && (box.w > area.w || box.h > area.h)) return null;
  const width = Math.min(geometry.width, area.w);
  const height = Math.min(geometry.height, area.h);
  const clamp = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), max));
  const dx = (geometry.rotation % 360 === 0 ? 0 : (box.w - width) / 2);
  const dy = (geometry.rotation % 360 === 0 ? 0 : (box.h - height) / 2);
  return {
    x: clamp(geometry.x, area.x + dx, area.x + area.w - width - dx),
    y: clamp(geometry.y, area.y + dy, area.y + area.h - height - dy),
    ...(width !== geometry.width && { width }),
    ...(height !== geometry.height && { height }),
  };
}

/**
 * Las medidas y márgenes de cada destino que incumple la plantilla: el tamaño que la red no admite y cada capa de
 * primer nivel con contenido que sale de la zona segura (un fondo que cubre toda la lámina no cuenta). La
 * corrección la deja dentro de la zona segura de todos los destinos.
 */
export function frameWarnings(document: TemplateDocument): TemplateWarning[] {
  const { format, width, height } = document.formats[0];
  const destinations = destinationsOf(format);
  const warnings: TemplateWarning[] = [];
  const ratio = width / height;
  const misfit = destinations.filter((destination) => ratio < destination.ratio.min - 0.001 || ratio > destination.ratio.max + 0.001);
  if (misfit.length) {
    warnings.push({
      kind: 'medida',
      networks: misfit.map((destination) => destination.network),
      message: `${width}×${height} no es una medida que admita ${labelOf(misfit.map((destination) => destination.network))} para ${format}.`,
    });
  }
  const areas = destinations.map((destination) => ({ network: destination.network, area: safeArea(destination, width, height) }));
  const common: Box = areas.reduce<Box>((all, { area }) => {
    const x = Math.max(all.x, area.x);
    const y = Math.max(all.y, area.y);
    return { x, y, w: Math.min(all.x + all.w, area.x + area.w) - x, h: Math.min(all.y + all.h, area.y + area.h) - y };
  }, { x: 0, y: 0, w: width, h: height });
  for (const slide of slidesOf(document)) {
    for (const layer of visible(slide.layers)) {
      if (!carriesContent(document, layer)) continue;
      const box = occupied(layer.geometry);
      if (box.x <= 0 && box.y <= 0 && box.x + box.w >= width && box.y + box.h >= height) continue;
      const out = areas.filter(({ area }) => !within(box, area)).map(({ network }) => network);
      if (!out.length) continue;
      const geometry = fitted(layer.geometry, common);
      warnings.push({
        kind: 'margen',
        slide: slide.id,
        layer: layer.id,
        networks: out,
        message: `«${layer.name}» (${slideLabel(slide)}) sale de la zona segura de ${labelOf(out)}.`,
        ...(geometry && { fix: [{ op: 'update', layer: layer.id, changes: { geometry } }] }),
      });
    }
  }
  return warnings;
}

// ---- Importación de una plantilla HTML ----

/**
 * Las propiedades calculadas que la importación lee de cada elemento del original: las que pasan a una capa
 * nativa y las que un bloque opaco conserva en línea.
 */
export const SCAN_STYLES = [
  'display', 'position', 'z-index', 'visibility', 'opacity', 'transform', 'color', 'font-family', 'font-size', 'font-weight',
  'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration-line', 'text-shadow',
  'white-space', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'border-top-style',
  'border-right-style', 'border-bottom-style', 'border-left-style', 'border-top-color', 'border-right-color',
  'border-bottom-color', 'border-left-color', 'border-top-left-radius', 'border-top-right-radius',
  'border-bottom-right-radius', 'border-bottom-left-radius', 'box-shadow', 'padding-top', 'padding-right', 'padding-bottom',
  'padding-left', 'flex-direction', 'flex-wrap', 'align-items', 'justify-content', 'gap', 'list-style-type', 'vertical-align',
] as const;
export type ScanStyle = (typeof SCAN_STYLES)[number];

/**
 * Un elemento del original tal como lo pinta el navegador con contenido de muestra y sin scripts. `attributes`
 * son los del archivo, con sus campos sin llenar. `box` es su caja en px de la página (null si no se pinta);
 * `field`, el campo de la lámina si su contenido es exactamente `{{campo}}`.
 */
export type ScanElement = {
  tag: string;
  attributes: Record<string, string>;
  box: { x: number; y: number; width: number; height: number } | null;
  style: Partial<Record<ScanStyle, string>>;
  field?: string;
  children: (ScanElement | string)[];
};
/** La lectura del original que hace el navegador: su `body` y el valor calculado de cada variable de la marca. */
export type TemplateScan = { body: ScanElement; tokens: { name: string; color?: string; font?: string }[] };

/** Una capa de la copia y, si algo del original no pasó, qué. */
export type ImportedLayer = { layer: string; name: string; type: LayerType; detail?: string };
/**
 * Lo que informa una importación antes de activar la copia: las capas nativas que se editan como cualquier
 * otra, los bloques opacos que conservan el aspecto del original como código y lo que requiere intervención.
 */
export type ImportReport = { native: ImportedLayer[]; opaque: ImportedLayer[]; attention: string[] };
/** De dónde salió una plantilla visual importada: el nombre y el HTML del original al importarlo, y el informe. */
export type TemplateOrigin = { template: string; html: string; imported_at: string; report: ImportReport };

/** Una plantilla visual del perfil: la revisión de su borrador y el número de su versión activa (null sin publicar). */
export type VisualTemplateSummary = { name: string; source?: string; revision: number; active: number | null; updated_at: string };
export type VisualTemplateDraft = VisualTemplateSummary & { document: TemplateDocument };
/** Una versión publicada; `restored_from` es la versión de la que salió al restaurar. */
export type VisualTemplateVersion = { number: number; restored_from: number | null; created_at: string };
/** Lo que ve el editor: el borrador, su HTML compilado, si es igual a la versión activa, el historial y, si se importó, su origen. */
export type VisualTemplateState = VisualTemplateDraft & {
  published: boolean;
  html: string;
  versions: VisualTemplateVersion[];
  origin: TemplateOrigin | null;
  /** Los destinos del formato con su zona segura en px: las guías del lienzo. */
  destinations: { network: Network; label: string; area: Box }[];
  /** Los avisos locales: medidas y márgenes del borrador y las skills de generación que cambiaron desde la versión activa. */
  checks: TemplateWarning[];
  /** Si el perfil tiene activadas las pruebas con IA: solo entonces se ofrece pedir ejemplos a Claude. */
  ai_tests: boolean;
};


// ---- Conversación de la plantilla ----

/**
 * Cómo está un turno del chat de una plantilla visual. `running`: Claude responde. `proposed`: dejó operaciones
 * que el editor todavía no aplicó (las aplica solo si el borrador no cambió mientras respondía). `answered`:
 * respondió sin cambiar nada. `applied` y `discarded`: la persona o el editor decidieron la propuesta.
 */
export const TURN_STATUSES = ['running', 'proposed', 'answered', 'applied', 'discarded', 'failed', 'cancelled'] as const;
export type TurnStatus = (typeof TURN_STATUSES)[number];

/** Una conversación con Claude sobre una plantilla visual de un perfil. `title` es el primer pedido. */
export type TemplateChat = { id: string; title: string; created_at: string; updated_at: string };

/**
 * Un turno: lo que pidió la persona sobre qué revisión del borrador y qué selección, y lo que propuso Claude.
 * `operations` es una intervención contra `revision`; `applied_revision`, la revisión que dejó al aplicarse.
 */
export type TemplateTurn = {
  id: number;
  chat_id: string;
  request: string;
  revision: number;
  selection: string[];
  status: TurnStatus;
  reply: string;
  operations: Operation[];
  error: string | null;
  /** Lo último que hizo Claude mientras responde. */
  progress: string;
  cost_usd: number;
  applied_revision: number | null;
  created_at: string;
  finished_at: string | null;
};

export type TemplateConversation = { chat: TemplateChat; turns: TemplateTurn[] };

// ---- Sección Skills (ADR 0004) ----

/**
 * El borrador de una skill del catálogo: el SKILL.md completo que la persona edita, sola o con Claude, antes de
 * activarlo. Vive en la base, fuera del catálogo: ningún agente lo lee. `revision` sube con cada cambio;
 * `restored_from`, la versión activa de la que salió si se restauró.
 */
export type SkillDraft = { skill: string; text: string; revision: number; restored_from: number | null; updated_at: string };

/**
 * Un turno del chat de una skill: el pedido, el video de referencia que analiza (un archivo de sus referencias) y
 * la propuesta de Claude, que es el SKILL.md completo para el borrador en `revision`. Claude nunca escribe el
 * borrador: la persona aplica la propuesta. Una conversación es de una skill y no ve otras conversaciones.
 */
export type SkillTurn = {
  id: number;
  chat_id: string;
  request: string;
  reference: string | null;
  revision: number;
  status: TurnStatus;
  reply: string;
  proposal: string | null;
  error: string | null;
  progress: string;
  cost_usd: number;
  created_at: string;
  finished_at: string | null;
};
export type SkillConversation = { chat: TemplateChat; turns: SkillTurn[] };

/**
 * A qué alcanza cambiar una skill, sin llamar a Claude: las preferencias de perfil que la fijan, las piezas sin
 * aprobar que la usarían y las aprobadas, que conservan la versión con la que se aprobaron.
 */
export type SkillImpact = { preferences: string[]; pending: string[]; approved: string[] };

/**
 * Lo que muestra la sección Skills de una skill: la versión activa en el catálogo, el borrador leído por el mismo
 * catálogo (formatos que se ofrecerían y motivos, entre ellos las capacidades que el motor no tiene), el historial
 * del SKILL.md activo, los videos de referencia y el impacto de cambiarla.
 */
export type SkillState = {
  skill: string;
  active: CatalogOption | null;
  draft: SkillDraft | null;
  preview: CatalogOption | null;
  versions: FileVersion[];
  references: string[];
  impact: SkillImpact;
};

/** Lo propio de una capa, sin sus hijas: lo que cambia si la capa cambia. */
const ownProps = (layer: Layer) => JSON.stringify({ ...layer, children: undefined });

/**
 * Lo que `after` cambia fuera de `selection` respecto de `before`, por nombre: capas existentes que no están
 * seleccionadas ni dentro de la selección (sus grupos pueden reajustar su caja), el fondo y el formato. Crear
 * capas nuevas no cuenta. Sin selección, todo el documento está a disposición.
 */
export function outsideSelection(before: TemplateDocument, after: TemplateDocument, selection: string[]): string[] {
  if (!selection.length) return [];
  const allowed = new Set<string>();
  for (const id of selection) {
    const place = findLayer(before, id);
    if (!place) continue;
    eachLayer([place.layer], (layer) => allowed.add(layer.id));
    for (const ancestor of place.ancestors) allowed.add(ancestor.id);
  }
  const outside: string[] = [];
  const [was, is] = [before.formats[0], after.formats[0]];
  if (was.width !== is.width || was.height !== is.height) outside.push('el formato');
  if (JSON.stringify(mainSlide(before).background) !== JSON.stringify(mainSlide(after).background)) outside.push('el fondo');
  eachLayer(mainSlide(before).layers, (layer) => {
    if (allowed.has(layer.id)) return;
    const was = findLayer(before, layer.id) as LayerPlace;
    const now = findLayer(after, layer.id);
    if (!now || ownProps(now.layer) !== ownProps(layer) || now.parent.id !== was.parent.id) outside.push(layer.name);
  });
  return outside;
}

// ---- Marca del perfil (ADR 0003) ----

/**
 * Qué configura la marca. Las categorías visuales compilan a variables de `tokens.css` que las plantillas
 * heredan; composición y estilo fotográfico son pautas en prosa que el productor y Claude leen.
 */
export const BRAND_CATEGORIES = [
  'color', 'tipografia', 'forma', 'logo', 'espaciado', 'borde', 'sombra', 'degradado', 'textura', 'composicion', 'fotografia',
] as const;
export type BrandCategory = (typeof BRAND_CATEGORIES)[number];
/** Las categorías que son pauta escrita y no una variable CSS. */
export const BRAND_GUIDES: readonly BrandCategory[] = ['composicion', 'fotografia'];

/**
 * De dónde viene un valor de la marca: escrito por la persona, propuesto por Claude (con la referencia que leyó,
 * un manual o una imagen) o leído del `tokens.css` que el perfil ya tenía.
 */
export const BRAND_ORIGINS = ['manual', 'claude', 'tokens'] as const;
export type BrandOrigin = (typeof BRAND_ORIGINS)[number];

/**
 * Un valor de la marca. `id` es el nombre de su variable (`fuente` → `--fuente`), el mismo que usan las
 * propiedades vinculadas de las plantillas. `value` es CSS, un recurso del perfil (`recurso:<id>-v<n>`: logo,
 * textura o archivo de fuente) o, en una pauta, texto.
 */
export type BrandEntry = { id: string; category: BrandCategory; value: string; origin: BrandOrigin; reference?: string };
export type BrandDocument = { schema: 1; entries: BrandEntry[] };

const BRAND_LIMITS = { entries: 120, value: 300, guide: 2000, reference: 120 };
/** Un valor CSS que no puede cerrar la regla ni pedir nada a la red: sin `;{}<>\\` ni `url(`. */
const BRAND_CSS = /^[^;{}<>\\\n]+$/;

function invalidBrand(reason: string): never {
  throw new InputError(`Marca inválida: ${reason}`);
}

/** Valida una marca que llega de fuera (el editor, Claude o una versión guardada). */
export function parseBrand(input: unknown): BrandDocument {
  const raw = input as { schema?: unknown; entries?: unknown } | null;
  if (raw?.schema !== 1 || !Array.isArray(raw.entries)) invalidBrand('debe tener schema 1 y una lista de valores.');
  if (raw.entries.length > BRAND_LIMITS.entries) invalidBrand(`admite hasta ${BRAND_LIMITS.entries} valores.`);
  const seen = new Set<string>();
  const entries = raw.entries.map((item, index): BrandEntry => {
    const entry = item as Partial<Record<keyof BrandEntry, unknown>>;
    const where = `el valor ${index + 1}`;
    if (typeof entry.id !== 'string' || !TOKEN_ID.test(entry.id)) invalidBrand(`${where}: el nombre debe ser minúsculas, números y guiones.`);
    if (seen.has(entry.id)) invalidBrand(`«${entry.id}» está repetido.`);
    seen.add(entry.id);
    if (!BRAND_CATEGORIES.includes(entry.category as BrandCategory)) invalidBrand(`«${entry.id}»: la categoría debe ser ${BRAND_CATEGORIES.join(', ')}.`);
    const category = entry.category as BrandCategory;
    const value = typeof entry.value === 'string' ? entry.value.trim() : '';
    if (!value) invalidBrand(`«${entry.id}» no tiene valor.`);
    if (BRAND_GUIDES.includes(category)) {
      if (value.length > BRAND_LIMITS.guide) invalidBrand(`«${entry.id}»: la pauta admite hasta ${BRAND_LIMITS.guide} caracteres.`);
    } else if (!RESOURCE_REF.test(value) && (value.length > BRAND_LIMITS.value || !BRAND_CSS.test(value) || /url\s*\(|@import|expression/i.test(value))) {
      invalidBrand(`«${entry.id}»: el valor debe ser CSS simple o un recurso del perfil (recurso:<id>-v<n>).`);
    }
    const origin = BRAND_ORIGINS.includes(entry.origin as BrandOrigin) ? (entry.origin as BrandOrigin) : 'manual';
    const reference = typeof entry.reference === 'string' && entry.reference.trim() ? entry.reference.trim().slice(0, BRAND_LIMITS.reference) : undefined;
    return { id: entry.id, category, value, origin, ...(reference && { reference }) };
  });
  return { schema: 1, entries };
}

/**
 * Lo que Claude propone cambiar en la marca: los valores que agrega o reemplaza (`set`) y los que borra por
 * nombre (`remove`). Lo que no nombra queda como está, así una omisión no borra nada.
 */
export type BrandPatch = { set: BrandEntry[]; remove: string[] };

/** Valida una propuesta. Las guardadas antes como marca completa (`entries`) se leen como cambios sin borrados. */
export function parseBrandPatch(input: unknown): BrandPatch {
  const raw = input as { set?: unknown; remove?: unknown; entries?: unknown } | null;
  const legacy = raw !== null && Array.isArray(raw.entries) && raw.set === undefined;
  const set = legacy ? raw.entries : raw?.set;
  const remove = legacy ? [] : raw?.remove;
  if (!Array.isArray(set) || !Array.isArray(remove)) invalidBrand('la propuesta debe tener `set` y `remove`.');
  const { entries } = parseBrand({ schema: 1, entries: set });
  for (const id of remove) {
    if (typeof id !== 'string' || !TOKEN_ID.test(id)) invalidBrand('`remove` nombra valores por su id.');
    if (entries.some((entry) => entry.id === id)) invalidBrand(`«${id}» no puede cambiarse y borrarse a la vez.`);
  }
  return { set: entries, remove: [...new Set(remove as string[])] };
}

/** `base` con `patch` aplicado: reemplaza en su lugar, agrega al final y borra lo nombrado. Un valor igual conserva su procedencia. */
export function applyBrandPatch(base: BrandDocument, patch: BrandPatch): BrandDocument {
  const proposed = new Map(patch.set.map((entry) => [entry.id, entry]));
  const kept = base.entries.filter((entry) => !patch.remove.includes(entry.id));
  const merged = kept.map((entry) => {
    const next = proposed.get(entry.id);
    return next && (next.category !== entry.category || next.value !== entry.value) ? next : entry;
  });
  const ids = new Set(base.entries.map((entry) => entry.id));
  return { schema: 1, entries: [...merged, ...patch.set.filter((entry) => !ids.has(entry.id))] };
}

/** Texto seguro dentro de un comentario CSS que va en un `<style>`: no cierra el comentario ni la etiqueta. */
const cssComment = (text: string) => text.replace(/\*\//g, '* /').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * El `tokens.css` de la marca: cada valor visual como variable de `:root` (un recurso, como `url(recurso:…)`, o
 * un archivo de fuente como `@font-face` con el nombre de la variable) y las pautas como comentarios.
 */
export function compileBrand(document: BrandDocument): string {
  const guides = document.entries.filter((entry) => BRAND_GUIDES.includes(entry.category));
  const visual = document.entries.filter((entry) => !BRAND_GUIDES.includes(entry.category));
  const fonts = visual.filter((entry) => entry.category === 'tipografia' && RESOURCE_REF.test(entry.value));
  const css = (entry: BrandEntry) =>
    !RESOURCE_REF.test(entry.value) ? entry.value : entry.category === 'tipografia' ? `'${entry.id}', sans-serif` : `url(${entry.value})`;
  return [
    '/* Marca del perfil: se edita en Templates › Marca. */',
    ...guides.map((entry) => `/* ${entry.category} · ${entry.id}: ${cssComment(entry.value)} */`),
    ...fonts.map((entry) => `@font-face { font-family: '${entry.id}'; src: url(${entry.value}); }`),
    ':root {',
    ...visual.map((entry) => `  --${entry.id}: ${css(entry)};`),
    '}',
    '',
  ].join('\n');
}

/** La categoría que sugiere el nombre y el valor de una variable que el perfil ya tenía. */
function guessCategory(id: string, value: string): BrandCategory {
  if (/fuente|font|tipo/.test(id)) return 'tipografia';
  if (/gradient/.test(value)) return 'degradado';
  if (/sombra|shadow/.test(id)) return 'sombra';
  if (/borde|border/.test(id)) return 'borde';
  if (/radio|radius|forma/.test(id)) return 'forma';
  if (/espacio|margen|space|gap/.test(id)) return 'espaciado';
  if (/logo/.test(id)) return 'logo';
  if (/textura|texture/.test(id)) return 'textura';
  return 'color';
}

/** La marca que ya tenía el perfil en su `tokens.css` (las variables de `:root`): el punto de partida del editor. */
export function brandFromTokens(css: string): BrandDocument {
  const seen = new Set<string>();
  const entries: BrandEntry[] = [];
  for (const [, id, raw] of css.matchAll(/--([a-z0-9][a-z0-9-]{0,39})\s*:\s*([^;}]+)/g)) {
    const value = raw.trim().replace(/^url\((recurso:[\da-f-]+-v\d+)\)$/, '$1');
    if (seen.has(id) || !value) continue;
    seen.add(id);
    entries.push({ id, category: guessCategory(id, value), value, origin: 'tokens' });
  }
  return { schema: 1, entries };
}

/** Las variables de marca que usan las propiedades vinculadas de un documento de plantilla. */
export function brandRefs(document: unknown): string[] {
  const found = new Set<string>();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (typeof node !== 'object' || node === null) return;
    if (typeof (node as BrandRef).brand === 'string') found.add((node as BrandRef).brand);
    Object.values(node).forEach(walk);
  };
  walk(document);
  return [...found].sort();
}

/** El borrador de la marca de un perfil. `revision` 0: todavía no se editó y es lo que dice su `tokens.css`. */
export type BrandDraft = { document: BrandDocument; revision: number; active: number | null; updated_at: string | null };
export type BrandVersion = { number: number; restored_from: number | null; created_at: string };
/**
 * Lo que ve el editor de marca: el borrador, si ya es la versión activa, las versiones, las referencias que
 * aportó la persona para el chat y la lámina de muestra con el borrador aplicado.
 */
export type BrandState = BrandDraft & { published: boolean; versions: BrandVersion[]; references: string[]; css: string; board: string };
