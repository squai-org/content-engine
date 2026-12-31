/**
 * La composición en carpeta: el productor escribe una carpeta autónoma por pieza y el servidor la renderiza. Un video es una
 * composición de HyperFrames, como se cuenta abajo; las láminas de un post, un carrusel o una story de foto son un HTML
 * por lámina (laminas.ts). La carpeta, sus versiones y el ciclo de componer y corregir son los mismos.
 *
 * Este módulo es el contrato entre las dos mitades, y lo único que conoce la disposición en disco:
 *
 * - **Productor** (agents.ts): recibe la carpeta de trabajo (`work`) como única carpeta donde puede escribir. Deja en
 *   ella `index.html` (la entrada de HyperFrames) junto con los recursos locales que use. El servidor prepara antes,
 *   en la misma carpeta, los recursos disponibles (`stage`): GSAP, la música de Sonidos, los efectos y los recursos
 *   de video del workspace y, en un reel, la grabación con su transcripción por palabra. Todo lo creativo (escenas, tiempos, transiciones, volúmenes) es del productor y sus skills.
 * - **Render** (`FolderRenderer`, engines.ts): toma la carpeta tal cual, sin red ni credenciales, y escribe el MP4 con
 *   el audio que dispuso el productor. Si falla lanza `RenderFailure` con un diagnóstico legible, que vuelve al
 *   productor para corregir sobre el mismo trabajo.
 *
 * El servidor solo comprueba contratos técnicos de la entrega (`deliveryProblems`): que exista la entrada y que no
 * pida nada fuera de la carpeta. Nunca juzga la estética.
 *
 * Disposición: `<dataDir>/composiciones/<pieza>/trabajo/` (lo que escribe el productor) y
 * `<dataDir>/composiciones/<pieza>/v<N>/` (la carpeta tal como se entregó en la versión N, de solo lectura). Cada
 * versión guarda, además de su composición y sus recursos, la revisión, los textos por canal y el MP4: se compara y se
 * recupera aunque después cambien Biblioteca o los medios de la pieza.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { type ChannelCopy, type Item, type Transcript } from './domain.ts';

/** El archivo de entrada que HyperFrames renderiza en la carpeta. */
export const ENTRY = 'index.html';
/** El último diagnóstico de render que no se pudo corregir: el reintento lo entrega al productor. */
const DIAGNOSTIC = '.diagnostico-render.txt';
/** La revisión que el productor escribió de su entrega. */
const REVIEW = '.revision.md';
/** Donde las operaciones de revisión dejan capturas y el borrador de audio: el productor las abre, no se entregan. */
export const CAPTURES = '.capturas';
/** Donde el productor prueba direcciones antes de decidir: se queda en su carpeta de trabajo. */
export const DRAFTS = 'borradores';
/** Las notas de búsqueda de audio, junto a la carpeta de trabajo y no dentro: no viajan al render ni a la entrega. */
const SEARCH_NOTES = 'busqueda-de-audio.txt';
/** Lo que está a medias en la carpeta de trabajo de unas láminas, junto a ella. */
const PENDING = 'encargo.json';
/** Qué capturas hizo la app y cuáles vio el productor, junto a la carpeta de trabajo: él no escribe ahí. */
const LOOKS = 'miradas.jsonl';
/** La carpeta de trabajo como estaba cuando la pieza ya servía, mientras el productor le da otro turno. */
const HELD = 'servia';
/** La transcripción de la voz en off, con el segundo en que empieza y termina cada palabra. */
const TRANSCRIPT = 'audio/voz/transcripcion.json';
/** Los textos por canal de la versión. */
const TEXTS = '.textos.json';
/** El MP4 de la versión. */
const VIDEO = '.video.mp4';
/**
 * Lo que vive en la carpeta sin ser parte de la composición: lo que el servidor guarda junto a la entrega y lo que
 * dejan las operaciones de revisión. Ni se renderiza ni se entrega como parte de la carpeta del productor.
 */
