import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from '../src/server/db.ts';
import type { Job } from '../src/server/domain.ts';
import { createQueue, type QueueDeps } from '../src/server/queue.ts';

/** Cola sobre un store en memoria con reloj manual. Anota a quién avisó y cuántas veces corrió. */
function harness(run: QueueDeps['run']) {
  let current = new Date('2026-01-05T09:00:00Z');
  const now = () => new Date(current);
  const store = createStore(':memory:', now);
  const outcomes: string[] = [];
  let runs = 0;
  const create = () =>
    createQueue({
      store,
      now,
      opened: () => {},
      closed: () => {},
      run: (job, signal) => {
        runs += 1;
        return run(job, signal);
      },
      finished: (job) => outcomes.push(`finished ${job.id}`),
      retried: () => {},
      failed: (job, error) => outcomes.push(`failed ${job.id} ${error}`),
      cancelled: (job) => outcomes.push(`cancelled ${job.id}`),
    });
  return {
    store,
    outcomes,
    runs: () => runs,
    queue: create(),
    create,
    advance: (minutes: number) => {
      current = new Date(current.getTime() + minutes * 60000);
    },
    enqueue: () => store.enqueue('plan', 'planner', null) as Job,
  };
}

/** Corre hasta que lo aborten. `started` resuelve cuando ya está corriendo. */
function hanging() {
  let start: () => void = () => {};
  const started = new Promise<void>((done) => {
    start = done;
  });
  const run: QueueDeps['run'] = (_job, signal) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('abortada')));
      start();
    });
  return { run, started };
}

test('sin ejecuciones listas, work no corre nada', async () => {
  const h = harness(async () => {});
  assert.equal(await h.queue.work(), false);
  assert.equal(h.runs(), 0);
});

test('las piezas listas adelantan al montaje sin cambiar su orden ni bloquear el chat', async () => {
  const order: string[] = [];
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const h = harness(async job => {
    order.push(job.action);
    if (job.action === 'montaje') await wait;
  });
  h.store.enqueue('montaje', 'productor', null);
  h.advance(1);
  h.store.enqueue('revise', 'revisor', null);
  h.advance(1);
  h.store.enqueue('produce', 'productor', null);
  const first = h.queue.work();
  assert.deepEqual(order, ['revise']);
  await first;
  await h.queue.work();
  const montage = h.queue.work();
  h.store.enqueue('chat', 'coordinador', null);
  assert.equal(await h.queue.work('chat'), true);
  assert.equal(await h.queue.work(), false);
  release();
  await montage;
  assert.deepEqual(order, ['revise', 'produce', 'montaje', 'chat']);
});

test('una ejecución que resuelve termina y avisa finished', async () => {
  const h = harness(async () => {});
  const job = h.enqueue();
  assert.equal(await h.queue.work(), true);
  assert.equal(h.store.getJob(job.id)?.status, 'done');
  assert.deepEqual(h.outcomes, [`finished ${job.id}`]);
  assert.equal(await h.queue.work(), false);
});

test('una ejecución que falla se reintenta espaciada y al tercer intento avisa failed', async () => {
  const h = harness(async () => {
    throw new Error('límite de uso');
  });
  const job = h.enqueue();
  assert.equal(await h.queue.work(), true);
  assert.equal(h.store.getJob(job.id)?.status, 'queued');
  assert.deepEqual(h.outcomes, []);

  h.advance(9);
  assert.equal(await h.queue.work(), false);
  h.advance(1);
  assert.equal(await h.queue.work(), true);
  assert.equal(h.store.getJob(job.id)?.status, 'queued');

  h.advance(19);
  assert.equal(await h.queue.work(), false);
  h.advance(1);
  assert.equal(await h.queue.work(), true);
  assert.equal(h.store.getJob(job.id)?.status, 'failed');
  assert.equal(h.store.getJob(job.id)?.error, 'límite de uso');
  assert.deepEqual(h.outcomes, [`failed ${job.id} límite de uso`]);
  assert.equal(h.runs(), 3);
});

test('cancelar una ejecución en curso la aborta, espera a que suelte y avisa cancelled', async () => {
  const { run, started } = hanging();
  const h = harness(run);
  const job = h.enqueue();
  const work = h.queue.work();
  await started;
  const cancelled = await h.queue.cancel(job.id);
  assert.equal(cancelled?.status, 'cancelled');
  assert.deepEqual(h.outcomes, [`cancelled ${job.id}`]);
  assert.equal(await work, true);
});

test('una ejecución que resuelve después de cancelada cuenta como cancelada', async () => {
  let cancel: () => Promise<unknown> = async () => {};
  const h = harness(async () => {
    await Promise.resolve();
    void cancel();
  });
  const job = h.enqueue();
  cancel = () => h.queue.cancel(job.id);
  await h.queue.work();
  assert.equal(h.store.getJob(job.id)?.status, 'cancelled');
  assert.deepEqual(h.outcomes, [`cancelled ${job.id}`]);
});

test('cancelar una ejecución en cola la saca sin correrla', async () => {
  const h = harness(async () => {});
  const job = h.enqueue();
  assert.equal((await h.queue.cancel(job.id))?.status, 'cancelled');
  assert.deepEqual(h.outcomes, [`cancelled ${job.id}`]);
  assert.equal(await h.queue.work(), false);
  assert.equal(h.runs(), 0);
});

test('cancelar una ejecución ya terminada no cambia nada', async () => {
  const h = harness(async () => {});
  const job = h.enqueue();
  await h.queue.work();
  assert.equal((await h.queue.cancel(job.id))?.status, 'done');
  assert.equal(await h.queue.cancel('no-existe'), null);
  assert.deepEqual(h.outcomes, [`finished ${job.id}`]);
});

test('corre una sola ejecución a la vez', async () => {
  const { run, started } = hanging();
  const h = harness(run);
  const first = h.enqueue();
  const second = h.enqueue();
  const work = h.queue.work();
  await started;
  assert.equal(await h.queue.work(), false);
  assert.equal(h.runs(), 1);
  assert.equal(h.store.getJob(second.id)?.status, 'queued');
  await h.queue.cancel(first.id);
  await work;
  // Liberada la cola, la segunda corre (y también queda colgada hasta cancelarla).
  const next = h.queue.work();
  assert.equal(h.runs(), 2);
  assert.equal(h.store.getJob(second.id)?.status, 'running');
  await h.queue.cancel(second.id);
  assert.equal(await next, true);
});

test('al arrancar, una ejecución interrumpida vuelve a la cola', () => {
  const h = harness(async () => {});
  const job = h.enqueue();
  h.store.claimJob(new Date('2026-01-05T09:00:00Z').toISOString());
  assert.equal(h.store.getJob(job.id)?.status, 'running');
  h.create();
  assert.equal(h.store.getJob(job.id)?.status, 'queued');
});
