/**
 * Composición nativa de HyperFrames: el productor escribe una carpeta autónoma por pieza y el servidor la renderiza.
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
 * `<dataDir>/composiciones/<pieza>/v<N>/` (la carpeta tal como se entregó en la versión N, de solo lectura).
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import type { Item, Transcript } from './domain.ts';

/** La skill genérica que guía la composición en carpeta; la instala la actualización 144 del workspace. */
export const NATIVE_SKILL = 'composicion-hyperframes';

/** La skill genérica que guía la composición sobre una grabación (cortes, encuadre, subtítulos, voz); la instala la 146. */
export const RECORDED_SKILL = 'edicion-hyperframes';

/**
 * Si la pieza se compone en carpeta, según las skills de composición nativa que tenga su perfil:
 * - un motion, con o sin voz en off, con la skill de composición nativa;
 * - un reel, que siempre se graba, con esa skill y la de composición sobre la grabación.
 * Sin las skills (actualización revertida o borrada) sigue el motor anterior, igual que los formatos aún no migrados
 * (story de video #186): migrarlos es ampliar esta condición.
 */
export function composesNatively(item: Pick<Item, 'format'>, profile: { read(kind: 'skills', name: string): string | null }): boolean {
  if (profile.read('skills', NATIVE_SKILL) === null) return false;
  if (item.format === 'motion') return true;
  return item.format === 'reel' && profile.read('skills', RECORDED_SKILL) !== null;
}

/** La skill con la que el productor consigue el audio de la pieza y comprueba el del MP4 (actualización 145). */
export const AUDIO_SKILL = 'audio-de-la-pieza';

/** Con la skill de audio en el perfil, el productor busca la música y los efectos de la pieza en vez de recibir todo Sonidos. */
export function searchesAudio(profile: { read(kind: 'skills', name: string): string | null }): boolean {
  return profile.read('skills', AUDIO_SKILL) !== null;
}

/** El archivo de entrada que HyperFrames renderiza en la carpeta. */
export const ENTRY = 'index.html';
/** El último diagnóstico de render que no se pudo corregir: el reintento lo entrega al productor. */
const DIAGNOSTIC = '.diagnostico-render.txt';
/** La revisión que el productor escribió de su entrega. */
const REVIEW = '.revision.md';
/** Las notas de búsqueda de audio, junto a la carpeta de trabajo y no dentro: no viajan al render ni a la entrega. */
const SEARCH_NOTES = 'busqueda-de-audio.txt';
/** La transcripción de la voz en off, con el segundo en que empieza y termina cada palabra. */
const TRANSCRIPT = 'audio/voz/transcripcion.json';

/** Un render de la carpeta de una pieza. `onProgress` informa porcentaje y etapa mientras avanza. */
export type FolderRender = {
  dir: string;
  output: string;
  signal?: AbortSignal;
  onProgress?: (percent: number, stage: string) => void;
};
/** Renderiza la carpeta a MP4 sin red. Un fallo de la composición lanza `RenderFailure`. */
export type FolderRenderer = (job: FolderRender) => Promise<void>;

/** El render no pudo terminar por algo de la composición: `message` es el diagnóstico para el productor. */
export class RenderFailure extends Error {}

/** Un recurso local preparado en la carpeta, con su ruta relativa a ella. */
export type StagedResource = { kind: 'musica' | 'efecto' | 'recurso' | 'script' | 'voz' | 'grabacion' | 'transcripcion'; path: string; title?: string };

/** Lo que el servidor deja preparado antes de que componga el productor. */
export type Staging = {
  gsap: string;
  music: { title: string; file: string }[];
  /** Los efectos del workspace van por su nombre de archivo; los de Sonidos, con su título. */
  effects: { file: string; title?: string }[];
  /** Los recursos de video del workspace (íconos, personajes…), con su ruta relativa a la raíz de esos recursos. */
  resources: { root: string; files: string[] };
  /** La voz en off ya nivelada y su transcripción palabra por palabra; solo en un motion con narración. */
  voice?: { file: string; transcript: Transcript };
  /** La grabación normalizada de la persona y su transcripción, si la pieza se compone sobre una. */
  recording?: { video: string; transcript: Transcript };
};

/** Dónde queda la grabación en la carpeta: el servidor la renueva si la persona sube otra. */
export const RECORDING = 'grabacion/video.mp4';
export const RECORDING_TRANSCRIPT = 'grabacion/transcripcion.json';

