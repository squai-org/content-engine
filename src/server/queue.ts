import type { Store } from './db.ts';
import { type Job, LimitReachedError } from './domain.ts';

const MAX_ATTEMPTS = 3;
const RETRY_MINUTES = 10;
const CANCEL_WAIT_MS = 30_000;

/** Lo que la cola necesita de afuera: dónde guardar, qué hora es, cómo correr y a quién avisar. */
export type QueueDeps = {
  store: Store;
  now: () => Date;
  /** Corre una ejecución. Debe soltar (rechazar o resolver) cuando `signal` se aborta. */
  run(job: Job, signal: AbortSignal): Promise<void>;
  finished(job: Job): void;
  /** Falló un intento y se reintentará. */
  retried(job: Job, error: string): void;
  /** Se agotaron los intentos. */
  failed(job: Job, error: string): void;
  cancelled(job: Job): void;
};

/** Para encolar se usa `store.enqueue`; la cola decide cuándo y cómo corren. */
export type Queue = {
  /** Corre la siguiente ejecución lista. false si no había ninguna o ya hay una corriendo. */
  work(): Promise<boolean>;
  /** Cancela y espera a que la ejecución termine (hasta 30 s); `cancelled` ya se avisó al resolver. */
  cancel(id: string): Promise<Job | null>;
  /** true mientras una ejecución corre. */
  busy(): boolean;
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** De a una por vez, con reintentos espaciados. Al crearse devuelve a la cola lo que quedó corriendo. */
export function createQueue(deps: QueueDeps): Queue {
  const { store, now } = deps;
  const running = new Map<string, { controller: AbortController; settled: Promise<void> }>();
  let working = false;
  store.requeueInterrupted();

  async function run(job: Job, controller: AbortController): Promise<void> {
    try {
      await deps.run(job, controller.signal);
      controller.signal.throwIfAborted();
      store.finishJob(job.id);
      deps.finished(job);
    } catch (error) {
      const text = message(error);
      if (controller.signal.aborted) {
        store.cancelJob(job.id);
        store.addJobEvent(job.id, 'step', 'Cancelada', '');
        deps.cancelled(job);
      } else if (job.attempts < MAX_ATTEMPTS && !(error instanceof LimitReachedError)) {
        const runAfter = new Date(now().getTime() + job.attempts * RETRY_MINUTES * 60000);
        store.retryJob(job.id, text, runAfter.toISOString());
        store.addJobEvent(job.id, 'error', `Intento ${job.attempts} falló. Se reintenta.`, text);
        deps.retried(job, text);
      } else {
        store.failJob(job.id, text);
        store.addJobEvent(job.id, 'error', 'Falló', text);
        deps.failed(job, text);
      }
    }
  }

  return {
    busy: () => running.size > 0,
    async work() {
      if (working) return false;
      const job = store.claimJob(now().toISOString());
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
        deps.cancelled(job);
      }
      return store.getJob(id);
    },
  };
}
