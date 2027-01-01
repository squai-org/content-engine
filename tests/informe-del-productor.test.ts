// Lo que contó quien hizo una pieza se guarda por versión y sigue ahí cuando la pieza se limpia. El coordinador lo lee solo
// cuando lo busca: no va en su contexto ni en el hilo.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as chat from '../src/server/chat.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import type { Context } from '../src/server/context.ts';
import { type Item, SessionLostError } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as letters from '../src/server/piece-letters.ts';
import * as proposals from '../src/server/proposals.ts';
import * as profiles from '../src/server/profiles.ts';
import { keepOldReports, pieceWork, readWork } from '../src/server/work-reading.ts';
import { copies, reach, setup, useTool, VIDEO_HTML } from './support.ts';

type Step = (input: ExecutorInput) => unknown;
type Reading = {
  version_vigente: number; otras_versiones: number[]; informe?: { version: number; pedido?: string; texto?: string };
  ultimo_trabajo?: { estado: string; pasos: string[]; subagentes: unknown[]; le_escribio_la_persona: unknown[] };
};

/** Un productor que cuenta qué hizo en cada versión y un coordinador que sigue el paso que se le dé. */
function world() {
  const asked: ExecutorInput[] = [];
  const state: { step: Step | null } = { step: null };
  let made = 0;
  const env = setup(async (input) => {
    if (input.agent === 'coordinador') {
      asked.push(input);
      input.onTrace?.({ model: 'claude-sonnet-5-5', version: '2.1.358', retries: 0, cache_minutes: 60, calls: [{ at_ms: 1, input: 100, cache_read: 0, cache_write: 9000 }] });
      input.onUsage?.({ cost_usd: 0.01, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id: 'hilo' });
      const { step } = state;
      state.step = null;
      await step?.(input);
      return { respuesta: 'Listo.', piezas: [] };
    }
    if (!input.writable) return {};
    made += 1;
    writeFileSync(join(input.writable, 'index.html'), VIDEO_HTML);
    return { copies: copies('Copy'), revision: `Informe ${made}: abrí con el dato`, learning: '', learning_scope: 'formato' };
  });
  const say = async (text: string, step: Step | null = null) => {
    state.step = step;
    chat.send(env.ctx, 'squai', 'principal-squai', { key: crypto.randomUUID(), text });
    await env.ctx.queue.work('chat');
    env.clock.advance(1000);
    return asked.at(-1) as ExecutorInput;
  };
  return { ...env, say };
}

async function correct(ctx: Context, id: string, text: string) {
  lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 'general', text }] });
  await ctx.queue.work();
}

test('cada versión guarda lo que se pidió y lo que contó quien la hizo', async () => {
  const { ctx } = world();
  const { id, status, error } = await reach(ctx, 'revision', { title: 'Una idea', format: 'motion', message: 'De qué trata' });
  assert.equal(status, 'revision', error ?? '');
  await correct(ctx, id, 'El cierre se corta');
  assert.deepEqual(ctx.store.pieceReports.of(id).map(({ version, asked, text }) => [version, asked, text.split(':')[0]]), [
    [2, 'El cierre se corta', 'Informe 2'],
    [1, 'De qué trata', 'Informe 1'],
  ]);
});

