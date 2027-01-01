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

/** Un valor de una línea que YAML lee tal cual: entre comillas completas, o sin nada que signifique otra cosa. */
export const PLAIN_VALUE = /^(?:"[^"\\]*"|'[^']*'|(?![-?:]\s|[,[\]{}#&*!|>'"%@`])(?:(?!:(?:\s|$)|\s#|---).)+)$/;

/** Un día en milisegundos. */
export const DAY_MS = 86_400_000;
/** Más allá de esto una pieza aprobada ya no se publica: su fecha venció. */
export const STALE_MS = DAY_MS;

/** `reel`: el video que graba la persona; `motion`: el video animado que producen los agentes sin grabación. */
export const FORMATS = ['post', 'carrusel', 'reel', 'motion', 'story', 'texto'] as const;
export type Format = (typeof FORMATS)[number];

/** El formato sale como video: el reel grabado y el motion. */
export const isVideoFormat = (format: Format): boolean => format === 'reel' || format === 'motion';

/** El formato lleva una pieza visual: todos menos el texto, que es solo copy. */
export const isVisual = (format: Format): boolean => format !== 'texto';

/**
 * Qué plantillas se buscan: las de un formato; con `footage`, las de video grabado; con `backdrop`, las que llevan foto de
 * fondo. Ninguna pieza nueva la necesita: con ella se redibujan las que se hicieron con plantilla.
 */
export type TemplateNeed = { format: Format; footage?: boolean; backdrop?: boolean };

/** Lo más que pesa una foto de fondo, subida por la persona o bajada de una fuente autorizada. */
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
  /** Cuándo se guardó esta versión. Falta en las anteriores a #200. */
  at?: string;
  /** De dónde salió esta versión. Falta en las anteriores a #200. */
  origin?: ResourceOrigin;
  /** Lo que la persona contó del archivo; nunca es obligatorio. Lo inferido va aparte (`resource-descriptions.ts`). */
  description?: string;
  /** Al listarlo: si es de la biblioteca General o del perfil. No se guarda. */
  scope?: LibraryScope;
};
export type ResourceOrigin = { type: 'subida' } | { type: 'plantilla' } | { type: 'comun'; path: string } | { type: 'restauracion'; version: number };
/** De quién es un recurso de la Biblioteca: de todos los perfiles (General) o de uno. */
export type LibraryScope = 'general' | 'perfil';
/** Las vistas de la Biblioteca además de las piezas, en el orden en que se ofrecen. */
export const LIBRARY_SECTIONS = ['marca', 'recursos', 'skills', 'memoria', 'rutinas'] as const;
export type LibrarySection = (typeof LIBRARY_SECTIONS)[number];
/** Una entrada de la Biblioteca. `open` dice cómo consultarla; null: todavía no existe. */
export type LibraryEntry = {
  section: LibrarySection;
  id: string;
  title: string;
  detail: string;
  /** Lo demás que se sabe y no se ve en la fila, para encontrarla. */
  search?: string;
  owner: LibraryScope;
  open:
    | { type: 'file'; kind: string; name: string }
    /** `context`: para qué sirve la plantilla, si alguien lo escribió. */
    | { type: 'template'; name: string; context: string }
    /** `detail`: dónde se piden su procedencia, sus descripciones y sus versiones. */
    | { type: 'resource'; url: string; detail: string }
    /** `facts`: lo que se sabe del sonido, como su licencia y su origen. */
    | { type: 'audio'; url: string; facts: [name: string, value: string][] }
    /** Un aprendizaje en uso, con su procedencia. Uno promovido ya no se cambia por su cuenta, sino en su documento. */
    | { type: 'text'; text: string; changeable: boolean }
    /** Un aprendizaje que espera la decisión de la persona: a qué piezas llega, por qué se propuso y la pieza de donde sale. */
    | { type: 'pendiente'; scope: string; reason: string; item: string | null }
    /** Un disparador del servidor, igual para todos los perfiles. */
    | { type: 'routine'; hook: Hook }
    | { type: 'rutina'; routine: RoutineView }
    /** Una de las dos skills de marca del perfil: se arma con sus documentos, no tiene archivo propio. */
    | { type: 'brand'; skill: BrandSkill }
    | null;
};

export const BRAND_SKILLS = { 'identidad-visual': 'Identidad visual', 'voz-y-tono': 'Voz y tono' } as const;
export type BrandSkill = keyof typeof BRAND_SKILLS;
/** Los documentos de la marca de un perfil y la skill que los muestra. Solo cambian por una propuesta confirmada en el chat. */
export const BRAND_SOURCES = {
  'ficha.md': { kind: 'bases', title: 'Identidad', skill: 'voz-y-tono' },
  'voz-y-tono.md': { kind: 'bases', title: 'Guía de voz y tono', skill: 'voz-y-tono' },
  'sistema-de-diseno.md': { kind: 'bases', title: 'Guía de diseño', skill: 'identidad-visual' },
  'DESIGN.md': { kind: 'bases', title: 'Marca de video', skill: 'identidad-visual' },
  'sistema-de-video.md': { kind: 'bases', title: 'Sistema de video', skill: 'identidad-visual' },
  'personajes.md': { kind: 'bases', title: 'Personajes de marca', skill: 'identidad-visual' },
  'tokens.css': { kind: 'templates', title: 'Colores y tipografía', skill: 'identidad-visual' },
  'guia-de-marca.md': { kind: 'bases', title: 'Guía original', skill: 'identidad-visual' },
} as const satisfies Record<string, { kind: 'bases' | 'templates'; title: string; skill: BrandSkill }>;
export type BrandSource = keyof typeof BRAND_SOURCES;
/** El índice de la guía que entregó la persona: nombra sus archivos y dice qué trae. Es lo que se versiona. */
export const GUIDE = 'guia-de-marca.md' satisfies BrandSource;
export const isBrandFile = (kind: string, name: string) => Object.hasOwn(BRAND_SOURCES, name) && BRAND_SOURCES[name as BrandSource].kind === kind;
/** Los valores vigentes de la identidad visual; `use` dice si los usan las imágenes o el video. */
export type BrandValues = {
  /** Los archivos de la guía que entregó la persona, tal como llegaron. */
  guide: { name: string; url: string; mime: string }[];
  logos: { name: string; url: string }[];
  colors: { name: string; value: string; use: 'imagen' | 'video' }[];
  fonts: { value: string; use: 'imagen' | 'video' }[];
};
export const resourceKey = ({ id, version }: Pick<VisualResource, 'id' | 'version'>) => `${id}-v${version}`;
export const isResourceKey = (value: string) => /^[\da-f-]{36}-v\d+$/.test(value);

/** Lo que se sabe del contenido de una versión, diciendo si lo contó la persona o se infirió del archivo. */
export type ResourceDescription = { text: string; from: 'persona' | 'inferida' };
/** Un resultado de la búsqueda de recursos: lo justo para elegir y pedir el detalle. */
export type ResourceHit = {
  /** Cómo se cita esta versión exacta en una pieza o un template. */
  ref: string;
  id: string;
  version: number;
  scope: LibraryScope;
  kind: ResourceKind;
  name: string;
  /** El comienzo de la descripción; null si todavía no hay. */
  summary: ResourceDescription | null;
  provenance: string;
  /** La vista previa, bajo `/api` y con sesión. */
  preview: string;
};
/** Una página de resultados. `next` es el `offset` de la siguiente; null en la última. */
export type ResourcePage = { total: number; next: number | null; results: ResourceHit[] };
export type ResourceVersion = { version: number; name: string; at: string | null; provenance: string; preview: string; current: boolean };
/** El detalle de un recurso: la versión pedida, sus descripciones completas, su historial y dónde se usa. */
export type ResourceDetail = ResourceHit & {
  mime: string;
  pack: ResourcePack | null;
  /** Si es la versión vigente. Una anterior se sigue abriendo, pero la búsqueda ya no la ofrece. */
  current: boolean;
  descriptions: ResourceDescription[];
  /** Por qué no se pudo leer el contenido; el archivo se conserva igual. */
  unread: string | null;
  versions: ResourceVersion[];
};

export const ACTIONS = ['plan', 'produce', 'revise', 'report', 'describe', 'chat', 'encargo', 'montaje', 'memoria', 'video'] as const;
export type Action = (typeof ACTIONS)[number];
/** Las acciones que corren sobre una pieza; planear y el informe semanal son de toda la semana, `describe` lee recursos, `chat` responde en un hilo, `encargo` es lo que el chat delega, `memoria` ordena las notas de los perfiles y `video` corta o convierte un video terminado, sin agente. */
export type PieceAction = Exclude<Action, 'plan' | 'report' | 'describe' | 'chat' | 'encargo' | 'montaje' | 'memoria' | 'video'>;

/** Si la acción trabaja sobre una pieza (producir o ajustar); las demás no tienen pieza o solo la completan. */
export function isPieceAction(action: Action): action is PieceAction {
  return action === 'produce' || action === 'revise';
}

/**
 * Una lámina: los textos que lee y aprueba la persona. Cómo se ve está en la carpeta de la pieza. Lo demás es de las piezas de
 * antes, que se dibujaban con una plantilla: la foto, de qué lado iba el texto y qué parte de la foto se veía.
 */
export type Slide = {
  kicker: string;
  title: string;
  body: string;
  note?: string;
  source?: string;
  photo?: string;
  align?: 'left' | 'right' | 'center';
  position?: string;
  /** Story de foto: dónde va el texto sobre la foto, en px del lienzo 1080×1920, y su tono (claro sobre panel oscuro u oscuro sobre panel claro). */
  box?: Box;
  tone?: TextTone;
  /** Los campos propios de la plantilla visual, por id: los que declara su `<meta name="campos">`. */
  fields?: Record<string, string>;
  /** El diseño de la plantilla visual que eligió el productor para la lámina (id de la lámina del diseño); sin él, el de su lugar. */
  design?: string;
};

/** Un texto de la pieza sin sus marcas de énfasis. */
export const plainText = (text = ''): string => text.replace(/\[\[|\]\]/g, '').trim();

/** Lo que se lee en una lámina, línea a línea y sin las marcas de énfasis. */
export const slideLines = ({ kicker, title, body }: Slide): string[] => [kicker, title, body].map(plainText).filter(Boolean);

/** El tono del texto sobre la foto de una story: claro sobre un panel oscuro u oscuro sobre uno claro, para el contraste. */
export type TextTone = 'claro' | 'oscuro';
export type Word = { text: string; start: number; end: number };
/** Un rectángulo libre en px del lienzo 1080×1920 donde la plantilla del reel grabado encaja un texto. */
export type Box = { x: number; y: number; w: number; h: number };
export type Transcript = { duration: number; words: Word[] };
/** Una regla de una base que el agente aplicó; `base` es la ruta de la base en el workspace, como `bases/voz-y-tono.md`. */
export type AppliedRule = { base: string; rule: string };
/** El guion por beats de un video hecho antes de la composición en carpeta: se conserva y se lee, no se escribe. */
export type Guion = { beats: { role: string; text: string; cta: string; seconds: number }[] };
/** La propuesta de composición de un video, en texto libre. Qué partes tiene lo decide la skill que la escribe. */
export type Propuesta = { titulo: string; texto: string }[];

export type Figure = { text: string; source: string };

/**
 * Lo que propone Claude para el visual de la pieza: las láminas de una plantilla o el guion y la propuesta de un video.
 * Las versiones de video hechas con el motor anterior guardan además campos que nadie lee; solo `guion` se conserva.
 */
export type Spec = {
  figures?: Figure[];
  template: string;
  slides: Slide[];
  script: string;
  rules?: AppliedRule[];
  guion?: Guion;
  /** Las tomas que la persona necesita grabar; vacío si no graba nada. */
  tomas?: string;
  /** La propuesta de composición: la persona la edita y la aprueba con el guion. */
  propuesta?: Propuesta;
  /** Las plantillas de las que partió esta versión, como `plantilla:<id>-v<n>`, según quien la compuso. */
  templates?: string[];
  /** Los sonidos de Sonidos que el productor eligió para esta versión: su procedencia queda en la biblioteca. */
  sounds?: string[];
  /** La procedencia y la licencia de los sonidos del video publicado, fijadas al limpiar la pieza: no dependen de Sonidos. */
  credits?: SoundCredit[];
};

/**
 * A qué parte de la pieza apunta una anotación; un número es la lámina N, desde 1, o el beat N del guion en un video
 * de antes. Un canal (`perfil/red`) es el copy de ese canal; `copy`, todos.
 */
export type AnnotationTarget = 'general' | 'copy' | 'guion' | number | ChannelId;
/**
 * `at`, si lo hay, es el instante del MP4 en segundos al que se refiere la anotación, y `version`, la de la pieza en que se
 * vio: dice de qué MP4 es. `scoped`: la persona confirmó en la
 * tarjeta que solo cambia su lámina, y quien compone no puede ampliarlo. `keepsScript`: confirmó que el guion
 * del video no cambia. Solo los pone el servidor.
 */
export type Annotation = { target: AnnotationTarget; text: string; at?: number; version?: number; scoped?: true; keepsScript?: true };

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
  /** Conversaciones o inscripciones que generó la pieza; las carga una persona a mano. Null mientras no se registren. */
  conversions: number | null;
  /** El perfil dueño: el perfil cuya estrategia, fichas y plantillas usa la pieza. */
  profile_id: string;
  /** El hilo y el mensaje que pidieron la pieza; null en las que no nacieron en una conversación. */
  conversation_id: string | null;
  message_id: number | null;
  scheduled_at: string | null;
  status: Status;
  /**
   * Cuándo se aprobó la preproducción (guion, mensaje, copy y campos); null mientras no se aprueba. Producir
   * la primera versión exige esta aprobación: sin ella, producir la pieza es preproducirla.
   */
  approved_at: string | null;
  /** La duración objetivo de una pieza de video, en segundos, dentro del rango de su formato; null sin proponer. */
  target_seconds: number | null;
  /** El tema de un video hecho con el motor anterior: conserva su procedencia. Los de ahora guardan `spec.sounds`. */
  music_id: string | null;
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
  /**
   * La huella de los insumos con que se aprobó la pieza: producir, revisar y reproducir leen de ellos y no del perfil
   * actual. Null antes de aprobar y en las piezas aprobadas antes de conservarlos, que leen el perfil actual.
   */
  insumos: string | null;
  /**
   * Cuándo terminó la vida de la pieza: publicada en todos sus canales. Se borran sus insumos y todo lo que generó salvo
   * el archivo que usan sus publicaciones: enseguida en un video, pasado `FIN_DE_VIDA_MS` en lo demás. Null mientras sigue viva.
   */
  finished_at: string | null;
  /** El archivo terminado que adjuntó la persona, si la pieza es ese archivo; null en las que se producen. */
  final_file: FinalFile | null;
  /** Cuándo se borraron sus insumos y archivos intermedios: desde entonces sus versiones no se reproducen. */
  cleaned_at: string | null;
  created_at: string;
  updated_at: string;
};

/** Un texto de un destino: el copy o su primer comentario. */
export type TextField = 'copy' | 'first_comment';
/** Lo que se mide de un video terminado para saber si una red lo recibe. */
export type VideoFacts = { width: number; height: number; codec: string; audio: string | null; fps: number; /** Datos por segundo del video, en bits. */ bitrate: number };

/** Otra versión de un video terminado: un tramo (`from` y `to`, en segundos) o el video entero convertido (los dos en null). */
export type VideoVersion = { asset: string; bytes: number; seconds: number; video: VideoFacts; from: number | null; to: number | null };

/** La versión que la persona confirmó y se está preparando. `original` vuelve al archivo como llegó. */
export type VideoRequest = { channels: ChannelId[]; version: 'tramo' | 'completo' | 'original'; from: number; seconds: number };
/** El hilo donde se confirmó: ahí aparece el resultado. */
export type VideoMaking = VideoRequest & { conversation_id: string };

/** Un instante de un video como lo lee la persona: 1:05. */
export const clockTime = (seconds: number): string => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

/**
 * Un archivo que la persona adjuntó ya hecho y sale tal cual, sin producción. Guarda lo que se midió al recibirlo y lo
 * que se pidió y falta por confirmar.
 */
export type FinalFile = {
  /** El adjunto del que salió. */
  attachment: string;
  name: string;
  bytes: number;
  /** La copia en JPG para las redes que no reciben la imagen original. No existe si ningún destino la necesitó. */
  jpeg?: { asset: string; bytes: number };
  /** Las medidas de una imagen; null en un video. */
  size: { width: number; height: number } | null;
  /** La duración de un video; null en una imagen. */
  seconds: number | null;
  /** Falta en una imagen y en los videos que llegaron antes de medirse. */
  video?: VideoFacts;
  /** Los destinos que reciben otra versión del video. Los demás reciben el original. */
  versions?: Record<ChannelId, VideoVersion>;
  /** La versión que se está preparando. */
  making?: VideoMaking;
  /** Cuándo pidió la persona que saliera, sin confirmar: «ahora» o la fecha y la hora locales. Null si no dijo o ya se confirmó. */
  when: string | null;
  /** Los textos que faltan, con lo que decían al pedirlos: el que ya dice otra cosa dejó de faltar. */
  waiting: { channel: ChannelId; field: TextField; was: string }[];
};

/** Lo que espera una pieza terminada que no es de video antes de borrar sus insumos y archivos intermedios: reintentos y restauraciones. */
export const FIN_DE_VIDA_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Un recurso del perfil tal como quedó en los insumos: su versión, la huella de sus bytes y si estaba en la biblioteca
 * (`listed`) o solo lo nombraba una plantilla.
 */
export type InsumoRecurso = { resource: VisualResource; sha256: string; listed: boolean };

/** Un archivo auxiliar de una skill tal como quedó en los insumos: su huella, de quién era y su versión en el historial. */
export type SkillFile = { sha256: string; origin: 'perfil' | 'general'; version: number | null };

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
  /**
   * Los auxiliares de cada skill, por nombre de skill y ruta relativa a su carpeta. No existe en los insumos fijados antes
   * de conservarlos: esos no tienen auxiliares.
   */
  skill_files?: Record<string, Record<string, SkillFile>>;
  /** Los recursos de la biblioteca y los que nombran las plantillas, por `<id>-v<n>`. */
  resources: Record<string, InsumoRecurso>;
  /** Las plantillas que cita la pieza, cada una en su versión, por `plantilla:<id>-v<n>`. */
  templates?: Record<string, string>;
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
  /** Lo que se ve en ella. De una versión de láminas las imágenes se conservan, para compararlas. */
  assets: string[];
  created_at: string;
};
/**
 * Una versión de las láminas o del video de una pieza que se ve distinta de la anterior. `usable`: se puede volver a ella.
 * `from`: la primera versión con esos archivos; hasta `iteration` solo cambió el copy.
 */
export type Look = Pick<ItemVersion, 'iteration' | 'assets'> & { from: number; usable: boolean };

/**
 * Lo que guarda una versión para reproducirse: la composición final (con los archivos que lee como `insumo:<archivo>`)
 * o la foto de fondo de la story (el texto, su caja y su tono van en el plan).
 */
export type Reproduccion = { backdrop?: string };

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
 * (guion para grabar, espera del video y composición sobre él).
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
 * El motion con voz en off: la persona graba su voz leyendo el guion y la composición la sigue. Sin voz, el motion se
 * produce directo. Sigue siendo motion: no se vuelve reel.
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
 * La plantilla con que se dibujaba una pieza antes de componerse en su carpeta.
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

/** Si la anotación es del copy: el de todos los canales (`copy`) o el de uno (`perfil/red`). */
export const isCopyAnnotation = ({ target }: Annotation): boolean =>
  target === 'copy' || (typeof target === 'string' && CHANNEL_ID.test(target));

/** Si las anotaciones piden solo cambios de copy: lo audiovisual de la pieza queda tal cual. */
export const onlyCopy = (annotations: Annotation[]): boolean => annotations.length > 0 && annotations.every(isCopyAnnotation);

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

/** La pieza usa auxiliares de skills que no son los de cuando se aprobó, porque entonces no se conservaban. */
export const UNPINNED_EVENT = 'auxiliares';
export const RENEWED_EVENT = 'renovacion';
export const UNPINNED_WARNING = 'Si la cambias, se usarán las referencias de hoy.';

/** El aviso de auxiliares sin fijar que todavía rige, o null. Aprobar otra vez o renovar las instrucciones lo cierra. `events` va del más nuevo al más viejo. */
export function unpinnedWarning(events: ItemEvent[]): string | null {
  const last = events.find(({ kind }) => kind === UNPINNED_EVENT || kind === RENEWED_EVENT || kind === 'aprobacion');
  // Los avisos guardados antes traen un texto largo: se dice siempre la línea de ahora.
  return last?.kind === UNPINNED_EVENT ? UNPINNED_WARNING : null;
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

/** Una llamada al modelo dentro de una respuesta de Claude Code: cuándo llegó y cuánto leyó, sin caché, de caché y para guardar en ella. `helper`: el ayudante que la hizo, si no fue quien responde. */
export type ModelCall = { at_ms: number; input: number; cache_read: number; cache_write: number; helper?: string };
/** Un subagente que Claude Code abrió mientras respondía: la llamada con que se le pidió y su nombre. Lo que gasta va en el total de esa respuesta. */
export type AgentHelper = { id: string; agent: string };
/** Cómo respondió Claude Code, llamada por llamada. Sale de lo que ya informa mientras trabaja: no le pide nada más. */
export type AgentTrace = {
  /** El modelo y la versión de Claude Code con que arrancó; vacíos si no llegó a arrancar. */
  model: string;
  version: string;
  calls: ModelCall[];
  /** Cuántas veces repitió una llamada porque la API no respondió. */
  retries: number;
  /** Cuánto conserva la API lo que guardó en caché, en minutos. */
  cache_minutes: number;
  helpers?: AgentHelper[];
};

/** Lo que un modelo recibe además de texto. */
export type Medium = 'imagen' | 'pdf';
/** Lo que admite un modelo en la versión comprobada del adaptador. */
export type ModelCapabilities = { tools: boolean; media: Medium[]; structured: boolean; session: boolean };
/** Un modelo que se puede elegir. `id`: el alias que recibe el adaptador; `resolves`: los que puede informar al usarlo. */
export type OfferedModel = { id: string; name: string; resolves: string[]; efforts: string[]; can: ModelCapabilities };
/** Lo que está instalado para hablar con el proveedor. Sin una versión comprobada no ofrece modelos: rige el de cada agente. */
export type Adapter = {
  name: string;
  version: string;
  models: OfferedModel[];
  /** Si en esta instalación un agente puede trabajar con consola, aislado del servidor. */
  console?: boolean;
};
export type ModelChoice = { model: string; effort: string };
/** Lo que se eligió para un turno, con el nombre que tenía el modelo al elegirlo. */
export type TurnChoice = ModelChoice & { name: string };
/** Con qué se pidió una respuesta y con qué modelo salió. `effective`, null si no se pudo confirmar; `requested`, vacío si el agente no dice cuál. */
export type TurnModel = { requested: string; effort: string; effective: string | null; substituted: boolean };
/** Lo que se puede elegir para el siguiente mensaje, y con qué responde el agente si no se elige nada. */
export type ModelOptions = { default: ModelChoice; models: OfferedModel[] };

export const SESSION_STARTS = ['sin-sesion', 'nueva', 'retomada', 'rehecha'] as const;
/** Una respuesta de un agente dentro de una ejecución: una ejecución puede pedir varias. `reason`: por qué se rehízo la sesión. */
export type AgentRun = {
  id: number;
  job_id: string;
  at: string;
  agent: string;
  /** El modelo que se pidió; vacío si el agente no dice cuál. */
  requested: string;
  /** El que informó Claude; vacío si no lo informó. */
  model: string;
  effort: string;
  version: string;
  session: (typeof SESSION_STARTS)[number];
  reason: string;
  /** Cuántos caracteres de lo guardado volvieron al rehacer la sesión. */
  recovered: number;
  ok: boolean;
  retries: number;
  /** 0 también si no se informó: lo dice `reported`. */
  cost_usd: number;
  duration_ms: number;
  output_tokens: number;
  calls: ModelCall[];
  /** El intento de la ejecución en que se pidió; null en las de antes de anotarlo. */
  attempt: number | null;
  /** La ayuda que respondía, si se la pidió la app en nombre del agente. Gasta aparte. */
  helper: string | null;
  helpers: AgentHelper[];
  /** Si Claude Code informó lo que gastó. */
  reported: boolean;
};
/** Lo que hizo un agente en los últimos días, para ver de un vistazo si falla, tarda o gasta más. */
export type AgentSummary = {
  agent: string;
  runs: number;
  failed: number;
  retries: number;
  cost_usd: number;
  /** La mitad de sus respuestas tardó menos que esto. */
  median_ms: number;
  /** Qué parte de lo que leyó salió de la caché, de 0 a 1. */
  cached: number;
  /** Cuántas veces se rehízo una sesión en lugar de retomarla. */
  rebuilt: number;
};
/** Lo que ocupaba la conversación en su última llamada, sin contar a quien ayudó. */
export function contextTokens(calls: ModelCall[]): number {
  const last = calls.findLast(({ helper }) => !helper);
  return last ? last.input + last.cache_read + last.cache_write : 0;
}

/** La ejecución falla de una vez: la cola no la reintenta, porque reintentarla no cambiaría el resultado. */
export class FinalError extends Error {}

/**
 * El agente se cortó por uno de sus topes (turnos, tiempo o presupuesto). La cola no lo reintenta sola: volvería a gastar
 * hasta el mismo tope. Lo hecho se conserva y la persona decide si continúa.
 */
export class LimitReachedError extends FinalError {}

/** El modelo elegido ya no sirve para el turno. El mensaje es para la persona. */
export class ModelError extends FinalError {}

/** El proveedor respondió con un modelo que no es el elegido. */
export class ModelSubstitutedError extends ModelError {}

/** La sesión que se quiso retomar ya no está o ya no cabe: el trabajo se reconstruye desde lo guardado. */
export class SessionLostError extends Error {}

/** El proveedor no tiene una sesión válida en este servidor: hace falta iniciarla allí. */
export class ProviderAuthError extends Error {}

/** El agente terminó bien, pero respondió con texto y no con el JSON pedido. `text` es lo que dijo. */
export class PlainAnswerError extends Error {
  readonly text: string;
  constructor(message: string, text: string) {
    super(message);
    this.text = text;
  }
}

export type Job = Usage & {
  id: string;
  action: Action;
  agent: string;
  item_id: string | null;
  /**
   * En una producción, la versión guardada que se reproduce; null en cualquier otra ejecución. En una corrección (`revise`)
   * solo lo llevan las guardadas de cuando se regeneraba una parte de la pieza: el copy o una lámina.
   */
  target: 'copy' | number | null;
  status: JobStatus;
  attempts: number;
  run_after: string;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  item_title?: string | null;
};

export type JobEvent = {
  id: number;
  job_id: string;
  at: string;
  kind: string;
  name: string;
  body: string;
  /** La llamada a una herramienta, igual en su resultado. */
  call: string | null;
  /** De quién es, si lo hizo alguien a quien el agente pidió ayuda: la llamada con que se la pidió. */
  helper: string | null;
};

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

/** Cuándo despierta el coordinador de un perfil y con qué objetivo. No fija cuánto se publica ni cuándo sale una pieza. */
export type Routine = {
  id: string;
  profile_id: string;
  name: string;
  goal: string;
  /** Los días en que corre, 0 = domingo, en el reloj de la app. */
  days: number[];
  time: string;
  enabled: boolean;
  /** Desde cuándo cuenta: lo que tocaba antes ya corrió, estaba en pausa o era de otro horario. */
  since: string;
  /** El hilo donde el coordinador trae sus propuestas; null hasta la primera. */
  conversation_id: string | null;
  created_at: string;
};
/** `next_at`: cuándo vuelve a correr; null si está en pausa. */
export type RoutineView = Pick<Routine, 'id' | 'name' | 'goal' | 'days' | 'time' | 'enabled' | 'conversation_id'> & { timezone: string; next_at: string | null };
/** La rutina que propone una tarjeta. `profile`: el nombre del perfil. */
export type RoutineCard = Pick<Routine, 'name' | 'goal' | 'days' | 'time' | 'enabled'> & { profile: string; timezone: string };

/** Lo que el ciclo de vida permite hacer con una pieza en su estado actual. */
export type Allowed = {
  moves: Status[];
  runs: PieceAction[];
  content: boolean;
  format: boolean;
  date: boolean;
  footage: boolean;
  conversions: boolean;
  /** La preproducción está lista para aprobarse. */
  approve: boolean;
  /** La preproducción de una story con su foto se aprueba tal cual: se publica la foto sola, sin producirla. */
  as_is: boolean;
  /** Las instrucciones fijadas de la pieza se pueden cambiar por las de ahora. */
  renew: boolean;
};

/** Una pieza tal como la entrega la API. */
export type ItemView = Item & {
  allowed: Allowed;
  /**
   * Las versiones guardadas con su plan y sus insumos, de la primera a la última: las que se reproducen sin Claude. Una
   * pieza aprobada antes de conservar sus insumos no tiene; produce y ajusta con el perfil actual (`perfil_actual`).
   */
  versions: Pick<ItemVersion, 'iteration' | 'created_at'>[];
  /** Aprobada sin insumos conservados: la producción lee el perfil actual y sus versiones no se reproducen igual. */
  perfil_actual: boolean;
  /** El rango de duración del formato de video de la pieza, si es de video y su perfil lo define. */
  duration_range: Range | null;
  /** El nombre del perfil dueño. */
  owner: string;
  /** Dónde sale la pieza: un canal por publicación, con su estado. */
  active_channels: ItemChannel[];
  events?: ItemEvent[];
  jobs?: Job[];
  /** Uso acumulado de las ejecuciones de la pieza. */
  cost?: Usage;
  /** Las publicaciones de la pieza, una por canal activo. */
  publications?: Publication[];
  /** Todas las versiones del texto de sus canales, de la primera a la última. */
  copy_versions?: CopyVersion[];
  /** Solo en el detalle: el informe del texto en uso de cada destino que falta por salir, por `perfil/red`. Falta con la revisión del copy apagada. */
  copy_reports?: Record<string, CopyReport>;
  /** Solo en el detalle: la revisión de los archivos de cada destino, por `perfil/red`. Falta con el agente `critico` apagado. */
  media_reports?: Record<string, MediaReport>;
  /** Solo en el detalle: la pieza de la que sale y las que salieron de ella. */
  links?: ItemLinks;
  /** Solo en el detalle, las versiones de sus láminas, de la primera a la de ahora. */
  looks?: Look[];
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
  /** Algunas redes omiten estos conteos. Analítica anterior conserva su valor numérico. */
  unreported?: ('likes' | 'comments')[];
  /** Instante de lectura de esta publicación si la red actualiza su historial por partes. */
  measuredAt?: number;
};

/** Lo que una red puede decir de una publicación. */
export const METRICS = ['likes', 'comments', 'reach', 'saved', 'shares', 'views'] as const;
export type Metric = (typeof METRICS)[number];
export type MetricCounts = Record<Metric, number | null>;

/** Las cifras que la red entregó. La que no dio queda en null: no es un cero. */
export function metricCounts(media?: MediaInsight): MetricCounts {
  const missing = new Set<string>(media?.unreported);
  return Object.fromEntries(METRICS.map((key) => {
    const value = media?.[key];
    return [key, typeof value === 'number' && Number.isFinite(value) && !missing.has(key) ? value : null];
  })) as MetricCounts;
}

export const PERFORMANCE_DIMENSIONS = ['hook', 'situation', 'pillar', 'format', 'cta'] as const;
export type PerformanceDimension = (typeof PERFORMANCE_DIMENSIONS)[number];
/**
 * Cómo se mide el rendimiento reciente, de la planificación del perfil: cuántos días mira hacia atrás desde la
 * fecha de publicación en Instagram, cuántas piezas van en las mejores y en las peores, y con menos de cuántas
 * piezas medidas en esos días avisa que la muestra es chica (para otro período el umbral se escala).
 */
export type PerformanceSettings = Pick<Planning, 'performance_days' | 'performance_ranking' | 'performance_min_sample'>;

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
 * El rendimiento reciente, para los informes. Cuenta las piezas publicadas
 * en los últimos `days` días que tienen métricas de Instagram.
 */
export type Performance = {
  days: number;
  pieces: number;
  /** Las de mejor tasa, de la mejor hacia abajo. */
  best: RankedPiece[];
  /** Las de peor tasa sin repetir las mejores, de la peor hacia arriba. */
  worst: RankedPiece[];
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

export function rankPerformance(published: { item: Item; metrics: MediaInsight }[]): RankedPiece[] {
  return published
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
}

/**
 * Cruza las piezas con las métricas de Instagram por el permalink de sus publicaciones y calcula el rendimiento de las
 * publicadas en los últimos `days` días (por defecto, los de `settings`): las mejores y peores por (guardados +
 * compartidos) / alcance, los totales, las conversiones registradas y el aviso de muestra chica. Sin
 * alcance, la pieza cuenta en los totales pero no entra al ranking.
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
  const ranked = rankPerformance(published);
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
  /** Permalinks que la red marcó como inaccesibles al consultar la publicación. */
  inaccessible?: string[];
  /** La red dejó de contestar: faltó una parte, o todo, y entonces lo que hay es de la lectura anterior. */
  unanswered?: 'parte' | 'todo';
  warning: string;
};

/** Cuántos días de publicaciones muestra Analítica. */
export const ANALYTICS_DAYS = 30;

/** Una publicación en Analítica, con lo que la red dijo de ella. */
export type AccountPost = {
  /** El identificador que le dio la red. */
  id: string;
  /** La pieza de la que salió; null si no se publicó desde la app. */
  item: string | null;
  format: Format | null;
  title: string;
  /** El primer archivo de la pieza. */
  cover: string | null;
  /** La imagen que entrega la red; vacía si no la da. */
  thumbnail: string;
  permalink: string;
  metrics: MetricCounts;
};

/** Lo que devuelve GET /api/insights: lo publicado en un canal en los últimos `ANALYTICS_DAYS` días y sus cifras acumuladas. */
export type AccountResults = {
  readAt: number;
  /** Null si la app no los lee de esa red. */
  followers: number | null;
  posts: AccountPost[];
  /** Por qué son las cifras de la lectura anterior y no de ahora: la red no contestó o la cuenta está desconectada. */
  stale: 'red' | 'cuenta' | null;
  /** Lo que la red avisó que faltó en la lectura. */
  warning: string;
  /** Lo que faltó puede llegar si se vuelve a pedir. */
  unanswered: boolean;
};

/** Lo que devuelve GET …/publications/:profile/:network/results: lo acumulado de una publicación de una pieza. */
export type PublicationResults = {
  /** Null mientras la red no haya dado ninguna cifra. */
  metrics: MetricCounts | null;
  readAt: number | null;
  /**
   * Por qué no son de ahora, si es que hay: la red no contestó, la cuenta en que salió no está conectada, o la red ya no
   * muestra la publicación.
   */
  trouble: 'red' | 'cuenta' | 'retirada' | null;
};

/** Las listas editoriales que cada perfil tuvo hasta #236. Solo las conoce la migración que las retira (editorial.ts). */
export type Taxonomy = {
  pillars: string[];
  services: string[];
  funnel: string[];
  ctas: string[];
  hooks: string[];
  situations: string[];
};

/** Un dato de la configuración editorial anterior: una de sus listas o la frecuencia de la planificación. */
export type EditorialField = keyof Taxonomy | 'frequency';
export const EDITORIAL_LABEL: Record<EditorialField, string> = {
  pillars: 'Pilares',
  services: 'Servicios',
  funnel: 'Etapas del embudo',
  ctas: 'Llamadas a la acción',
  hooks: 'Ganchos',
  situations: 'Situaciones',
  frequency: 'Frecuencia',
};
/**
 * Qué pasó con un dato al recuperarlo como contexto del perfil: `migrado` está en su estrategia o en su ficha,
 * `omitido` no hacía falta y `pendiente` espera que la persona lo resuelva; hasta entonces no rige nada.
 */
export type EditorialEntry = {
  field: EditorialField;
  value: string;
  state: 'migrado' | 'omitido' | 'pendiente';
  reason: string;
  /** El archivo de la ficha que la persona eligió para un servicio, si no es el de su nombre. */
  linked?: string;
  /** La ficha vigente de un servicio: su referencia, quién escribió esa versión y hasta cuándo valen sus datos. */
  sheet?: { ref: string; version: number; origin: VersionOrigin; at: string; valid_until: string[] };
};
/** Lo que devuelve GET /api/profiles/:id/editorial: el balance de la migración de un perfil y su original. */
export type EditorialBalance = {
  state: 'sin migrar' | 'en curso' | 'hecho' | 'revertido';
  at: string | null;
  /** Las listas de antes, completas; null si no había. */
  original: Partial<Taxonomy> | null;
  entries: EditorialEntry[];
  /** Tras revertir: la persona había cambiado lo migrado y su estrategia se dejó como estaba. */
  kept: boolean;
};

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
  /** Cuántas cuentas hay conectadas entre todos los perfiles. */
  accounts: number;
  timezone: string;
  paused: string;
};

/** Un error de lo que mandó la persona (datos inválidos): responde 400 y no es un fallo del servidor. */
/** Un pedido inválido (400), sobre algo que no existe (404) o que choca con lo que ya existe (409). */
export class InputError extends Error {
  readonly code: 400 | 403 | 404 | 409;
  constructor(message: string, code: 400 | 403 | 404 | 409 = 400) {
    super(message);
    this.code = code;
  }
}

/**
 * Las herramientas que un agente puede declarar en su archivo: leer, buscar y la web. Escribir archivos y la consola no se
 * declaran: las da la app, con una carpeta y dentro de la sala (ver SEGURIDAD.md).
 */
export const SAFE_TOOLS = ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Skill'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Lo que el frontmatter de un agente fija para su ejecución; lo inválido se omite. */
export type AgentSettings = {
  tools: string[];
  /** Los agentes a los que puede pedir ayuda. */
  subagents?: string[];
  model?: string;
  maxTurns?: number;
  effort?: string;
  /** Lo que dura una ejecución, en minutos. */
  maxMinutes?: number;
  /** Lo que gasta una ejecución, en dólares. */
  maxBudgetUsd?: number;
  /** Solo lo leen los agentes que la app puede no llamar: hoy, la mirada nueva sobre la pieza terminada. */
  enabled?: boolean;
};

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

/** El uso promedio del procesador en los 15 minutos que empiezan en `at`. */
export type ServerSample = { at: number; cpu: number };

/** Lo que devuelve GET /api/server: lo que se mide en la máquina. El procesador, de 0 a 1; lo demás, en bytes. */
export type ServerSnapshot = {
  cpu: { used: number; cores: number; load: number };
  memory: { used: number; total: number };
  disk: { total: number; used: number; media: number; workspace: number; database: number };
  egress: { month: string; bytes: number };
  uptime: number;
  jobsToday: number;
  warnings: string[];
  /** Las últimas 24 horas. Faltan los tramos en que la app estuvo apagada. */
  history: ServerSample[];
};

/** Las redes donde un perfil puede tener canal. */
export const NETWORKS = ['instagram', 'linkedin'] as const;
export type Network = (typeof NETWORKS)[number];
export const NETWORK_LABEL: Record<Network, string> = { instagram: 'Instagram', linkedin: 'LinkedIn' };
/** Cuántas láminas admite un carrusel en cada red: Instagram, lo que publica su API; LinkedIn, las páginas de un documento. */
export const MAX_SLIDES: Record<Network, number> = { instagram: 10, linkedin: 300 };
/** Por qué un carrusel de `count` láminas no puede salir en esas redes, o vacío. */
export function carouselProblem(count: number, networks: Network[]): string {
  const short = networks.find((network) => count > MAX_SLIDES[network]);
  return short ? `${NETWORK_LABEL[short]} admite hasta ${MAX_SLIDES[short]} láminas y el carrusel tiene ${count}.` : '';
}
/** Cómo se nombra una cuenta. La que viene de las variables del servidor no trae nombre. */
export const accountName = ({ network, username }: { network: Network; username: string | null }): string =>
  !username ? 'Cuenta conectada' : network === 'instagram' ? `@${username}` : username;
export function isNetwork(value: string): value is Network {
  return (NETWORKS as readonly string[]).includes(value);
}

/** Una cuenta de una red tal como la entrega su conexión: con qué token se publica y hasta cuándo. */
export type Account = {
  accountId: string;
  username: string;
  avatar: string;
  token: string;
  expiresAt: number | null;
  /** Los permisos que dio la persona, como los nombra la red; ausente si la red no los informa o la cuenta es de antes de guardarlos. */
  scopes?: string[];
};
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
/** `figures`: las cifras que declaró quien acaba de escribirlo; sin él, el texto ya estaba. */
export type ChannelCopy = { channel: string; copy: string; first_comment: string; figures?: Figure[] };

/** Estados de una publicación, independientes del estado de la pieza. */
/** `por-comprobar`: se le pidió a la red y no se supo si salió. No se repite hasta averiguarlo. */
export const PUBLICATION_STATUSES = ['programada', 'publicando', 'publicada', 'esperando-reconexion', 'por-comprobar', 'error'] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];
/** Lo que hace falta para averiguar en la red si salió un envío cuya respuesta no llegó. */
export type Submission = {
  /** Cuándo empezó o, si ya se le pidió a la red que lo publicara, cuándo se le pidió. */
  at: string;
  /** A qué cuenta. */
  account: string;
  /** Si ya se le pidió a la red que lo publicara: antes de eso no pudo salir. */
  sent: boolean;
  /** Con qué lo reconoce la red, si le dio un identificador antes de publicarlo. */
  ref: string | null;
  /** Cuántas veces se comprobó. */
  checks: number;
  /** La red no deja comprobarlo con esa cuenta: lo dice la persona. */
  unreadable?: true;
};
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
  /** Con qué la identifica su red, una vez publicada. */
  external_id: string | null;
  /** El último envío; null si nunca se envió. */
  submission: Submission | null;
  /** La salida aprobada que envía: se fija al aprobar y se conserva en reintentos y reconexiones. `null` hasta entonces. */
  assets: string[] | null;
  /** El PDF aprobado de un carrusel de LinkedIn: se fija y se conserva igual que `assets`. Su nombre lleva la huella de sus bytes. */
  document: string | null;
  /** Cuál de las versiones guardadas del texto es `copy`; null si el canal todavía no tiene texto. */
  copy_version: number | null;
  /** Cambia con cada cambio del texto en uso o de su aprobación, también si sigue en la misma versión. Quien escribe dice cuál veía. */
  revision: number;
  /** Con qué formato sale por aquí un archivo terminado, si no es el de la pieza. */
  format: Format | null;
  /** Lo que sale por aquí cambió, o se sumó, después de aprobarse la pieza: no sale hasta que se apruebe otra vez. */
  withdrawn: boolean;
  /** La cuenta para la que se aprobó; null si no había ninguna conectada o se aprobó antes de guardarla. */
  approved_account: string | null;
  /** La cuenta en que salió; null si todavía no sale o salió en Instagram antes de guardarla. */
  published_account: string | null;
  created_at: string;
  updated_at: string;
};

/** Si ya está en la red, está saliendo o pudo haber salido: no se cambia, no se quita y no se manda otra vez. */
export const isSent = ({ status }: Pick<Publication, 'status'>): boolean => status === 'publicada' || status === 'publicando' || status === 'por-comprobar';
/** Terminó sin salir, o sin saberse si salió: falta resolverlo. */
export const isUnresolved = ({ status }: Pick<Publication, 'status'>): boolean => status === 'error' || status === 'por-comprobar';
/** Lo que se dice de un destino que no se puede tocar porque salió, o porque pudo salir. */
export const sentNotice = ({ status }: Pick<Publication, 'status'>): string => (status === 'por-comprobar' ? 'todavía no se sabe si salió' : 'ya salió');

/** El formato con que sale la pieza por una publicación. */
export const formatIn = (item: Pick<Item, 'format'>, publication: Pick<Publication, 'format'>): Format => publication.format ?? item.format;

/** Una versión del texto de una pieza en un canal. Se numeran por canal, desde 1. */
export type CopyVersion = {
  profile_id: string;
  network: Network;
  number: number;
  copy: string;
  first_comment: string;
  /** La versión de la que partió; null en la primera. */
  base: number | null;
  author: 'persona' | 'agente';
  /** Lo que se pidió para escribirla; vacío si no fue un pedido del chat. */
  request: string;
  /** El encargo que la escribió, si salió de uno. */
  assignment_id: string | null;
  /** Las cifras que declaró quien la escribió, cada una con su fuente; null si nadie declaró nada de este texto. */
  figures: Figure[] | null;
  created_at: string;
};
/** Una versión concreta del texto de un canal: de dónde parte una corrección o qué abre el visor. */
export type CopyRef = Pick<CopyVersion, 'profile_id' | 'network' | 'number'>;
/** Lo que se lee de una publicación en su red. */
export type CopyText = Pick<Publication, 'copy' | 'first_comment'>;

/** Quién sostiene una comprobación: lo midió el servidor, lo declaró quien produjo o lo opinó otra mirada. */
export type CheckOrigin = 'servidor' | 'productor' | 'juicio';
/** `bloqueo` es técnico e impide confirmar; `aviso` lo decide la persona; `sin-comprobar` nunca equivale a `superada`. */
export type CheckStatus = 'bloqueo' | 'aviso' | 'superada' | 'sin-comprobar' | 'no-aplica';
export type ReviewCheck = {
  /** Los tres primeros son del texto; los demás, de los archivos que salen. */
  aspect: 'limite' | 'cifras' | 'tono' | 'archivo' | 'imagen' | 'audio' | 'visual';
  origin: CheckOrigin;
  status: CheckStatus;
  /** Contra qué se comprobó. */
  rule: string;
  /** Lo mínimo que lo muestra; vacío si no hay. */
  evidence: string;
  /** Qué puede hacer la persona; vacío si nada. */
  action: string;
};
/** Lo que se comprobó del texto de un destino. Vale solo para la huella de su texto, su cuenta, sus fuentes y sus instrucciones. */
export type CopyReport = {
  fingerprint: string;
  checks: ReviewCheck[];
  /** Los documentos que leyó quien juzgó el tono, cada uno con la huella de la versión consultada. Vacío si nadie lo juzgó. */
  documents: { name: string; version: string }[];
};

/** Lo que se midió de un archivo que sale; `damaged` si no se puede abrir. */
export type FileFacts = Pick<FinalFile, 'bytes' | 'size' | 'seconds' | 'video'> | { damaged: true };
/** Lo que consta de los archivos de un destino. Vale solo para la huella de sus bytes: con el mismo nombre y otros bytes, es otro. */
export type MediaReport = Pick<CopyReport, 'fingerprint' | 'checks'>;

/** Una cuenta donde falta que salga la pieza, con el texto exacto que recibiría. */
/** `jpg` y `video`: ese destino recibe la copia en JPG, o esa versión del video, y no el archivo original. */
/** `review` falta con la revisión del copy apagada y en las tarjetas guardadas antes de que existiera el informe. */
/** Si la cuenta dio permiso para escribir el primer comentario. `sin-comprobar`: la red no lo informó. */
export type CommentPermission = 'permitido' | 'sin-permiso' | 'sin-comprobar';
/** Una cuenta que recibe la pieza. Las tarjetas guardadas antes de #296 no traen `files`, `document`, `comment` ni `problems`. */
export type OutputDestination = CopyText & ChannelKey & Pick<Publication, 'copy_version'> & { profile_name: string; username: string; connected: boolean; format: Format; review?: CopyReport; jpg?: true; video?: Pick<VideoVersion, 'asset' | 'from' | 'to'> } & {
  /** Los archivos que recibe. */
  files?: string[];
  /** El PDF que recibe LinkedIn en lugar de las láminas, ya hecho. */
  document?: string;
  /** Solo si lleva primer comentario. */
  comment?: CommentPermission;
  /** Lo que impide que salga por aquí; ausente si nada. */
  problems?: string[];
};
/** Lo que saldría de una pieza si la persona lo confirma: el archivo, su versión y cada cuenta con su texto. */
export type Output = Pick<Item, 'title' | 'format' | 'iteration' | 'assets' | 'scheduled_at'> & {
  /** El perfil dueño. */
  owner: string;
  destinations: OutputDestination[];
  /** Cómo se llama el archivo que adjuntó la persona, si la pieza es ese archivo. */
  file: string | null;
  /** La zona en que se lee la hora. */
  timezone: string;
  /** Cambia con cualquier dato de los de arriba. Quien confirma dice cuál vio. */
  seen: string;
  /** Por qué no se puede confirmar ahora, o null. */
  blocked: string | null;
};

/** Dónde quedó publicada una pieza en un canal. */
export type PublishedLink = { item_id: string; permalink: string };

/**
 * Lo que la persona puede hacer con un destino que no salió: `reintentar` lo manda otra vez, `programar` le pone otra fecha
 * porque la suya venció, `reconectar` renueva su cuenta, `comprobar` pregunta a la red si salió y `decidir` se lo pregunta a
 * la persona, cuando la red no lo dice.
 */
export type Recovery = 'reintentar' | 'programar' | 'reconectar' | 'comprobar' | 'decidir';
/** Un canal activo de la pieza: de quién es, su cuenta, cómo va su publicación y cómo recuperarla. Es el mismo en el hilo, el detalle y la parrilla. */
export type ItemChannel = {
  profile_id: string;
  profile_name: string;
  network: Network;
  username: string;
  avatar: string;
  status: PublicationStatus;
  permalink: string | null;
  /** Por qué no salió; null si salió o todavía no le toca. */
  reason: string | null;
  recovery: Recovery | null;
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

/** Un dato de la app de una red que el admin carga en Ajustes: el secret se guarda pero nunca sale por la API. */
export type AppField = { key: string; label: string; secret: boolean };
/** Una app de una red como la ve Ajustes: de cada dato, el valor solo si no es secreto y si está cargado. */
export type AppView = { id: string; label: string; fields: (AppField & { value?: string; configured: boolean })[] };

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
  metrics?: Record<string, MediaInsight>;
  id: number;
  text: string;
  scope: LearningScope;
  /** El perfil a cuyas piezas llega: uno solo. */
  profile_id: string;
  /** El aprendizaje del que se copió, si antes valía para varios perfiles (#245). */
  copied_from: number | null;
  status: LearningStatus;
  /** La pieza cuyo ajuste lo originó; null si se importó de la base de antes. */
  item_id: string | null;
  item_title: string | null;
  /** Por qué se propuso: lo que pidió la corrección o lo que contó el coordinador. Vacío en los de antes. */
  reason: string;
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
  | 'marca'
  | 'chat'
  | 'memoria';
/** De qué perfil y qué versión de su archivo salió una copia; sin `version` si el original no tenía historial. */
export type VersionSource = { profile: string; version?: number };
/** Las etiquetas de un tema de la biblioteca de sonidos: el enlace de origen respalda la licencia. */
export type MusicTags = { title: string; mood: string; bpm: number | null; duration: number | null; source: string };
/** El tipo de un sonido de la biblioteca: un tema de música o un efecto. */
export const SOUND_KINDS = ['musica', 'efecto'] as const;
export type SoundKind = (typeof SOUND_KINDS)[number];
/** Lo que se guarda de un sonido además de las etiquetas de la música: su clasificación y su licencia. */
export type SoundDetails = { kind: SoundKind; description: string; tags: string[]; author: string; license: string; attribution: string };
/** Descarga el audio de un enlace de una fuente autorizada. */
export type SoundSource = (url: string) => Promise<import('node:stream/web').ReadableStream>;
/** Una importación de un sonido: de dónde llegó y con qué permisos. Un mismo contenido puede tener varias. */
export type SoundImport = { id: string; sound_id: string; name: string; source: string; author: string; license: string; attribution: string; created_at: string };
/** Un tema de música de la biblioteca de sonidos, compartida entre perfiles. `file` es su asset en medios. */
export type MusicTrack = MusicTags & SoundDetails & { id: string; file: string; hash: string; created_at: string };
export type Music = MusicTrack & { url: string };
/** De dónde salió un sonido y con qué licencia, tal como lo conserva la pieza que lo publicó. */
export type SoundCredit = Pick<MusicTrack, 'id' | 'title' | 'author' | 'source' | 'license' | 'attribution'>;
export type SoundEffect = { name: string; url: string };
/** Los sonidos de la Biblioteca: los temas, los efectos de fábrica y los importados. */
export type SoundLibrary = { music: Music[]; effects: SoundEffect[]; imported: Music[] };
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
/** La carpeta de un perfil: sus bases, fichas, templates, skills de sus templates y research. */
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

const dateFormats = new Map<string, Intl.DateTimeFormat>();

/** Un formato de fecha, hecho una sola vez: crearlo cuesta mucho más que usarlo, y el Calendario lo usa cientos de veces al abrir. */
export function dateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify([locale, options]);
  let format = dateFormats.get(key);
  if (!format) dateFormats.set(key, (format = new Intl.DateTimeFormat(locale, options)));
  return format;
}

/** La fecha, el día de la semana (0 = domingo) y la hora que marca el reloj en `timezone`. */
export function localClock(now: Date, timezone: string): { date: string; weekday: number; time: string } {
  const parts = dateFormat('en-CA', {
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

/** La hora de una pieza a la que solo se le ha elegido el día. */
export const DEFAULT_TIME = '12:00';

/** El comienzo del día en curso, en el reloj de `timezone`. */
export const dayStart = (now: Date, timezone: string): Date => zonedToUtc(localClock(now, timezone).date, '00:00', timezone);

/** El lunes a las 00:00 de la semana en curso, en el reloj de `timezone`. */
export function weekStart(now: Date, timezone: string): Date {
  const { date, weekday } = localClock(now, timezone);
  const monday = new Date(Date.parse(`${date}T00:00:00Z`) - ((weekday + 6) % 7) * DAY_MS);
  return zonedToUtc(monday.toISOString().slice(0, 10), '00:00', timezone);
}

/** Los huecos libres y por venir de la planificación, agrupados por su día en `timezone`. */
export function freeSlotsByDay(slots: Slot[], taken: string[], now: Date, timezone: string): Map<string, string[]> {
  const byDay = new Map<string, string[]>();
  for (const iso of freeSlots(slots, taken, now, timezone)) {
    const { date } = localClock(new Date(iso), timezone);
    byDay.set(date, [...(byDay.get(date) ?? []), iso]);
  }
  return byDay;
}

function clockMatches(date: string, time: string, timezone: string): { valid: number[]; before: number } {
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
  // En un día sin cambio de horario los dos desfases dan el mismo instante.
  return { valid: [...new Set([before, after].filter(matches))].sort((a, b) => a - b), before };
}

/**
 * Los instantes en que el reloj de `timezone` marca la fecha `date` (YYYY-MM-DD) a la hora `time` (HH:MM): uno, ninguno
 * si el cambio de horario se la salta, o dos, en orden, si la repite.
 */
export function zonedInstants(date: string, time: string, timezone: string): Date[] {
  return clockMatches(date, time, timezone).valid.map((instant) => new Date(instant));
}

/**
 * El instante en que el reloj de `timezone` marca esa fecha y hora. En un cambio de horario: si la hora se repite, el
 * primer instante; si no existe, se corre hacia adelante.
 */
export function zonedToUtc(date: string, time: string, timezone: string): Date {
  const { valid, before } = clockMatches(date, time, timezone);
  // Sin coincidencia la hora cae en el salto; con el desfase de antes del salto queda corrida hacia adelante.
  return new Date(valid[0] ?? before);
}

/** Lo que se guarda de la fecha y la hora elegidas, o por qué no se puede guardar. */
export type Schedule = { at: string | null; error?: string; warning?: string };

/**
 * Lee la fecha y la hora del reloj de `timezone` sin ajustarlas. `saved` es la programación que ya tiene la pieza; una
 * pieza nueva no la pasa. Mientras no se toquen, se conserva ese instante tal cual.
 */
export function readSchedule(date: string, time: string, timezone: string, now: Date, saved?: string | null): Schedule {
  if (!date && !time) return { at: null };
  if (!date || !time) return { at: null, error: 'Elige la fecha y la hora, o deja las dos vacías.' };
  const kept = saved && toZonedInput(saved, timezone) === `${date}T${time}`;
  const instants = zonedInstants(date, time, timezone);
  const at = kept ? saved : instants[0]?.toISOString();
  if (!at) return { at: null, error: 'Esa hora no existe ese día: el cambio de horario la salta.' };
  const past = new Date(at) < now;
  if (past && !kept && saved !== undefined) return { at: null, error: 'Esa hora ya pasó. Elige una futura.' };
  const warning = [
    past && 'Esa hora ya pasó.',
    instants.length > 1 && `Esa hora ocurre dos veces por el cambio de horario${kept ? '.' : ': se usa la primera.'}`,
  ]
    .filter(Boolean)
    .join(' ');
  return { at, ...(warning && { warning }) };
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

/** Un instante como lo lee una persona en `timezone`: «lunes, 29 de marzo de 2027, 9:00». */
export function spokenDate(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('es', { timeZone: timezone, dateStyle: 'full', timeStyle: 'short', hourCycle: 'h23' }).format(new Date(iso));
}

const DAY_LABELS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
/** «Cada lunes y jueves a las 08:00». */
export function spokenRhythm(days: number[], time: string): string {
  // La semana se lee desde el lunes.
  const names = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((day) => DAY_LABELS[day]);
  const which = days.length === 7 ? 'Todos los días' : `Cada ${new Intl.ListFormat('es').format(names)}`;
  return `${which} a las ${time}`;
}

/** La primera vez que el reloj de `timezone` marca esa hora en uno de esos días después de `after`; null sin días. */
export function nextRun(days: number[], time: string, after: Date, timezone: string): Date | null {
  const { date, weekday } = localClock(after, timezone);
  for (let ahead = 0; ahead <= 7; ahead++) {
    if (!days.includes((weekday + ahead) % 7)) continue;
    const day = new Date(Date.parse(`${date}T00:00:00Z`) + ahead * DAY_MS).toISOString().slice(0, 10);
    const at = zonedToUtc(day, time, timezone);
    if (at > after) return at;
  }
  return null;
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

/** Lo que se puede anotar de la idea de una pieza. Todo es opcional y texto libre: ningún valor sale de una lista (ADR 0012). */
export const EDITORIAL_NOTES = ['pillar', 'service', 'funnel', 'cta', 'hook', 'situation'] as const satisfies readonly (keyof Item)[];
export type EditorialNote = (typeof EDITORIAL_NOTES)[number];

/** Las notas que la pieza lleva escritas; una vacía no se nombra. */
export const writtenNotes = (item: Pick<Item, EditorialNote>) =>
  Object.fromEntries(EDITORIAL_NOTES.flatMap((field) => (item[field] ? [[field, item[field]]] : [])));

/**
 * Valida y normaliza una pieza nueva. El título es obligatorio; el formato admite alias
 * ("video" es reel) y sin formato es post; la fecha, si viene, tiene que ser válida.
 */
export function normalizeNewItem(input: unknown): NewItemResult {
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
      format,
      pillar: text('pillar').trim(),
      service: text('service').trim(),
      funnel: text('funnel').trim(),
      cta: text('cta').trim(),
      hook: text('hook').trim(),
      situation: text('situation').trim(),
      scheduled_at,
      first_comment: text('first_comment'),
      keep_visible: text('keep_visible').trim(),
      story_material: isStoryMaterial(raw.story_material) ? raw.story_material : 'foto',
      voiceover: raw.voiceover === true,
    },
  };
}

/** Límites del copy por destino, consultados el 2026-12-29. */
export const MAX_CAPTION: Record<Network, number> = {
  // https://support.buffer.com/en-us/articles/using-instagram-with-buffer-YSjg2dXFV8
  instagram: 2200,
  // https://www.linkedin.com/help/linkedin/answer/a528176
  linkedin: 3000,
};
export const MAX_HASHTAGS = 30;

/** Lo que impide usar un texto, diga lo que diga: no hay nada escrito o no cabe en la red. */
export function textProblems(copy: string, network: Network): string[] {
  if (!copy.trim()) return ['El copy está vacío.'];
  return copyLimitProblems(copy, network);
}

export function copyLimitProblems(copy: string, network: Network): string[] {
  const max = MAX_CAPTION[network];
  if (copy.length > max) return [`El copy supera el límite de ${NETWORK_LABEL[network]} de ${max} caracteres (tiene ${copy.length}).`];
  if (network === 'instagram' && (copy.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > MAX_HASHTAGS) {
    return [`Instagram recibe hasta ${MAX_HASHTAGS} hashtags.`];
  }
  return [];
}

/** Estructura del formato y límites de publicación. */
export function slideProblem(format: Format, count: number, networks: Network[]): string {
  if (format === 'carrusel') return count < 2 ? 'Un carrusel necesita al menos dos láminas.' : carouselProblem(count, networks);
  if ((format === 'post' || format === 'story') && count !== 1) return `Un ${format} necesita exactamente una lámina.`;
  return format === 'texto' && count ? 'Un texto es solo copy: no lleva láminas.' : '';
}

/** El texto sin tildes ni otras marcas diacríticas: "Situación" → "Situacion". */
const METRIC_NAMES = { likes: 'me_gusta', comments: 'comentarios', reach: 'alcance', saved: 'guardados', shares: 'compartidos', views: 'visualizaciones', conversions: 'conversiones' };
/** Las métricas con el nombre que lee un agente. */
export const namedMetrics = <T>(metrics: Partial<Record<keyof typeof METRIC_NAMES, T>>) =>
  Object.fromEntries(Object.entries(metrics).map(([key, value]) => [METRIC_NAMES[key as keyof typeof METRIC_NAMES], value]));

export function withoutAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '');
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

/** Un archivo del workspace: de qué tipo, cómo se llama y de qué perfil es (sin perfil, de squai). */
export type FileLink = { kind: 'bases' | 'servicios' | 'redes'; name: string; profile?: string };

/**
 * La base de una regla aplicada como archivo: una base o ficha de servicio de un perfil, o las reglas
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
  /** Las claves de antes que ya nadie lee: un documento que las conserva sigue siendo válido. */
  retired?: RegExp;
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
 * Los valores técnicos del video de un perfil. Lo que decide el diseño de cada pieza (guion, gráficos, subtítulos,
 * encuadre, mezcla) vive en las skills y en DESIGN.md: las claves con que lo imponía el motor anterior se ignoran.
 */
export const SISTEMA_DE_VIDEO: ValueSchema = {
  document: 'sistema-de-video.md',
  keys: {
    'duracion.motion': 'rango',
    'duracion.reel-grabado': 'rango',
    'duracion.story-video': 'rango',
    'mezcla.voz-hz': 'numero',
    'mezcla.lufs': 'numero',
    'mezcla.pico-db': 'numero',
    'zona_segura.arriba': 'numero',
    'zona_segura.abajo': 'numero',
    'zona_segura.lados': 'numero',
    'ubicacion.botones_x': 'numero',
    'ubicacion.botones_y': 'numero',
    'motion.partes_excluidas': 'lista',
  },
  retired: /^(guion|graficos|musica|subtitulos|camara)\.|^mezcla\.(cama-db|ducking-db|ataque-s|recuperacion-s|pausa-s|entrada-s|salida-s|efectos-db)$|^ubicacion\.(cta_y|cta_segundos|rebote|flote)$|^motion\.(altura_personaje|piezas_sin_repetir)$/,
  check(values) {
    const problems: string[] = [];
    for (const key of ['zona_segura.arriba', 'zona_segura.abajo', 'zona_segura.lados']) {
      if (values.has(key) && !(values.number(key) >= 0 && values.number(key) < 900)) problems.push(`${key} va de 0 a 900 px.`);
    }
    for (const key of ['ubicacion.botones_x', 'ubicacion.botones_y']) {
      const max = key === 'ubicacion.botones_x' ? CANVAS.width : CANVAS.height;
      if (values.has(key) && (!Number.isInteger(values.number(key)) || values.number(key) < 0 || values.number(key) > max)) {
        problems.push(`${key} debe ser un entero de 0 a ${max} px.`);
      }
    }
    if (values.has('mezcla.voz-hz') && values.number('mezcla.voz-hz') <= 0) problems.push('mezcla.voz-hz es mayor que 0.');
    if (values.has('mezcla.pico-db') && values.number('mezcla.pico-db') > 0) problems.push('mezcla.pico-db no supera 0 dB.');
    return problems;
  },
};

/** Las migraciones históricas conservan la ruta. Las preferencias se leen como parte de la marca. */
export const SISTEMA_DE_DISENO = { document: 'sistema-de-diseno.md' };

/** Los bloques de valores que se validan al guardar su documento. */
export const VALUE_SCHEMAS: readonly ValueSchema[] = [SISTEMA_DE_VIDEO];

export const decimal = (value: number) => String(Math.round(value * 100) / 100).replace('.', ',');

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

/** Un instante del video (`at`, en segundos) que se mira para `element`. */
export type FrameInstant = { element: string; at: number };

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
 * Una cara detectada en un frame, en px del lienzo: su caja y sus 6 puntos en el orden de BlazeFace
 * (ojo derecho, ojo izquierdo, nariz, boca, oreja derecha, oreja izquierda).
 */
export type Face = { box: Box; points: { x: number; y: number }[] };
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
    const { target, text, at, version } = (entry ?? {}) as Record<string, unknown>;
    if (!isAnnotationTarget(target) || typeof text !== 'string') return null;
    if (at !== undefined && at !== null && !isInstant(at)) return null;
    if (version !== undefined && !(isInstant(at) && Number.isInteger(version) && Number(version) >= 1)) return null;
    if (text.trim()) annotations.push({ target, text: text.trim(), ...(isInstant(at) ? { at } : {}), ...(version !== undefined ? { version: Number(version) } : {}) });
  }
  return annotations;
}

/** Qué cuenta un número de anotación: el beat del guion de un video de antes o la lámina de las demás piezas. */
export type AnnotationUnit = 'Escena' | 'Beat' | 'Lámina';

export const annotationUnit = (item: { spec: Pick<Spec, 'guion'> | null }): AnnotationUnit => (item.spec?.guion ? 'Beat' : 'Lámina');

/** Cuántas partes anotables por número tiene la pieza: beats o láminas. */
export function annotatableParts(item: { spec: Pick<Spec, 'guion' | 'slides'> | null }): number {
  return item.spec?.guion?.beats.length ?? item.spec?.slides.length ?? 0;
}

export function annotationLabel(target: AnnotationTarget, unit: AnnotationUnit = 'Lámina'): string {
  if (typeof target === 'number') return `${unit} ${target}`;
  if (target === 'general' || target === 'copy' || target === 'guion') return { general: 'General', copy: 'Copy', guion: 'Guion' }[target];
  return `Copy de ${target}`;
}

/** Las anotaciones como lista, una por línea: "- Lámina 2: texto". */
export function annotationList(annotations: Annotation[], unit: AnnotationUnit = 'Lámina'): string {
  return annotations.map(({ target, text, at }) => `- ${annotationLabel(target, unit)}${at === undefined ? '' : ` en ${instant(at)}`}: ${text}`).join('\n');
}

/** Un instante de un video, en segundos desde el principio. */
export const isInstant = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Un instante del video en minutos, segundos y décimas: 3.5 → "0:03.5". */
export function instant(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`;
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

