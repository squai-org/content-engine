import { type Context, runJob } from './agents.ts';
import type { Job } from './db.ts';
import type { Action } from './domain.ts';
import * as lifecycle from './lifecycle.ts';

const MAX_ATTEMPTS = 3;
const RETRY_MINUTES = 10;
const CANCEL_WAIT_MS = 30_000;

export type Queue = {
  /** Encola una ejecución. Devuelve null si la pieza ya tiene una igual en cola o corriendo. */
  enqueue(action: Action, agent: string, itemId: string | null): Job | null;
  /** Corre la siguiente ejecución lista. false si no había ninguna o ya hay una corriendo. */
  work(): Promise<boolean>;
  /** Cancela y espera a que la ejecución termine (hasta 30 s); la pieza ya volvió atrás al resolver. */
  cancel(id: string): Promise<Job | null>;
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Completa el Context con su cola. Cada Context tiene la suya. */
export function withQueue(parts: Omit<Context, 'queue'>): Context {
  const ctx = parts as Context;
  ctx.queue = createQueue(ctx);
  return ctx;
}

function createQueue(ctx: Context): Queue {
  const { store } = ctx;
  const running = new Map<string, { controller: AbortController; settled: Promise<void> }>();
  let working = false;
  store.requeueInterrupted();

  async function run(job: Job, controller: AbortController): Promise<void> {
    try {
      await runJob(ctx, job, controller.signal);
      controller.signal.throwIfAborted();
      store.finishJob(job.id);
      lifecycle.runFinished(ctx, job);
    } catch (error) {
      const text = message(error);
      if (controller.signal.aborted) {
        store.cancelJob(job.id);
        store.addJobEvent(job.id, 'step', 'Cancelada', '');
        lifecycle.runCancelled(ctx, job);
      } else if (job.attempts < MAX_ATTEMPTS) {
        const runAfter = new Date(ctx.now().getTime() + job.attempts * RETRY_MINUTES * 60000);
        store.retryJob(job.id, text, runAfter.toISOString());
        store.addJobEvent(job.id, 'error', `Intento ${job.attempts} falló. Se reintenta.`, text);
      } else {
        store.failJob(job.id, text);
        store.addJobEvent(job.id, 'error', 'Falló', text);
        lifecycle.runFailed(ctx, job, text);
      }
    }
  }

  return {
    enqueue: (action, agent, itemId) => store.enqueue(action, agent, itemId),

    async work() {
      if (working) return false;
      const job = store.claimJob(ctx.now().toISOString());
      if (!job) return false;
      working = true;
      const controller = new AbortController();
      const settled = run(job, controller);
      running.set(job.id, { controller, settled });
      try {
        await settled;
      } finally {
        running.delete(job.id);
        working = false;
      }
      return true;
    },

    async cancel(id) {
      const job = store.getJob(id);
      if (!job) return null;
      if (job.status !== 'queued' && job.status !== 'running') return job;
      const active = running.get(id);
      if (active) {
        active.controller.abort();
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          active.settled,
          new Promise<void>((done) => {
            timer = setTimeout(done, CANCEL_WAIT_MS);
          }),
        ]);
        clearTimeout(timer);
      } else {
        store.cancelJob(id);
        store.addJobEvent(id, 'step', 'Cancelada', '');
        lifecycle.runCancelled(ctx, job);
      }
      return store.getJob(id);
    },
  };
}