export const NOT_COMPOSITION = [DIAGNOSTIC, REVIEW, TEXTS, VIDEO, CAPTURES, DRAFTS, '.hyperframes'];
const META = new Set(NOT_COMPOSITION);

/** Un render de la carpeta de una pieza. `onProgress` informa porcentaje y etapa mientras avanza. */
export type FolderRender = {
  scratch?: string;
  fps?: number;
  workers?: number;
  span?: { start: number; end: number };
  dir: string;
  output: string;
  signal?: AbortSignal;
  onProgress?: (percent: number, stage: string) => void;
};
/** Renderiza la carpeta a MP4 sin red. Un fallo de la composición lanza `RenderFailure`. */
export type FolderRenderer = (job: FolderRender) => Promise<void>;

/** El informe de una operación de revisión: el JSON de HyperFrames, o `{ error }` si no se pudo obtener. */
export type ReviewReport = { ok: boolean; report: unknown };

/**
 * Las operaciones de revisión visual que el productor pide sobre su carpeta antes de entregar (revision.ts las expone
 * como herramientas). Ven la composición como el render: misma versión de HyperFrames, sin red ni credenciales. Solo
 * reciben instantes; la carpeta la fija el servidor. Las capturas quedan en `CAPTURES` dentro de la carpeta.
 */
export type FolderReviewer = {
  lint(dir: string, signal?: AbortSignal): Promise<ReviewReport>;
  /** Lint, runtime, layout y contraste; `at` añade instantes y `transitions` muestrea cada borde de animación. */
  check(dir: string, options?: { at?: number[]; transitions?: boolean }, signal?: AbortSignal): Promise<ReviewReport>;
  /** Sin `at`, el juego de revisión (escenas, cortes y tamaño móvil); con `at`, esos instantes. */
  snapshot(dir: string, options?: { at?: number[] }, signal?: AbortSignal): Promise<ReviewReport>;
  /** Renderiza un borrador y mide su audio: dónde caen los sonidos, su sonoridad y los silencios. */
  audio(dir: string, signal?: AbortSignal): Promise<ReviewReport>;
};

/** El render no pudo terminar por algo de la composición: `message` es el diagnóstico para el productor. */
export class RenderFailure extends Error {}

/** Un recurso local preparado en la carpeta, con su ruta relativa a ella. */
export type StagedResource = { kind: 'musica' | 'efecto' | 'recurso' | 'componente' | 'script' | 'voz' | 'grabacion' | 'transcripcion'; path: string; title?: string };

/** Lo que el servidor deja preparado antes de que componga el productor. */
export type Staging = {
  gsap: string;
  music: { title: string; file: string }[];
  /** Los efectos del workspace van por su nombre de archivo; los de Sonidos, con su título. */
  effects: { file: string; title?: string }[];
  /** Los recursos de video del workspace (íconos, personajes…), con su ruta relativa a la raíz de esos recursos. */
  resources: { root: string; files: string[] };
  /** Los componentes de Biblioteca del perfil de la pieza (los suyos y los generales), con el código que fijó su aprobación. */
  components: { name: string; content: string }[];
  /** Los recursos de Biblioteca que citan esos componentes, en la versión citada y por su ruta en la carpeta. */
  componentResources?: Map<string, Uint8Array>;
  /** La voz en off ya nivelada y su transcripción palabra por palabra; solo en un motion con narración. */
  voice?: { file: string; transcript: Transcript };
  /** La grabación normalizada de la persona y su transcripción, si la pieza se compone sobre una. */
  recording?: { video: string; transcript: Transcript };
};

/** Dónde queda la grabación en la carpeta: el servidor la renueva si la persona sube otra. */
export const RECORDING = 'grabacion/video.mp4';
export const RECORDING_TRANSCRIPT = 'grabacion/transcripcion.json';