/** Las láminas, desde 1, a las que se limita una corrección; null si alguna anotación habla de toda la pieza o ninguna de una lámina. */
export function askedSlides(annotations: Annotation[]): number[] | null {
  if (annotations.some(({ target }) => target === 'general')) return null;
  const numbers = [...new Set(annotations.flatMap(({ target }) => (typeof target === 'number' ? [target] : [])))];
  return numbers.length ? numbers.sort((a, b) => a - b) : null;
}

/** «la lámina 2», «las láminas 2 y 4». */
export const spokenSlides = (numbers: number[]): string => `${numbers.length === 1 ? 'la lámina' : 'las láminas'} ${new Intl.ListFormat('es').format(numbers.map(String))}`;

/** Las láminas de `before` con solo las de `numbers` tomadas de `after`; si no trae alguna, queda la que había. */
export const withSlides = (before: Slide[], after: Slide[], numbers: number[]): Slide[] =>
  before.map((slide, index) => (numbers.includes(index + 1) ? (after[index] ?? slide) : slide));

// Las preferencias del catálogo de skills de video, retirado por el ADR 0005: las que guardó cada perfil siguen en la
// base y la actualización 151 las traslada a su DESIGN.md.

/** Las funciones sobre las que un perfil podía decidir. */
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

export const SKILL_FORMATS = ['reel', 'motion', 'story'] as const;
export type SkillFormat = (typeof SKILL_FORMATS)[number];

