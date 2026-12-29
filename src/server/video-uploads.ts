/**
 * Cargas reanudables de video: el archivo llega en partes a `<dataDir>/cargas/<perfil>/<id>` y solo al completarse, ya
 * verificado, pasa a ser el adjunto del hilo o el material de la pieza. Cada parte guarda su huella en el nombre.
 */
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import type { VideoTarget, VideoUploadState } from '../shared/video-upload.ts';
import { attachmentView, checkVideo, keepVideoAttachment, videoName } from './attachments.ts';
import type { Context } from './context.ts';
import { type AttachmentView, DAY_MS, formatsFor, InputError, type Item } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { mediaFolder, receive } from './media.ts';
import * as profiles from './profiles.ts';

/** Cuánto se conserva una carga sin actividad antes de borrarla. */
const EXPIRES_MS = DAY_MS;
/** Lo que admiten las redes como archivo terminado de una pieza. */
const ASSET_EXTENSIONS = ['.mp4', '.mov'];

type Upload = VideoTarget & {
  name: string;
  size: number;
  partBytes: number;
  at: number;
  /** La pieza que se creó para esta carga, anotada antes de darla por terminada. */
  piece?: string;
  complete?: boolean;
};

export type VideoUploadResult = { attachment: AttachmentView } | { item: Item };

