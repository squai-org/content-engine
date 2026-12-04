import { createHash } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import type { Transcript } from './domain.ts';

/** Asset names of one output (a version of a pieza, or a sample) and where each lives on disk. */
export type Files = {
  video: string;
  images: (count: number) => string[];
  path: (asset: string) => string;
};

type Words = Transcript['words'];
type CachedTranscript = { duration: number; words: Words | null };

const FOOTAGE = 'material';
const SAMPLES = '_muestras';
const KEEP_SAMPLES = 6;

/**
 * The media of every pieza under `<dataDir>/media`. An asset is a path relative to that folder
 * (`<id>/v2.mp4`); this module is the only one that knows the layout and the file names.
 */
export function mediaFolder(config: { dataDir: string; publicUrl: string }) {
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
    path,
  });
  const footage = (id: string) => `${id}/${FOOTAGE}.mp4`;
  const transcriptPath = (id: string) => path(`${id}/${FOOTAGE}.json`);

  return {
    root,
    path,
    url: (asset: string) => `/media/${asset}`,
    publicUrl: (asset: string) => `${config.publicUrl}/media/${asset}`,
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

    upload(id: string, extension: string, bytes: Buffer): string {
      folderOf(id);
      const asset = `${id}/upload-${Date.now()}${extension}`;
      writeFileSync(path(asset), bytes);
      return asset;
    },

    /** Stores a new recorded video as the original footage, dropping the previous one and its transcript. */
    async saveFootage(id: string, extension: string, body: ReadableStream): Promise<string> {
      const dir = folderOf(id);
      for (const name of readdirSync(dir)) {
        if (name.startsWith(FOOTAGE)) rmSync(join(dir, name), { force: true });
      }
      const asset = `${id}/${FOOTAGE}-original${extension}`;
      await pipeline(Readable.fromWeb(body), createWriteStream(path(asset)));
      return asset;
    },

    footage,

    /** Writes the normalized footage of the pieza from `source` and starts its transcript cache. */
    async normalizeFootage(
      id: string,
      source: string,
      normalize: (source: string, target: string) => Promise<number>,
    ): Promise<void> {
      rmSync(transcriptPath(id), { force: true });
      const duration = await normalize(path(source), path(footage(id)));
      writeFileSync(transcriptPath(id), JSON.stringify({ duration, words: null } satisfies CachedTranscript));
    },

    /** The transcript of the normalized footage; `transcribe` runs only when it is not cached yet. */
    async transcript(id: string, transcribe: (path: string) => Promise<Words>): Promise<Transcript> {
      const saved = JSON.parse(readFileSync(transcriptPath(id), 'utf8')) as CachedTranscript;
      if (!saved.words) {
        saved.words = await transcribe(path(footage(id)));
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