/** `automatico` la dejaba al productor, `fijo:<id>` usaba esa opción del catálogo y `desactivado` la omitía. */
export type SkillMode = 'automatico' | 'desactivado' | `fijo:${string}`;
export type SkillPreferences = Partial<Record<SkillCategory, SkillMode>>;

/** Las de un perfil: por formato de video y, para cada red, por formato. */
export type ProfileSkillPreferences = {
  formats: Partial<Record<SkillFormat, SkillPreferences>>;
  networks: Partial<Record<Network, Partial<Record<SkillFormat, SkillPreferences>>>>;
};

/** Dónde va cada lámina de la pieza: `{{position}}` de `buildSlideHtml`. */
export type SlidePosition = 'single' | 'first' | 'middle' | 'last';

/** El lugar de la lámina `index` en una pieza de `total` láminas. */
export function slidePosition(index: number, total: number): SlidePosition {
  if (total === 1) return 'single';
  return index === 0 ? 'first' : index === total - 1 ? 'last' : 'middle';
}

/** Para qué se adjunta algo: solo guía, el medio que se quiere publicar, o algo que guardar en la Biblioteca. */
export const ATTACHMENT_USES = ['referencia', 'publicar', 'recurso'] as const;
export type AttachmentUse = (typeof ATTACHMENT_USES)[number];
/** El uso de lo que no adjuntó la persona sino que le entregó el agente. Nadie lo elige. */
export const DELIVERED = 'entregado';
export const MAX_ATTACHMENTS = 10;
/** Lo máximo de cualquier adjunto. Cloudflare rechaza peticiones de más de 100 MB; pasar de ahí pide carga por partes (#204). */
export const ATTACHMENT_MAX_MB = 95;
export const LINK_NOTICE = 'El agente puede leer la página. Si no lo logra, te lo dirá.';
/** Un archivo o enlace que la persona adjuntó en el chat de un perfil, o un archivo que el agente le entregó ahí. En un enlace, `name` es la dirección. */
export type Attachment = {
  id: string;
  profile_id: string;
  /** El mensaje con que se envió; null mientras no se envía. */
  message_id: number | null;
  kind: 'archivo' | 'enlace';
  name: string;
  mime: string;
  size: number;
  use: AttachmentUse | typeof DELIVERED;
};
/** Un adjunto como lo entrega la API: los usos que admite y qué no podrá leer el agente. */
export type AttachmentView = Omit<Attachment, 'profile_id' | 'message_id'> & { uses: AttachmentUse[]; notice: string | null };

