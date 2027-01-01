/**
 * La carpeta de trabajo de cada hilo del chat: lo que el coordinador baja, descomprime o escribe con su consola sigue ahí
 * en el mensaje siguiente, también después de reiniciar. No entra en los respaldos.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from './context.ts';
import { DAY_MS } from './domain.ts';

/** Cuántos días se conserva la de un hilo al que no se le escribe. */
const IDLE_DAYS = 30;

const rootOf = (ctx: Context) => join(ctx.config.dataDir, 'trabajo');

export function workFolder(ctx: Context, conversation: string): string {
  const folder = join(rootOf(ctx), conversation);
  mkdirSync(folder, { recursive: true });
  const now = ctx.now();
  utimesSync(folder, now, now);
  return folder;
}

export function purgeWorkFolders(ctx: Context): void {
  const root = rootOf(ctx);
  if (!existsSync(root)) return;
  const limit = ctx.now().getTime() - IDLE_DAYS * DAY_MS;
  for (const name of readdirSync(root)) {
    if (statSync(join(root, name)).mtimeMs < limit) rmSync(join(root, name), { recursive: true, force: true });
  }
}
