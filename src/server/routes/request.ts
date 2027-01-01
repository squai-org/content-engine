import { Readable } from 'node:stream';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, normalize, resolve } from 'node:path';
import type { Context as Request } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Context } from '../context.ts';
import { InputError, isNetwork } from '../domain.ts';
import { AUDIO_MIME } from '../media.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
  '.ico': 'image/x-icon',
  // Con su tipo, Caddy las comprime: pesan la mitad.
  '.ttf': 'font/ttf',
  ...AUDIO_MIME,
};

/** El perfil con ese id, o 404 si no existe: el único 404 de perfil de la API. */
export function existingProfile({ store }: Context, id: string) {
  const profile = store.getProfile(id);
  if (!profile) throw new InputError('No existe ese perfil.', 404);
  return profile;
}

/** El perfil de la ruta (`:id`). */
export const profileOfRoute = (ctx: Context, c: Request) => existingProfile(ctx, c.req.param('id') ?? '');

/** La red de la ruta, o 404 si no existe. */
export function networkOf(c: Request) {
  const network = c.req.param('network') ?? '';
  if (!isNetwork(network)) throw new HTTPException(404, { res: Response.json({ error: 'Red no encontrada.' }, { status: 404 }) });
  return network;
}

/**
 * La revisión del texto que veía quien lo cambia. Sin ella no se sabe si pisa algo que no vio: la app siempre la manda, así
 * que solo le falta a una ventana abierta desde antes de que existiera.
 */
export function seenRevision(body: unknown): number {
  const { revision } = (body ?? {}) as { revision?: unknown };
  if (!Number.isInteger(revision)) throw new InputError('La app se actualizó y esta ventana es de antes. Copia lo que no se haya guardado y recarga la página.');
  return revision as number;
}

/** Dónde está ese archivo de la carpeta; null si no existe o queda fuera de ella. */
export function fileIn(root: string, relative: string): string | null {
  const base = resolve(root);
  const path = resolve(base, normalize(relative).replace(/^([/\\])+/, ''));
  return path.startsWith(base) && existsSync(path) && statSync(path).isFile() ? path : null;
}

/** Con `stream` lo lee por partes: un video entero en memoria detiene a todos los demás mientras se lee. */
export function sendFile(c: Request, root: string, relative: string, stream = false): Response | null {
  const path = fileIn(root, relative);
  if (!path) return null;
  const type = TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
  const buffer = stream ? null : readFileSync(path);
  const size = buffer?.length ?? statSync(path).size;
  const content = (start: number, end: number) => buffer ? buffer.subarray(start, end + 1)
    : size ? Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array> : Buffer.alloc(0);
  const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '');
  if (!range || (!range[1] && !range[2])) {
    return c.body(content(0, size - 1), 200, { ...(stream && { 'Content-Length': String(size) }), 'Content-Type': type, 'Accept-Ranges': 'bytes' });
  }
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    return c.body(null, 416, { 'Content-Range': `bytes */${size}` });
  }
  return c.body(content(start, end), 206, {
    ...(stream && { 'Content-Length': String(end - start + 1) }),
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Content-Range': `bytes ${start}-${end}/${size}`,
  });
}