test('el coordinador lo lee al buscarlo, y nunca le llega en un mensaje', async () => {
  const { ctx, say } = world();
  const { id } = await reach(ctx, 'revision', { title: 'Una idea', format: 'motion' });
  await correct(ctx, id, 'El cierre se corta');
  const messages = ctx.store.conversations.messages('principal-squai').length;

  let last = {} as Reading, first = {} as Reading, none = {} as { error?: string };
  const { prompt } = await say('¿Qué hizo el productor?', async (input) => {
    last = await useTool(input, 'leer_trabajo', { pieza: id });
    first = await useTool(input, 'leer_trabajo', { pieza: id, version: 1 });
    none = await useTool(input, 'leer_trabajo', { pieza: id, version: 9 });
  });
  assert.doesNotMatch(prompt, /Informe \d/);
  assert.deepEqual([last.version_vigente, last.informe?.version, last.informe?.pedido, last.otras_versiones], [2, 2, 'El cierre se corta', [1]]);
  assert.match(last.informe?.texto ?? '', /Informe 2/);
  assert.equal(last.ultimo_trabajo?.estado, 'hecho');
  assert.match(first.informe?.texto ?? '', /Informe 1/);
  assert.equal(first.ultimo_trabajo, undefined, 'los pasos son solo de la última vez que se trabajó');
  assert.match(none.error ?? '', /no tiene informe de la versión 9/);

  const after = ctx.store.conversations.messages('principal-squai');
  assert.equal(after.length, messages + 2, 'leerlo no deja mensajes: solo la pregunta y su respuesta');
  assert.doesNotMatch(JSON.stringify(after.map(({ text }) => text)), /Informe \d/);
  assert.doesNotMatch((await say('Otra cosa')).prompt, /Informe \d/);
});

test('sigue ahí cuando la pieza sale en todos sus destinos y se limpia, y se va si la pieza se elimina', async () => {
  const { ctx, clock, instagram } = world();
  instagram.connected = true;
  const { id } = await reach(ctx, 'aprobada', { title: 'Una idea', format: 'motion' });
  clock.advance(24 * 60 * 60_000 + 60_000);
  await lifecycle.publishDue(ctx);
  lifecycle.purgeFinished(ctx);
  assert.ok(ctx.store.getItem(id)?.cleaned_at);
  assert.equal(compositionFolder(ctx.config).delivery(id, 1), null, 'su carpeta ya no está');
  assert.match(((readWork(ctx, 'squai', { pieza: id })) as Reading).informe?.texto ?? '', /Informe 1/);

  const other = await reach(ctx, 'revision', { title: 'Otra', format: 'motion' });
  await lifecycle.remove(ctx, other.id);
  assert.deepEqual(ctx.store.pieceReports.of(other.id), []);
});

test('el trabajo de una pieza de otro perfil no se lee', async () => {
  const { ctx } = world();
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  const { id } = await reach(ctx, 'revision', { title: 'De Ana', format: 'motion', profile_id: 'ana' });
  assert.throws(() => readWork(ctx, 'squai', { pieza: id }));
  assert.match(((readWork(ctx, 'ana', { pieza: id })) as Reading).informe?.texto ?? '', /Informe 1/);
});

test('los informes de antes se guardan una vez desde la carpeta de cada pieza, sin decir qué se pidió', async () => {
  const { ctx } = world();
  const { id } = await reach(ctx, 'revision', { title: 'Una idea', format: 'motion' });
  compositionFolder(ctx.config).deliver(id, 2, { review: 'De antes', copies: [], video: null, from: 1 });
  ctx.store.updateItem(id, { iteration: 2 });
  keepOldReports(ctx);
  assert.deepEqual(ctx.store.pieceReports.of(id).map(({ version, asked, text }) => [version, asked, text.split(':')[0]]), [[2, null, 'De antes'], [1, null, 'Informe 1']]);
});

test('una versión de antes de los informes no muestra como pedido lo que está anotado para después', async () => {
  const { ctx } = world();
  const { id } = await reach(ctx, 'revision', { title: 'De antes', format: 'motion', message: 'Cómo orienta' });
  await correct(ctx, id, 'Acorta el cierre');
  ctx.store.pieceReports.of = () => [];
  lifecycle.edit(ctx, id, { annotations: [{ target: 'general', text: 'Agrega música' }] });
  assert.equal(ctx.store.getItem(id)?.status, 'revision');
  assert.equal(pieceWork(ctx, 'squai', id).asked, null);
  lifecycle.edit(ctx, id, { status: 'ajustes' });
  assert.equal(pieceWork(ctx, 'squai', id).asked, 'Agrega música', 'al empezar a corregirla, sí es lo pedido');
});