/** La entrega de una versión: la carpeta autónoma, su revisión, los textos por canal y si guarda su MP4. */
export type Delivery = { iteration: number; files: string[]; review: string; copies: ChannelCopy[]; video: boolean };

/** Lo que se guarda de una versión junto a su composición. */
export type Delivered = {
  review: string;
  copies: ChannelCopy[];
  /** El MP4 de la versión, para copiarlo junto a la composición. */
  video: string | null;
  /** La versión cuya composición se conserva tal cual (una corrección solo de copy); si no, la carpeta de trabajo. */
  from?: number;
  /** Lo que se ofreció y no se usó, con su ruta en la carpeta: no hace falta guardarlo en cada versión. */
  without?: string[];
};

/** De quién es lo que hay en la carpeta de trabajo: `task`, la huella del encargo que la está cambiando; `brand`, la de la marca con que se preparó. */
export type Pending = { task: string; brand: string };

const slug = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tema';

export function filesUnder(dir: string, base = dir): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path, base);
    return entry.isFile() ? [relative(base, path).split(sep).join('/')] : [];
  });
}

/** La ruta `rel` dentro de `dir`, o null si sale de ella. */
function inside(dir: string, rel: string): string | null {
  const path = resolve(dir, rel);
  const back = relative(resolve(dir), path);
  return !back || back.startsWith('..') || resolve(back) === back ? null : path;
}

const copyMissing = (from: string, to: string) => {
  if (existsSync(to)) return;
  mkdirSync(join(to, '..'), { recursive: true });
  copyFileSync(from, to);
};

/** Copia `from` sobre `to` si falta o si `from` cambió después (otro tamaño o más reciente). */
const copyChanged = (from: string, to: string) => {
  if (existsSync(to)) {
    const [source, target] = [statSync(from), statSync(to)];
    if (source.size === target.size && source.mtimeMs <= target.mtimeMs) return;
  }
  mkdirSync(join(to, '..'), { recursive: true });
  copyFileSync(from, to);
};