/**
 * Lo que un mensaje cita, con la versión que tenía al enviarlo. Con `copy`, cita una versión del texto de un canal.
 * `name`: cómo lo nombra el texto del mensaje (`@Guía`, un enlace), para saber qué se pide de cada cita. `link`: la
 * publicación concreta que se citó, porque cada destino pudo recibir otro archivo. `second`: el instante del
 * video de esa versión.
 */
export type Reference = { kind: 'pieza' | 'recurso'; id: string; version: number; copy?: CopyRef; slide?: number; second?: number; name?: string; link?: string };
/** Algo que se puede citar desde el chat de un perfil. `type`: el formato de la pieza o la clase del recurso. */
export type Mention = Pick<Reference, 'kind' | 'id' | 'version' | 'link'> & { title: string; type: Format | ResourceKind; owner: string; status: Status | null; at: string };
/** Un paso del coordinador: algo que hizo con una herramienta de la app, dicho para la persona. `nota`: lo que dijo antes de darlo. */
export type ActivityStep = { id: number; text: string; status: 'en-curso' | 'hecho' | 'fallido' | 'nota' };
/** Lo que hizo el coordinador para responder un mensaje, mientras responde o ya guardado. */
export type Activity = {
  /** Qué hace ahora. Guardado, en qué quedó si no llegó a responder; null si respondió. */
  now: string | null;
  steps: ActivityStep[];
  /** La respuesta que se está escribiendo, sin validar. Vacía una vez guardada: ahí vale la del mensaje. */
  text: string;
  seconds: number;
};
export type Message = {
  id: number;
  conversation_id: string;
  /** `rutina`: nadie escribió; le tocaba a una rutina y el texto es su objetivo. */
  author: 'persona' | 'coordinador' | 'rutina';
  text: string;
  refs: Reference[];
  attachments: Attachment[];
  /** De un mensaje de la persona: si ya tiene respuesta. Una respuesta nace `respondido`. */
  status: 'pendiente' | 'respondido' | 'fallido';
  error: string | null;
  /** El mensaje de la persona que responde. */
  reply_to: number | null;
  /** De un mensaje de la persona: cómo se respondió. null si es de antes de guardarlo o si nadie lo respondió todavía. */
  activity: Activity | null;
  /** De un mensaje de la persona: el modelo que eligió para responderlo; null si rige el del agente. */
  choice: TurnChoice | null;
  /** De un mensaje de la persona: con qué se respondió. null si es de antes de guardarlo o si no se le ha pedido a nadie. */
  ran: TurnModel | null;
  created_at: string;
};
/** Una sesión del proveedor, la huella del contexto con que se abrió y lo que ha costado hasta ahora. */
export type ProviderSession = { id: string; context: string; spent_usd: number };
/**
 * La sesión de un hilo y cómo quedó tras su última respuesta. `pieces`: la huella de cada pieza que ya conoce, y `work`, la de
 * cada encargo y cada propuesta del hilo. `tokens`: cuánto ocupa. `warm_until`: hasta cuándo la conserva en caché el proveedor.
 */