test('un hilo que sigue en su sesión recibe de sus encargos y propuestas solo lo que cambió, y corto lo pendiente', async () => {
  const { ctx, say } = world();
  const piece = ctx.store.createItem({ title: 'Faro azul', format: 'motion', profile_id: 'squai', message: 'Cómo orienta' });
  let proposal = '';
  await say('Produce el faro', async (input) => { proposal = (await useTool(input, 'proponer_produccion', { pieza: piece.id })).propuesta; });
  assert.ok(proposal);

  const told = await say('¿Cómo va?');
  assert.equal(told.session?.resume, 'hilo');
  assert.match(told.prompt, new RegExp(`"propuesta":"${proposal}"`), 'es nueva para la sesión');
  const again = (await say('¿Y ahora?')).prompt;
  assert.match(again, new RegExp(`"propuesta":"${proposal}".*"estado":"propuesta".*leer_mensajes`), 'sin cambios y pendiente, va corta');

  ctx.store.coordination.settle(proposal, 'propuesta', 'descartada');
  assert.match((await say('La descarté')).prompt, new RegExp(`"propuesta":"${proposal}".*"estado":"descartada"`));
  const quiet = (await say('Nada nuevo')).prompt;
  assert.doesNotMatch(quiet, new RegExp(proposal), 'cerrada y ya dicha, no se repite');
  assert.match(quiet, /Sin cambios desde tu última respuesta/);
});

test('la persona ve qué se pidió, en qué mensaje y el informe de cada versión, también sin sus ejecuciones', async () => {
  const { ctx, say } = world();
  const { id } = ctx.store.createItem({ title: 'Faro azul', format: 'motion', profile_id: 'squai', message: 'Cómo orienta' });
  assert.deepEqual(pieceWork(ctx, 'squai', id), { asked: 'Cómo orienta', origin: null, reports: [], letters: [], order: null, writable: false }, 'sin hilo no dice dónde se pidió');
  const piece = await reach(ctx, 'revision', { title: 'Muelle rojo', format: 'motion', message: 'Cómo llega' });
  let proposal = '';
  await say('Acorta el cierre', async (input) => { const made = await useTool(input, 'proponer_ajuste', { pieza: piece.id, indicacion: 'Cierre más corto', laminas: [], instantes: [], version: 0, guion: 'igual' }); proposal = made.propuesta; });
  assert.ok(proposal);
  const asked = ctx.store.conversations.messages('principal-squai').find(({ text }) => text === 'Acorta el cierre');
  await proposals.confirm(ctx, 'squai', proposal, 'persona');
  assert.match(pieceWork(ctx, 'squai', piece.id).asked ?? '', /Cierre más corto/, 'mientras se corrige, lo que se está corrigiendo');
  await ctx.queue.work();
  const seen = pieceWork(ctx, 'squai', piece.id);
  assert.match(seen.asked ?? '', /Cierre más corto/);
  assert.deepEqual(seen.origin, { thread: 'principal-squai', message: asked?.id });
  assert.deepEqual(seen.reports.map(({ version }) => version), [2, 1]);
});

