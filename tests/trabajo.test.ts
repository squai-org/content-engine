/** El trabajo de un perfil que se ve junto al chat: qué corre, qué espera turno, qué terminó, y cómo va cada uno por dentro. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentEvent, ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Work, WorkBoard, WorkDetail } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { scene as chat } from './chat-support.ts';
import { activate, login, reelProposal, setup } from './support.ts';

/** Una app con dos perfiles y un productor que se queda trabajando hasta que la prueba lo suelta. */
async function scene() {
  let input: ExecutorInput;
  let release: (answer: unknown) => void;
  let begun: () => void = () => {};
  const { ctx, clock } = setup((received: ExecutorInput) => new Promise((resolve, reject) => {
    input = received;
    release = (answer) => (answer instanceof Error ? reject(answer) : resolve(answer));
    received.signal?.addEventListener('abort', () => reject(new Error('cortado')));
    begun();
  }));
  activate(ctx);
  ctx.store.updateHook('aprobar-preproduccion', { enabled: false });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana', 'squai');
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const call = async (path: string, method = 'GET', profile = 'squai', body?: object) => {
    const response = await app.request(`/api/profiles/${profile}/work${path}`, { method, headers: { ...headers, ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  const board = async (profile?: string) => (await call('', 'GET', profile)).body as WorkBoard;
  const detail = async (id: string) => (await call(`/${id}`)).body as WorkDetail;
  /** Pone a correr lo que sigue en la cola y espera a que el agente empiece. Lo que devuelve espera a que termine. */
  const start = async () => {
    const running = new Promise<void>((done) => { begun = done; });
    const settled = ctx.queue.work();
    await running;
    return { settled };
  };
  /** Suelta al agente con esa respuesta, o con un error. */
  const finish = async ({ settled }: { settled: Promise<unknown> }, answer: unknown) => { release(answer); await settled; };
  const emit = (...events: [AgentEvent['kind'], string, unknown?, Pick<AgentEvent, 'call' | 'helper'>?][]) => {
    for (const [kind, name, body = {}, of = {}] of events) input.onEvent?.({ kind, name, body: typeof body === 'string' ? body : JSON.stringify(body), ...of });
  };
  const piece = (title: string, profile_id = 'squai') => lifecycle.create(ctx, { title, format: 'motion', profile_id }).id;
  return { ctx, clock, call, board, detail, start, finish, emit, piece, input: () => input };
}
const ids = (list: Work[]) => list.map(({ id }) => id);

test('separa lo que corre de lo que espera turno, y dice detrás de qué pieza va', async () => {
  const { board, start, finish, piece } = await scene();
  const [first, second, third] = ['Año nuevo', 'Tres errores', 'Checklist'].map((title) => piece(title));
  const run = await start();
  const { running, waiting } = await board();
  assert.deepEqual(running.map(({ id, title, status, ahead }) => [id, title, status, ahead]), [[`pieza-${first}`, 'Año nuevo', 'en-curso', null]]);
  assert.deepEqual(waiting.map(({ id, status, ahead }) => [id, status, ahead]), [
    [`pieza-${second}`, 'en-espera', { title: 'Año nuevo', count: 1 }],
    [`pieza-${third}`, 'en-espera', { title: 'Tres errores', count: 2 }],
  ]);
  await finish(run, new Error('se cortó'));
});

test('cada perfil ve lo suyo: de lo ajeno solo se sabe que hay algo antes', async () => {
  const { board, call, start, finish, piece } = await scene();
  const theirs = piece('Secreto de Ana', 'ana');
  const mine = piece('Año nuevo');
  const run = await start();
  const { running, waiting } = await board();
  assert.deepEqual([running, waiting.map(({ id, ahead }) => [id, ahead])], [[], [[`pieza-${mine}`, { title: null, count: 1 }]]]);
  assert.deepEqual(ids((await board('ana')).running), [`pieza-${theirs}`]);
  assert.equal((await call(`/pieza-${theirs}`)).status, 404);
  assert.equal((await call(`/pieza-${theirs}/stop`, 'POST')).status, 404);
  assert.deepEqual(ids((await board('ana')).running), [`pieza-${theirs}`], 'sigue corriendo');
  await finish(run, new Error('se cortó'));
});

test('por dentro cuenta lo que hizo con palabras de la persona, sin repetirse ni mostrar nombres técnicos', async () => {
  const { clock, detail, start, finish, emit, piece } = await scene();
  const id = `pieza-${piece('Año nuevo')}`;
  const run = await start();
  assert.equal((await detail(id)).now, 'Escribiendo el guion y la propuesta', 'antes de su primer paso');
  emit(
    ['tool', 'Read', { file_path: '/x/estrategia.md' }], ['tool_result', '', 'texto'],
    ['tool', 'Read', { file_path: '/x/marca.md' }], ['tool_result', '', 'texto'],
    ['tool', 'mcp__contenido__buscar', { texto: 'agentes', seccion: 'piezas' }], ['tool_result', '', { total: 2 }],
    ['tool', 'HerramientaNueva', {}], ['tool_result', '', 'algo'],
    ['tool', 'mcp__hyperframes__check', {}], ['tool_result', 'error', 'falló'],
    ['tool', 'critico · Read', {}], ['tool_result', 'critico', 'texto'],
    ['tool', 'mcp__hyperframes__snapshot', {}],
  );
  clock.advance(65_000);
  const { now, steps, seconds, status, can } = await detail(id);
  assert.deepEqual(steps.map(({ text }) => text), ['Leyó los materiales', 'Buscó «agentes» en las piezas: 2 resultados']);
  assert.deepEqual([now, status, seconds, can], ['Mirando cómo quedó', 'en-curso', 65, { stop: true, retry: false, write: true }]);
  await finish(run, new Error('se cortó'));
});

test('el porcentaje solo sale del render, y su avance es un solo paso', async () => {
  const { ctx, detail, start, finish, piece } = await scene();
  const item = piece('Año nuevo');
  const run = await start();
  const job = ctx.store.latestJob(item)!;
  assert.equal((await detail(`pieza-${item}`)).percent, null);
  for (const step of ['Preparando el video', 'Render 10%', 'Render 62%']) ctx.store.addJobEvent(job.id, 'step', step, '');
  const { now, percent, steps } = await detail(`pieza-${item}`);
  assert.deepEqual([now, percent, steps.map(({ text }) => text)], ['Renderizando el video: 62 %', 62, ['Preparó tu video']]);
  await finish(run, new Error('se cortó'));
});

test('un intento que falla dice cuándo se repite; el siguiente empieza de cero', async () => {
  const { ctx, clock, board, detail, start, finish, emit, piece } = await scene();
  clock.set('2026-12-30T15:00:00Z');
  const id = `pieza-${piece('Año nuevo')}`;
  const first = await start();
  emit(['tool', 'Write', {}], ['tool_result', '', 'ok']);
  await finish(first, new Error('se cortó'));
  const [waiting] = (await board()).waiting;
  assert.deepEqual([waiting.id, waiting.status, waiting.retry, waiting.seconds], [id, 'reintento', { at: '2026-12-30T15:10:00.000Z', attempt: 2, of: 3 }, null]);
  clock.advance(10 * 60_000);
  const second = await start();
  assert.deepEqual([(await detail(id)).steps, (await detail(id)).status], [[], 'en-curso']);
  await finish(second, new Error('se cortó'));
});

test('detener una pieza la devuelve a donde estaba y se puede volver a correr', async () => {
  const { board, call, detail, start, piece } = await scene();
  const id = `pieza-${piece('Año nuevo')}`;
  const { settled } = await start();
  const stopped = await call(`/${id}/stop`, 'POST');
  await settled;
  assert.deepEqual([stopped.status, (stopped.body as WorkDetail).status, (stopped.body as WorkDetail).can], [200, 'detenido', { stop: false, retry: true, write: false }]);
  assert.deepEqual(ids((await board()).running), []);
  const again = await call(`/${id}/retry`, 'POST');
  assert.deepEqual([again.status, (again.body as WorkDetail).status, (await detail(id)).can.stop], [200, 'en-espera', true]);
  assert.equal((await call(`/${id}/retry`, 'POST')).status, 409, 'no se repite lo que ya espera');
});

test('un guion escrito espera a la persona: no se vuelve a correr ni se repite entre lo terminado', async () => {
  const { board, detail, start, finish, piece } = await scene();
  const item = piece('Año nuevo');
  await finish(await start(), structuredClone(reelProposal));
  const { pending, ended, running, waiting } = await board();
  assert.deepEqual([pending.map(({ item: { id }, reason }) => [id, reason]), ended, running, waiting], [[[item, 'Aprobar la preproducción']], [], [], []]);
  const { status, can, steps } = await detail(`pieza-${item}`);
  assert.deepEqual([status, can, steps.at(-1)?.text], ['hecho', { stop: false, retry: false, write: false }, 'Dejó lista la preproducción']);
});

test('lo que agotó sus intentos dice por qué y se reintenta desde ahí', async () => {
  const { ctx, clock, call, detail, start, finish, piece } = await scene();
  const item = piece('Año nuevo');
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await finish(await start(), new Error('Claude no respondió'));
    clock.advance(attempt * 10 * 60_000);
  }
  const failed = await detail(`pieza-${item}`);
  assert.deepEqual([failed.status, failed.error, failed.can], ['fallido', 'Claude no respondió', { stop: false, retry: true, write: false }]);
  assert.equal(((await call(`/pieza-${item}/retry`, 'POST')).body as WorkDetail).status, 'en-espera');
  assert.equal(ctx.store.listItemJobs(item).length, 2);
});

test('los trabajos de la semana se ven en todos los perfiles; lo interno, en ninguno', async () => {
  const { ctx, clock, board, call } = await scene();
  const report = lifecycle.requestRun(ctx, 'report', null);
  lifecycle.requestRun(ctx, 'memoria', null);
  for (const profile of ['squai', 'ana']) assert.deepEqual((await board(profile)).waiting.map(({ id, title }) => [id, title]), [[`ejecucion-${report.id}`, 'Informe semanal']]);
  await call(`/ejecucion-${report.id}/stop`, 'POST');
  assert.deepEqual((await board()).ended.map(({ status, seconds }) => [status, seconds]), [['detenido', null]]);
  clock.advance(48 * 3_600_000);
  assert.deepEqual((await board()).ended, [], 'solo lo de hoy');
});

test('un encargo del chat es un trabajo más: sigue siendo el mismo al detenerlo y retomarlo', async () => {
  const { say, call } = await chat();
  await say('Dame una idea', ['encargar_idea', { encargo: 'Una idea sobre inventario', referencias: [] }]);
  const board = async () => (await call('GET', '/profiles/squai/work')).body as WorkBoard;
  const [waiting] = (await board()).waiting;
  assert.deepEqual([waiting.title, waiting.kind, waiting.status, waiting.id.startsWith('encargo-')], [null, 'idea', 'en-espera', true]);
  const act = async (action: string) => (await call('POST', `/profiles/squai/work/${waiting.id}/${action}`)).body as WorkDetail;
  assert.deepEqual([(await act('stop')).status, (await board()).ended.map(({ id }) => id)], ['detenido', [waiting.id]]);
  assert.deepEqual([(await act('retry')).status, (await board()).waiting.map(({ id }) => id), (await board()).ended], ['en-espera', [waiting.id], []]);
});

test('dos subagentes a la vez no se mezclan: cada uno con lo que le pidieron, lo que hace y con qué volvió', async () => {
  const { detail, emit, start, finish, piece, clock } = await scene();
  const id = `pieza-${piece('Año nuevo')}`;
  const run = await start();
  emit(['tool', 'Read', {}, { call: 'r' }], ['tool_result', '', 'texto', { call: 'r' }]);
  assert.deepEqual((await detail(id)).helpers, []);
  emit(
    ['tool', 'Agent', { subagent_type: 'explorador', prompt: 'Mira las piezas de enero' }, { call: 'a' }],
    ['tool', 'Agent', { subagent_type: 'lector-de-marca', prompt: 'Resume la voz' }, { call: 'b' }],
    ['tool', 'explorador · Grep', {}, { call: 'a1', helper: 'a' }],
    ['tool', 'lector-de-marca · Skill', {}, { call: 'b1', helper: 'b' }],
    ['tool_result', '', 'dos', { call: 'a1', helper: 'a' }],
  );
  const during = await detail(id);
  assert.deepEqual(during.steps.map(({ text }) => text), ['Leyó los materiales'], 'lo de ellos no pasa por lo del productor');
  assert.equal(during.now, 'Esperando a que termine «Lector de marca»');
  assert.deepEqual(during.helpers.map(({ title, status, now, brief, steps, found }) => [title, status, now, brief, steps.map(({ text }) => text), found]), [
    ['Explorador', 'en-curso', 'Revisando lo que encontró', 'Mira las piezas de enero', ['Buscó en los materiales'], null],
    ['Lector de marca', 'en-curso', 'Consultando una guía', 'Resume la voz', [], null],
  ]);
  clock.advance(20_000);
  // Contestan en otro orden, y Claude Code añade indicaciones para el agente.
  emit(['tool_result', '', 'Tono cercano.\nagentId: x1 (use SendMessage)\n<usage>total_tokens: 9</usage>', { call: 'b' }], ['tool_result', 'error', 'exit 1 /tmp/x', { call: 'a' }]);
  const after = await detail(id);
  assert.deepEqual(after.helpers.map(({ status, found, seconds }) => [status, found, seconds]), [['fallido', null, 20], ['hecho', 'Tono cercano.', 20]]);
  assert.doesNotMatch(JSON.stringify(after), /exit 1|agentId/);
  await finish(run, new Error('se cortó'));
});

test('al detener una pieza, quien la ayudaba también queda detenido', async () => {
  const { call, detail, emit, start, piece } = await scene();
  const id = `pieza-${piece('Año nuevo')}`;
  const { settled } = await start();
  emit(['tool', 'Agent', { subagent_type: 'critico', prompt: 'Mira la pieza' }, { call: 'a' }]);
  assert.equal((await detail(id)).helpers[0].title, 'Crítico');
  await call(`/${id}/stop`, 'POST');
  await settled;
  assert.deepEqual((await detail(id)).helpers.map(({ status, now }) => [status, now]), [['detenido', null]]);
});

test('a quien trabaja se le puede escribir: le llega tal cual, dice cuándo lo leyó y no se repite', async () => {
  const { call, detail, start, finish, emit, piece, input } = await scene();
  const id = `pieza-${piece('Año nuevo')}`;
  const write = (body: object, profile = 'squai') => call(`/${id}/messages`, 'POST', profile, body);
  const key = (name: string) => `mensaje-${name}`;
  assert.deepEqual([(await write({ text: 'Antes de empezar', key: key('cero') })).status, (await detail(id)).can.write], [409, false], 'aún no hay quien lo lea');

  const run = await start();
  assert.equal((await detail(id)).can.write, true);
  assert.equal((await write({ text: 'Sube el titular', key: key('uno') })).status, 200);
  await write({ text: 'Sube el titular', key: key('uno') });
  assert.deepEqual((await detail(id)).messages.map(({ text, read, about }) => [text, read, about]), [['Sube el titular', false, null]], 'espera a que pueda recibir');

  const got: { key: string; text: string }[] = [];
  const stop = input().mailbox!.open((letter) => got.push(letter));
  emit(['tool', 'Agent', { subagent_type: 'critico', prompt: 'Mira la pieza' }, { call: 'a' }]);
  await write({ text: 'Que no mire el fondo', key: key('dos'), helper: 'a' });
  assert.deepEqual(got.map(({ text }) => text), ['Sube el titular', 'Sobre Crítico: Que no mire el fondo']);
  input().mailbox!.read(got[0].key);
  assert.deepEqual((await detail(id)).messages.map(({ about, read }) => [about, read]), [[null, true], ['Crítico', false]]);

  assert.equal((await write({ text: 'De otro perfil', key: key('tres') }, 'ana')).status, 404);
  assert.equal((await write({ text: 'A nadie', key: key('cuatro'), helper: 'no-esta' })).status, 404);
  assert.equal((await write({ text: ' ', key: key('cinco') })).status, 400);
  assert.deepEqual((await detail(id)).steps.map(({ text }) => text).filter((text) => text.includes('titular')), [], 'no se cuenta como un paso');
  stop();
  await finish(run, new Error('se cortó'));
});
