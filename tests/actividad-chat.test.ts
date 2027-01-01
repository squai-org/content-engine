/** Lo que la persona ve mientras el coordinador responde: notas, pasos y respuesta a medida que ocurren (#194). */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isTold } from '../src/server/activity.ts';
import type { ExecutorInput, Writing } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { claudeArgs, claudeStream } from '../src/server/claude.ts';
import { partialText } from '../src/server/claude-writing.ts';
import { coordinatorTools } from '../src/server/coordinator-tools.ts';
import { createStore } from '../src/server/db.ts';
import { type Activity, type Card, PlainAnswerError } from '../src/server/domain.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { login, setup, useTool } from './support.ts';

/** Un hilo de Squai cuyo coordinador hace lo que diga cada prueba. */
async function scene(turn: (input: ExecutorInput) => Promise<unknown>) {
  const { ctx } = setup(turn);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  const piece = ctx.store.createItem({ title: 'Guía de agentes', format: 'post', profile_id: 'squai' });
  const app = createApp(ctx);
  const cookie = await login(app);
  const request = (method: string, path: string, body?: unknown) =>
    app.request(`/api/profiles/${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const thread = await (await request('POST', 'squai/conversations', { text: '¿Qué falta?', key: `actividad-${crypto.randomUUID()}`, refs: [] })).json();
  const path = `squai/conversations/${thread.id}`;
  const read = async () => (await (await request('GET', path)).json()).messages;
  /** Lo que se ve ahora del mensaje que espera respuesta. */
  const activity = async () => (await read())[0].activity as Activity;
  return { ctx, piece, app, request, path, messages: `${path}/messages/${thread.messages[0].id}`, read, activity };
}

/** Los eventos que llegaron por una conexión, hasta que se cierra. */
async function events(response: Response): Promise<{ event: string; data: string }[]> {
  return (await response.text()).split('\n\n').flatMap((block) => {
    const data = /^data: ?(.*)$/m.exec(block)?.[1];
    return data === undefined ? [] : [{ event: /^event: ?(.*)$/m.exec(block)?.[1] ?? 'message', data }];
  });
}
const write = (input: ExecutorInput, kind: Writing['kind'], block: number, text: string) => input.onWriting?.({ kind, block, text });

test('la respuesta se ve avanzar con lo que pasa de verdad y queda guardada con el mensaje', async () => {
  const seen: Activity[] = [];
  const { activity, ctx, read, piece } = await scene(async (input) => {
    seen.push(await activity());
    write(input, 'nota', 0, 'Voy a mirar');
    write(input, 'nota', 0, 'Voy a mirar la **guía**.\n');
    seen.push(await activity());
    await useTool(input, 'buscar', { texto: 'agentes', seccion: 'piezas' });
    seen.push(await activity());
    await useTool(input, 'abrir', { id: `piezas:${piece.id}` });
    await useTool(input, 'proponer_produccion', { pieza: piece.id });
    seen.push(await activity());
    write(input, 'nota', 1, 'Ya tengo todo.');
    write(input, 'respuesta', 2, '{"respuesta":"Falta produ');
    seen.push(await activity());
    return { respuesta: 'Falta producirla.', piezas: [piece.id] };
  });
  assert.deepEqual(await activity(), { now: 'En cola para responder', steps: [], text: '', seconds: 0 });
  await ctx.queue.work('chat');

  const [opening, thinking, searched, proposed, writing] = seen;
  assert.equal(opening.now, 'Leyendo tu mensaje');
  assert.deepEqual(thinking.steps, [], 'una nota se cuenta con el paso que anuncia');
  assert.equal(searched.now, 'Revisando lo que encontró');
  assert.deepEqual(searched.steps, [{ id: 1, text: 'Voy a mirar la guía.', status: 'nota' }, { id: 2, text: 'Buscó «agentes» en las piezas: 1 resultado', status: 'hecho' }]);
  assert.equal(proposed.now, 'Preparando la respuesta');
  assert.deepEqual(proposed.steps.map(({ text }) => text).slice(2), ['Leyó «Guía de agentes»', 'Preparó la producción de «Guía de agentes»']);
  assert.deepEqual([writing.now, writing.text], ['Escribiendo la respuesta', 'Falta produ']);

  const [question, reply] = await read();
  assert.deepEqual([question.activity.now, question.activity.text, question.activity.steps.length], [null, '', 4]);
  assert.doesNotMatch(JSON.stringify(question.activity), /Ya tengo todo/, 'lo que dice al ir a responder no es una nota');
  assert.equal(reply.text, 'Falta producirla.');
  assert.equal(reply.activity, null);
});

test('si responde con texto suelto, ese texto es la respuesta y no se repite en lo que hizo', async () => {
  const { ctx, read } = await scene(async (input) => {
    write(input, 'nota', 0, 'Falta la fecha.');
    write(input, 'nota', 1, 'No programé nada: falta la fecha.\n');
    throw new PlainAnswerError('Claude no devolvió JSON.', 'No programé nada: falta la fecha.');
  });
  await ctx.queue.work('chat');
  const [question, reply] = await read();
  assert.equal(reply.text, 'No programé nada: falta la fecha.');
  assert.deepEqual([question.activity.now, question.activity.steps], [null, []]);
});

test('una nota queda antes del paso que anuncia, corta y sin lo que no es para leer', async () => {
  const { ctx, read } = await scene(async (input) => {
    write(input, 'nota', 0, 'Miro la agenda.');
    write(input, 'nota', 1, '```json\n{"respuesta":"x"}');
    await useTool(input, 'buscar', {});
    write(input, 'nota', 0, 'Miro la agenda. Tarde.');
    write(input, 'nota', 2, `Encontré ${'mucho '.repeat(200)}`);
    await useTool(input, 'buscar', {});
    return { respuesta: 'Listo.', piezas: [] };
  });
  await ctx.queue.work('chat');
  const { steps } = (await read())[0].activity as Activity;
  assert.deepEqual(steps.map(({ status }) => status), ['nota', 'hecho', 'nota', 'hecho']);
  assert.equal(steps[0].text, 'Miro la agenda.');
  assert.ok(steps[2].text.endsWith('…') && steps[2].text.length <= 400);
});

