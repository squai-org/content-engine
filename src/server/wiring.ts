import { runJob } from './agents.ts';
import { seedDefaults } from './automations.ts';
import type { Context } from './context.ts';
import * as lifecycle from './lifecycle.ts';
import { createQueue } from './queue.ts';

/**
 * Arma el Context con su propia cola: las ejecuciones las corren los agentes y su resultado lo
 * aplica el ciclo de vida de la pieza. Deja creadas las automatizaciones de fábrica.
 */
export function createContext(parts: Omit<Context, 'queue'>): Context {
  seedDefaults(parts.store);
  const ctx: Context = {
    ...parts,
    queue: createQueue({
      store: parts.store,
      now: parts.now,
      run: (job, signal) => runJob(ctx, job, signal),
      finished: (job) => lifecycle.runFinished(ctx, job),
      retried: (job, error) => lifecycle.runRetried(ctx, job, error),
      failed: (job, error) => lifecycle.runFailed(ctx, job, error),
      cancelled: (job) => lifecycle.runCancelled(ctx, job),
    }),
  };
  return ctx;
}