export function compositionFolder(config: { dataDir: string }) {
  const root = join(config.dataDir, 'composiciones');
  const piece = (id: string) => join(root, id);
  const work = (id: string) => join(piece(id), 'trabajo');
  const draftsOf = (id: string) => join(config.dataDir, 'cache', 'borradores', id);
  const snapshot = (id: string, iteration: number) => join(piece(id), `v${iteration}`);

  return {
    root,
    /** La única carpeta donde escribe el productor de la pieza. Existe al volver. */
    work(id: string): string {
      const dir = work(id);
      mkdirSync(dir, { recursive: true });
      return dir;
    },

    /**
     * Copia a la carpeta de trabajo los recursos disponibles que todavía no están: lo que el productor ya escribió o
     * modificó no se pisa. Devuelve lo preparado, con rutas relativas a la carpeta, para nombrárselo al productor.
     */
    stage(id: string, staging: Staging): StagedResource[] {
      const dir = this.work(id);
      const staged: StagedResource[] = [];
      copyMissing(staging.gsap, join(dir, 'gsap.min.js'));
      staged.push({ kind: 'script', path: 'gsap.min.js' });
      const taken = new Set<string>();
      const unique = (folder: string, title: string, file: string) => {
        let path = `${folder}/${slug(title)}${extname(file).toLowerCase()}`;
        for (let n = 2; taken.has(path); n++) path = `${folder}/${slug(title)}-${n}${extname(file).toLowerCase()}`;
        taken.add(path);
        return path;
      };
      for (const { title, file } of staging.music) {
        const path = unique('audio/musica', title, file);
        copyMissing(file, join(dir, path));
        staged.push({ kind: 'musica', path, title });
      }
      for (const { file, title } of staging.effects) {
        const path = title ? unique('audio/efectos', title, file) : `audio/efectos/${basename(file)}`;
        if (!title) taken.add(path);
        copyMissing(file, join(dir, path));
        staged.push({ kind: 'efecto', path, ...(title ? { title } : {}) });
      }
      if (staging.voice) {
        // La voz puede reemplazarse entre versiones: siempre se deja la vigente.
        const path = `audio/voz/voz${extname(staging.voice.file).toLowerCase()}`;
        mkdirSync(join(dir, 'audio', 'voz'), { recursive: true });
        copyFileSync(staging.voice.file, join(dir, path));
        staged.push({ kind: 'voz', path });
        writeFileSync(join(dir, TRANSCRIPT), JSON.stringify(staging.voice.transcript, null, 2));
        staged.push({ kind: 'transcripcion', path: TRANSCRIPT });
      }
      for (const file of staging.resources.files) {
        const path = `recursos/${file}`;
        copyMissing(join(staging.resources.root, file), join(dir, path));
        staged.push({ kind: 'recurso', path });
      }
      for (const [path, bytes] of staging.componentResources ?? []) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), bytes);
        staged.push({ kind: 'recurso', path });
      }
      // Si el productor adaptó su copia en una versión anterior, la conserva.
      for (const { name, content } of staging.components) {
        const path = `componentes/${name}`;
        if (!existsSync(join(dir, path))) {
          mkdirSync(join(dir, 'componentes'), { recursive: true });
          writeFileSync(join(dir, path), content);
        }
        staged.push({ kind: 'componente', path });
      }
      if (staging.recording) {
        // La grabación y su transcripción son del servidor: si la persona subió otra, se renuevan.
        copyChanged(staging.recording.video, join(dir, RECORDING));
        writeFileSync(join(dir, RECORDING_TRANSCRIPT), `${JSON.stringify(staging.recording.transcript, null, 2)}\n`);
        staged.push({ kind: 'grabacion', path: RECORDING }, { kind: 'transcripcion', path: RECORDING_TRANSCRIPT });
      }
      return staged;
    },

    pending(id: string): Pending | null {
      const path = join(piece(id), PENDING);
      return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Pending) : null;
    },
    keepPending(id: string, pending: Pending): void {
      mkdirSync(piece(id), { recursive: true });
      writeFileSync(join(piece(id), PENDING), JSON.stringify(pending));
    },

    /** El archivo con las miradas del productor (looks.ts). */
    looks: (id: string) => join(piece(id), LOOKS),

    /** Donde un agente escribe los borradores de los textos de la pieza; un perfil no ve los de otro. Existe al volver. */
    drafts(id: string, profile: string, agent: string): string {
      const dir = join(draftsOf(id), `${profile}-${agent}`);
      mkdirSync(dir, { recursive: true });
      return dir;
    },

    /** Vacía la carpeta de trabajo, o solo `paths` de ella. */
    empty(id: string, paths = ['.']): void {
      for (const path of paths) rmSync(join(work(id), path), { recursive: true, force: true });
    },

    /** Aparta la carpeta de trabajo como está, para poder volver a ella (`recover`) o soltarla (`release`). */
    hold(id: string): void {
      this.release(id);
      cpSync(work(id), join(piece(id), HELD), { recursive: true });
    },
    recover(id: string): void {
      this.empty(id);
      cpSync(join(piece(id), HELD), work(id), { recursive: true });
      this.release(id);
    },
    release(id: string): void {
      rmSync(join(piece(id), HELD), { recursive: true, force: true });
    },

    /** El HTML de entrada que dejó el productor, o null si todavía no lo escribió. */
    entry(id: string): string | null {
      const path = join(work(id), ENTRY);
      return existsSync(path) ? readFileSync(path, 'utf8') : null;
    },

    diagnostic(id: string): string | null {
      const path = join(work(id), DIAGNOSTIC);
      return existsSync(path) ? readFileSync(path, 'utf8') : null;
    },
    keepDiagnostic(id: string, text: string | null): void {
      const path = join(work(id), DIAGNOSTIC);
      if (text === null) rmSync(path, { force: true });
      else writeFileSync(path, text);
    },

    /**
     * Lo que falló en las búsquedas de audio de la pieza, fuera de la carpeta del productor: un reintento desde la cola
     * retoma la búsqueda sabiendo qué consultas, fuentes y candidatos ya no sirvieron.
     */
    searchNotes(id: string): string[] {
      const path = join(piece(id), SEARCH_NOTES);
      return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean) : [];
    },
    keepSearchNotes(id: string, notes: string[]): void {
      const path = join(piece(id), SEARCH_NOTES);
      if (!notes.length) rmSync(path, { force: true });
      else {
        mkdirSync(piece(id), { recursive: true });
        writeFileSync(path, notes.map((note) => note.replace(/\s+/g, ' ')).join('\n'));
      }
    },

    /**
     * Congela la entrega de la versión `iteration`: la carpeta de trabajo (o la composición de la versión `from`), con
     * la revisión del productor, los textos por canal y una copia del MP4.
     */
    deliver(id: string, iteration: number, delivered: Delivered): void {
      const target = snapshot(id, iteration);
      const source = delivered.from === undefined ? work(id) : snapshot(id, delivered.from);
      rmSync(target, { recursive: true, force: true });
      const unused = new Set((delivered.without ?? []).map((path) => join(source, path)));
      cpSync(source, target, { recursive: true, filter: (from) => !META.has(basename(from)) && !unused.has(from) });
      writeFileSync(join(target, REVIEW), delivered.review);
      writeFileSync(join(target, TEXTS), JSON.stringify(delivered.copies));
      if (delivered.video && existsSync(delivered.video)) copyFileSync(delivered.video, join(target, VIDEO));
    },

    /** La entrega de la versión `iteration`, o null si esa versión no se compuso en una carpeta. */
    delivery(id: string, iteration: number): Delivery | null {
      const dir = snapshot(id, iteration);
      if (!existsSync(join(dir, REVIEW))) return null;
      const read = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');
      return {
        iteration,
        files: filesUnder(dir).filter((file) => !META.has(file)).sort(),
        review: read(REVIEW),
        copies: read(TEXTS) ? (JSON.parse(read(TEXTS)) as ChannelCopy[]) : [],
        video: existsSync(join(dir, VIDEO)),
      };
    },

    /** La huella de cómo se ve una versión de láminas, con sus estilos y sus fotos, o null si no se compuso en una carpeta. */
    visualPrint(id: string, iteration: number): string | null {
      const files = this.delivery(id, iteration)?.files.filter((file) => /^lamina-\d+\.html$|\.css$|^foto\/.+\.(?:jpe?g|png|webp)$/.test(file));
      if (!files?.length) return null;
      const print = createHash('sha256');
      for (const file of files) print.update(file).update(readFileSync(join(snapshot(id, iteration), file)));
      return print.digest('hex');
    },

    /** El MP4 guardado de la versión, o null si no lo tiene. */
    deliveredVideo(id: string, iteration: number): string | null {
      const path = join(snapshot(id, iteration), VIDEO);
      return existsSync(path) ? path : null;
    },

    /**
     * Recupera la versión `iteration` como trabajo actual: la carpeta de trabajo vuelve a ser su composición con sus
     * recursos, tal como se entregó. Lo que el productor escribió después se descarta.
     */
    restore(id: string, iteration: number): void {
      this.empty(id);
      cpSync(snapshot(id, iteration), work(id), { recursive: true, filter: (from) => !META.has(basename(from)) });
    },

    /**
     * Devuelve al trabajo cada archivo de la versión `iteration` como se entregó, menos los de `keep`, y dice cuáles habían
     * cambiado. Los nuevos se quedan, y las fotos también: las pone el servidor y la persona pudo cambiar la suya.
     */
    restoreExcept(id: string, iteration: number, keep: string[]): string[] {
      const changed: string[] = [];
      for (const file of filesUnder(snapshot(id, iteration))) {
        if (keep.includes(file) || file.startsWith('foto/') || META.has(basename(file))) continue;
        const [source, target] = [join(snapshot(id, iteration), file), join(work(id), file)];
        if (existsSync(target) && readFileSync(target).equals(readFileSync(source))) continue;
        mkdirSync(join(target, '..'), { recursive: true });
        copyFileSync(source, target);
        changed.push(file);
      }
      return changed;
    },

    /** Lo que se lee en la composición de un video: la de la versión `iteration` o, sin ella, la de trabajo. Vacío si no hay. */
    screenTexts(id: string, iteration?: number): string[] {
      const path = join(iteration === undefined ? work(id) : snapshot(id, iteration), ENTRY);
      return existsSync(path) ? screenTexts(readFileSync(path, 'utf8')) : [];
    },

    /** Los textos de la versión `iteration` que ya no están en la composición de trabajo. */
    lostTexts(id: string, iteration: number): string[] {
      const now = letters((this.entry(id) ?? '').replace(TAGS, ''));
      // Un número o una palabra suelta puede ser parte del dibujo: el reloj, una etiqueta.
      return this.screenTexts(id, iteration).filter((text) => text.split(' ').length > 1 && !now.includes(letters(text)));
    },

    /** Un archivo de la entrega de la versión, solo si está dentro de su carpeta. */
    deliveredFile(id: string, iteration: number, rel: string): string | null {
      const path = inside(snapshot(id, iteration), rel);
      return path && existsSync(path) && statSync(path).isFile() ? path : null;
    },

    remove(id: string): void {
      rmSync(draftsOf(id), { recursive: true, force: true });
      rmSync(piece(id), { recursive: true, force: true });
    },
  };
}

