// Los topes de cada agente (turnos, tiempo y presupuesto) están en su archivo, y al llegar a uno se puede continuar.
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as assignments from '../src/server/assignments.ts';
import * as chat from '../src/server/chat.ts';
import { claudeArgs, claudeExecutor } from '../src/server/claude.ts';
import { LimitReachedError, PlainAnswerError, SessionLostError, type Usage } from '../src/server/domain.ts';
import { agentSettings } from '../src/server/workspace.ts';
import { Budget, budgeted } from '../src/evaluation/runs.ts';
import { setup } from './support.ts';

const SCHEMA = { type: 'object' };
const posixOnly = { skip: process.platform === 'win32' && 'el claude falso es un script con shebang' };
const agent = (...lines: string[]) => `---\nname: productor\ndescription: x\n${lines.join('\n')}\n---\n\nCompones.\n`;

/** Un `claude` falso que escribe esas líneas y, con `hang`, no termina. */
function fakeClaude(lines: object[], hang = false): string {
  const bin = join(mkdtempSync(join(tmpdir(), 'ce-topes-')), 'claude');
  writeFileSync(bin, `#!/usr/bin/env node\n${lines.map((line) => `console.log(${JSON.stringify(JSON.stringify(line))});`).join('\n')}\n${hang ? 'setTimeout(() => {}, 60000);' : ''}\n`);
  chmodSync(bin, 0o755);
  return bin;
}
const cwd = mkdtempSync(join(tmpdir(), 'ce-topes-ws-'));
const ask = (extra: Partial<ExecutorInput> = {}): ExecutorInput => ({ agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read'], cwd, profile: 'squai', ...extra });

test('el archivo del agente fija sus minutos y su presupuesto, y dice qué valor no sirve', () => {
  assert.deepEqual(agentSettings(agent('maxTurns: 40', 'maxMinutes: 45', 'maxBudgetUsd: 4.5')).settings, { tools: [], maxTurns: 40, maxMinutes: 45, maxBudgetUsd: 4.5 });
  for (const [line, message] of [['maxMinutes: mucho', /maxMinutes/], ['maxMinutes: 0', /maxMinutes/], ['maxBudgetUsd: -1', /maxBudgetUsd/]] as const) {
    const { settings, problems } = agentSettings(agent(line));
    assert.match(problems.join(' '), message);
    assert.deepEqual(settings, { tools: [] });
  }
});

test('el presupuesto del agente manda sobre el del servidor, que queda para el que no declara uno', () => {
  const budget = (args: string[]) => args[args.indexOf('--max-budget-usd') + 1];
  assert.equal(budget(claudeArgs(ask({ maxBudgetUsd: 5 }), 3)), '5');
  assert.equal(budget(claudeArgs(ask(), 3)), '3');
});

test('al llegar a su tiempo el agente se detiene como en cualquier tope, y su sesión ya se conoce para continuar', posixOnly, async () => {
  const sessions: string[] = [];
  const bin = fakeClaude([{ type: 'system', subtype: 'init', session_id: 'abc-1' }], true);
  await assert.rejects(
    claudeExecutor(bin, 3)(ask({ maxMinutes: 0.01, session: { resume: null }, onSession: (id) => sessions.push(id) })),
    (error) => error instanceof LimitReachedError && /tope de tiempo/.test(error.message),
  );
  assert.deepEqual(sessions, ['abc-1']);
});

test('al retomar una sesión solo cuenta lo que costó este turno', posixOnly, async () => {
  const used: Usage[] = [];
  const bin = fakeClaude([{ type: 'result', subtype: 'success', structured_output: {}, total_cost_usd: 1.25, session_id: 'abc-1' }]);
  await claudeExecutor(bin, 3)(ask({ session: { resume: 'abc-1', spentUsd: 1 }, onUsage: (usage) => used.push(usage) }));
  assert.deepEqual(used.map(({ cost_usd }) => cost_usd), [0.25]);
});

test('una sesión que ya no está, o que no cabe, se distingue de cualquier otro fallo', posixOnly, async () => {
  const lost = { type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['No conversation found with session ID: abc-1'] };
  const long = { type: 'result', subtype: 'success', is_error: true, result: 'Prompt is too long' };
  for (const line of [lost, long]) await assert.rejects(claudeExecutor(fakeClaude([line]), 3)(ask({ session: { resume: 'abc-1' } })), SessionLostError);
  // Sin sesión que retomar, el mismo mensaje es un fallo como los demás.
  await assert.rejects(claudeExecutor(fakeClaude([long]), 3)(ask()), (error) => !(error instanceof SessionLostError));
});

test('si termina bien pero sin el JSON pedido, el fallo lleva lo que dijo', posixOnly, async () => {
  const bin = fakeClaude([{ type: 'result', subtype: 'success', result: 'No programé nada.', session_id: 'abc-1' }]);
  await assert.rejects(claudeExecutor(bin, 3)(ask()), (error) => error instanceof PlainAnswerError && error.text === 'No programé nada.');
});

/** Un agente que no responde hasta que lo detienen. */
const hanging = (input: ExecutorInput) => new Promise((_, reject) => input.signal?.addEventListener('abort', () => reject(new Error('Ejecución cancelada.'))));

test('el chat y los encargos duran lo que dice el archivo de su agente', { timeout: 20_000 }, async (t) => {
  // Las esperas del servidor no sostienen el proceso: aquí nada más lo hace.
  const alive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(alive));
  const { ctx } = setup(hanging);
  for (const name of ['coordinador', 'planner']) ctx.workspace.files(null).write('agents', `${name}.md`, agent('maxMinutes: 0.001'), 'archivos');
  const { id } = chat.start(ctx, 'squai', { text: 'Hola', key: 'clave-de-prueba' });
  await ctx.queue.work('chat');
  const [message] = ctx.store.conversations.messages(id);
  assert.match(message.error ?? '', /tardó demasiado/);
  const assignment = assignments.assign(ctx, { profile_id: 'squai', conversation_id: id, message_id: message.id }, 'idea', { brief: 'Una idea', refs: [] });
  await ctx.queue.work('encargo');
  assert.match(ctx.store.coordination.assignment('squai', assignment.id)?.error ?? '', /tardó demasiado/);
});

test('la evaluación nunca autoriza más que lo que le queda, aunque el agente declare un presupuesto mayor', async () => {
  const allowed: (number | undefined)[] = [];
  const claude = (max: number) => async (input: ExecutorInput) => void allowed.push(max, input.maxBudgetUsd);
  await budgeted(new Budget(2), 3, claude)(ask({ maxBudgetUsd: 8 }));
  await budgeted(new Budget(20), 3, claude)(ask({ maxBudgetUsd: 8 }));
  assert.deepEqual(allowed, [2, 2, 8, 8]);
});
