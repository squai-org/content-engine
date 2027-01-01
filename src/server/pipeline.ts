import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tickWeekly } from './automations.ts';
import { purgeAttachments } from './attachments.ts';
import type { Context } from './context.ts';
import { DAY_MS, freeSlots, type Slot } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import * as memory from './memory-run.ts';
import { MINIATURES } from './miniaturas.ts';
import { tickRoutines } from './routine-runs.ts';
import { keepOldReports } from './work-reading.ts';
import { queueReading } from './resource-reading.ts';
import { purgeUploads } from './video-uploads.ts';
import { purgeYoutube } from './youtube-storage.ts';
import { purgeWorkFolders } from './work-folders.ts';


function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function nextSlot(
  slots: Slot[],
  taken: string[],
  now: Date,
  timezone: string,
): string | null {
  return freeSlots(slots, taken, now, timezone, 1)[0] ?? null;
}

/** Cuánto se conserva una miniatura. Si se vuelve a pedir, se hace otra vez. */
const MINIATURE_MS = 60 * DAY_MS;

/**
 * Vacía cada carpeta de `<dataDir>/cache/`: lo que dejó un render o una ubicación cortados a la mitad, cuyo `finally`
 * no llegó a borrarlo. Conserva las carpetas por tipo. Solo al arrancar, antes del worker: nada está en uso.
 */
export function sweepCache(dataDir: string): void {
  const cache = join(dataDir, 'cache');
  if (!existsSync(cache)) return;
  for (const kind of readdirSync(cache, { withFileTypes: true })) {
    const dir = join(cache, kind.name);
    if (!kind.isDirectory()) {
      rmSync(dir, { force: true });
      continue;
    }
    for (const name of readdirSync(dir)) {
      // Las miniaturas sirven después de reiniciar: solo salen las viejas, de piezas que ya cambiaron o se borraron.
      if (kind.name === MINIATURES && name.endsWith('.jpg') && !name.endsWith('.parcial.jpg') && Date.now() - statSync(join(dir, name)).mtimeMs < MINIATURE_MS) continue;
      rmSync(join(dir, name), { recursive: true, force: true });
    }
  }
}

export function startPipeline(ctx: Context, paused: () => boolean = () => false): () => void {
  // Durante el corte tampoco se recuperan trabajos ni se arranca el programador de envíos.
  if (ctx.config.deploymentPaused) return () => {};
  let ticking = false;
  ctx.store.pruneJobs();
  sweepCache(ctx.config.dataDir);
  try { purgeYoutube(ctx); } catch (error) { ctx.log.error('montaje.limpieza', message(error)); }
  ctx.log.prune();
  ctx.log.info('servidor.arranque', `Servidor iniciado en el commit ${ctx.config.commit}`, {
    details: { commit: ctx.config.commit },
  });
  lifecycle.recover(ctx);
  keepOldReports(ctx);
  memory.recover(ctx);
  queueReading(ctx);
  purgeAttachments(ctx);
  purgeUploads(ctx);
  purgeWorkFolders(ctx);
  const worker = setInterval(async () => {
    if (paused()) return;
    try {
      await ctx.queue.work();
    } catch (error) {
      console.error(message(error));
    }
  }, 3000);
  // El chat y lo que delega van por su carril: avanzan aunque la producción esté ocupada.
  const chat = setInterval(async () => {
    if (paused()) return;
    try {
      await Promise.all([ctx.queue.work('chat'), ctx.queue.work('encargo')]);
    } catch (error) {
      console.error(message(error));
    }
  }, 500);
  // Ordenar la memoria tampoco hace esperar a nadie.
  const notes = setInterval(async () => {
    if (paused()) return;
    try {
      await ctx.queue.work('memoria');
    } catch (error) {
      console.error(message(error));
    }
  }, 3000);
  const scheduler = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      tickWeekly(ctx);
      tickRoutines(ctx);
      await lifecycle.publishDue(ctx);
      memory.tick(ctx);
    } catch (error) {
      console.error(message(error));
    } finally {
      ticking = false;
    }
  }, 30000);
  // Una vez al día: la retención del log y la limpieza de las piezas que terminaron hace más de tres días.
  const retention = setInterval(() => {
    ctx.log.prune();
    try {
      lifecycle.purgeFinished(ctx);
      purgeAttachments(ctx);
      purgeUploads(ctx);
      purgeYoutube(ctx);
    } catch (error) {
      console.error(message(error));
    }
  }, DAY_MS);
  return () => {
    clearInterval(worker);
    clearInterval(chat);
    clearInterval(notes);
    clearInterval(scheduler);
    clearInterval(retention);
  };
}
