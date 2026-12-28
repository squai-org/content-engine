import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import { createStore } from '../src/server/db.ts';
import { LimitReachedError, PlainAnswerError, ProviderAuthError, type Usage } from '../src/server/domain.ts';
import { createContext } from '../src/server/wiring.ts';
import { login, proposal, setup } from './support.ts';

const usage = (session_id: string): Usage => ({
  cost_usd: 0.01, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id,
});

type Reply = (input: ExecutorInput) => unknown;

/** Dos perfiles con una pieza distinguible cada uno, la API con sesión y un proveedor falso que guarda lo que recibe. */
async function scene(reply: Reply = () => ({ respuesta: 'Tienes una pieza.', piezas: [] })) {
  const asked: ExecutorInput[] = [];
  const state = { reply };
  const { ctx, clock } = setup(async (input) => {
    if (input.agent !== 'coordinador') return proposal;
    asked.push(input);
    return state.reply(input);
  });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  const own = ctx.store.createItem({ title: 'Secreto de Squai', format: 'post', profile_id: 'squai' });
  const other = ctx.store.createItem({ title: 'Diario de Ana', format: 'post', profile_id: 'ana' });
  return { ctx, clock, asked, state, own, other, api: await client(ctx) };
}

async function client(ctx: Context) {
  const app = createApp(ctx);
  const cookie = await login(app);
  return async (method: string, path: string, body?: unknown) => {
    const response = await app.request(`/api/profiles/${path}`, {
      method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
}

let keys = 0;
const message = (text: string, refs: string[] = []) => ({ text, key: `mensaje-${++keys}`, refs: refs.map((id) => ({ kind: 'pieza', id })) });

/** Espera a que el agente reciba el turno: antes se abren sus herramientas. */
async function until(ready: () => boolean) {
  for (let tries = 0; !ready(); tries += 1) {
    assert.ok(tries < 1000, 'El agente no recibió el turno');
    await new Promise((done) => setTimeout(done, 5));
  }
}

test('una pregunta abre un hilo del perfil y su respuesta queda guardada', async () => {
  const { ctx, api, own } = await scene(() => ({ respuesta: 'Falta revisar una.', piezas: [] }));
  const created = await api('POST', 'squai/conversations', message('¿Qué tengo pendiente?', [own.id]));
  assert.equal(created.status, 201);
  assert.equal(created.body.title, '¿Qué tengo pendiente?');
  assert.equal(created.body.messages[0].status, 'pendiente');

  await ctx.queue.work('chat');
  const thread = await api('GET', `squai/conversations/${created.body.id}`);
  assert.deepEqual(thread.body.messages.map(({ author, text, status }: Record<string, unknown>) => [author, text, status]), [
    ['persona', '¿Qué tengo pendiente?', 'respondido'],
    ['coordinador', 'Falta revisar una.', 'respondido'],
  ]);
  assert.deepEqual(thread.body.messages[0].refs, [{ kind: 'pieza', id: own.id, version: 0, title: 'Secreto de Squai' }]);
});

test('el hilo, sus piezas y lo que recibe el proveedor son solo del perfil', async () => {
  const { ctx, api, asked, own, other } = await scene((input) => ({ respuesta: 'Listo.', piezas: [own.id, other.id, 'inventada'].filter(() => input) }));
  const { body: thread } = await api('POST', 'squai/conversations', message('Pendientes'));
  await ctx.queue.work('chat');

  assert.match(asked[0].prompt, /Secreto de Squai/);
  assert.doesNotMatch(asked[0].prompt, /Diario de Ana/);
  assert.equal(asked[0].noTools, true);
  const answered = (await api('GET', `squai/conversations/${thread.id}`)).body;
  assert.deepEqual(answered.messages[1].refs.map((ref: { id: string }) => ref.id), [own.id]);

  assert.deepEqual((await api('GET', 'ana/conversations')).body, []);
  assert.equal((await api('GET', `ana/conversations/${thread.id}`)).status, 404);
  assert.equal((await api('POST', `ana/conversations/${thread.id}/messages`, message('Hola'))).status, 404);
  assert.equal((await api('POST', `ana/conversations/${thread.id}/messages/${thread.messages[0].id}/retry`)).status, 404);
  assert.equal((await api('POST', 'ana/conversations', message('Mira esto', [own.id]))).status, 404);
  assert.equal((await api('GET', 'nadie/conversations')).status, 404);
});

test('los pendientes son las piezas del perfil que esperan a la persona', async () => {
  const { ctx, api, own, other } = await scene();
  ctx.store.setStatus(own.id, 'revision', null);
  ctx.store.setStatus(other.id, 'error', 'Falló');
  const published = ctx.store.createItem({ title: 'Ya salió', format: 'post', profile_id: 'squai' });
  ctx.store.setStatus(published.id, 'publicada', null);
  const titles = async (profile: string) =>
    (await api('GET', `${profile}/pending`)).body.map(({ reason, item }: { reason: string; item: { title: string } }) => [item.title, reason]);
  assert.deepEqual(await titles('squai'), [['Secreto de Squai', 'Revisar la versión']]);
  assert.deepEqual(await titles('ana'), [['Diario de Ana', 'Resolver el error']]);
});

test('el chat responde mientras una producción sigue corriendo, y health lo cuenta como ocupado', async () => {
  let release = () => {};
  let answer: (() => void) | null = null;
  const reply = async () => {
    await until(() => answer !== null);
    answer?.();
    answer = null;
  };
  const rendering = new Promise<void>((done) => { release = done; });
  const { ctx } = setup(async (input) => {
    if (input.agent === 'coordinador') return new Promise((done) => { answer = () => done({ respuesta: 'Aquí estoy.', piezas: [] }); });
    await rendering;
    return proposal;
  });
  const app = createApp(ctx);
  const api = await client(ctx);
  const busy = async () => (await (await app.request('/api/health')).json()).busy;
  ctx.store.enqueue('plan', 'planner', null);
  const production = ctx.queue.work();
  assert.equal(await ctx.queue.work(), false);

  const { body: thread } = await api('POST', 'squai/conversations', message('¿Sigues ahí?'));
  const chat = ctx.queue.work('chat');
  await reply();
  assert.equal(await chat, true);
  assert.equal((await api('GET', `squai/conversations/${thread.id}`)).body.messages[1].text, 'Aquí estoy.');
  assert.equal(await busy(), true);
  release();
  await production;

  assert.equal(await busy(), false);
  await api('POST', `squai/conversations/${thread.id}/messages`, message('Otra'));
  const second = ctx.queue.work('chat');
  assert.equal(await busy(), true);
  await reply();
  await second;
  assert.equal(await busy(), false);
});

test('dos hilos responden a la vez y ninguno recibe lo del otro', async () => {
  const waiting: (() => void)[] = [];
  const { ctx, api, asked } = await scene(() => new Promise((done) => waiting.push(() => done({ respuesta: 'Listo.', piezas: [] }))));
  await api('POST', 'squai/conversations', message('Pregunta azul'));
  await api('POST', 'ana/conversations', message('Pregunta verde'));
  const turns = [ctx.queue.work('chat'), ctx.queue.work('chat')];
  await until(() => waiting.length === 2);
  waiting.forEach((done) => done());
  await Promise.all(turns);
  const [blue, green] = asked.map((input) => input.prompt);
  assert.match(blue, /Pregunta azul/);
  assert.doesNotMatch(blue, /Pregunta verde|Diario de Ana/);
  assert.match(green, /Pregunta verde/);
  assert.doesNotMatch(green, /Pregunta azul|Secreto de Squai/);
});

test('se retoma la sesión exacta del hilo mientras su contexto siga vigente', async () => {
  const { ctx, clock, api, asked, state, own } = await scene();
  state.reply = (input) => {
    input.onUsage?.(usage(`sesion-${/Hilo verde/.test(input.prompt) ? 'verde' : 'azul'}`));
    return { respuesta: 'Respuesta anterior.', piezas: [] };
  };
  const turn = async (path: string, text: string) => {
    const { body } = await api('POST', path, message(text));
    await ctx.queue.work('chat');
    return { id: body.id as string, input: asked[asked.length - 1] };
  };
  const blue = await turn('squai/conversations', 'Hilo azul');
  const green = await turn('squai/conversations', 'Hilo verde');
  assert.equal(blue.input.session?.resume, null);

  const next = await turn(`squai/conversations/${blue.id}/messages`, 'Sigue azul');
  assert.equal(next.input.session?.resume, 'sesion-azul');
  assert.doesNotMatch(next.input.prompt, /Respuesta anterior/);

  // La pieza cambió: la sesión del otro hilo quedó con datos viejos y se reconstruye desde lo guardado.
  ctx.store.updateItem(own.id, { title: 'Título nuevo' });
  const rebuilt = await turn(`squai/conversations/${green.id}/messages`, 'Sigue verde');
  assert.equal(rebuilt.input.session?.resume, null);
  assert.match(rebuilt.input.prompt, /Hilo verde[\s\S]*Respuesta anterior[\s\S]*Sigue verde/);
  assert.match(rebuilt.input.prompt, /Título nuevo/);
  assert.doesNotMatch(rebuilt.input.prompt, /Secreto de Squai|Hilo azul/);

  // Cambiar el copy de un canal también deja vieja la sesión.
  clock.advance(60_000);
  ctx.store.updatePublication(own.id, 'squai', 'instagram', { copy: 'Copy nuevo' });
  assert.equal((await turn(`squai/conversations/${green.id}/messages`, 'Otra vez verde')).input.session?.resume, null);
});

test('si la sesión del proveedor ya no existe, o nunca se guardó, el hilo se reconstruye', async () => {
  const { ctx, api, asked, state } = await scene((input) => {
    input.onUsage?.(usage('perdida'));
    return { respuesta: 'La primera.', piezas: [] };
  });
  const { body: thread } = await api('POST', 'squai/conversations', message('Uno'));
  await ctx.queue.work('chat');
  state.reply = (input) => {
    if (input.session?.resume) throw new Error('No conversation found with session ID: perdida');
    return { respuesta: 'La segunda.', piezas: [] };
  };
  await api('POST', `squai/conversations/${thread.id}/messages`, message('Dos'));
  await ctx.queue.work('chat');
  assert.deepEqual(asked.map((input) => input.session?.resume), [null, 'perdida', null]);
  assert.match(asked[2].prompt, /Uno[\s\S]*La primera\.[\s\S]*Dos/);

  // Este turno no informó sesión: el siguiente parte otra vez del hilo.
  await api('POST', `squai/conversations/${thread.id}/messages`, message('Tres'));
  await ctx.queue.work('chat');
  assert.equal(asked[3].session?.resume, null);
  assert.match(asked[3].prompt, /La segunda\.[\s\S]*Tres/);
});

test('lo de una pieza que el perfil ya no tiene no vuelve al proveedor', async () => {
  const { ctx, api, asked, own } = await scene((input) => {
    input.onUsage?.(usage('s1'));
    return { respuesta: 'Habla de la pieza retirada.', piezas: [] };
  });
  const { body: thread } = await api('POST', 'squai/conversations', message('Cuéntame de esta', [own.id]));
  await ctx.queue.work('chat');
  assert.match(asked[0].prompt, /"version":0/);
  ctx.store.deleteItem(own.id);
  await api('POST', `squai/conversations/${thread.id}/messages`, message('¿Y ahora?'));
  await ctx.queue.work('chat');
  assert.equal(asked[1].session?.resume, null);
  assert.doesNotMatch(asked[1].prompt, /Secreto de Squai|pieza retirada|Cuéntame de esta/);
  const { body } = await api('GET', `squai/conversations/${thread.id}`);
  assert.equal(body.messages[0].refs[0].title, null);
});

test('un fallo del proveedor deja la pregunta guardada, sin detalles internos, y se puede reintentar', async () => {
  const { ctx, api, state } = await scene(() => { throw new Error('ECONNRESET /var/lib/secreto'); });
  const { body: thread } = await api('POST', 'squai/conversations', message('¿Qué sigue?'));
  const read = async () => (await api('GET', `squai/conversations/${thread.id}`)).body.messages;
  await ctx.queue.work('chat');
  assert.equal((await read())[0].status, 'fallido');
  assert.equal((await read())[0].error, 'No se pudo obtener la respuesta. Reinténtalo.');

  const retry = `squai/conversations/${thread.id}/messages/${thread.messages[0].id}/retry`;
  for (const [failure, text] of [[new ProviderAuthError('Not logged in'), /sesión iniciada en el servidor/], [new LimitReachedError('tope'), /límite/]] as const) {
    state.reply = () => { throw failure; };
    assert.equal((await api('POST', retry)).status, 200);
    await ctx.queue.work('chat');
    assert.match((await read())[0].error, text);
  }

  state.reply = () => ({ respuesta: 'Ahora sí.', piezas: [] });
  await api('POST', retry);
  assert.equal((await api('POST', retry)).status, 409);
  await ctx.queue.work('chat');
  assert.deepEqual((await read()).map((entry: { text: string; error: string | null }) => [entry.text, entry.error]), [['¿Qué sigue?', null], ['Ahora sí.', null]]);
  assert.equal(await ctx.queue.work('chat'), false);
});

test('si el coordinador responde con texto y no con JSON, la persona lee ese texto y no se repite el turno', async () => {
  const { ctx, api, asked, state } = await scene((input) => {
    input.onUsage?.(usage('s1'));
    throw new PlainAnswerError('Claude no devolvió JSON.', 'No programé nada: falta {fecha}.');
  });
  const { body: thread } = await api('POST', 'squai/conversations', message('Programa esta imagen'));
  const read = async () => (await api('GET', `squai/conversations/${thread.id}`)).body.messages.map(({ text, status }: Record<string, unknown>) => [text, status]);
  await ctx.queue.work('chat');
  assert.deepEqual(await read(), [['Programa esta imagen', 'respondido'], ['No programé nada: falta {fecha}.', 'respondido']]);

  // El turno que retoma la sesión tampoco se paga dos veces.
  await api('POST', `squai/conversations/${thread.id}/messages`, message('¿Y mañana?'));
  await ctx.queue.work('chat');
  assert.deepEqual(asked.map((input) => input.session?.resume), [null, 's1']);

  // Un JSON a medias no es una respuesta que se pueda leer.
  state.reply = () => { throw new PlainAnswerError('Claude no devolvió JSON.', '{"respuesta": "Queda'); };
  await api('POST', `squai/conversations/${thread.id}/messages`, message('¿Y el jueves?'));
  await ctx.queue.work('chat');
  assert.deepEqual((await read()).at(-1), ['¿Y el jueves?', 'fallido']);
});

test('repetir un envío no duplica el mensaje, y el hilo espera su respuesta antes de otro', async () => {
  const { ctx, api, asked } = await scene();
  const first = message('Una sola vez');
  const { body: thread } = await api('POST', 'squai/conversations', first);
  assert.equal((await api('POST', 'squai/conversations', first)).body.id, thread.id);
  assert.equal((await api('GET', 'squai/conversations')).body.length, 1);
  assert.equal((await api('POST', 'ana/conversations', first)).status, 409);
  assert.equal((await api('POST', `squai/conversations/${thread.id}/messages`, message('Antes de tiempo'))).status, 409);
  await ctx.queue.work('chat');
  const second = message('Dos');
  await api('POST', `squai/conversations/${thread.id}/messages`, second);
  await ctx.queue.work('chat');
  assert.equal((await api('POST', `squai/conversations/${thread.id}/messages`, second)).body.messages.length, 4);
  assert.equal(await ctx.queue.work('chat'), false);
  assert.equal(asked.length, 2);
  for (const body of [{ ...message(' ') }, { text: 'Sin clave' }, message('x'.repeat(8001)), { ...message('Tipo'), refs: [{ kind: 'otra', id: 'x' }] }]) {
    assert.equal((await api('POST', 'squai/conversations', body)).status, 400);
  }
});

test('detener corta la respuesta en curso del propio hilo, y se puede seguir preguntando', async () => {
  const cut: string[] = [];
  const { ctx, api, asked } = await scene((input) => new Promise((_, reject) => {
    input.signal?.addEventListener('abort', () => { cut.push('cortada'); reject(input.signal?.reason); });
  }));
  const { body: thread } = await api('POST', 'squai/conversations', message('Algo largo'));
  const path = `squai/conversations/${thread.id}/messages/${thread.messages[0].id}/stop`;
  const turn = ctx.queue.work('chat');
  await until(() => asked.length === 1);

  assert.equal((await api('POST', path.replace('squai/', 'ana/'))).status, 404);
  assert.deepEqual(cut, []);
  const stopped = await api('POST', path);
  await turn;
  assert.deepEqual(cut, ['cortada']);
  assert.deepEqual(stopped.body.messages.map(({ status, error }: Record<string, unknown>) => [status, error]), [['fallido', 'La respuesta se detuvo.']]);
  // Detener algo que ya terminó no cambia nada.
  assert.deepEqual((await api('POST', path)).body, stopped.body);
  assert.equal((await api('POST', `squai/conversations/${thread.id}/messages`, message('Otra cosa'))).status, 200);
});

test('un turno cancelado desde la Cola queda para reintentar', async () => {
  const { ctx, api } = await scene();
  const { body: thread } = await api('POST', 'squai/conversations', message('Cancélame'));
  await ctx.queue.cancel(ctx.store.listQueue()[0].id);
  assert.equal((await api('GET', `squai/conversations/${thread.id}`)).body.messages[0].status, 'fallido');
});

test('tras reiniciar a mitad de un turno, el hilo sigue y se responde una sola vez', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-chat-')), 'content.db');
  const { ctx: base } = setup(async () => proposal);
  const asked: ExecutorInput[] = [];
  const boot = (reply: Reply) => createContext({ ...base, store: createStore(path, base.now), executor: async (input) => { asked.push(input); return reply(input); } });

  const before = boot(() => new Promise(() => {}));
  const { body: thread } = await (await client(before))('POST', 'squai/conversations', message('¿Sobrevives?'));
  void before.queue.work('chat');
  await until(() => asked.length === 1);
  before.store.close();

  const after = boot(() => ({ respuesta: 'Sí.', piezas: [] }));
  const api = await client(after);
  assert.equal((await api('GET', `squai/conversations/${thread.id}`)).body.messages[0].status, 'pendiente');
  assert.equal(await after.queue.work('chat'), true);
  assert.equal(await after.queue.work('chat'), false);
  assert.deepEqual((await api('GET', `squai/conversations/${thread.id}`)).body.messages.map((entry: { text: string }) => entry.text), ['¿Sobrevives?', 'Sí.']);
  after.store.close();
});

test('un hilo muy largo se resume avisando que faltan mensajes', async () => {
  const { ctx, api, asked } = await scene(() => ({ respuesta: 'r'.repeat(7000), piezas: [] }));
  const { body: thread } = await api('POST', 'squai/conversations', message('Pregunta inicial'));
  await ctx.queue.work('chat');
  for (let turn = 0; turn < 7; turn += 1) {
    await api('POST', `squai/conversations/${thread.id}/messages`, message(`Turno ${turn}`));
    await ctx.queue.work('chat');
  }
  const { prompt } = asked[asked.length - 1];
  assert.doesNotMatch(prompt, /Pregunta inicial/);
  assert.match(prompt, /Turno 5/);
  assert.match(prompt, /Faltan \d+ mensajes anteriores/);
});
