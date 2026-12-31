/** Elegir modelo y esfuerzo para un turno del coordinador (#298): dos modelos válidos, uno que no recibe adjuntos y dos perfiles. */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { claudeArgs, claudeExecutor, claudeStream } from '../src/server/claude.ts';
import type { Context } from '../src/server/context.ts';
import { type Adapter, type AgentTrace, type ConversationView, LimitReachedError, ModelSubstitutedError, type Usage } from '../src/server/domain.ts';
import { checkChoice, modelsFor } from '../src/server/models.ts';
import { createContext } from '../src/server/wiring.ts';
import { PNG } from './chat-support.ts';
import { login, proposal, setup, useTool } from './support.ts';

const can = { tools: true, media: ['imagen', 'pdf'] as ('imagen' | 'pdf')[], structured: true, session: true };
const adapter: Adapter = {
  name: 'claude-code', version: '2.1.358',
  models: [
    { id: 'opus', name: 'Opus', resolves: ['claude-opus-5-6'], efforts: ['low', 'high'], can },
    { id: 'sonnet', name: 'Sonnet', resolves: ['claude-sonnet-5-6'], efforts: ['low', 'high'], can },
    { id: 'ciego', name: 'Ciego', resolves: ['claude-ciego-1'], efforts: ['low'], can: { ...can, media: [] } },
  ],
};
const COORDINATOR = '---\nname: coordinador\ndescription: Coordina.\nmodel: claude-sonnet-5-5\neffort: low\n---\n\nCoordinas.\n';
const usage = (session_id: string): Usage => ({ cost_usd: 0.01, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id });
const trace = (model: string): AgentTrace => ({ model, version: '2.1.358', calls: [], retries: 0, cache_minutes: 5 });
const RESOLVED: Record<string, string> = { opus: 'claude-opus-5-6', sonnet: 'claude-sonnet-5-6', ciego: 'claude-ciego-1' };