type Reply = { respuesta: string; cambia: ('pieza' | 'copy')[] };
/** Un productor al que se le puede escribir después de entregar: `replies` son sus respuestas, en orden. */
async function delivered() {
  const replies: (Reply | (() => Promise<Reply>))[] = [];
  const turns: ExecutorInput[] = [];
  const state = { lost: false };
  let made = 0;
  const env = setup(async (input) => {
    if (input.agent === 'coordinador') return { respuesta: 'Listo.', piezas: [] };
    if ('cambia' in ((input.schema as { properties?: object }).properties ?? {})) {
      turns.push(input);
      if (state.lost) throw new SessionLostError('No conversation found');
      input.onUsage?.({ cost_usd: 0.1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id: 'x' });
      const reply = replies.shift();
      return typeof reply === 'function' ? reply() : reply;
    }
    // La comprobación del audio no es un turno de estos.
    if ('aprobado' in ((input.schema as { properties?: object }).properties ?? {})) return {};
    turns.push(input);
    made += 1;
    if (input.writable) writeFileSync(join(input.writable, 'index.html'), VIDEO_HTML);
    input.onSession?.(input.session?.resume ?? 'productor-1');
    return { copies: copies(`Copy ${made}`), revision: 'ok', learning: '', learning_scope: 'formato' };
  });
  const { ctx } = env;
  const { id } = await reach(ctx, 'revision', { title: 'Una idea', format: 'motion' });
  return {
    ...env, id, replies, turns, state,
    send: (text: string, key = crypto.randomUUID() as string) => letters.write(ctx, 'squai', id, { text, key }),
    seen: () => pieceWork(ctx, 'squai', id),
    piece: () => ctx.store.getItem(id) as Item,
    copy: () => ctx.store.listPublications(id)[0].copy,
  };
}

test('a quien ya entregó se le escribe en su misma sesión: responde y, si se pide un cambio, lo hace con esas palabras', async () => {
  const { ctx, id, replies, turns, state, send, seen } = await delivered();
  assert.equal(seen().writable, true);

  // Una pregunta se responde sin tocar la pieza.
  replies.push({ respuesta: 'Porque el dato abre mejor.', cambia: [] });
  send('¿Por qué abriste así?', 'clave-repetida');
  send('¿Por qué abriste así?', 'clave-repetida');
  assert.throws(() => send('Otra'), /Espera la respuesta anterior/);
  await ctx.queue.work('chat');
  assert.equal(turns.at(-1)?.session?.resume, 'productor-1');
  assert.match(turns.at(-1)?.prompt ?? '', /¿Por qué abriste así\?/);
  assert.deepEqual(seen().letters.map(({ text, answer, status, changes, version }) => [text, answer, status, changes, version]), [['¿Por qué abriste así?', 'Porque el dato abre mejor.', 'respondido', false, 1]]);
  assert.deepEqual([ctx.store.getItem(id)?.status, ctx.store.getItem(id)?.iteration, seen().reports.length], ['revision', 1, 1]);

  // Un cambio se hace con sus palabras, sin pasar por el chat.
  replies.push({ respuesta: 'Lo acorto.', cambia: ['pieza'] });
  send('Acorta el cierre');
  await ctx.queue.work('chat');
  assert.equal(ctx.store.getItem(id)?.status, 'ajustes');
  assert.equal(seen().writable, false, 'mientras lo hace se le escribe a su ejecución');
  await ctx.queue.work();
  assert.match(turns.at(-1)?.prompt ?? '', /Acorta el cierre/);
  assert.deepEqual([ctx.store.getItem(id)?.iteration, seen().asked, seen().origin], [2, 'Acorta el cierre', null]);
  assert.equal(ctx.store.conversations.messages('principal-squai').length, 0, 'nada de esto entra al chat');
  const read = readWork(ctx, 'squai', { pieza: id }) as { hablo_con_la_persona: { escribio: string }[] };
  assert.deepEqual(read.hablo_con_la_persona.map(({ escribio }) => escribio), ['¿Por qué abriste así?', 'Acorta el cierre'], 'el coordinador lo encuentra si lo busca');

  // Sin su sesión ya no hay a quién escribirle.
  state.lost = true;
  send('¿Sigues ahí?');
  await ctx.queue.work('chat');
  assert.deepEqual([seen().letters.at(-1)?.status, seen().writable], ['fallido', false]);
  assert.throws(() => send('¿Hola?'), /Pídelo en el chat/);
});