export type ThreadSession = ProviderSession & {
  pieces: Record<string, string>;
  /** Sin él si es de antes de guardarlo. */
  work?: Record<string, string>;
  tokens: number;
  warm_until: string;
  /** Las piezas, los recursos y los adjuntos del hilo que la sesión pudo leer. Sin él si es de antes de guardarlo. */
  sources?: string[];
};
export type Conversation = {
  id: string;
  profile_id: string;
  title: string;
  session: ThreadSession | null;
  created_at: string;
  updated_at: string;
};

/** Un hilo en la lista de su perfil. */
/** La conversación fija de un perfil, la que se abre en Principal. Su id sale del perfil: existe aunque todavía no tenga mensajes. */
export const principalOf = (profile: Profile['id']): Conversation['id'] => `principal-${profile}`;
export type ConversationSummary = Pick<Conversation, 'id' | 'title' | 'updated_at'> & {
  status: Message['status'];
  /** Si lo último es una propuesta que trajo una rutina y la persona todavía no la decide ni la responde. */
  proposal: boolean;
};
/** Un hilo como lo entrega la API: cada referencia con su título de ahora, o null si el perfil ya no tiene esa pieza. */
/** Una pieza en el registro del hilo. `version`, la que se citó al decidir; `current`, la vigente. */
export type ThreadPiece = { id: string; title: string; version: number; current: number };
type ThreadEntry = { id: string; /** El mensaje de la persona donde se dijo. */ message: number; kind: string; title: string; piece: ThreadPiece | null };
/** Lo decidido en un hilo que ya no cabe entero en una sesión. Se calcula de los mensajes, los encargos y las propuestas; no se guarda. */
export type ThreadRecord = {
  /** `confirmed`: si la persona confirmó algo desde ese mensaje. Si no, el objetivo es una suposición. */
  goal: { message: number; text: string; confirmed: boolean } | null;
  decisions: (ThreadEntry & { outcome: string | null })[];
  pending: ThreadEntry[];
  cited: { message: number; title: string; ref: Reference }[];
};
export type ConversationView = Pick<Conversation, 'id' | 'profile_id' | 'title'> & {
  /** Cuántos mensajes hay antes de los que trae. */
  earlier: number;
  /** null mientras el hilo cabe entero en una sesión. */
  record: ThreadRecord | null;
  messages: (Omit<Message, 'conversation_id' | 'reply_to' | 'refs' | 'attachments'> & {
    refs: (Reference & { title: string | null })[];
    attachments: AttachmentView[];
    cards: Card[];
  })[];
};

