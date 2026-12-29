import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ask, type Run } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { claudeStream } from '../src/server/claude.ts';
import type { AgentSummary, AgentTrace, Job, Usage } from '../src/server/domain.ts';
import { login, setup } from './support.ts';

const line = (value: object) => `${JSON.stringify(value)}\n`;
const answer = (id: string, usage: object, extra: object = {}) => line({ type: 'assistant', message: { id, content: [{ type: 'text', text: 'x' }], usage }, ...extra });

test('del stream salen las llamadas al modelo sin repetir, las de quien ayuda aparte, los reintentos y la versión', () => {
  let time = 0;
  const stream = claudeStream(undefined, () => (time += 100));
  stream.push(line({ type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', claude_code_version: '2.1.358' }));
  const usage = { input_tokens: 10, cache_read_input_tokens: 900, cache_creation_input_tokens: 90, cache_creation: { ephemeral_1h_input_tokens: 90 } };
  stream.push(answer('m1', usage) + answer('m1', usage));
  stream.push(answer('m2', { input_tokens: 5 }, { parent_tool_use_id: 't1' }));
  const [retry] = stream.push(line({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 1500, error_status: 529, error: 'overloaded' }));
  assert.deepEqual(retry, { kind: 'step', name: 'Reintento de Claude', body: 'La API no respondió (overloaded 529). Intento 1 de 10, en 2 s.' });
  assert.deepEqual(stream.trace(), {
    model: 'claude-sonnet-5-5', version: '2.1.358', retries: 1, cache_minutes: 60,
    calls: [{ at_ms: 100, input: 10, cache_read: 900, cache_write: 90 }, { at_ms: 200, input: 5, cache_read: 0, cache_write: 0, helper: true }],
  } satisfies AgentTrace);
});

const usage: Usage = { cost_usd: 0.2, input_tokens: 10, output_tokens: 5, cache_read_tokens: 90, cache_write_tokens: 0, turns: 1, duration_ms: 1200, session_id: 's' };
const trace: AgentTrace = { model: 'claude-sonnet-5-5', version: '2.1.358', retries: 1, cache_minutes: 5, calls: [{ at_ms: 3, input: 10, cache_read: 90, cache_write: 0 }] };

test('cada respuesta queda con su modelo, su sesión y su consumo, también si falla, y se resume por agente', async () => {
  let fail = false;
  const { ctx, clock } = setup(async (input) => {
    input.onTrace?.(trace);
    input.onUsage?.(usage);
    if (fail) throw new Error('se cortó');
    return {};
  });
  const job = ctx.store.enqueue('report', 'evaluador', null) as Job;
  const run: Run = { ctx, job, profile: 'squai' };
  await ask(run, 'p', {});
  fail = true;
  await assert.rejects(ask(run, 'p', {}, { session: { resume: null }, rebuilt: 'Cambió algo.' }), /se cortó/);

  const [first, second] = ctx.store.agentRuns.of(job.id);
  assert.deepEqual([first.agent, first.model, first.version, first.session, first.ok, first.calls], ['evaluador', trace.model, trace.version, 'sin-sesion', true, trace.calls]);
  assert.deepEqual([second.session, second.reason, second.ok, second.cost_usd], ['rehecha', 'Cambió algo.', false, 0.2]);
  assert.ok(ctx.store.listJobEvents(job.id).some(({ name, body }) => name === 'Sesión rehecha' && body === 'Cambió algo.'));

  const app = createApp(ctx);
  const cookie = await login(app);
  const get = async (path: string) => (await app.request(path, { headers: { cookie } })).json();
  assert.deepEqual(((await get('/api/server/agents')) as { agents: AgentSummary[] }).agents, [
    { agent: 'evaluador', runs: 2, failed: 1, retries: 2, cost_usd: 0.4, median_ms: 1200, cached: 0.9, rebuilt: 1 },
  ]);
  assert.equal(((await get(`/api/jobs/${job.id}`)) as { runs: unknown[] }).runs.length, 2);

  clock.advance(31 * 86_400_000);
  ctx.store.pruneLogs();
  assert.equal(ctx.store.agentRuns.of(job.id).length, 0, 'se conservan 30 días, como los registros');
});

test('si el seguimiento falla, la respuesta sale igual', async () => {
  const { ctx } = setup(async (input) => { input.onTrace?.(trace); return { listo: true }; });
  ctx.store.agentRuns.add = () => { throw new Error('disco lleno'); };
  const job = ctx.store.enqueue('report', 'evaluador', null) as Job;
  assert.deepEqual(await ask({ ctx, job, profile: 'squai' }, 'p', {}), { listo: true });
});
