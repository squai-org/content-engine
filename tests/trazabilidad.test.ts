/** La traza de un trabajo: sus intentos, quién ayudó, cuánto se sabe que gastó y con qué se relaciona, sin contar lo que se dijo. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { claudeStream } from '../src/server/claude.ts';
import { type AgentTrace, LimitReachedError, type WorkTrace } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { createContext } from '../src/server/wiring.ts';
import { activate, login, reelProposal, setup, useTool } from './support.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
type Agent = (input: ExecutorInput) => unknown;

/** Una app con dos perfiles y un agente que responde lo que diga la prueba. */
async function scene(agent: Agent) {
  const state = { agent };
  const { ctx, clock } = setup(async (input: ExecutorInput) => state.agent(input));
  activate(ctx);
  ctx.store.updateHook('aprobar-preproduccion', { enabled: false });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana', 'squai');
  const app = createApp(ctx);
  const cookie = await login(app);
  const get = async (path: string, profile = 'squai') => {
    const response = await app.request(`/api/profiles/${profile}/${path}`, { headers: { cookie } });
    return { status: response.status, body: await response.json() };
  };
  const post = async (path: string, body: object = {}) => {
    const response = await app.request(`/api/profiles/squai/${path}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return response.json();
  };
  const trace = async (work: string) => {
    const { status, body } = await get(`work/${work}/trace`);
    assert.equal(status, 200, JSON.stringify(body));
    return body as WorkTrace;
  };
  const piece = (title = 'Año nuevo') => lifecycle.create(ctx, { title, format: 'motion', profile_id: 'squai' }).id;
  return { ctx, clock, get, post, trace, piece, state };
}

const told: AgentTrace = { model: 'claude-sonnet-5-6', version: '2.1.358', retries: 0, cache_minutes: 5, calls: [{ at_ms: 1, input: 10, cache_read: 90, cache_write: 5 }] };
/** Lo que informa Claude Code: el total de la sesión, del que ya se descontó lo que costaba al retomarla. */
function spend(input: ExecutorInput, sessionTotal: number, trace: AgentTrace = told) {
  input.onSession?.('sesion-1');
  input.onTrace?.(trace);
  input.onUsage?.({
    cost_usd: sessionTotal - (input.session?.spentUsd ?? 0), input_tokens: 10, output_tokens: 20, cache_read_tokens: 90, cache_write_tokens: 5, turns: 1, duration_ms: 1200, session_id: 'sesion-1',
  });
}
const cents = (value: number | null) => value === null ? null : Number(value.toFixed(2));

test('dos intentos que siguen en la misma sesión suman lo que costó la sesión, no sus acumulados', async () => {
  let turn = 0;
  const { ctx, clock, trace, piece } = await scene((input) => {
    turn += 1;
    clock.advance(2 * MINUTE);
    spend(input, turn === 1 ? 0.3 : 0.45);
    if (turn === 1) throw new Error('se cortó');
    return structuredClone(reelProposal);
  });
  const id = piece();
  clock.advance(MINUTE);
  await ctx.queue.work();
  clock.advance(13 * MINUTE);
  await ctx.queue.work();

  const { executions: [execution], total, id: work, profile_id } = await trace(`pieza-${id}`);
  assert.deepEqual([work, profile_id, execution.job_id, execution.kind, execution.status], [`pieza-${id}`, 'squai', ctx.store.latestJob(id)?.id, 'produce', 'hecho']);
  assert.deepEqual(execution.attempts.map(({ attempt, close, waited_ms, worked_ms }) => [attempt, close, waited_ms, worked_ms]), [
    [1, 'error', MINUTE, 2 * MINUTE], [2, 'hecho', 3 * MINUTE, 2 * MINUTE],
  ]);
  const answers = execution.attempts.flatMap((attempt) => attempt.answers);
  assert.deepEqual(answers.map(({ cost_usd, session, ok }) => [cents(cost_usd), session, ok]), [[0.3, 'nueva', false], [0.15, 'retomada', true]]);
  assert.deepEqual([answers[0].model, answers[0].tokens], ['claude-sonnet-5-6', { input: 15, cached: 90, output: 20 }]);
  assert.notEqual(answers[0].id, answers[1].id);
  assert.deepEqual([cents(total.cost_usd), total.complete], [0.45, true]);
});

const line = (value: object) => `${JSON.stringify(value)}\n`;
const help = (id: string, subagent_type: string) => ({ type: 'tool_use', id, name: 'Agent', input: { subagent_type, prompt: 'SENUELO-ENCARGO-DEL-AYUDANTE' } });
const called = (id: string, input_tokens: number, parent?: string, content: object[] = []) =>
  line({ type: 'assistant', message: { id, content, usage: { input_tokens } }, ...(parent && { parent_tool_use_id: parent }) });

test('dos ayudantes intercalados se cuentan aparte sin sumar su gasto, y de lo que cortó un reinicio se dice que falta', async () => {
  const stream = claudeStream();
  stream.push(line({ type: 'system', subtype: 'init', model: 'claude-sonnet-5-6', claude_code_version: '2.1.358' }));
  stream.push(called('m1', 100, undefined, [help('a', 'critico'), help('b', 'critico')]));
  stream.push(called('m2', 10, 'a') + called('m3', 20, 'b') + called('m4', 30, 'a'));

  let begun = () => {};
  const { ctx, clock, trace, piece, state } = await scene(() => new Promise(() => begun()));
  const id = piece();
  const started = new Promise<void>((done) => { begun = done; });
  void ctx.queue.work();
  await started;
  assert.deepEqual((await trace(`pieza-${id}`)).executions[0].attempts.map(({ close, missing, worked_ms }) => [close, missing, worked_ms]), [[null, 0, null]], 'mientras corre no falta nada todavía');

  clock.advance(5 * MINUTE);
  const back = createContext(ctx);
  state.agent = (input) => { spend(input, 0.45, stream.trace()); return structuredClone(reelProposal); };
  clock.advance(MINUTE);
  await back.queue.work();

  const { executions: [{ attempts, cost_usd }], total } = await trace(`pieza-${id}`);
  assert.deepEqual(attempts.map(({ attempt, close, missing, waited_ms, worked_ms, answers }) => [attempt, close, missing, waited_ms, worked_ms, answers.length]), [
    [1, 'reinicio', 1, 0, null, 0], [2, 'hecho', 0, MINUTE, 0, 1],
  ]);
  const [answer] = attempts[1].answers;
  assert.deepEqual(answer.helpers, [{ id: 'a', agent: 'critico', title: 'Crítico', calls: 2, read: 40 }, { id: 'b', agent: 'critico', title: 'Crítico', calls: 1, read: 20 }]);
  assert.deepEqual([answer.cost_usd, cost_usd, total], [0.45, 0.45, { cost_usd: 0.45, complete: false }]);
});

test('un intento que cae sin informar su uso no cuenta como cero', async () => {
  const { ctx, trace, piece } = await scene((input) => { input.onTrace?.({ ...told, calls: [] }); throw new LimitReachedError('se acabó el tiempo'); });
  const id = piece();
  await ctx.queue.work();
  const { executions: [{ attempts: [{ close, answers: [answer] }], cost_usd }], total } = await trace(`pieza-${id}`);
  assert.deepEqual([close, answer.cost_usd, answer.tokens, cost_usd, total], ['tope', null, { input: null, cached: null, output: null }, null, { cost_usd: null, complete: false }]);
});

/** Un hilo donde el coordinador encarga una idea, y un planner que responde lo que diga la prueba. */
async function assigned(planner: Agent) {
  const made = await scene(async (input) => {
    if (input.agent !== 'coordinador') return planner(input);
    await useTool(input, 'encargar_idea', { encargo: 'Una idea sobre inventario', referencias: [] });
    return { respuesta: 'En marcha.', piezas: [] };
  });
  const thread = await made.post('conversations', { text: 'Dame una idea', key: crypto.randomUUID(), refs: [] });
  await made.ctx.queue.work('chat');
  const [assignment] = made.ctx.store.coordination.assignments(thread.id);
  return { ...made, thread, work: `encargo-${assignment.id}` };
}
const idea = { title: 'Contar mejor', message: 'Una frase.', pillar: '', format: 'post', service: '', funnel: '', cta: '', hook: '', situation: '', scheduled_at: '', channels: [] };

test('un encargo sin pieza dice dónde se pidió, no inventa una entrega y solo lo ve su perfil', async () => {
  const { ctx, trace, get, thread, work } = await assigned((input) => { spend(input, 0.1); return { aclaracion: '¿Para qué red?', idea, motivo: '', referencias: [] }; });
  await ctx.queue.work('encargo');
  const { origin, result, related, executions, total } = await trace(work);
  assert.deepEqual(origin, { conversation_id: thread.id, message_id: thread.messages[0].id });
  assert.deepEqual([result, related, executions.length, executions[0].kind, total], [null, null, 1, 'encargo', { cost_usd: 0.1, complete: true }]);
  assert.equal((await get(`work/${work}/trace`, 'ana')).status, 404);
  assert.equal((await get('work/encargo-inventado/trace')).status, 404);
});

test('un encargo cortado por un reinicio, fallido y reintentado conserva todo lo que corrió, aunque cada reintento sea otra ejecución', async () => {
  const { ctx, trace, get, post, work, state } = await assigned(() => {});
  const helped: AgentTrace = {
    ...told, helpers: [{ id: 'a', agent: 'critico' }, { id: 'b', agent: 'foto' }],
    calls: [{ at_ms: 1, input: 100, cache_read: 0, cache_write: 0 }, ...[['a', 10], ['b', 20], ['a', 30]].map(([helper, input], at) => ({ at_ms: at + 2, input: Number(input), cache_read: 0, cache_write: 0, helper: String(helper) }))],
  };
  let begun = () => {};
  const started = new Promise<void>((done) => { begun = done; });
  state.agent = () => new Promise(() => begun());
  void ctx.queue.work('encargo');
  await started;
  const back = createContext(ctx);
  state.agent = (input) => { spend(input, 0.3, helped); throw new Error('se cortó'); };
  await back.queue.work('encargo');
  await post(`work/${work}/retry`);
  state.agent = (input) => { spend(input, 0.15); return { aclaracion: '¿Para qué red?', idea, motivo: '', referencias: [] }; };
  await back.queue.work('encargo');

  const { executions, total, result, related } = await trace(work);
  assert.deepEqual(executions.map(({ status, attempts }) => [status, attempts.map(({ attempt, close, missing }) => [attempt, close, missing])]), [
    ['fallido', [[1, 'reinicio', 1], [2, 'error', 0]]], ['hecho', [[1, 'hecho', 0]]],
  ]);
  assert.equal(new Set(executions.map(({ job_id }) => job_id)).size, 2);
  assert.deepEqual(executions[0].attempts[1].answers[0].helpers.map(({ title, calls, read }) => [title, calls, read]), [['Crítico', 2, 40], ['Búsqueda de foto', 1, 20]]);
  assert.deepEqual([cents(total.cost_usd), total.complete, result, related], [0.45, false, null, null]);
  assert.equal((await get(`work/${work}/trace`, 'ana')).status, 404);
});

test('un encargo que creó una pieza la enlaza, y la pieza solo se ve desde su perfil', async () => {
  const { ctx, trace, get, work } = await assigned((input) => { spend(input, 0.1); return { aclaracion: '', idea, motivo: 'Sirve.', referencias: [] }; });
  await ctx.queue.work('encargo');
  const { result, related } = await trace(work);
  assert.deepEqual([result?.title, result?.copy, related?.item_id, related?.versions], ['Contar mejor', null, result?.item_id, []]);
  assert.equal((await get(`work/pieza-${result?.item_id}/trace`, 'ana')).status, 404);
});

test('la traza y lo que se guarda para ella no llevan pedidos, cuerpos, errores, enlaces firmados ni claves', async () => {
  const decoys = ['SENUELO-CUERPO', 'SENUELO-RESULTADO', 'SENUELO-ERROR', 'sk-senuelo', 'X-Amz-Signature', 'SENUELO-PENSADO', 'SENUELO-NOMBRE'];
  const { ctx, trace, piece } = await scene((input) => {
    input.onEvent?.({ kind: 'text', name: '', body: 'SENUELO-PENSADO' });
    input.onEvent?.({ kind: 'tool', name: 'Read', body: '{"file_path":"SENUELO-CUERPO"}', call: 'x' });
    input.onEvent?.({ kind: 'tool_result', name: '', body: 'SENUELO-RESULTADO', call: 'x' });
    spend(input, 0.2, { ...told, helpers: [{ id: 'a', agent: 'SENUELO-NOMBRE https://x.test/?X-Amz-Signature=1' }] });
    throw new LimitReachedError('SENUELO-ERROR sk-senuelo https://x.test/v.mp4?X-Amz-Signature=1');
  });
  const id = piece();
  await ctx.queue.work();
  const seen = await trace(`pieza-${id}`);
  assert.equal(seen.executions[0].attempts[0].answers[0].helpers[0].agent, 'subagente');
  const job = seen.executions[0].job_id;
  const all = JSON.stringify([seen, ctx.store.agentRuns.of(job), ctx.store.attempts.ofWork(`pieza-${id}`)]);
  assert.deepEqual(decoys.filter((decoy) => all.includes(decoy)), []);
});

test('si el seguimiento falla, el trabajo termina igual y la traza muestra el hueco', async () => {
  const { ctx, trace, piece } = await scene((input) => { spend(input, 0.2); return structuredClone(reelProposal); });
  const { attempts, agentRuns } = ctx.store;
  const [open, add] = [attempts.open, agentRuns.add];
  const full = () => { throw new Error('disco lleno'); };
  const [first, second] = [piece('Uno'), piece('Dos')];
  attempts.open = full;
  await ctx.queue.work();
  attempts.open = open;
  agentRuns.add = full;
  await ctx.queue.work();
  agentRuns.add = add;
  for (const id of [first, second]) assert.equal(ctx.store.getItem(id)?.status, 'preproduccion');
  const seen = await Promise.all([first, second].map((id) => trace(`pieza-${id}`)));
  assert.deepEqual(seen.map(({ executions: [{ attempts: [{ record, missing, answers }] }], total }) => [record, missing, answers.length, total]), [
    ['sin-registro', 0, 1, { cost_usd: 0.2, complete: false }], ['completo', 1, 0, { cost_usd: 0.2, complete: false }],
  ]);
});

test('si las ejecuciones rotan antes queda su seguimiento, y pasados 30 días se dice que caducó', async () => {
  const { ctx, clock, trace, piece, get } = await scene((input) => { spend(input, 0.2); return structuredClone(reelProposal); });
  const id = piece();
  const idle = ctx.store.createItem({ title: 'Sin empezar', format: 'post', profile_id: 'squai' }).id;
  await ctx.queue.work();
  ctx.store.pruneJobs(0);
  const kept = await trace(`pieza-${id}`);
  assert.deepEqual([kept.expired, kept.executions.map(({ status, cost_usd, attempts }) => [status, cost_usd, attempts.length]), kept.total], [false, [[null, 0.2, 1]], { cost_usd: 0.2, complete: true }]);
  assert.equal((await get(`work/pieza-${id}/trace`, 'ana')).status, 404);

  clock.advance(31 * DAY);
  ctx.store.pruneLogs();
  const gone = await trace(`pieza-${id}`);
  assert.deepEqual([gone.expired, gone.executions, gone.total], [true, [], { cost_usd: null, complete: false }]);
  const never = await trace(`pieza-${idle}`);
  assert.deepEqual([never.expired, never.executions], [false, []]);
});

test('si caduca el seguimiento y la ejecución sigue, sus intentos se muestran como caducados', async () => {
  const { ctx, clock, trace, piece } = await scene((input) => { spend(input, 0.2); return structuredClone(reelProposal); });
  const id = piece();
  await ctx.queue.work();
  clock.advance(31 * DAY);
  ctx.store.pruneLogs();
  const { executions: [{ attempts, cost_usd }], total } = await trace(`pieza-${id}`);
  assert.deepEqual([attempts.map(({ record, close }) => [record, close]), cost_usd, total.complete], [[['caducado', null]], 0.2, false]);
});