export type CompositionFolder = ReturnType<typeof compositionFolder>;

const TAGS = /<!--[\s\S]*?-->|<[^>]*>/g;
const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decoded = (text: string) => text
  .replace(/&(nbsp|amp|lt|gt|quot|apos);/g, (_, name: string) => ENTITIES[name])
  .replace(/&#(x?)([\da-f]+);/gi, (whole, hex: string, code: string) => { const point = parseInt(code, hex ? 16 : 10); return point <= 0x10ffff ? String.fromCodePoint(point) : whole; });
/** Solo letras y números: un texto se reconoce aunque lo partan en palabras o en renglones para animarlo. */
const letters = (text: string) => decoded(text).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Los textos que se leen en el HTML de una composición, uno por bloque y en el orden en que están escritos, que no siempre es el de las escenas. */
function screenTexts(html: string): string[] {
  const blocks = html
    .replace(/<!--[\s\S]*?-->|<(head|script|style|template)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<br\b[^>]*>/gi, ' ')
    .replace(/<\/?(?:div|p|h[1-6]|li|ul|ol|section|article|header|footer|main|figure|figcaption|svg|text|body|html)\b[^>]*>/gi, '\n')
    .replace(TAGS, '');
  return [...new Set(decoded(blocks).split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean))];
}