/** La entrega de una versión: la carpeta autónoma, su revisión y el MP4. */
export type Delivery = { iteration: number; files: string[]; review: string };

const slug = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tema';

function filesUnder(dir: string, base = dir): string[] {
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
      if (staging.recording) {
        // La grabación y su transcripción son del servidor: si la persona subió otra, se renuevan.
        copyChanged(staging.recording.video, join(dir, RECORDING));
        writeFileSync(join(dir, RECORDING_TRANSCRIPT), `${JSON.stringify(staging.recording.transcript, null, 2)}\n`);
        staged.push({ kind: 'grabacion', path: RECORDING }, { kind: 'transcripcion', path: RECORDING_TRANSCRIPT });
      }
      return staged;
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

    /** Congela la carpeta de trabajo como la entrega de la versión `iteration`, con la revisión del productor. */
    deliver(id: string, iteration: number, review: string): void {
      const target = snapshot(id, iteration);
      rmSync(target, { recursive: true, force: true });
      cpSync(work(id), target, { recursive: true, filter: (from) => basename(from) !== DIAGNOSTIC });
      writeFileSync(join(target, REVIEW), review);
    },

    /** La entrega de la versión `iteration`, o null si esa versión no se compuso en una carpeta. */
    delivery(id: string, iteration: number): Delivery | null {
      const dir = snapshot(id, iteration);
      if (!existsSync(join(dir, ENTRY))) return null;
      const review = existsSync(join(dir, REVIEW)) ? readFileSync(join(dir, REVIEW), 'utf8') : '';
      return { iteration, files: filesUnder(dir).filter((file) => file !== REVIEW).sort(), review };
    },

    /** Un archivo de la entrega de la versión, solo si está dentro de su carpeta. */
    deliveredFile(id: string, iteration: number, rel: string): string | null {
      const path = inside(snapshot(id, iteration), rel);
      return path && existsSync(path) && statSync(path).isFile() ? path : null;
    },

    remove(id: string): void {
      rmSync(piece(id), { recursive: true, force: true });
    },
  };
}

export type CompositionFolder = ReturnType<typeof compositionFolder>;

/** Las URL con esquema de red que pide el HTML: la composición se renderiza sin red, así que no pueden estar. */
const REMOTE = /(?:src|href|url\(|import|fetch\()\s*=?\s*["'(]?\s*((?:https?:)?\/\/[^"')\s>]+)/gi;

/**
 * Contratos técnicos de la entrega, nunca estéticos: la entrada existe y no pide recursos de red ni fuera de la
 * carpeta. Cada problema es una frase para el productor.
 */
export function deliveryProblems(dir: string): string[] {
  const path = join(dir, ENTRY);
  if (!existsSync(path)) return [`Falta ${ENTRY} en la carpeta de la pieza.`];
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

/**
 * El ciclo de composición y render, igual para cualquier formato que se componga en carpeta:
 * el productor escribe (`compose`, con el diagnóstico anterior si lo hay), el servidor comprueba los contratos técnicos
 * y renderiza. Un problema de entrega o un `RenderFailure` vuelve al productor como diagnóstico, sobre la misma carpeta,
 * hasta `attempts` turnos. Si se agotan, el último diagnóstico queda guardado en la carpeta y se lanza.
 * Otros errores (cancelación, el agente no responde) pasan tal cual: el trabajo de la carpeta se conserva igual.
 */
export async function composeAndRender<T>(options: {
  folder: CompositionFolder;
  item: Pick<Item, 'id'>;
  attempts: number;
  compose: (diagnostic: string | null) => Promise<ProducerTurn<T>>;
  render: (dir: string) => Promise<void>;
}): Promise<ProducerTurn<T>> {
  const { folder, item, attempts, compose, render } = options;
  const dir = folder.work(item.id);
  let diagnostic = folder.diagnostic(item.id);
  for (let attempt = 1; ; attempt++) {
    const turn = await compose(diagnostic);
    const problems = deliveryProblems(dir);
    try {
      if (problems.length) throw new RenderFailure(problems.join(' '));
      await render(dir);
      folder.keepDiagnostic(item.id, null);
      return turn;
    } catch (error) {
      if (!(error instanceof RenderFailure)) throw error;
      diagnostic = error.message;
      if (attempt >= attempts) {
        folder.keepDiagnostic(item.id, diagnostic);
        throw error;
      }
    }
  }
}