/**
 * Un material que se abrió para un trabajo: la versión leída y su relación con el pedido. `saved`, el número de esa versión
 * en el historial del archivo; `url`, si es una página de la web.
 */
export type UsedReference = { id: string; title: string; version: string; reason: string; saved?: number; url?: string };
/** Una idea de un plan. Solo es una pieza cuando la persona la elige: `item_id`. */
export type PlanIdea = { idea: Record<string, unknown>; reason: string; item_id: string | null };
/** Lo que devuelve una investigación o un plan. Una investigación no tiene período ni ideas. */
export type Plan = {
  /** Los días que planea, AAAA-MM-DD; vacíos si no planea ninguno. */
  from: string;
  to: string;
  /** Lo que se supuso sin una fuente. */
  hypotheses: string[];
  ideas: PlanIdea[];
};
/** Una página de la lista que fijó una investigación. `origin`: la envió la persona o ya era fuente en el hilo. */
export type ResearchSource = {
  url: string;
  origin: 'persona' | 'hilo';
  status: 'pendiente' | 'leida' | 'inaccesible';
  title: string;
  /** Solo se guardó el comienzo de su texto. */
  cut: boolean;
  /** Por qué no se pudo leer. */
  reason: string;
};
/** Lo que una investigación con lista puede gastar en total y lo que lleva. El costo es el que estima Claude Code, no una factura. */
export type ResearchBudget = {
  limit_usd: number;
  spent_usd: number;
  /** Reservado para llamadas que siguen abiertas o que no dijeron cuánto gastaron. */
  held_usd: number;
  left_usd: number;
  /** Lo que la última llamada gastó de más. */
  over_usd: number;
  limit_seconds: number;
  seconds: number;
  limit_attempts: number;
  attempts: number;
};
export type ResearchView = { sources: ResearchSource[]; budget: ResearchBudget };
/** Un trabajo que el coordinador delegó en un especialista desde un mensaje. Su ejecución está en la cola. */
/** Una pieza vinculada con otra; `version`: la del origen. */
export type LinkedPiece = { id: string; title: string; version: number };
/** El vínculo entre una pieza derivada y la suya de origen, visto desde cualquiera de las dos. */
export type ItemLinks = { source: LinkedPiece | null; derived: LinkedPiece[] };

