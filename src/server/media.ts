import { createHash, randomUUID } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, extname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { DAY_MS, InputError, PHOTO_MAX_BYTES, PHOTO_TOO_BIG, type Transcript } from './domain.ts';
import { hashFile } from './insumos.ts';

/** Asset names of one output (a version of a pieza, or a sample) and where each lives on disk. */
export type Files = {
  video: string;
  images: (count: number) => string[];
  /** El frame clave de cada beat de un reel animado: se queda junto al video hasta que se limpia la versión. */
  frames: (count: number) => string[];
  path: (asset: string) => string;
  /** Otros archivos de la misma salida para rehacerla: lo de antes queda intacto hasta que se reemplaza. */
  retake: () => Files;
};

type Words = Transcript['words'];
type CachedTranscript = { duration: number; words: Words | null };

const FOOTAGE = 'material';
/** Los videos que se admiten como la grabación de una pieza. */
export const FOOTAGE_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.webm'];
const BACKDROP = `${FOOTAGE}-foto`;
const VOICE = `${FOOTAGE}-voz`;
const isJpeg = (head: Buffer) => head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
/** Foto de fondo admitida: por extensión, su tipo y la firma que tienen los primeros bytes de ese formato. */
export const BACKDROP_TYPES: Record<string, { mime: string; matches: (head: Buffer) => boolean }> = {
  '.jpg': { mime: 'image/jpeg', matches: isJpeg },
  '.jpeg': { mime: 'image/jpeg', matches: isJpeg },
  '.png': { mime: 'image/png', matches: (head) => head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) },
  '.webp': {
    mime: 'image/webp',
    matches: (head) => head.subarray(0, 4).toString() === 'RIFF' && head.subarray(8, 12).toString() === 'WEBP',
  },
};
export const BACKDROP_EXTENSIONS = Object.keys(BACKDROP_TYPES);

/**
 * La foto de fondo guardada en `file`, como data URI para incrustarla en la lámina. Vuelve a exigir lo
 * mismo que al subirla (tipo por extensión y firma, hasta 15 MB): el archivo pudo cambiar en disco.
 */
export function readBackdrop(file: string): string {
  const extension = extname(file).toLowerCase();
  const type = BACKDROP_TYPES[extension];
  if (!type) throw new Error(`La foto de fondo ${basename(file)} no es jpg, png ni webp.`);
  if (statSync(file).size > PHOTO_MAX_BYTES) throw new Error(PHOTO_TOO_BIG);
  if (!type.matches(startOf(file))) throw new Error(`La foto de fondo ${basename(file)} no es una imagen ${extension}.`);
  return `data:${type.mime};base64,${readFileSync(file).toString('base64')}`;
}

function startOf(file: string): Buffer {
  const descriptor = openSync(file, 'r');
  try {
    const head = Buffer.alloc(12);
    return head.subarray(0, readSync(descriptor, head, 0, 12, 0));
  } finally {
    closeSync(descriptor);
  }
}
/** Audio admitido en la biblioteca de sonidos: por extensión, su tipo y la firma de los primeros bytes. */
export const AUDIO_TYPES: Record<string, { mime: string; matches: (head: Buffer) => boolean }> = {
  '.mp3': {
    mime: 'audio/mpeg',
    matches: (head) => head.subarray(0, 3).toString() === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0),
  },
  '.wav': {
    mime: 'audio/wav',
    matches: (head) => head.subarray(0, 4).toString() === 'RIFF' && head.subarray(8, 12).toString() === 'WAVE',
  },
  '.m4a': { mime: 'audio/mp4', matches: (head) => head.subarray(4, 8).toString() === 'ftyp' },
  '.ogg': { mime: 'audio/ogg', matches: (head) => head.subarray(0, 4).toString() === 'OggS' },
  '.aac': { mime: 'audio/aac', matches: (head) => head[0] === 0xff && (head[1] & 0xf6) === 0xf0 },
  '.flac': { mime: 'audio/flac', matches: (head) => head.subarray(0, 4).toString() === 'fLaC' },
};
export const AUDIO_EXTENSIONS = Object.keys(AUDIO_TYPES);
export const AUDIO_MIME = Object.fromEntries(Object.entries(AUDIO_TYPES).map(([extension, { mime }]) => [extension, mime]));
export const AUDIO_MAX_BYTES = 50 * 1024 * 1024;
const MUSIC = '_musica';

