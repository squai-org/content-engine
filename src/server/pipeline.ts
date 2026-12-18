import { tickWeekly } from './automations.ts';
import type { Context } from './context.ts';
import { DAY_MS, freeSlots, type Slot } from './domain.ts';
import * as lifecycle from './lifecycle.ts';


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

export function startPipeline(ctx: Context, paused: () => boolean = () => false): () => void {
  let ticking = false;
  ctx.store.pruneJobs();
  ctx.log.prune();
  ctx.log.info('servidor.arranque', `Servidor iniciado en el commit ${ctx.config.commit}`, {
    details: { commit: ctx.config.commit },
  });
  lifecycle.recover(ctx);
  const worker = setInterval(async () => {
    if (paused()) return;
    try {
      await ctx.queue.work();
    } catch (error) {
      console.error(message(error));
    }
  }, 3000);
  const scheduler = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      tickWeekly(ctx);
      await lifecycle.publishDue(ctx);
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
    } catch (error) {
      console.error(message(error));
    }
  }, DAY_MS);
  return () => {
    clearInterval(worker);
    clearInterval(scheduler);
    clearInterval(retention);
  };
}