const rootOf = (ctx: Context) => join(ctx.config.dataDir, 'cargas');
const folderOf = (ctx: Context, profile: string, id: string) => {
  if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)) throw new InputError('Id de carga inválido.');
  return join(rootOf(ctx), profile, id);
};
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString('es', { maximumFractionDigits: 1 })} MB`;

/** Las operaciones sobre una misma carga van una detrás de otra: dos `complete` a la vez dan un solo resultado. */
const queues = new Map<string, Promise<unknown>>();
function serial<T>(key: string, work: () => T | Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).then(work, work);
  const settled = next.catch(() => {});
  queues.set(key, settled);
  void settled.then(() => queues.get(key) === settled && queues.delete(key));
  return next;
}

function read(folder: string): Upload | null {
  try {
    return JSON.parse(readFileSync(join(folder, 'carga.json'), 'utf8')) as Upload;
  } catch {
    return null;
  }
}

function save(ctx: Context, folder: string, upload: Upload): void {
  const incoming = join(folder, 'carga.json.tmp');
  writeFileSync(incoming, JSON.stringify({ ...upload, at: ctx.now().getTime() }));
  renameSync(incoming, join(folder, 'carga.json'));
}

function found(folder: string): Upload {
  const upload = read(folder);
  if (!upload) throw new InputError('Esa carga no existe o ya caducó.', 404);
  return upload;
}

/** Las partes confirmadas, sin huecos desde la primera. */
function confirmed(folder: string): { file: string; hash: string }[] {
  const byIndex = new Map(
    readdirSync(folder).flatMap((name) => {
      const match = /^(\d+)-([\da-f]{64})\.parte$/.exec(name);
      return match ? [[Number(match[1]), { file: join(folder, name), hash: match[2] }] as const] : [];
    }),
  );
  const parts = [];
  for (let index = 0; byIndex.has(index); index++) parts.push(byIndex.get(index)!);
  return parts;
}

const stateOf = (folder: string, upload: Upload): VideoUploadState => ({
  partBytes: upload.partBytes,
  parts: upload.complete ? [] : confirmed(folder).map(({ hash }) => hash),
  complete: Boolean(upload.complete),
});

/** La pieza de destino, solo si es del perfil: la de otro responde como si no existiera. */
function ownItem(ctx: Context, profile: string, id: string): Item {
  const item = ctx.store.getItem(id);
  if (item?.profile_id !== profile) throw new InputError('La pieza ya no existe.', 404);
  return item;
}

/** Abre una carga o devuelve lo ya confirmado de la misma. */
export function startUpload(ctx: Context, profile: string, id: string, input: Record<string, unknown>): Promise<{ created: boolean; state: VideoUploadState }> {
  const folder = folderOf(ctx, profile, id);
  return serial(folder, () => {
    const { target, size } = input;
    const name = videoName(String(input.name ?? ''));
    const { requestBytes, videoBytes } = ctx.config.videoUpload;
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1) throw new InputError('El archivo está vacío.');
    if (size > videoBytes) throw new InputError(`El video pesa ${megabytes(size)}; el límite es ${megabytes(videoBytes)}.`);
    let destination: VideoTarget;
    if (target === 'footage' || target === 'asset') {
      const item = ownItem(ctx, profile, String(input.item ?? ''));
      if (target === 'asset' && !ASSET_EXTENSIONS.includes(extname(name).toLowerCase())) {
        throw new InputError(`Formatos permitidos: ${ASSET_EXTENSIONS.join(', ')}.`);
      }
      destination = { target, item: item.id };
    } else if (target === 'attachment' || target === 'new-piece') {
      const taken = target === 'attachment' ? ctx.store.attachments.get(id) : undefined;
      if (taken && taken.profile_id !== profile) throw new InputError('Ese adjunto ya existe.', 409);
      destination = { target };
    } else throw new InputError('Destino de carga inválido.');

    const saved = read(folder);
    if (saved) {
      const same = saved.name === name && saved.size === size && saved.target === destination.target && ('item' in saved ? saved.item : '') === ('item' in destination ? destination.item : '');
      if (!same) throw new InputError('Esa carga es de otro archivo.', 409);
      save(ctx, folder, saved);
      return { created: false, state: stateOf(folder, saved) };
    }
    mkdirSync(folder, { recursive: true });
    const upload: Upload = { ...destination, name, size, partBytes: requestBytes, at: 0 };
    save(ctx, folder, upload);
    return { created: true, state: stateOf(folder, upload) };
  });
}

/** Confirma una parte solo si llegó entera; repetirla porque se perdió la respuesta no cambia nada. */
export function savePart(ctx: Context, profile: string, id: string, index: number, hash: string, body: ReadableStream | null): Promise<VideoUploadState> {
  const folder = folderOf(ctx, profile, id);
  return serial(folder, async () => {
    const upload = found(folder);
    if (upload.complete) return stateOf(folder, upload);
    const count = Math.ceil(upload.size / upload.partBytes);
    if (!Number.isInteger(index) || index < 0 || index >= count || !body) throw new InputError('Parte inválida.');
    const expected = Math.min(upload.partBytes, upload.size - index * upload.partBytes);
    const incoming = await receive(join(folder, String(index)), body, expected, 'La parte pesa más de lo declarado.', () => {});
    try {
      const bytes = readFileSync(incoming);
      const actual = createHash('sha256').update(bytes).digest('hex');
      if (bytes.length !== expected || (hash && hash !== actual)) throw new InputError('La parte llegó incompleta. Reintenta.');
      for (const name of readdirSync(folder)) if (name.startsWith(`${index}-`) && name.endsWith('.parte')) rmSync(join(folder, name), { force: true });
      renameSync(incoming, join(folder, `${index}-${actual}.parte`));
    } finally {
      rmSync(incoming, { force: true });
    }
    save(ctx, folder, upload);
    return stateOf(folder, upload);
  });
}

function headOf(file: string): Buffer {
  const head = Buffer.alloc(16);
  const descriptor = openSync(file, 'r');
  try {
    return head.subarray(0, readSync(descriptor, head, 0, head.length, 0));
  } finally {
    closeSync(descriptor);
  }
}

async function assemble(folder: string, upload: Upload): Promise<string> {
  const parts = confirmed(folder);
  if (parts.length !== Math.ceil(upload.size / upload.partBytes)) throw new InputError('Faltan partes del video.', 409);
  const whole = join(folder, 'video.incoming');
  rmSync(whole, { force: true });
  for (const { file } of parts) await pipeline(createReadStream(file), createWriteStream(whole, { flags: 'a' }));
  if (statSync(whole).size !== upload.size) throw new InputError('El video no quedó completo.', 409);
  checkVideo(upload.name, headOf(whole));
  return whole;
}

const stream = (file: string) => Readable.toWeb(createReadStream(file)) as ReadableStream;

/** Lo que ya quedó hecho con una carga terminada, o con una que se cortó justo antes de anotarlo. */
function result(ctx: Context, profile: string, id: string, upload: Upload): VideoUploadResult | null {
  if (upload.target === 'attachment') {
    const attachment = ctx.store.attachments.get(id);
    if (attachment?.profile_id === profile) return { attachment: attachmentView(attachment) };
  } else {
    const piece = upload.target === 'new-piece' ? upload.piece && ctx.store.getItem(upload.piece) : upload.complete && ownItem(ctx, profile, upload.item);
    if (piece && piece.footage !== undefined && (upload.complete || piece.footage)) return { item: piece };
  }
  if (upload.complete) throw new InputError('Ese video ya se quitó. Vuelve a subirlo.', 404);
  return null;
}

async function associate(ctx: Context, profile: string, id: string, upload: Upload, folder: string, whole: string): Promise<VideoUploadResult> {
  const extension = extname(upload.name).toLowerCase();
  const media = mediaFolder(ctx.config);
  if (upload.target === 'attachment') return { attachment: keepVideoAttachment(ctx, profile, id, upload.name, whole) };
  if (upload.target === 'new-piece') {
    const owner = profiles.owner(ctx, profile);
    const channels = profiles.channels(ctx, owner, undefined, formatsFor('video')[0]);
    const item = await lifecycle.createFromMaterial(ctx, 'video', owner.id, channels, (piece) => {
      save(ctx, folder, { ...upload, piece });
      upload.piece = piece;
      return media.saveFootage(piece, extension, stream(whole));
    });
    return { item };
  }
  const item = ownItem(ctx, profile, upload.item);
  if (upload.target === 'footage') {
    return { item: await lifecycle.replaceFootage(ctx, item.id, () => media.stageFootage(item.id, extension, stream(whole))) };
  }
  const asset = media.adopt(item.id, extension, whole);
  try {
    return { item: lifecycle.attach(ctx, item.id, asset, false) };
  } catch (error) {
    media.discard(asset);
    throw error;
  }
}

/** Ensambla y verifica el video, y recién entonces lo asocia. Repetirlo devuelve lo mismo sin duplicar nada. */
export function completeUpload(ctx: Context, profile: string, id: string): Promise<VideoUploadResult> {
  const folder = folderOf(ctx, profile, id);
  return serial(folder, async () => {
    const upload = found(folder);
    const done = result(ctx, profile, id, upload) ?? (await associate(ctx, profile, id, upload, folder, await assemble(folder, upload)));
    save(ctx, folder, { ...upload, complete: true });
    for (const name of readdirSync(folder)) if (name !== 'carga.json') rmSync(join(folder, name), { force: true });
    return done;
  });
}

export function cancelUpload(ctx: Context, profile: string, id: string): Promise<void> {
  const folder = folderOf(ctx, profile, id);
  return serial(folder, () => {
    found(folder);
    rmSync(folder, { recursive: true, force: true });
  });
}

/** Borra las cargas sin actividad. */
export function purgeUploads(ctx: Context): void {
  const root = rootOf(ctx);
  if (!existsSync(root)) return;
  const limit = ctx.now().getTime() - EXPIRES_MS;
  for (const profile of readdirSync(root)) {
    for (const id of readdirSync(join(root, profile))) {
      const folder = join(root, profile, id);
      if (!queues.has(folder) && (read(folder)?.at ?? statSync(folder).mtimeMs) < limit) rmSync(folder, { recursive: true, force: true });
    }
  }
}