test('el coordinador sabe que sus notas se leen en vivo, y lo que ya decían sus instrucciones se queda', () => {
  const { ctx } = setup(async () => ({}));
  const file = ctx.workspace.files(null);
  const before = '---\nname: coordinador\ndescription: Chat\ntools: Read\n---\n\nLas mías.\n';
  file.write('agents', 'coordinador.md', before, 'archivos');
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 275);
  applyWorkspaceUpdates({ ...ctx, store: createStore(':memory:') }, update);
  const after = file.read('agents', 'coordinador.md') ?? '';
  assert.match(after, /Las mías\.\n\n## Notas mientras trabajas/);
  applyWorkspaceUpdates({ ...ctx, store: createStore(':memory:') }, update);
  assert.equal(file.read('agents', 'coordinador.md'), after, 'no se repite');
});

test('un paso se cuenta mientras corre, y si falla lo dice sin el detalle interno', async () => {
  let running: Activity | undefined;
  const { ctx, activity, read } = await scene(async (input) => {
    await useTool(input, 'abrir', { id: 'piezas:no-existe' });
    const slow = useTool(input, 'abrir_enlace', { url: 'https://www.ejemplo.com/nota?clave=1' });
    running = await activity();
    await slow;
    return { respuesta: 'Listo.', piezas: [] };
  });
  await ctx.queue.work('chat');
  assert.deepEqual(running?.steps[0], { id: 1, text: 'Abriendo una pieza: no se pudo', status: 'fallido' });
  const { steps } = (await read())[0].activity;
  assert.deepEqual(steps.map(({ text }: { text: string }) => text), ['Abriendo una pieza: no se pudo', 'Abriendo ejemplo.com: no se pudo']);
});

test('por la conexión en vivo llega cada cambio y el cierre, sin esperar a la siguiente consulta', async () => {
  let go = () => {};
  const ready = new Promise<void>((done) => { go = done; });
  const { ctx, request, messages } = await scene(async (input) => {
    await ready;
    for (const text of ['{"respuesta":"Uno', '{"respuesta":"Uno dos', '{"respuesta":"Uno dos tres']) {
      write(input, 'respuesta', 0, text);
      await new Promise((done) => setTimeout(done, 130));
    }
    return { respuesta: 'Uno dos tres.', piezas: [] };
  });
  const turn = ctx.queue.work('chat');
  const response = await request('GET', `${messages}/activity`);
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  assert.match(response.headers.get('cache-control') ?? '', /no-transform/);
  const received = events(response);
  setTimeout(go, 50);
  await turn;
  const all = await received;
  assert.deepEqual(all.at(-1), { event: 'fin', data: '' });
  const texts = all.slice(0, -1).map(({ data }) => (JSON.parse(data) as Activity).text);
  for (const text of ['', 'Uno', 'Uno dos', 'Uno dos tres']) assert.ok(texts.includes(text), `${text} en ${JSON.stringify(texts)}`);
  // Ya respondido: la conexión se cierra enseguida.
  assert.deepEqual(await events(await request('GET', `${messages}/activity`)), [{ event: 'fin', data: '' }]);
});