const SAMPLES = '_muestras';
const KEEP_SAMPLES = 6;

/**
 * Recibe una subida en un temporal `<base>-<uuid>.incoming` (dos subidas a la vez no se pisan), con
 * tope de tamaño y la revisión de sus primeros bytes. Si algo falla, no queda nada en disco.
 */
export async function receive(base: string, body: ReadableStream, max: number, tooBig: string, check: (head: Buffer) => void): Promise<string> {
  const incoming = `${base}-${randomUUID()}.incoming`;
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      done(size > max ? new InputError(tooBig) : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(body), limit, createWriteStream(incoming));
    check(startOf(incoming));
    return incoming;
  } catch (error) {
    rmSync(incoming, { force: true });
    throw error;
  }
}

/** El video o la voz que llegó para una pieza, antes de guardarlo en ella. */
export type StagedRecording = {
  /** Si es el mismo archivo que ya tiene la pieza en `current`. */
  sameAs(current: string): boolean;
  /** Reemplaza la grabación anterior y su transcripción. */
  save(): string;
  discard(): void;
};

const UPLOAD = 'upload-';
/** Si es un archivo terminado que subió la persona, y no uno que hizo la app. */
export const isUpload = (asset: string): boolean => basename(asset).startsWith(UPLOAD);

/**
 * The media of every pieza under `<dataDir>/media`. An asset is a path relative to that folder
 * (`<id>/v2.mp4`); this module is the only one that knows the layout and the file names.
 */
