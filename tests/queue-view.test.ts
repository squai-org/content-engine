import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Job } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, proposal, setup } from './support.ts';

test('la lista de ejecuciones trae las ejecuciones en espera o corriendo y todas las del planner, no las terminadas de una pieza', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };

  const planner = lifecycle.requestRun(ctx, 'plan', null);
  await ctx.queue.work();
  const finished = lifecycle.create(ctx, { title: 'Terminada', format: 'carrusel' });
  await ctx.queue.work();
  const waiting = lifecycle.create(ctx, { title: 'En espera', format: 'carrusel' });

  const finishedJob = ctx.store.listItemJobs(finished.id)[0];
  const waitingJob = ctx.store.listItemJobs(waiting.id)[0];
  assert.equal(finishedJob.status, 'done');
  assert.equal(waitingJob.status, 'queued');

  const queue = (await (await app.request('/api/queue', { headers })).json()) as Job[];
  assert.deepEqual(
    queue.map((job) => job.id),
    [waitingJob.id, planner.id],
  );
  assert.equal(queue[0].item_title, 'En espera');
});

test('un planner terminado sigue en la lista con su detalle completo', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const planner = lifecycle.requestRun(ctx, 'plan', null);
  ctx.store.finishJob(planner.id);

  const queue = (await (await app.request('/api/queue', { headers })).json()) as Job[];
  assert.deepEqual(
    queue.map((job) => job.id),
    [planner.id],
  );
  const detail = (await (await app.request(`/api/jobs/${planner.id}`, { headers })).json()) as { job: Job };
  assert.equal(detail.job.status, 'done');
});