test('si pide otro copy, cambia el copy y el video queda igual', async () => {
  const { ctx, id, replies, turns, send, seen, piece, copy } = await delivered();
  const before = copy();
  replies.push({ respuesta: 'Lo cambio.', cambia: ['copy'] });
  send('El copy, más corto');
  await ctx.queue.work('chat');
  await ctx.queue.work();
  assert.deepEqual([piece().status, piece().iteration], ['revision', 2]);
  assert.notEqual(copy(), before);
  assert.equal(turns.at(-1)?.writable, undefined, 'no volvió a componer');
  assert.deepEqual([seen().order, seen().origin], [seen().letters[0].key, null], 'lo último que se pidió es ese mensaje');

  // Si pide las dos cosas, cambian las dos.
  replies.push({ respuesta: 'Cambio ambos.', cambia: ['pieza', 'copy'] });
  const last = copy();
  send('Otro cierre y otro copy');
  await ctx.queue.work('chat');
  await ctx.queue.work();
  assert.ok(turns.at(-1)?.writable);
  assert.notEqual(copy(), last);
  assert.deepEqual([ctx.store.getItem(id)?.iteration, seen().asked, seen().order], [3, 'Otro cierre y otro copy', seen().letters[1].key]);
});

test('lo que responde no se pierde si la pieza se aprobó mientras tanto: dice que el cambio no se hizo', async () => {
  const { ctx, id, clock, replies, send, seen, piece } = await delivered();
  replies.push(async () => {
    lifecycle.edit(ctx, id, { status: 'aprobada', scheduled_at: new Date(clock.current.getTime() + 86_400_000).toISOString() });
    return { respuesta: 'Lo acorto.', cambia: ['pieza'] };
  });
  send('Acorta el cierre');
  await ctx.queue.work('chat');
  assert.deepEqual([piece().status, piece().annotations], ['aprobada', []]);
  assert.deepEqual(seen().letters.map(({ status, answer, changes }) => [status, answer, changes]), [['sin-aplicar', 'Lo acorto.', false]]);
});

test('un ajuste confirmado mientras responde espera su turno en la sesión, y lo que se pidió ahí queda sin hacer', async () => {
  const { ctx, id, replies, turns, send, seen, piece } = await delivered();
  let revision: Promise<unknown> = Promise.resolve();
  replies.push(async () => {
    lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Más contraste' }] });
    const before = turns.length;
    revision = ctx.queue.work();
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(turns.length, before, 'la corrección no empieza en la misma sesión');
    return { respuesta: 'Lo acorto.', cambia: ['pieza'] };
  });
  send('Acorta el cierre');
  await ctx.queue.work('chat');
  await revision;
  assert.equal(piece().iteration, 2);
  assert.match(turns.at(-1)?.prompt ?? '', /Más contraste/);
  assert.deepEqual(seen().letters.map(({ status, answer }) => [status, answer]), [['sin-aplicar', 'Lo acorto.']]);
});

test('si algo sale de la memoria, no se retoma una sesión que lo recuerda', async () => {
  const { ctx, send, seen } = await delivered();
  ctx.store.memory.advance('squai');
  assert.equal(seen().writable, false);
  assert.throws(() => send('¿Por qué abriste así?'), /Pídelo en el chat/);
});

test('la respuesta que se espera se puede detener', async () => {
  const { ctx, id, send, seen } = await delivered();
  send('¿Por qué abriste así?');
  await letters.stop(ctx, 'squai', id);
  assert.deepEqual([seen().letters[0].status, seen().writable], ['fallido', true]);
  await letters.stop(ctx, 'squai', id);
});

test('una versión que no hizo el productor no dice que se le pidió', async () => {
  const { ctx, id, seen } = await delivered();
  ctx.store.updateItem(id, { iteration: 2 });
  assert.deepEqual([seen().asked, seen().origin, seen().reports.map(({ version }) => version)], [null, null, [1]]);
});