async function client(ctx: Context) {
  const app = createApp(ctx);
  const cookie = await login(app);
  return async (method: string, path: string, body?: unknown, bytes?: Uint8Array) => {
    const response = await app.request(`/api/${path}`, {
      method, headers: { cookie, ...(bytes ? {} : { 'content-type': 'application/json' }) }, body: (bytes as BodyInit | undefined) ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
}

async function scene() {
  const asked: ExecutorInput[] = [];
  const installed = { now: adapter };
  /** Lo que hace el proveedor; sin definir, responde con lo que se le pidió. */
  const state: { reply?: (input: ExecutorInput) => unknown } = {};
  const made = setup(async (input) => {
    if (input.agent !== 'coordinador') return proposal;
    asked.push(input);
    if (state.reply) return state.reply(input);
    input.onUsage?.(usage(`sesion-${asked.length}`));
    input.onTrace?.(trace(RESOLVED[input.model ?? ''] ?? input.model ?? ''));
    return { respuesta: 'Listo.', piezas: [] };
  }, {}, { adapter: async () => installed.now });
  const { ctx } = made;
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.files(null).write('agents', 'coordinador.md', COORDINATOR, 'archivos');
  const api = await client(ctx);
  let keys = 0;
  const say = async (text: string, extra: Record<string, unknown> = {}, thread?: string, profile = 'squai') => {
    const sent = await api('POST', `profiles/${profile}/conversations${thread ? `/${thread}/messages` : ''}`, { text, key: `mensaje-${++keys}`, ...extra });
    if (sent.status < 300) await ctx.queue.work('chat');
    return sent;
  };
  const read = async (thread: string, profile = 'squai') => (await api('GET', `profiles/${profile}/conversations/${thread}`)).body as ConversationView;
  return { ...made, api, say, read, asked, state, installed };
}

test('la elección vale para ese turno y el siguiente vuelve al modelo del agente', async () => {
  const { api, say, read, asked } = await scene();
  const offered = (await api('GET', 'coordinator/models')).body;
  assert.deepEqual(offered.default, { model: 'claude-sonnet-5-5', effort: 'low' });
  assert.deepEqual(offered.models.map(({ id, efforts }: { id: string; efforts: string[] }) => [id, efforts]), [['opus', ['low', 'high']], ['sonnet', ['low', 'high']], ['ciego', ['low']]]);

  const { body: { id } } = await say('Primero', { choice: { model: 'opus', effort: 'high' } });
  await say('Segundo', {}, id);
  assert.deepEqual(asked.map(({ model, effort }) => [model, effort]), [['opus', 'high'], ['claude-sonnet-5-5', 'low']]);
  assert.deepEqual([asked[0].admits, asked[1].admits], [['claude-opus-5-6'], undefined]);

  const [first, , second] = (await read(id)).messages;
  assert.deepEqual(first.choice, { model: 'opus', effort: 'high', name: 'Opus' });
  assert.deepEqual(first.ran, { requested: 'opus', effort: 'high', effective: 'claude-opus-5-6', substituted: false });
  assert.equal(second.choice, null);
  assert.deepEqual(second.ran, { requested: 'claude-sonnet-5-5', effort: 'low', effective: 'claude-sonnet-5-5', substituted: false });
});

test('solo se acepta lo que ofrece la instalación, antes de guardar o enviar nada', async () => {
  const { ctx, api, say, asked, installed } = await scene();
  const refused = async (choice: unknown, reason: RegExp) => {
    const { status, body } = await say('Hola', { choice });
    assert.equal(status, 400, JSON.stringify(choice));
    assert.match(body.error, reason);
  };
  await refused({ model: 'claude-inventado-9', effort: 'high' }, /no está disponible/);
  await refused({ model: '--dangerously-skip-permissions', effort: 'high' }, /no está disponible/);
  await refused({ model: 'ciego', effort: 'high' }, /Ciego no admite ese esfuerzo/);
  await refused({ model: 'opus', effort: 'high', args: ['--add-dir', '/'] }, /de la lista/);
  await refused('opus', /de la lista/);
  // Con otra versión instalada no hay nada comprobado que ofrecer.
  installed.now = { ...adapter, version: '9.9.9', models: [] };
  await refused({ model: 'opus', effort: 'high' }, /no está disponible/);
  assert.deepEqual((await api('GET', 'coordinator/models')).body.models, []);
  assert.deepEqual([asked.length, ctx.store.conversations.list('squai').length], [0, 0]);
});

test('a un modelo que no recibe adjuntos no le llega ninguno: ni el del mensaje, ni uno anterior, ni el de una herramienta', async () => {
  const { api, say, asked, state } = await scene();
  const image = crypto.randomUUID();
  assert.equal((await api('PUT', `profiles/squai/attachments/${image}?name=foto.png`, undefined, PNG)).status, 201);
  const attachments = [{ id: image, use: 'referencia' }];
  const refused = await say('Mira', { attachments, choice: { model: 'ciego', effort: 'low' } });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /Ciego no recibe imágenes/);
  assert.equal(asked.length, 0);

  const { body: { id } } = await say('Mira', { attachments });
  assert.equal(asked[0].media?.length, 1);
  let opened: unknown;
  state.reply = async (input) => {
    opened = await useTool(input, 'abrir_adjunto', { adjunto: image });
    return { respuesta: 'Listo.', piezas: [] };
  };
  await say('Sigue', { choice: { model: 'ciego', effort: 'low' } }, id);
  assert.equal(asked[1].media, undefined);
  assert.match(asked[1].prompt, /no recibe este tipo de archivo/);
  assert.deepEqual(opened, { error: 'El modelo de este turno no recibe imágenes.' });
  assert.ok(!JSON.stringify(asked[1]).includes(PNG.toString('base64')));
});

test('una sesión solo se retoma con el mismo modelo, esfuerzo, versión y perfil', async () => {
  const { ctx, say, read, asked, installed } = await scene();
  const opus = { choice: { model: 'opus', effort: 'high' } };
  const { body: { id } } = await say('Uno');
  const resumed = () => asked.at(-1)?.session?.resume ?? null;
  await say('Dos', {}, id);
  assert.equal(resumed(), 'sesion-1');
  await say('Tres', opus, id);
  assert.equal(resumed(), null);
  assert.match(asked.at(-1)?.prompt ?? '', /Conversación hasta ahora[\s\S]*Uno[\s\S]*Dos/);
  await say('Cuatro', opus, id);
  assert.equal(resumed(), 'sesion-3');
  await say('Cinco', { choice: { model: 'opus', effort: 'low' } }, id);
  assert.equal(resumed(), null);
  await say('Seis', {}, id);
  assert.equal(resumed(), null, 'volver al predeterminado no hereda la sesión del modelo elegido');
  installed.now = { ...adapter, version: '2.1.999' };
  await say('Siete', {}, id);
  assert.equal(resumed(), null);

  // El otro perfil no ve la elección ni la sesión.
  const other = await say('Hola', {}, undefined, 'ana');
  assert.deepEqual([asked.at(-1)?.profile, asked.at(-1)?.model, resumed()], ['ana', 'claude-sonnet-5-5', null]);
  assert.equal((await read(other.body.id, 'ana')).messages[0].choice, null);
  assert.equal((await say('Hola', opus, id, 'ana')).status, 404);
  const reasons = ctx.store.agentRuns.summary('2000-01-01');
  assert.equal(reasons.find(({ agent }) => agent === 'coordinador')?.rebuilt, 4);
});

test('el reintento conserva la elección tras un reinicio y no repite el encargo', async () => {
  const { ctx, api, say, read, asked, state } = await scene();
  let fail = true;
  state.reply = async (input) => {
    const made = await useTool(input, 'encargar_idea', { encargo: 'Una idea', referencias: [] });
    assert.ok(!('error' in made), JSON.stringify(made));
    if (fail) throw new Error('overloaded');
    return { respuesta: 'Encargado.', piezas: [] };
  };
  const { body: { id } } = await say('Piensa una idea', { choice: { model: 'opus', effort: 'high' } });
  const [failed] = (await read(id)).messages;
  assert.equal(failed.status, 'fallido');
  assert.match(failed.error ?? '', /con Opus.*otro modelo/);
  assert.deepEqual(failed.ran, { requested: 'opus', effort: 'high', effective: null, substituted: false });

  fail = false;
  // Un servidor nuevo sobre los mismos datos.
  const { queue: _queue, ...parts } = ctx;
  const restarted = createContext(parts);
  const again = await client(restarted);
  assert.equal((await again('POST', `profiles/squai/conversations/${id}/messages/${failed.id}/retry`)).status, 200);
  await restarted.queue.work('chat');
  const runs = asked.filter(({ agent }) => agent === 'coordinador');
  assert.deepEqual(runs.map(({ model, effort, admits }) => [model, effort, admits]), Array(2).fill(['opus', 'high', ['claude-opus-5-6']]));
  assert.equal(ctx.store.coordination.assignments(id).length, 1);
  assert.equal((await api('GET', `profiles/squai/conversations/${id}`)).body.messages[0].status, 'respondido');
});

test('si el modelo elegido ya no está al responder, se dice y no se pide a otro', async () => {
  const { ctx, api, read, asked, installed } = await scene();
  const { body: { id } } = await api('POST', 'profiles/squai/conversations', { text: 'Hola', key: 'antes-de-actualizar', choice: { model: 'opus', effort: 'high' } });
  installed.now = { ...adapter, models: adapter.models.slice(1) };
  await ctx.queue.work('chat');
  const [message] = (await read(id)).messages;
  assert.deepEqual([asked.length, message.status, message.ran], [0, 'fallido', null]);
  assert.match(message.error ?? '', /Opus: Ese modelo no está disponible/);
});

test('un modelo que sustituye al elegido detiene el turno y su sesión no se retoma', async () => {
  const { ctx, say, read, asked, state } = await scene();
  const opus = { choice: { model: 'opus', effort: 'high' } };
  const { body: { id } } = await say('Uno', opus);
  state.reply = (input) => {
    input.onTrace?.(trace('claude-opus-4-8'));
    throw new ModelSubstitutedError('Claude respondió con claude-opus-4-8 y no con el modelo elegido.');
  };
  await say('Dos', opus, id);
  const failed = (await read(id)).messages.at(-1)!;
  assert.deepEqual([failed.status, failed.error, asked.length], ['fallido', 'Claude respondió con claude-opus-4-8 y no con el modelo elegido.', 2]);
  assert.deepEqual(failed.ran, { requested: 'opus', effort: 'high', effective: 'claude-opus-4-8', substituted: true });
  assert.equal(ctx.store.conversations.get('squai', id)?.session, null);
  const job = ctx.store.listJobs().find(({ action, status }) => action === 'chat' && status === 'failed')!;
  const [run] = ctx.store.agentRuns.of(job.id);
  assert.deepEqual([run.requested, run.model, run.ok], ['opus', 'claude-opus-4-8', false]);

  state.reply = undefined;
  await say('Tres', { choice: { model: 'sonnet', effort: 'low' } }, id);
  assert.deepEqual([asked.at(-1)?.model, asked.at(-1)?.session?.resume], ['sonnet', null]);
});

test('sin elegir, otro modelo se muestra sin detener la respuesta y tampoco deja sesión', async () => {
  const { ctx, say, read, state } = await scene();
  state.reply = (input) => {
    input.onUsage?.(usage('ajena'));
    input.onTrace?.(trace('claude-sonnet-5'));
    return { respuesta: 'Listo.', piezas: [] };
  };
  const { body: { id } } = await say('Hola');
  const [message] = (await read(id)).messages;
  assert.deepEqual([message.status, message.ran?.effective, message.ran?.substituted], ['respondido', 'claude-sonnet-5', true]);
  assert.equal(ctx.store.conversations.get('squai', id)?.session, null);

  state.reply = undefined;
  await say('Sigue', {}, id);
  assert.ok(ctx.store.conversations.get('squai', id)?.session);
  state.reply = (input) => {
    input.onTrace?.(trace('claude-sonnet-5'));
    throw new LimitReachedError('Tope.');
  };
  await say('Otra', {}, id);
  assert.equal(ctx.store.conversations.get('squai', id)?.session, null, 'tampoco si además falla');
});

test('un mensaje que falló o se detuvo sin entrar en la sesión del hilo no se pierde en el siguiente', async () => {
  const { ctx, api, say, read, asked, state } = await scene();
  const opus = { choice: { model: 'opus', effort: 'high' } };
  const { body: { id } } = await say('Uno');
  const next = async (text: string) => {
    await say(text, {}, id);
    const { prompt, session } = asked.at(-1)!;
    return { prompt, resume: session?.resume ?? null };
  };

  state.reply = () => { throw new Error('overloaded'); };
  await say('Usa el azul', opus, id);
  state.reply = undefined;
  const afterFailure = await next('Dos');
  assert.equal(afterFailure.resume, null);
  assert.match(afterFailure.prompt, /Conversación hasta ahora[\s\S]*Usa el azul/);

  // Detenido en la cola: ningún modelo llegó a recibirlo.
  const { body } = await api('POST', `profiles/squai/conversations/${id}/messages`, { text: 'Usa el verde', key: 'detenido-en-cola', ...opus });
  await api('POST', `profiles/squai/conversations/${id}/messages/${body.messages.at(-1).id}/stop`);
  assert.equal((await read(id)).messages.at(-1)?.status, 'fallido');
  const afterStop = await next('Tres');
  assert.equal(afterStop.resume, null);
  assert.match(afterStop.prompt, /Conversación hasta ahora[\s\S]*Usa el verde/);

  // El que falla dentro de la sesión ya quedó en ella: se sigue ahí.
  const kept = ctx.store.conversations.get('squai', id)?.session?.id;
  state.reply = () => { throw new LimitReachedError('Tope.'); };
  await say('Largo', {}, id);
  assert.equal(asked.at(-1)?.session?.resume, kept);
  state.reply = undefined;
  assert.equal((await next('Cuatro')).resume, kept);
});

test('la evaluación comprueba las capacidades del agente evaluado con la misma validación', () => {
  const needs = { tools: true, structured: true, media: ['imagen' as const] };
  assert.deepEqual(modelsFor(adapter, needs).map(({ id }) => id), ['opus', 'sonnet']);
  assert.equal(checkChoice(adapter, { model: 'ciego', effort: 'low' }, { tools: true })?.offered.id, 'ciego');
  assert.throws(() => checkChoice(adapter, { model: 'ciego', effort: 'low' }, needs), /no recibe imágenes/);
  const mute: Adapter = { ...adapter, models: [{ ...adapter.models[0], can: { ...can, structured: false } }] };
  assert.throws(() => checkChoice(mute, { model: 'opus', effort: 'low' }, needs), /estructura/);
});

const init = (model?: string) => ({ type: 'system', subtype: 'init', session_id: 's', claude_code_version: '2.1.358', ...(model ? { model } : {}) });
const said = (model: string, text: string) => ({ type: 'assistant', message: { id: `m-${text}`, model, content: [{ type: 'text', text }] } });
const result = { type: 'result', subtype: 'success', structured_output: { listo: true }, session_id: 's' };

test('del stream sale el modelo que responde de verdad, no solo el del arranque ni el de quien ayuda', () => {
  const stream = claudeStream(() => {});
  const lines = [init('claude-opus-5-6'), { ...said('claude-haiku-5-5', 'ayuda'), parent_tool_use_id: 't' }, said('<synthetic>', 'aviso'), { type: 'stream_event', event: { type: 'message_start', message: { model: 'claude-opus-4-8' } } }];
  stream.push(lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  assert.deepEqual([stream.models(), stream.trace().model], [['claude-opus-5-6', 'claude-opus-4-8'], 'claude-opus-4-8']);
});

test('el ejecutable informa otro modelo: se corta antes de seguir y no entrega nada', { skip: process.platform === 'win32' && 'el claude falso es un script con shebang' }, async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'ce-modelo-'));
  /** Escribe esas líneas; con `after`, espera y deja constancia de que siguió trabajando. */
  const run = (lines: object[], after = false) => {
    const bin = join(mkdtempSync(join(tmpdir(), 'ce-modelo-bin-')), 'claude');
    writeFileSync(bin, `#!/usr/bin/env node\nprocess.on('SIGTERM', () => {});\n${lines.map((line) => `console.log(${JSON.stringify(JSON.stringify(line))});`).join('\n')}\n${after ? `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(join(cwd, 'siguio'))}, ''), 1500);` : ''}\n`);
    chmodSync(bin, 0o755);
    const events: string[] = [];
    const traces: AgentTrace[] = [];
    const answer = claudeExecutor(bin, 3)({ agent: 'coordinador', prompt: 'p', schema: {}, tools: [], cwd, profile: 'squai', model: 'opus', effort: 'high', admits: ['claude-opus-5-6'], onEvent: ({ body }) => events.push(body), onTrace: (value) => traces.push(value) });
    return { answer, events, traces };
  };
  const good = run([init('claude-opus-5-6[1m]'), said('claude-opus-5-6', 'bien'), result]);
  assert.deepEqual([await good.answer, good.events], [{ listo: true }, ['bien']]);
  // Sin identidad no hay con qué decir que es otro: queda sin confirmar.
  const silent = run([init(), result]);
  assert.deepEqual([await silent.answer, silent.traces[0].model], [{ listo: true }, '']);

  const start = run([init('claude-sonnet-5')], true);
  await assert.rejects(start.answer, (error) => error instanceof ModelSubstitutedError && /claude-sonnet-5 /.test(error.message));
  const late = run([init('claude-opus-5-6'), said('claude-opus-4-8', 'ajeno'), result]);
  await assert.rejects(late.answer, ModelSubstitutedError);
  assert.deepEqual([late.events.includes('ajeno'), late.traces[0].model], [false, 'claude-opus-4-8']);
  await new Promise((done) => setTimeout(done, 1800));
  assert.ok(!existsSync(join(cwd, 'siguio')));
});

test('los argumentos llevan el modelo y el esfuerzo elegidos, y sin cambio automático de modelo', () => {
  const input = { agent: 'coordinador', prompt: 'p', schema: {}, tools: [], model: 'opus', effort: 'high' };
  const args = claudeArgs({ ...input, admits: ['claude-opus-5-6'] }, 3);
  assert.deepEqual([args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]], ['opus', 'high']);
  const settings = (list: string[]) => JSON.parse(list[list.indexOf('--settings') + 1]);
  assert.equal(settings(args).switchModelsOnFlag, false);
  assert.ok(!('switchModelsOnFlag' in settings(claudeArgs(input, 3))));
});
