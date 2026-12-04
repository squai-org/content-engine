import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Executor } from '../src/server/agents.ts';
import type { Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { withQueue } from '../src/server/queue.ts';
import { proposal, setup } from './support.ts';

function blocking(): { executor: Executor; started: Promise<void> } {
  let start: () => void = () => {};
  const started = new Promise<void>((done) => {
    start = done;
  });
  const executor: Executor = ({ signal }) =>
    new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('Ejecución cancelada.')));
      start();
    });
  return { executor, started };
}

test('cancelar una ejecución en curso espera a que termine y la pieza vuelve atrás', async () => {
  const { executor, started } = blocking();
  const { ctx } = setup(executor);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const [job] = ctx.store.listJobs();
  const work = ctx.queue.work();
  await started;
  const cancelled = await ctx.queue.cancel(job.id);
  assert.equal(cancelled?.status, 'cancelled');
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'idea');
  assert.equal(await work, true);
});

test('reemplazar el video durante una ejecución en curso la cancela y produce de nuevo', async () => {
  const { executor, started } = blocking();
  const { ctx } = setup(executor);
  const reel = lifecycle.create(ctx, { title: 'x', format: 'reel' });
  const [first] = ctx.store.listJobs();
  const work = ctx.queue.work();
  await started;
  const updated = await lifecycle.replaceFootage(ctx, reel.id, async () => `${reel.id}/material-original.mov`);
  assert.equal(ctx.store.getJob(first.id)?.status, 'cancelled');
  assert.equal(updated.status, 'produciendo');
  const queued = ctx.store.listJobs().filter((job) => job.status === 'queued');
  assert.equal(queued.length, 1);
  await work;
});

test('una ejecución cancelada no guarda contenido', async () => {
  let cancel: () => void = () => {};
  const { ctx, rendered } = setup(async () => structuredClone(proposal));
  ctx.renderer = async (jobs) => {
    rendered.push(...jobs);
    cancel();
  };
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const [job] = ctx.store.listJobs();
  cancel = () => void ctx.queue.cancel(job.id);
  await ctx.queue.work();
  const after = ctx.store.getItem(pieza.id) as Item;
  assert.equal(rendered.length, 2);
  assert.equal(after.status, 'idea');
  assert.equal(after.copy, '');
  assert.deepEqual(after.assets, []);
  assert.equal(after.iteration, 0);
});

test('un intento fallido se reintenta cuando el reloj llega a su turno', async () => {
  let calls = 0;
  const { ctx, clock } = setup(async () => {
    calls += 1;
    if (calls === 1) throw new Error('límite de uso');
    return structuredClone(proposal);
  });
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();
  assert.equal(ctx.store.listJobs()[0].status, 'queued');
  clock.advance(9 * 60000);
  assert.equal(await ctx.queue.work(), false);
  clock.advance(60000);
  assert.equal(await ctx.queue.work(), true);
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'revision');
});

test('corre una sola ejecución a la vez', async () => {
  const { executor, started } = blocking();
  const { ctx } = setup(executor);
  lifecycle.create(ctx, { title: 'a', format: 'carrusel' });
  lifecycle.create(ctx, { title: 'b', format: 'carrusel' });
  const work = ctx.queue.work();
  await started;
  assert.equal(await ctx.queue.work(), false);
  const running = ctx.store.listJobs().find((job) => job.status === 'running');
  await ctx.queue.cancel(running?.id as string);
  await work;
});

test('al arrancar, una ejecución interrumpida vuelve a la cola', () => {
  const { ctx } = setup(async () => proposal);
  lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  ctx.store.claimJob(ctx.now().toISOString());
  assert.equal(ctx.store.listJobs()[0].status, 'running');
  withQueue({ ...ctx });
  assert.equal(ctx.store.listJobs()[0].status, 'queued');
});
