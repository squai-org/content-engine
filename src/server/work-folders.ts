/**
 * La carpeta de trabajo de cada hilo del chat: lo que el coordinador baja, descomprime o escribe con su consola sigue ahí
 * en el mensaje siguiente, también después de reiniciar. No entra en los respaldos. Aquí también se arma la carpeta con los
 * adjuntos del hilo y se saca lo que el agente entrega.
 */
import { randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readlinkSync, readSync, realpathSync, rmSync, statSync, utimesSync, writeSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { giveAttachments } from './attachments.ts';
import type { Context } from './context.ts';
import { type Attachment, ATTACHMENT_MAX_MB, DAY_MS, InputError } from './domain.ts';

/** Cuántos días se conserva la de un hilo al que no se le escribe. */
const IDLE_DAYS = 30;

const rootOf = (ctx: Context) => join(ctx.config.dataDir, 'trabajo');

/** Donde escribe el coordinador de ese hilo. */
export function workFolder(ctx: Context, conversation: string): string {
  const own = join(rootOf(ctx), conversation);
  const folder = join(own, 'carpeta');
  mkdirSync(folder, { recursive: true });
  const now = ctx.now();
  utimesSync(own, now, now);
  return folder;
}

/** Donde Claude encuentra los adjuntos del hilo, de solo lectura. */
const givenFolder = (ctx: Context, conversation: string) => join(rootOf(ctx), conversation, 'adjuntos');

/** Deja a la vista de Claude esos adjuntos del hilo y ninguno más. Devuelve dónde. */
export function giveFiles(ctx: Context, conversation: string, attachments: Attachment[]): string {
  const folder = givenFolder(ctx, conversation);
  giveAttachments(ctx, attachments, folder);
  return folder;
}

/** Los adjuntos que el coordinador de ese hilo tuvo a la vista, para quien recibe un encargo suyo; null si no hay. */
export function givenFiles(ctx: Context, conversation: string): { folder: string; names: string[] } | null {
  const folder = givenFolder(ctx, conversation);
  const names = existsSync(folder) ? readdirSync(folder) : [];
  return names.length ? { folder, names } : null;
}

const OUTSIDE = 'Solo se entrega un archivo que esté en tu carpeta de trabajo.';

/**
 * Copia un archivo de la carpeta de trabajo de un hilo adonde el agente ya no lo alcanza. Lo lee la app, que sí ve la base y
 * las claves: un enlace puesto ahí dentro no puede llevarla a otro sitio. Se comprueba el archivo ya abierto, no su ruta.
 */
export function takeOut(ctx: Context, conversation: string, asked: unknown): string {
  const folder = realpathSync(workFolder(ctx, conversation));
  const path = resolve(folder, String(asked ?? ''));
  let file: number;
  try {
    file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    throw new InputError(OUTSIDE);
  }
  const incoming = join(ctx.config.dataDir, 'cache', 'entregas', `${randomUUID()}.incoming`);
  try {
    const { nlink, size } = fstatSync(file);
    const real = process.platform === 'linux' ? readlinkSync(`/proc/self/fd/${file}`) : realpathSync(path);
    if (!fstatSync(file).isFile() || nlink !== 1 || !real.startsWith(`${folder}${sep}`)) throw new InputError(OUTSIDE);
    if (size > ATTACHMENT_MAX_MB * 1024 * 1024) throw new InputError(`El archivo pesa más de ${ATTACHMENT_MAX_MB} MB.`);
    mkdirSync(dirname(incoming), { recursive: true });
    const copy = openSync(incoming, 'wx', 0o600);
    try {
      const chunk = Buffer.alloc(1024 * 1024);
      // Hasta lo que medía al comprobarlo: si sigue creciendo, lo demás no va.
      for (let at = 0; at < size; ) {
        const read = readSync(file, chunk, 0, Math.min(chunk.length, size - at), at);
        if (!read) break;
        writeSync(copy, chunk, 0, read);
        at += read;
      }
    } finally {
      closeSync(copy);
    }
    return incoming;
  } catch (error) {
    rmSync(incoming, { force: true });
    throw error;
  } finally {
    closeSync(file);
  }
}

export function purgeWorkFolders(ctx: Context): void {
  const root = rootOf(ctx);
  if (!existsSync(root)) return;
  const limit = ctx.now().getTime() - IDLE_DAYS * DAY_MS;
  for (const name of readdirSync(root)) {
    if (statSync(join(root, name)).mtimeMs < limit) rmSync(join(root, name), { recursive: true, force: true });
  }
}