test('la conexión en vivo es del perfil del hilo y pide sesión', async () => {
  const { app, request, messages, path } = await scene(async () => ({ respuesta: 'Listo.', piezas: [] }));
  assert.equal((await request('GET', `${messages.replace('squai/', 'ana/')}/activity`)).status, 404);
  assert.equal((await request('GET', `${path}/messages/999/activity`)).status, 404);
  assert.equal((await app.request(`/api/profiles/${messages}/activity`)).status, 401);
});

test('al detener se guarda en qué quedó, y al reintentar empieza de cero', async () => {
  let started = () => {};
  const arrived = new Promise<void>((done) => { started = done; });
  let stops = true;
  const { ctx, request, messages, read, activity } = await scene(async (input) => {
    if (!stops) return { respuesta: 'Ahora sí.', piezas: [] };
    await useTool(input, 'ver_agenda', { desde: '2026-12-28', hasta: '2027-01-03' });
    write(input, 'respuesta', 0, '{"respuesta":"Esta sem');
    started();
    return new Promise((_, reject) => input.signal?.addEventListener('abort', () => reject(input.signal?.reason)));
  });
  const turn = ctx.queue.work('chat');
  await arrived;
  await request('POST', `${messages}/stop`);
  await turn;
  const [stopped] = await read();
  assert.equal(stopped.status, 'fallido');
  assert.deepEqual([stopped.activity.now, stopped.activity.text], ['Escribiendo la respuesta', '']);
  assert.deepEqual(stopped.activity.steps.map(({ text }: { text: string }) => text), ['Revisó la agenda del 28 dic al 3 ene: 0 piezas con fecha']);

  stops = false;
  await request('POST', `${messages}/retry`);
  assert.deepEqual((await activity()).steps, []);
  await ctx.queue.work('chat');
  assert.deepEqual((await read())[0].activity.steps, []);
});

test('si la sesión se rehace, lo escrito se descarta y los pasos que ya se dieron se quedan', async () => {
  let turns = 0;
  let after: Activity | undefined;
  const { ctx, request, path, activity } = await scene(async (input) => {
    turns += 1;
    input.onUsage?.({ cost_usd: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id: 'sesion' });
    if (turns === 2) {
      write(input, 'respuesta', 0, '{"respuesta":"De la sesión perdida');
      await useTool(input, 'buscar', {});
      throw new Error('No conversation found with session ID');
    }
    if (turns === 3) after = ((await (await request('GET', path)).json()).messages.at(-1)).activity;
    return { respuesta: 'Listo.', piezas: [] };
  });
  await ctx.queue.work('chat');
  await activity();
  await request('POST', `${path}/messages`, { text: 'Otra', key: `actividad-${crypto.randomUUID()}`, refs: [] });
  await ctx.queue.work('chat');
  assert.equal(turns, 3);
  assert.equal(after?.text, '');
  assert.equal(after?.steps.length, 1);
});

test('un encargo en marcha dice qué hace ahora', async () => {
  const seen: (string | null)[] = [];
  let cards: () => Promise<Card[]> = async () => [];
  const { ctx, read } = await scene(async (input) => {
    if (input.agent === 'coordinador') {
      await useTool(input, 'encargar_investigacion', { encargo: 'Qué publican otros', referencias: [] });
      return { respuesta: 'Lo encargué.', piezas: [] };
    }
    const now = async () => seen.push((await cards()).flatMap((card) => (card.type === 'encargo' ? [card.now] : []))[0]);
    await now();
    input.onEvent?.({ kind: 'tool', name: 'WebSearch', body: '{"query":"agentes para pymes"}' });
    await now();
    input.onEvent?.({ kind: 'tool_result', name: '', body: 'x' });
    await now();
    input.onEvent?.({ kind: 'tool', name: 'mcp__contenido__buscar', body: '{"texto":"voz"}' });
    await now();
    return { aclaracion: '¿De qué sector?', resumen: '', hipotesis: [], referencias: [] };
  });
  cards = async () => (await read()).flatMap((message: { cards: Card[] }) => message.cards);
  await ctx.queue.work('chat');
  assert.deepEqual((await cards()).map((card) => card.type === 'encargo' && card.now), [null]);
  await ctx.queue.work('encargo');
  assert.deepEqual(seen, ['Leyendo el encargo', 'Buscando «agentes para pymes» en la web', 'Revisando lo que encontró', 'Buscando «voz» en los materiales']);
});

