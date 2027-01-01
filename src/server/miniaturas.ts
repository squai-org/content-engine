/**
 * Las imágenes pequeñas de las listas. Con el archivo entero en cada fila, un teléfono bajaba un MP4 completo por
 * miniatura y el servidor no atendía nada más mientras los leía.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from './context.ts';
import { isVideo } from './domain.ts';

/** Las láminas son JPG. Un PNG puede ser transparente y en JPG saldría en negro: se envía como está. */
const PHOTO = /\.jpe?g$/i;
/** La más grande es la de la galería: 180 px en una pantalla de teléfono, que tiene tres puntos por píxel. */
const WIDTH = 540;
/** El segundo de un video que se enseña: el primero suele estar vacío. */
const AT = 2.5;
/** Cuántas se hacen a la vez: el procesador es el mismo que produce las piezas. */
const TOGETHER = 2;

export const MINIATURES = 'miniaturas';

export function miniatures(ctx: Pick<Context, 'config' | 'media'>) {
  const folder = join(ctx.config.dataDir, 'cache', MINIATURES);
  /** Las que se están haciendo: dos peticiones de la misma esperan el mismo trabajo. */
  const making = new Map<string, Promise<string | null>>();
  const queue: (() => void)[] = [];
  let busy = 0;

  async function make(source: string, target: string): Promise<string | null> {
    if (busy >= TOGETHER) await new Promise<void>((turn) => queue.push(turn));
    else busy++;
    const draft = `${target}.parcial.jpg`;
    try {
      mkdirSync(folder, { recursive: true });
      // Un video más corto enseña su primer cuadro.
      for (const at of isVideo(source) ? [AT, 0] : [0]) {
        try {
          await ctx.media.still(source, at, draft, undefined, WIDTH);
          renameSync(draft, target);
          return target;
        } catch {
          rmSync(draft, { force: true });
        }
      }
      return null;
    } finally {
      // El turno pasa al siguiente sin soltarlo.
      const next = queue.shift();
      if (next) next();
      else busy--;
    }
  }

  return {
    /** La de ese archivo, hecha la primera vez que se pide; null si no se pudo sacar. Cambia de nombre si cambia el archivo. */
    async of(source: string): Promise<string | null> {
      if (!isVideo(source) && !PHOTO.test(source)) return null;
      const { size, mtimeMs } = statSync(source);
      const target = join(folder, `${createHash('sha256').update(JSON.stringify([source, size, mtimeMs, WIDTH])).digest('hex')}.jpg`);
      if (existsSync(target)) return target;
      let work = making.get(target);
      if (!work) {
        work = make(source, target).finally(() => making.delete(target));
        making.set(target, work);
      }
      return work;
    },
  };
}