/** Las URL con esquema de red que pide el HTML: la composición se renderiza sin red, así que no pueden estar. */
const REMOTE = /(?:src|href|url\(|import|fetch\()\s*=?\s*["'(]?\s*((?:https?:)?\/\/[^"')\s>]+)/gi;

/**
 * Contratos técnicos de la entrega, nunca estéticos: cada entrada existe y no pide recursos de red ni fuera de la
 * carpeta. Cada problema es una frase para el productor.
 */
export const deliveryProblems = (dir: string, entries: string[] = [ENTRY]): string[] => [...new Set(entries.flatMap((entry) => entryProblems(dir, entry)))];

function entryProblems(dir: string, entry: string): string[] {
  const path = join(dir, entry);
  if (!existsSync(path)) return [`Falta ${entry} en la carpeta de la pieza.`];
  const html = readFileSync(path, 'utf8');
  const problems: string[] = [];
  const remote = [...new Set([...html.matchAll(REMOTE)].map((match) => match[1]))];
  if (remote.length) problems.push(`El render no tiene red: copia o reemplaza por un recurso local ${remote.join(', ')}.`);
  const outside = [...html.matchAll(/(?:src|href)\s*=\s*["']([^"'#?]+)["']/gi)]
    .map((match) => match[1])
    .filter((ref) => !/^(?:data|blob|https?):|^\/\//i.test(ref) && !inside(dir, ref));
  if (outside.length) problems.push(`Usa solo archivos dentro de la carpeta de la pieza: ${[...new Set(outside)].join(', ')}.`);
  return problems;
}

/** Lo que entrega el productor en cada turno de composición, además de los archivos de la carpeta. */
export type ProducerTurn<T> = { answer: T; review: string };

const renderFailed = (diagnostic: string) => `El render anterior de esta carpeta falló. Corrige la composición:\n${diagnostic}`;

/**
 * El ciclo de composición y render, igual para cualquier formato que se componga en carpeta:
 * el productor escribe (`compose`, con lo que pasó antes si lo hay), el servidor comprueba los contratos técnicos
 * y renderiza. Un problema de entrega o un `RenderFailure` vuelve al productor como diagnóstico, sobre la misma carpeta,
 * hasta `attempts` fallos. Si se agotan, el último diagnóstico queda guardado en la carpeta y se lanza.
 * Si la pieza ya servía y falla el turno que se le dio para mirar algo más, se entrega como estaba antes de ese turno.
 * Otros errores (cancelación, el agente no responde) pasan tal cual: el trabajo de la carpeta se conserva igual.
 */
export async function composeAndRender<T>(options: {
  folder: CompositionFolder;
  item: Pick<Item, 'id'>;
  attempts: number;
  /** `news`: lo que pasó con la entrega anterior de esta ejecución, o el diagnóstico que dejó otra. */
  compose: (news: string | null) => Promise<ProducerTurn<T>>;
  /** Lo que devuelve es algo que el productor debería mirar antes de entregar: tiene otro turno, y no cuenta como fallo. */
  render: (dir: string, answer: T) => Promise<string | void>;
  /** Los archivos que se renderizan, si no es la entrada de un video. */
  entries?: (answer: T) => string[];
  signal?: AbortSignal;
  /** Se vuelve a la entrega que ya servía porque el turno siguiente falló. */
  onRecover?: (error: unknown) => void;
}): Promise<ProducerTurn<T>> {
  const { folder, item, attempts, compose, render, entries, signal, onRecover } = options;
  const dir = folder.work(item.id);
  const kept = folder.diagnostic(item.id);
  let news = kept && renderFailed(kept);
  let served: ProducerTurn<T> | null = null;
  try {
    for (let failures = 0; ; ) {
      try {
        const turn = await compose(news);
        const problems = deliveryProblems(dir, entries?.(turn.answer));
        if (problems.length) throw new RenderFailure(problems.join(' '));
        const notes = await render(dir, turn.answer);
        if (!notes) {
          folder.keepDiagnostic(item.id, null);
          return turn;
        }
        news = notes;
        folder.hold(item.id);
        served = turn;
      } catch (error) {
        const broken = error instanceof RenderFailure;
        if (broken && ++failures < attempts) {
          news = renderFailed(error.message);
          continue;
        }
        if (served && !signal?.aborted) {
          onRecover?.(error);
          folder.recover(item.id);
          await render(dir, served.answer);
          folder.keepDiagnostic(item.id, null);
          return served;
        }
        if (broken) folder.keepDiagnostic(item.id, error.message);
        throw error;
      }
    }
  } finally {
    folder.release(item.id);
  }
}
