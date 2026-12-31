import type { Store } from './db.ts';
import { type Action, ACTIONS, type AttemptClose, FinalError, type Job, LimitReachedError, ProviderAuthError } from './domain.ts';

export const MAX_ATTEMPTS = 3;
const RETRY_MINUTES = 10;
const CANCEL_WAIT_MS = 30_000;

/** Cuántas ejecuciones corren a la vez en cada carril: un render largo no hace esperar al chat. */
export const LANES = { produccion: 1, chat: 3, encargo: 2, memoria: 1 };
export type Lane = keyof typeof LANES;
export const laneOf = (action: Action): Lane => (action === 'chat' || action === 'encargo' || action === 'memoria' ? action : 'produccion');
export const laneActions = (lane: Lane): Action[] => ACTIONS.filter((action) => laneOf(action) === lane);

/** Lo que la cola necesita de afuera: dónde guardar, qué hora es, cómo correr y a quién avisar. */
export type QueueDeps = {
  store: Store;
  now: () => Date;
  /** Empieza y cierra un intento, para su seguimiento: no pueden fallar. `closed` corre antes de avisar cómo terminó. */
  opened(job: Job): void;
  closed(job: Job, close: AttemptClose): void;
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
  /** Corre la siguiente ejecución lista del carril. false si no había ninguna o el carril está lleno. */
  work(lane?: Lane): Promise<boolean>;
  /** Cancela y espera a que la ejecución termine (hasta 30 s); `cancelled` ya se avisó al resolver. */
  cancel(id: string): Promise<Job | null>;
  /** true mientras una ejecución corre en cualquier carril: los despliegues la esperan. */
  busy(): boolean;
};

const closeOf = (error: unknown): AttemptClose => (error instanceof LimitReachedError ? 'tope' : error instanceof ProviderAuthError ? 'acceso' : 'error');

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Cada carril con su cupo, con reintentos espaciados. Al crearse devuelve a la cola lo que quedó corriendo. */
export function createQueue(deps: QueueDeps): Queue {
  const { store, now } = deps;
  const running = new Map<string, { controller: AbortController; settled: Promise<void> }>();
  const working: Record<Lane, number> = { produccion: 0, chat: 0, encargo: 0, memoria: 0 };
  store.requeueInterrupted();

  async function run(job: Job, controller: AbortController): Promise<void> {
    try {
      await deps.run(job, controller.signal);
      controller.signal.throwIfAborted();
      store.finishJob(job.id);
      deps.closed(job, 'hecho');
      deps.finished(job);
    } catch (error) {
      const text = message(error);
      deps.closed(job, controller.signal.aborted ? 'cancelado' : closeOf(error));
      if (controller.signal.aborted) {
        store.cancelJob(job.id);
        store.addJobEvent(job.id, 'step', 'Cancelada', '');
        deps.cancelled(job);
      } else if (job.attempts < MAX_ATTEMPTS && !(error instanceof FinalError)) {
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
    async work(lane = 'produccion') {
      if (working[lane] >= LANES[lane]) return false;
      const job = store.claimJob(now().toISOString(), lane);
      if (!job) return false;
      deps.opened(job);
      working[lane] += 1;
      const controller = new AbortController();
      const settled = run(job, controller);
      running.set(job.id, { controller, settled });
      try {
        await settled;
      } finally {
        running.delete(job.id);
        working[lane] -= 1;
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