export function mediaFolder(config: { dataDir: string }) {
  const root = join(config.dataDir, 'media');
  const path = (asset: string) => join(root, asset);
  const folderOf = (id: string) => {
    const dir = join(root, id);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  const files = (prefix: string): Files => ({
    video: `${prefix}.mp4`,
    images: (count) => Array.from({ length: count }, (_, index) => `${prefix}-${index + 1}.jpg`),
    frames: (count) => Array.from({ length: count }, (_, index) => `${prefix}-beat-${index + 1}.jpg`),
    path,
    retake: () => files(`${prefix}-b`),
  });
  const footage = (id: string) => `${id}/${FOOTAGE}.mp4`;
  const voice = (id: string) => `${id}/${VOICE}.m4a`;
  const transcriptPath = (id: string) => path(`${id}/${FOOTAGE}.json`);
  // La huella de la grabación recibida: al normalizarla se borra el original y sin ella un reenvío parecería otra toma.
  const digestPath = (id: string) => path(`${id}/${FOOTAGE}.sha256`);
  const recordingPrint = (id: string, current: string): string | null =>
    current !== '' && existsSync(path(current)) && existsSync(digestPath(id)) ? readFileSync(digestPath(id), 'utf8') : null;
  /** Lo que dejó a medias un servidor que se detuvo mientras recibía una grabación. */
  const dropAbandoned = (id: string) => {
    const dir = folderOf(id);
    for (const name of readdirSync(dir)) {
      if (name.endsWith('.incoming') && statSync(join(dir, name)).mtimeMs < Date.now() - DAY_MS) rmSync(join(dir, name), { force: true });
    }
  };
  /** Una grabación ya recibida en `incoming`, que no reemplaza a la de la pieza hasta `save`. */
  const stagedRecording = (id: string, extension: string, incoming: string) => {
    const dir = folderOf(id);
    const asset = `${id}/${FOOTAGE}-original${extension}`;
    const digest = hashFile(incoming);
    return {
      sameAs: (current: string) => recordingPrint(id, current) === digest,
      save() {
        renameSync(incoming, path(asset));
        for (const name of readdirSync(dir)) {
          if (name.startsWith(FOOTAGE) && !name.endsWith('.incoming') && name !== basename(asset)) rmSync(join(dir, name), { force: true });
        }
        writeFileSync(digestPath(id), digest);
        return asset;
      },
      discard: () => rmSync(incoming, { force: true }),
    };
  };

  return {
    root,
    path,
    url: (asset: string) => `/media/${asset}`,
    has: (asset: string) => existsSync(path(asset)),
    discard: (asset: string) => rmSync(path(asset), { force: true }),

    version: (id: string, iteration: number): Files => files(`${id}/v${iteration}`),

    /** Deletes every file of the pieza except `keep` and its footage. */
    prune(id: string, keep: string[]): void {
      const dir = join(root, id);
      if (!existsSync(dir)) return;
      const names = new Set(keep.map((asset) => basename(asset)));
      for (const name of readdirSync(dir)) {
        if (!names.has(name) && !name.startsWith(FOOTAGE)) rmSync(join(dir, name), { force: true });
      }
    },

    remove: (id: string) => rmSync(join(root, id), { recursive: true, force: true }),

    /** Deletes everything of the pieza, footage included, except `keep`: what its publications use. */
    keepOnly(id: string, keep: string[]): void {
      const dir = join(root, id);
      if (!existsSync(dir)) return;
      const names = new Set(keep.map((asset) => basename(asset)));
      for (const name of readdirSync(dir)) if (!names.has(name)) rmSync(join(dir, name), { recursive: true, force: true });
    },

    upload(id: string, extension: string, bytes: Buffer): string {
      folderOf(id);
      const asset = `${id}/${UPLOAD}${Date.now()}${extension}`;
      writeFileSync(path(asset), bytes);
      return asset;
    },

    /** Como `upload`, moviendo un archivo ya verificado en disco en vez de cargarlo en memoria. */
    adopt(id: string, extension: string, file: string): string {
      folderOf(id);
      const asset = `${id}/${UPLOAD}${Date.now()}${extension}`;
      renameSync(file, path(asset));
      return asset;
    },

    /** La huella (`hashFile`) del archivo que se recibió como grabación de la pieza; null si no tiene o se guardó sin ella. */
    recordingPrint,

    /** Stores a new recorded video as the original footage, dropping the previous one and its transcript. */
    async saveFootage(id: string, extension: string, body: ReadableStream): Promise<string> {
      return (await this.stageFootage(id, extension, body)).save();
    },

    /** Recibe el video grabado sin reemplazar todavía el anterior. El tamaño lo limita quien lo sube. */
    async stageFootage(id: string, extension: string, body: ReadableStream): Promise<StagedRecording> {
      dropAbandoned(id);
      return stagedRecording(id, extension, await receive(join(folderOf(id), FOOTAGE), body, Number.POSITIVE_INFINITY, '', () => {}));
    },

    /**
     * Guarda la voz en off de un motion como su material, solo si de verdad es audio de su extensión (hasta 50 MB).
     * Se valida antes de reemplazar nada: si falla, queda la voz anterior con su transcripción.
     */
    async stageVoice(id: string, extension: string, body: ReadableStream): Promise<StagedRecording> {
      dropAbandoned(id);
      const incoming = await receive(join(folderOf(id), VOICE), body, AUDIO_MAX_BYTES, `El audio pesa más de ${AUDIO_MAX_BYTES / 1024 / 1024} MB.`, (head) => {
        if (!AUDIO_TYPES[extension]?.matches(head)) throw new InputError(`El archivo no es audio ${extension}.`);
      });
      return stagedRecording(id, extension, incoming);
    },

    /**
     * Stores the foto de fondo of a post as its material, replacing the previous photo only (a post has no
     * transcript to keep). The upload is validated before it replaces anything: on failure the old photo stays.
     */
    async saveBackdrop(id: string, extension: string, body: ReadableStream): Promise<string> {
      const dir = folderOf(id);
      const incoming = await receive(join(dir, BACKDROP), body, PHOTO_MAX_BYTES, PHOTO_TOO_BIG, (head) => {
        if (!BACKDROP_TYPES[extension]?.matches(head)) throw new InputError(`El archivo no es una imagen ${extension}.`);
      });
      for (const name of readdirSync(dir)) {
        // Solo la foto anterior: el temporal de otra subida en curso es de esa subida.
        if (name.startsWith(BACKDROP) && !name.endsWith('.incoming')) rmSync(join(dir, name), { force: true });
      }
      const asset = `${id}/${BACKDROP}${extension}`;
      renameSync(incoming, path(asset));
      return asset;
    },

    /** Como `saveBackdrop`, con una foto que ya está en el servidor. La de origen queda donde estaba. */
    copyBackdrop(id: string, file: string): Promise<string> {
      return this.saveBackdrop(id, extname(file).toLowerCase(), Readable.toWeb(createReadStream(file)) as ReadableStream);
    },

    /** Guarda un tema de la biblioteca de sonidos si de verdad es audio de su extensión (hasta 50 MB). */
    async saveMusic(extension: string, body: ReadableStream): Promise<string> {
      const incoming = await receive(join(folderOf(MUSIC), 'tema'), body, AUDIO_MAX_BYTES, `El audio pesa más de ${AUDIO_MAX_BYTES / 1024 / 1024} MB.`, (head) => {
        if (!AUDIO_TYPES[extension]?.matches(head)) throw new InputError(`El archivo no es audio ${extension}.`);
      });
      const asset = `${MUSIC}/${randomUUID()}${extension}`;
      renameSync(incoming, path(asset));
      return asset;
    },

    /** La huella del contenido de un asset, para reconocer el mismo archivo con otro nombre. */
    digest(asset: string): string {
      return createHash('sha256').update(readFileSync(path(asset))).digest('hex');
    },

    footage,
    /** La voz en off normalizada de un motion. */
    voice,

    /** Writes the normalized material of the pieza (`target`: its footage or its voice) from `source` and starts its transcript cache. */
    async normalizeFootage(
      id: string,
      source: string,
      normalize: (source: string, target: string) => Promise<number>,
      target = footage(id),
    ): Promise<number> {
      rmSync(transcriptPath(id), { force: true });
      const duration = await normalize(path(source), path(target));
      writeFileSync(transcriptPath(id), JSON.stringify({ duration, words: null } satisfies CachedTranscript));
      return duration;
    },

    /** The transcript of the normalized material (`asset`); `transcribe` runs only when it is not cached yet. */
    async transcript(id: string, transcribe: (path: string) => Promise<Words>, asset = footage(id)): Promise<Transcript> {
      const saved = JSON.parse(readFileSync(transcriptPath(id), 'utf8')) as CachedTranscript;
      if (!saved.words) {
        saved.words = await transcribe(path(asset));
        writeFileSync(transcriptPath(id), JSON.stringify(saved));
      }
      return { duration: saved.duration, words: saved.words };
    },

    /** Output of a template sample, named after `key` so the same template and service reuse it. */
    sample(key: string): Files {
      mkdirSync(join(root, SAMPLES), { recursive: true });
      return files(`${SAMPLES}/${createHash('sha256').update(key).digest('hex').slice(0, 16)}`);
    },

    pruneSamples(): void {
      const dir = join(root, SAMPLES);
      const old = readdirSync(dir)
        .map((file) => ({ file, at: statSync(join(dir, file)).mtimeMs }))
        .sort((a, b) => b.at - a.at)
        .slice(KEEP_SAMPLES);
      for (const entry of old) rmSync(join(dir, entry.file), { force: true });
    },
  };
}

export type MediaFolder = ReturnType<typeof mediaFolder>;
