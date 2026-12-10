import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { LimitReachedError, type Usage, weekStart } from '../src/server/domain.ts';
import { activate, login, proposal, setup } from './support.ts';

const usage = (cost_usd: number, extra: Partial<Usage> = {}): Usage => ({
  cost_usd,
  input_tokens: 100,
  output_tokens: 50,
  cache_read_tokens: 1000,
  cache_write_tokens: 200,
  turns: 2,
  duration_ms: 3000,
  session_id: 's1',
  ...extra,
});

async function json<T>(app: ReturnType<typeof createApp>, cookie: string, path: string, init: RequestInit = {}) {
  const response = await app.request(path, { ...init, headers: { cookie } });
  return (await response.json()) as T;
}

test('la ejecución guarda el costo y el uso que reporta el executor', async () => {
  const { ctx } = setup(async (input: ExecutorInput) => {
    input.onUsage?.(usage(0.12));
    return structuredClone(proposal);
  });
  const app = createApp(ctx);
  const cookie = await login(app);
  activate(ctx);
  const created = await app.request('/api/items', {
    method: 'POST',
    headers: { cookie },
    body: JSON.stringify({ profile_id: 'squai', title: 'Mito', format: 'carrusel' }),
  });
  const { id } = (await created.json()) as { id: string };
  await ctx.queue.work();

  const [job] = ctx.store.listJobs();
  assert.equal(job.cost_usd, 0.12);
  assert.equal(job.input_tokens, 100);
  assert.equal(job.output_tokens, 50);
  assert.equal(job.cache_read_tokens, 1000);
  assert.equal(job.cache_write_tokens, 200);
  assert.equal(job.turns, 2);
  assert.equal(job.duration_ms, 3000);
  assert.equal(job.session_id, 's1');

  const item = await json<{ cost: Usage }>(app, cookie, `/api/items/${id}`);
  assert.equal(item.cost.cost_usd, 0.12);
});

test('los intentos de una ejecución suman costo y tokens, también los reintentos de la cola', async () => {
  let calls = 0;
  const { ctx, clock } = setup(async (input: ExecutorInput) => {
    calls += 1;
    input.onUsage?.(usage(0.1, { session_id: `s${calls}` }));
    if (calls === 1) throw new Error('límite de uso');
    return structuredClone(proposal);
  });
  const app = createApp(ctx);
  const cookie = await login(app);
  activate(ctx);
  await app.request('/api/items', {
    method: 'POST',
    headers: { cookie },
    body: JSON.stringify({ profile_id: 'squai', title: 'Mito', format: 'carrusel' }),
  });
  await ctx.queue.work();
  clock.advance(10 * 60000);
  await ctx.queue.work();

  const [job] = ctx.store.listJobs();
  assert.equal(job.status, 'done');
  assert.equal(job.attempts, 2);
  assert.equal(job.cost_usd.toFixed(2), '0.20');
  assert.equal(job.input_tokens, 200);
  assert.equal(job.cache_write_tokens, 400);
  assert.equal(job.turns, 4);
  assert.equal(job.duration_ms, 6000);
  assert.equal(job.session_id, 's2');
});

test('una ejecución fallida conserva su costo', async () => {
  const { ctx, clock } = setup(async (input: ExecutorInput) => {
    input.onUsage?.(usage(0.04));
    throw new Error('Claude AI usage limit reached');
  });
  const app = createApp(ctx);
  const cookie = await login(app);
  activate(ctx);
  await app.request('/api/items', {
    method: 'POST',
    headers: { cookie },
    body: JSON.stringify({ profile_id: 'squai', title: 'Mito', format: 'carrusel' }),
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await ctx.queue.work();
    clock.advance(30 * 60000);
  }
  const [job] = ctx.store.listJobs();
  assert.equal(job.status, 'failed');
  assert.equal(job.cost_usd.toFixed(2), '0.12');
});

test('un tope alcanzado falla la ejecución de una vez, con su mensaje y su costo', async () => {
  let calls = 0;
  const { ctx } = setup(async (input: ExecutorInput) => {
    calls += 1;
    input.onUsage?.(usage(3.04));
    throw new LimitReachedError('El agente superó el presupuesto máximo de la ejecución sin terminar (gastó $3.0400).');
  });
  const app = createApp(ctx);
  const cookie = await login(app);
  activate(ctx);
  await app.request('/api/items', {
    method: 'POST',
    headers: { cookie },
    body: JSON.stringify({ profile_id: 'squai', title: 'Mito', format: 'carrusel' }),
  });
  await ctx.queue.work();
  const [job] = ctx.store.listJobs();
  assert.equal(calls, 1);
  assert.equal(job.status, 'failed');
  assert.equal(job.error, 'El agente superó el presupuesto máximo de la ejecución sin terminar (gastó $3.0400).');
  assert.equal(job.cost_usd, 3.04);
});

test('el acumulado de la pieza suma sus ejecuciones y el de la semana las de esta semana', async () => {
  const { ctx, clock } = setup(async (input: ExecutorInput) => {
    input.onUsage?.(usage(0.5));
    return structuredClone(proposal);
  });
  const app = createApp(ctx);
  const cookie = await login(app);
  clock.set('2026-11-04T15:00:00Z'); // miércoles
  activate(ctx);
  const created = await app.request('/api/items', {
    method: 'POST',
    headers: { cookie },
    body: JSON.stringify({ profile_id: 'squai', title: 'Mito', format: 'carrusel' }),
  });
  const { id } = (await created.json()) as { id: string };
  await ctx.queue.work();
  clock.set('2026-11-11T15:00:00Z'); // miércoles siguiente
  await app.request(`/api/items/${id}/run`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ action: 'produce' }) });
  await ctx.queue.work();

  const item = await json<{ cost: Usage }>(app, cookie, `/api/items/${id}`);
  assert.equal(item.cost.cost_usd, 1);
  assert.equal(item.cost.input_tokens, 200);
  const costs = await json<{ week: Usage }>(app, cookie, '/api/costs');
  assert.equal(costs.week.cost_usd, 0.5);
});

test('la semana empieza el lunes a medianoche de la zona horaria', () => {
  // Bogotá es UTC-5: el domingo 15 21:30 local ya es lunes 16 en UTC.
  assert.equal(weekStart(new Date('2026-11-16T02:30:00Z'), 'America/Bogota').toISOString(), '2026-11-09T05:00:00.000Z');
  assert.equal(weekStart(new Date('2026-11-16T05:00:00Z'), 'America/Bogota').toISOString(), '2026-11-16T05:00:00.000Z');
});