export type Assignment = {
  id: string;
  profile_id: string;
  conversation_id: string;
  message_id: number;
  /** Qué se encargó: la clave en `ASSIGNMENT_KINDS` (assignments.ts). */
  kind: string;
  /** El especialista propio del perfil que lo atiende, por su nombre; null si es un agente de la app. */
  specialist: string | null;
  brief: string;
  /** Los materiales del catálogo. En montaje, ids de adjuntos del hilo o la propuesta confirmada. */
  refs: string[];
  /**
   * El texto que corrige, si corrige uno: la pieza, la versión de la que parte y cuál estaba en uso al pedirlo, con su
   * revisión; lo que se encargó antes de guardarla no la trae. Con
   * `fields`, los textos que escribe por primera vez para ese canal; entonces no parte de ninguna versión.
   */
  target: (CopyRef & { item_id: string; working: number | null; revision?: number; fields?: TextField[] }) | null;
  /** La versión exacta del carrusel del que sale la pieza nueva, si es una derivada (derivadas.ts). */
  source: { item_id: string; version: number } | null;
  status: 'pendiente' | 'aclaracion' | 'hecho' | 'fallido' | 'cancelado';
  job_id: string;
  /** Lo que el especialista necesita saber para seguir. */
  question: string | null;
  item_id: string | null;
  /** Lo que encontró o propuso, si el encargo era investigar o planear. */
  plan: Plan | null;
  /** La relación del resultado con el pedido, en palabras del especialista. De una investigación o un plan, su resumen. */
  note: string;
  used: UsedReference[];
  error: string | null;
  created_at: string;
};
/** Una acción con consecuencias que el coordinador prepara y solo corre si la persona la confirma. */
/** Una skill que se puede instalar desde el chat: documentos de texto, con su SKILL.md primero. */
export type SkillPackage = { name: string; description: string; files: { path: string; text: string }[] };
/**
 * Lo que trae la skill de una tarjeta, para leerlo en el centro. Si cambia una instalada, `before` es cómo está cada archivo
 * ahora: null si es nuevo. `text` es null en uno que se quita.
 */
export type SkillContents = { name: string; description: string; files: { path: string; text: string | null; before?: string | null }[] };

/** Algo que la persona elige en la tarjeta antes de confirmar; `value` es lo que llega elegido. */
export type Choices = { label: string; value: string; options: { value: string; label: string }[] };
/** Un color de la marca que cambia: el que había, null si es nuevo, y el que queda, null si se quita. */
export type ColorChange = { name: string; before: string | null; value: string | null };
/** Lo que se ve en la tarjeta de un archivo que cambia. `kind`: de qué tipo es; `font`: la familia nueva; `line`: lo que dice, o qué le pasa, en una frase. */
export type ChangeRow = { title: string; kind: string; colors: ColorChange[]; font: string | null; headline: string; line: string };
/** El texto exacto que cambia en un archivo, como pares de antes y después, y lo que se sabe de él. */
export type ChangedText = { title: string; facts: string[]; fragments: [before: string, after: string][] };
/** Un cambio de archivos como lo cuenta su tarjeta (`change-card.ts`). `notes`: a quién alcanza, en corto; `about` y `texts`: lo que se abre con «Ver cambios». */
export type FilesChange = { rows: ChangeRow[]; notes: string[]; about: string[]; texts: ChangedText[] };
/** Un componente como quedaría, para verlo aislado con los tokens y recursos de `profile` antes de confirmar. */
export type ComponentPreview = { name: string; profile: string; content: string };
export type ActionProposal = {
  id: string;
  profile_id: string;
  conversation_id: string;
  message_id: number;
  /** Qué hace: la clave en `ACTION_KINDS` (proposals.ts). */
  kind: string;
  payload: unknown;
  /** Sobre qué actúa; otra propuesta igual sobre lo mismo en el hilo reemplaza a la anterior. */
  target: string | null;
  /** La versión de `target` que vio la persona: si cambió, no se ejecuta. */
  expected_version: string | null;
  /** Lo que leyó la persona al confirmar. `output`, si es una salida, es la que se le mostró; `sample`, las imágenes de un diseño, por su dirección en la app. `components`, el código de cada componente que cambia. `change`, lo que cambia en unos archivos. `short` es el detalle con sus fragmentos recortados: la tarjeta lo muestra y abre el entero. */
  summary: { title: string; detail: string; /** Lo que hay que saber para decidir, una frase por línea: la tarjeta lo muestra y abre aparte `detail`. */ short?: string; confirm: string; output?: Output; sample?: string[]; choices?: Choices; routine?: RoutineCard; components?: ComponentPreview[]; skill?: { name: string }; change?: FilesChange };
  status: 'propuesta' | 'confirmando' | 'confirmada' | 'fallida' | 'descartada' | 'vencida' | 'reemplazada';
  /** Por qué no se ejecutó. En una `propuesta`, lo que hay que resolver antes de confirmar otra vez. */
  error: string | null;
  outcome: string | null;
  item_id: string | null;
  /** El recurso visual que guardó al confirmarse; null si no guardó ninguno, o si es de antes de anotarlo. */
  resource_id: string | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  /** Con qué se deshace lo que hizo; null si no se puede o si ya se deshizo. */
  undo: unknown;
  undone_at: string | null;
  created_at: string;
};
/** `version`, 0 mientras no se ha producido. `image`: su imagen o su video, el primero si son varios. */
export type CardPiece = { id: string; title: string; status: Status; version: number; image: string | null; channels: ItemChannel[] };
/** Una investigación o un plan como lo muestra el hilo, con la agenda y las piezas de ahora. */
export type PlanView = Pick<Plan, 'hypotheses'> & {
  /** Los días que cubre, como los lee una persona; vacío en una investigación. */
  period: string;
  /** Los horarios preferidos del perfil que siguen libres en esos días. */
  free: string[];
  /** Si una pieza nueva empieza a producirse sola, según las automatizaciones. */
  produces: boolean;
  ideas: {
    number: number;
    title: string;
    message: string;
    format: Format;
    when: string;
    reason: string;
    /** Lo que ya tiene fecha ese día y las ideas del plan a la misma hora. */
    clashes: string[];
    piece: CardPiece | null;
  }[];
};
/** Una conexión mostrada en un hilo: desde qué mensaje se pidió y qué se autorizó. */
export type Connection = {
  id: string;
  profile_id: string;
  conversation_id: string;
  message_id: number;
  network: Network;
  /** Las cuentas que autorizó la persona, con sus tokens, mientras no confirma una. Nunca sale del servidor. */
  pending: Account[] | null;
  /** Con qué `state` vuelve la persona y hasta cuándo sirve; 0 si ya se usó. */
  state: string | null;
  state_until: number;
  /** Por qué no terminó el último intento. */
  error: string | null;
};
/** La conexión de un perfil con una red como está ahora. No lleva tokens. */
export type ConnectionCard = {
  type: 'conexion';
  piece?: undefined;
  id: string;
  network: Network;
  title: string;
  status: 'sin-conectar' | 'conectada' | 'por-reconectar' | 'por-confirmar';
  /** La cuenta del canal, también si se desconectó o venció. */
  account: { id: string; name: string; expiresAt: number | null } | null;
  /** Las cuentas autorizadas entre las que la persona confirma una. `held`: lo aprobado para otra cuenta, que en esta no sale sin confirmarlo. */
  choices: { id: string; name: string; outgoing: number; held: number }[];
  /** Qué clase de cuenta se conecta, si la red distingue entre perfiles y páginas; vacío si no. */
  holder: string;
  /** Qué permitió la persona en la cuenta por confirmar o, si no hay, en la del canal; `granted` es null si la red no lo informó. */
  grants: { name: string; granted: boolean | null }[];
  /** Publicaciones de piezas aprobadas que van a salir en la cuenta del canal. */
  outgoing: number;
  /** Qué falta en el servidor para poder conectar; vacío si nada. */
  setup: string;
  /** Por qué no terminó el último intento. La cuenta sigue como estaba. */
  error: string | null;
};
/** La preproducción de un video en un hilo, con la pieza como está ahora. */
export type PreproductionCard = {
  type: 'preproduccion';
  id: string;
  piece: CardPiece;
  kind: 'motion' | 'reel' | 'story de video';
  /** De qué contenido es lo que se muestra: se aprueba ese o ninguno. */
  version: string;
  /** `esperando`: aprobada, solo le falta el material de la persona. `lista`: ya tiene su primera versión. */
  status: 'escribiendo' | 'por-aprobar' | 'esperando' | 'produciendo' | 'lista' | 'fallo';
  guion: string;
  tomas: string;
  parts: Propuesta;
  /** Lo que pone la persona, como su voz en off; null si no pone nada. */
  material: { kind: MaterialNeed; ready: boolean } | null;
  /** Mientras alguien trabaja en ella. */
  progress: Work | null;
  error: string | null;
  copy: CopyRef | null;
};
/** En qué va un trabajo: `en-espera` aún no empieza; `reintento` falló y se repite solo. */
export type WorkStatus = 'en-curso' | 'en-espera' | 'reintento' | 'hecho' | 'fallido' | 'detenido';
/**
 * Un trabajo del perfil que corre aparte del chat, como está ahora: producir o ajustar una pieza, un encargo, el plan o el
 * informe de la semana. Es uno solo aunque la cola lo haya corrido varias veces.
 */