test('cada herramienta del coordinador se cuenta en palabras de la persona', async () => {
  const { ctx } = await scene(async () => ({ respuesta: 'Listo.', piezas: [] }));
  const tools = coordinatorTools({ run: { ctx, profile: 'squai' }, profile: 'squai', opened: new Map(), pages: new Map(), earlier: [], console: true } as never);
  assert.deepEqual(tools.map(({ name }) => name).filter((name) => !isTold(name)), []);
});

test('del stream de Claude sale lo que va escribiendo, aunque llegue cortado, y no altera los eventos', () => {
  const event = (event: object, parent: string | null = null) => `${JSON.stringify({ type: 'stream_event', event, parent_tool_use_id: parent })}\n`;
  const start = (content_block: object) => event({ type: 'content_block_start', content_block });
  const delta = (delta: object) => event({ type: 'content_block_delta', delta });
  const stop = event({ type: 'content_block_stop' });
  const transcript = [
    event({ type: 'message_start' }),
    start({ type: 'thinking' }), delta({ type: 'thinking_delta', thinking: 'Miro ' }), delta({ type: 'thinking_delta', thinking: 'la agenda.' }), delta({ type: 'signature_delta', signature: 'x' }), stop,
    start({ type: 'tool_use', name: 'mcp__contenido__buscar' }), delta({ type: 'input_json_delta', partial_json: '{"texto":"no es la respuesta"}' }), stop,
    event({ type: 'content_block_start', content_block: { type: 'text' } }, 'ayudante'),
    event({ type: 'un_tipo_nuevo' }),
    start({ type: 'tool_use', name: 'StructuredOutput' }), delta({ type: 'input_json_delta', partial_json: '{"respuesta":"Ho' }), delta({ type: 'input_json_delta', partial_json: 'la"' }), stop,
  ].join('');
  const written: Writing[] = [];
  const stream = claudeStream((writing) => written.push(writing));
  const events = (transcript.match(/[\s\S]{1,41}/g) ?? []).flatMap((chunk) => stream.push(chunk));
  assert.deepEqual(events, []);
  assert.deepEqual(written, [
    { kind: 'nota', block: 0, text: '' },
    { kind: 'nota', block: 0, text: 'Miro ' },
    { kind: 'nota', block: 0, text: 'Miro la agenda.' },
    { kind: 'respuesta', block: 1, text: '' },
    { kind: 'respuesta', block: 1, text: '{"respuesta":"Ho' },
    { kind: 'respuesta', block: 1, text: '{"respuesta":"Hola"' },
  ]);
});

test('de un JSON a medias se lee solo lo que está completo', () => {
  const whole = JSON.stringify({ respuesta: 'Línea «uno»\n**dos** \\ "tres" 🙂 fin', piezas: ['a'] });
  let last = '';
  for (let end = 1; end <= whole.length; end += 1) {
    const text = partialText(whole.slice(0, end), 'respuesta');
    assert.ok(text.startsWith(last), `${last} → ${text}`);
    last = text;
  }
  assert.equal(last, 'Línea «uno»\n**dos** \\ "tres" 🙂 fin');
  assert.equal(partialText('{"respuesta":"Emoji \\ud83d', 'respuesta'), 'Emoji ');
  assert.equal(partialText('{"respuesta": "a\\u00', 'respuesta'), 'a');
  assert.equal(partialText('{"piezas":["x"]', 'respuesta'), '');
});

test('solo quien muestra la respuesta en vivo pide los eventos parciales, y nadie pide el razonamiento', () => {
  const args = (onWriting?: () => void) => claudeArgs({ agent: 'coordinador', prompt: 'p', schema: {}, tools: ['Read'], noTools: true, onWriting }, 1);
  const settings = (list: string[]) => JSON.parse(list[list.indexOf('--settings') + 1]);
  assert.ok(args(() => {}).includes('--include-partial-messages'));
  // Con el resumen del razonamiento no llegarían las notas de avance.
  assert.equal(settings(args(() => {})).showThinkingSummaries, undefined);
  assert.ok(!args().includes('--include-partial-messages'));
  assert.equal(settings(args()).showThinkingSummaries, undefined);
});

test('una base de antes gana la columna y sus mensajes siguen legibles', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-actividad-')), 'content.db');
  const store = createStore(path);
  store.conversations.open('squai', 'Hilo', { key: 'mensaje-de-antes', text: 'Hola', refs: [], attachments: [] }, () => store.enqueue('chat', 'coordinador', null)!);
  store.close();
  const old = new DatabaseSync(path);
  old.exec('ALTER TABLE conversation_messages DROP COLUMN activity');
  old.close();
  const again = createStore(path);
  const [{ id }] = again.conversations.list('squai');
  assert.equal(again.conversations.messages(id)[0].activity, null);
  again.close();
});
