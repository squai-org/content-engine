import { existsSync, mkdirSync, readdirSync, rmSync, statfsSync, statSync, utimesSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Run } from './agents.ts';
import type { Context } from './context.ts';
import { DAY_MS, InputError, MAX_ATTACHMENTS } from './domain.ts';

/** Solo temporales de YouTube. Ningún original ni MP4 entregado vive aquí. */
const root = (ctx: Context) => join(ctx.config.dataDir, 'montajes', 'trabajo');
export const workOf = (ctx: Context, id: string) => join(root(ctx), id);
export const outputOf = (ctx: Context, id: string) => join(ctx.config.dataDir, 'montajes', id + '.mp4');
export const inputsOf = (ctx: Context, id: string) => join(ctx.config.dataDir, 'montajes', id + '.json');
const taskId = /^[a-f0-9-]{36}$/;
export function dropWork(ctx: Context, id: string) {
  if (!taskId.test(id)) throw new InputError('Identificador de montaje inválido.');
  rmSync(workOf(ctx, id), { recursive: true, force: true });
}

/** Un reintento conserva los tramos tres días. Un encargo pendiente queda protegido aunque la cola esté parada. */
export function purgeYoutube(ctx: Context) {
  const dir = root(ctx);
  if (!existsSync(dir)) return;
  const active = ctx.store.coordination.pendingEdits();
  const cutoff = ctx.now().getTime() - 3 * DAY_MS;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !taskId.test(entry.name) || active.has(entry.name)) continue;
    if (statSync(join(dir, entry.name)).mtimeMs < cutoff) dropWork(ctx, entry.name);
  }
}

/** Reserva a los demás flujos espacio para un lote completo de adjuntos. */
export function checkFreeSpace(ctx: Context) {
  const disk = statfsSync(ctx.config.dataDir);
  if (disk.bavail * disk.bsize < MAX_ATTACHMENTS * ctx.config.videoUpload.videoBytes) {
    throw new InputError('Montaje detenido para conservar espacio libre para las demás piezas.');
  }
}

class TempLimit extends InputError {}

async function checkStorage(ctx: Context) {
  checkFreeSpace(ctx);
  const ceiling = ctx.config.youtubeTempBytes ?? MAX_ATTACHMENTS * ctx.config.videoUpload.videoBytes;
  let bytes = 0;
  async function visit(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      try {
        if (entry.isDirectory()) await visit(path);
        if (entry.isFile()) bytes += (await stat(path)).size;
      } catch (error) {
        // Un render en marcha mueve y descarta archivos mientras se mide.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      if (bytes > ceiling) throw new TempLimit('Se alcanzó el límite de temporales de YouTube. Reduce el material o libera espacio antes de reintentar.');
    }
  }
  await visit(root(ctx));
}

/** El recorrido del disco es asíncrono. Solo puede correr un montaje a la vez. */
export async function withStorage<T>(run: Run, id: string, work: (guarded: Run) => Promise<T>): Promise<T> {
  const { ctx } = run;
  const dir = workOf(ctx, id);
  mkdirSync(dir, { recursive: true });
  // Una caída puede dejar una copia de Chromium o un archivo parcial. Nunca se reanudan desde ahí.
  for (const path of ['cache', 'render/cache', 'render/render.tmp.mp4', 'render/final.tmp.mp4', 'cortes/pendiente.mkv']) {
    rmSync(join(dir, path), { recursive: true, force: true });
  }
  await checkStorage(ctx);
  utimesSync(dir, ctx.now(), ctx.now());
  const stop = new AbortController();
  const signal = run.signal ? AbortSignal.any([run.signal, stop.signal]) : stop.signal;
  let checking = false;
  const timer = setInterval(async () => {
    if (checking || signal.aborted) return;
    checking = true;
    try { await checkStorage(ctx); }
    catch (error) { stop.abort(error); }
    finally { checking = false; }
  }, 3000);
  try {
    const result = await work({ ...run, signal });
    signal.throwIfAborted();
    await checkStorage(ctx);
    return result;
  } catch (error) {
    const reason = stop.signal.aborted ? stop.signal.reason : error;
    // Si este encargo rebasó la cuota, libera sus temporales sin expulsar el trabajo de otro hilo.
    if (reason instanceof TempLimit) dropWork(ctx, id);
    throw reason;
  } finally {
    clearInterval(timer);
  }
}