export type Work = {
  /** `pieza-<id>`, `encargo-<id>` o `ejecucion-<id>`: sigue igual al repetirlo. */
  id: string;
  /** null si todavía no tiene título propio: entonces `kind` dice qué se encargó. */
  title: string | null;
  kind: string;
  status: WorkStatus;
  /** Qué hace ahora; null si no está en curso. */
  now: string | null;
  /** Cuánto va del render; null si nadie lo informa. */
  percent: number | null;
  /** Lo que lleva, o lo que tardó la última vez; null si no llegó a empezar. */
  seconds: number | null;
  /** Lo que va antes en su turno. `title` es null si es de otro perfil o no es una pieza. */
  ahead: { title: string | null; count: number } | null;
  /** Cuándo se repite solo, y qué intento será. */
  retry: { at: string; attempt: number; of: number } | null;
  piece: CardPiece | null;
};
/** La herramienta con que un agente pide ayuda a otro en su misma ejecución. */
export const HELPER_TOOL = 'Agent';
/** Lo que la persona le escribió a quien trabaja. `about`: el subagente del que habla; `read`: si ya lo leyó. */
export type WorkMessage = { key: string; about: string | null; text: string; at: string; read: boolean };
/** Alguien a quien se le pidió ayuda dentro de un trabajo. Lo que se le escribe le llega a quien se la pidió. */
export type WorkHelper = {
  id: string;
  title: string;
  status: 'en-curso' | 'hecho' | 'fallido' | 'detenido';
  now: string | null;
  seconds: number;
  /** Lo que le pidieron. */
  brief: string;
  steps: ActivityStep[];
  /** Con qué volvió. */
  found: string | null;
};
/** Lo que se pidió en una versión de una pieza, si se sabe, y lo que contó quien la hizo. */
export type PieceReport = { version: number; asked: string | null; text: string; at: string };
/**
 * Lo que la persona le escribió a quien ya entregó la pieza, y lo que respondió. `version`: la que tenía la pieza entonces.
 * `changes`: si con eso se corrigió la pieza. `sin-aplicar`: respondió, pero la pieza ya no admitía el cambio que se pedía.
 */
export type PieceLetter = { key: string; version: number; text: string; status: 'pendiente' | 'respondido' | 'sin-aplicar' | 'fallido'; answer: string | null; changes: boolean; at: string };
/**
 * Lo que queda del trabajo en una pieza aunque ya no estén sus ejecuciones. `asked`: lo último que se pidió, si se sabe.
 * `origin`: el mensaje del hilo donde se pidió. `reports`: el informe de cada versión, del más nuevo al más viejo.
 * `letters`: lo que se habló después de entregarla, en orden. `order`: el que es lo último
 * que se pidió, si fue uno de ellos. `writable`: si se le puede escribir ahora a quien la hizo.
 */
export type PieceWork = { asked: string | null; origin: { thread: string; message: number } | null; reports: PieceReport[]; letters: PieceLetter[]; order: string | null; writable: boolean };
/** Un trabajo por dentro. */
export type WorkDetail = Work & {
  /** Lo que se encargó; null si no salió de un encargo. */
  brief: string | null;
  /** El mensaje del hilo donde se encargó; null si no salió de un encargo. */
  origin: PieceWork['origin'];
  /** Lo que ya hizo, en palabras de la persona. */
  steps: ActivityStep[];
  /** Sus fuentes y su saldo, si es una investigación con una lista fija. */
  research: ResearchView | null;
  /** Quienes ayudaron, en el orden en que se les pidió. */
  helpers: WorkHelper[];
  error: string | null;
  /** Lo que la persona le escribió en este intento. */
  messages: WorkMessage[];
  /** Si se puede detener, si se puede volver a correr y si se le puede escribir a quien trabaja. */
  can: { stop: boolean; retry: boolean; write: boolean };
  /** Con qué texto se abre la pieza terminada en el visor. */
  copy: CopyRef | null;
};
/** Cómo cerró un intento: bien, con un error, en un tope del agente, sin sesión del proveedor, cancelado o cortado por un reinicio del servidor. */
export type AttemptClose = 'hecho' | 'error' | 'tope' | 'acceso' | 'cancelado' | 'reinicio';
/** Lo que se leyó, sin caché y de caché, y lo que se escribió. */
export type TraceTokens = { input: number | null; cached: number | null; output: number | null };
/** Una respuesta de un agente, sin lo que se dijo. Lo que no se informó es null, nunca cero. */
export type TraceAnswer = Pick<AgentRun, 'id' | 'at' | 'agent' | 'requested' | 'model' | 'effort' | 'session' | 'reason' | 'ok' | 'retries' | 'duration_ms'> & {
  /** Si la app se la pidió a otro agente en nombre de quien trabaja. */
  assist: boolean;
  cost_usd: number | null;
  tokens: TraceTokens;
  /** Los subagentes que abrió. Su gasto ya está en `cost_usd`; `read` es lo que leyeron, también incluido en `tokens`. */
  helpers: (AgentHelper & { calls: number; read: number })[];
};
export type TraceAttempt = {
  /** null: respuestas de antes de anotar su intento. */
  attempt: number | null;
  /** `caducado`: pasó el plazo del seguimiento. `sin-registro`: el intento existió, pero no se pudo anotar. */
  record: 'completo' | 'caducado' | 'sin-registro';
  waited_ms: number | null;
  worked_ms: number | null;
  close: AttemptClose | null;
  /** Las respuestas que se pidieron y de las que no quedó nada. */
  missing: number;
  answers: TraceAnswer[];
};
/** Una ejecución de un trabajo. `status` null: ya rotó y solo queda su seguimiento. `cost_usd` null: no se sabe. */
export type TraceExecution = { job_id: string; kind: Action; status: WorkStatus | null; cost_usd: number | null; attempts: TraceAttempt[] };
/** Con qué se hizo un trabajo, desde `since`. `related` es lo que hoy tiene su pieza: no dice que lo haya hecho este trabajo. */
export type WorkTrace = {
  id: string;
  profile_id: string;
  since: string;
  /** Hubo trabajo, pero ya no queda ni su ejecución ni su seguimiento. */
  expired: boolean;
  /** El mensaje del hilo donde se pidió. */
  origin: { conversation_id: string; message_id: number } | null;
  executions: TraceExecution[];
  /** `complete`: si se sabe todo lo que se gastó. */
  total: { cost_usd: number | null; complete: boolean };
  /** Lo que entregó un encargo; null si no entregó nada en una pieza. */
  result: { item_id: string; title: string; copy: CopyRef | null } | null;
  related: {
    item_id: string;
    title: string;
    versions: number[];
    proposals: Pick<ActionProposal, 'id' | 'kind' | 'status'>[];
    publications: Pick<Publication, 'profile_id' | 'network' | 'status'>[];
  } | null;
};
/** El trabajo de un perfil. `ended`: lo que terminó hoy y no espera a la persona. */
/** `proposals`: los hilos donde la propuesta de una rutina espera a la persona. */
export type WorkBoard = { pending: Pending[]; proposals: ConversationSummary[]; running: Work[]; waiting: Work[]; ended: Work[] };

/** La publicación de la que habla una tarjeta: con esto el hilo junta en una sola todo lo que se hizo con ella. */
export type CardPublication = {
  /** Su pieza, aunque ya no exista. */
  item: string;
  /** Como está ahora; null si el perfil ya no la tiene. */
  piece: CardPiece | null;
  /** Su imagen o su video, el primero si son varios; null si solo lleva texto o ya no está. */
  image: string | null;
  /** Si a algo de lo que falta por salir se le retiró la aprobación. */
  held: boolean;
  /** El destino cuyo texto se escribe, en un encargo. */
  channel?: ChannelId;
  /** Dónde sale. */
  networks: Network[];
  /** Cuándo sale: un instante, `ahora` si es al confirmarla, o null si todavía no se sabe. */
  at: string | null;
  /** La zona en que se lee la hora. */
  timezone: string;
};
/** Lo que un hilo muestra junto a un mensaje. La interfaz solo conoce estos tipos: el agente nunca envía interfaz. */
export type Card =
  | (Pick<Assignment, 'id' | 'kind' | 'specialist' | 'brief' | 'status' | 'question' | 'note' | 'error'> & {
      type: 'encargo';
      /** Si ya empezó o espera su turno; solo mientras está `pendiente`. */
      running: boolean;
      /** Si queda con qué ver cómo se trabajó. */
      worked: boolean;
      /** Qué hace ahora quien lo recibió; null si no está en marcha. */
      now: string | null;
      /** Mientras está `pendiente`. */
      progress: Work | null;
      /** null si no hay o si el perfil ya no la tiene. */
      piece: CardPiece | null;
      /** La versión de texto que escribió, para abrirla en el visor. */
      copy: CopyRef | null;
      plan: PlanView | null;
      /** `changed`: el material cambió o ya no está desde que se usó. */
      used: (UsedReference & { changed: boolean })[];
      /** Si lo que escribe es el texto con que sale una pieza que ya existe. */
      publication: CardPublication | null;
    })
  | (Pick<ActionProposal, 'id' | 'kind' | 'summary' | 'status' | 'error' | 'outcome'> & {
      type: 'propuesta';
      /** Si ya se hizo y todavía se puede deshacer desde la tarjeta. */
      undoable: boolean;
      /** Si ya se deshizo. */
      undone: boolean;
      piece: CardPiece | null;
      /** El texto de su salida o de la pieza que hizo, para revisarla en el visor. */
      copy: CopyRef | null;
      /** Cómo va la pieza que se puso a trabajar al confirmarla, y lo que hay que saber de ella, como algo que no se pudo cumplir. */
      work: { busy: boolean; error: string | null; notices: string[] } | null;
      /** Mientras alguien trabaja en ella. */
      progress: Work | null;
      /** Si ya puso a trabajar la pieza: el hilo la junta con lo demás que la hizo trabajar. */
      worked: boolean;
      /** Si lo que propone es publicarla o programarla. */
      publication: CardPublication | null;
    })
  | ConnectionCard
  | PreproductionCard
  /** Lo que se leyó al responder. `suggestion` es un encargo que solo se ofrece. */
  | { type: 'resultados'; status?: undefined; piece?: undefined; id: string; report: import('./reports.ts').ResultsReport; suggestion: string | null };

/** Una pieza que espera a la persona, y qué espera. */
export type Pending = { reason: string; item: ItemView };
