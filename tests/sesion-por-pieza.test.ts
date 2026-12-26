// El productor continúa la sesión de su pieza para corregirla o para reintentar. Es de una sola pieza y un solo perfil, y si
// se pierde, el trabajo se rehace desde lo guardado.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as chat from '../src/server/chat.ts';
import type { Context } from '../src/server/context.ts';
import { type Item, LimitReachedError, SessionLostError } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { copies, reach, setup, VIDEO_HTML } from './support.ts';

const usage = (cost_usd: number, session_id: string) => ({ cost_usd, session_id, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1 });

/** Un productor que guarda sesiones como Claude Code: `react` puede hacer fallar un turno de composición. */
function world(react: (input: ExecutorInput, turn: number) => void = () => {}) {
  const composed: ExecutorInput[] = [];
  const env = setup(async (input) => {
    if (!input.writable) return {};
    composed.push(input);
    writeFileSync(join(input.writable, 'index.html'), VIDEO_HTML);
    input.onSession?.(input.session?.resume ?? `sesion-${composed.length}`);
    input.onUsage?.(usage(0.5, 'x'));
    react(input, composed.length);
    return { copies: copies('Copy'), revision: 'ok', learning: '', learning_scope: 'formato' };
  });
  return { ...env, composed };
}

async function correct(ctx: Context, id: string, text: string): Promise<Item> {
  lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 'general', text }] });
  await ctx.queue.work();
  return ctx.store.getItem(id) as Item;
}

test('corregir una pieza continúa la sesión en que se compuso, con las anotaciones y sin repetir las bases', async () => {
  const { ctx, composed } = world();
  const item = await reach(ctx, 'revision', { title: 'Una idea', format: 'motion' });
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.deepEqual(composed[0].session, { resume: null, spentUsd: 0 });
  assert.match(composed[0].prompt, /<base nombre="voz-y-tono.md">/);

  assert.equal((await correct(ctx, item.id, 'El cierre se corta')).iteration, 2);
  assert.deepEqual(composed[1].session, { resume: 'sesion-1', spentUsd: 0.5 });
  assert.match(composed[1].prompt, /El cierre se corta/);
  assert.doesNotMatch(composed[1].prompt, /<base nombre="voz-y-tono.md">/);

  await correct(ctx, item.id, 'Otra más');
  assert.deepEqual(composed[2].session, { resume: 'sesion-1', spentUsd: 1 }, 'lo ya cobrado no se cobra otra vez');
});

test('si la sesión se perdió, la corrección se rehace desde lo guardado y abre otra', async () => {
  const { ctx, composed } = world((input) => {
    if (input.session?.resume === 'sesion-1') throw new SessionLostError('No conversation found with session ID: sesion-1');
  });
  const { id } = await reach(ctx, 'revision', { title: 'Una idea', format: 'motion' });
  const revised = await correct(ctx, id, 'El cierre se corta');
  assert.equal(revised.iteration, 2, revised.error ?? '');
  assert.equal(composed.length, 3);
  assert.deepEqual(composed[2].session, { resume: null, spentUsd: 0 });
  assert.match(composed[2].prompt, /<base nombre="voz-y-tono.md">/);
  assert.match(composed[2].prompt, /El cierre se corta/);
  await correct(ctx, id, 'Otra más');
  assert.equal(composed[3].session?.resume, 'sesion-3');
});

test('al llegar a un tope el trabajo queda, y reintentar sigue en la misma sesión y la misma carpeta', async () => {
  const { ctx, composed } = world((_, turn) => {
    if (turn === 1) throw new LimitReachedError('El agente alcanzó su tope de turnos sin terminar (60 turnos).');
  });
  const { id, status, error } = await reach(ctx, 'revision', { title: 'Una idea', format: 'motion' });
  assert.equal(status, 'error');
  assert.match(error ?? '', /tope de turnos/);
  assert.equal(composed.length, 1, 'la cola no lo repite sola');

  lifecycle.requestRun(ctx, 'produce', id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(id)?.status, 'revision');
  assert.equal(composed[1].session?.resume, 'sesion-1');
  assert.equal(composed[1].writable, composed[0].writable);
});

test('otro fallo no abre una sesión nueva: se pagaría dos veces', async () => {
  const { ctx, composed } = world((_, turn) => {
    if (turn === 2) throw new Error('Claude devolvió un error.');
  });
  const { id } = await reach(ctx, 'revision', { title: 'Una idea', format: 'motion' });
  await correct(ctx, id, 'El cierre se corta');
  assert.equal(composed.length, 2);
});

test('una sesión nunca pasa a otra pieza ni a otro perfil, y termina con su pieza', async () => {
  const { ctx, composed } = world();
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  const first = await reach(ctx, 'revision', { title: 'Una', format: 'motion' });
  await reach(ctx, 'revision', { title: 'Dos', format: 'motion' });
  await reach(ctx, 'revision', { title: 'De Ana', format: 'motion', profile_id: 'ana' });
  assert.deepEqual(composed.map(({ session }) => session?.resume), [null, null, null]);
  assert.equal(ctx.store.sessions.get({ item_id: first.id, profile_id: 'ana', agent: 'productor' }), null);
  assert.ok(ctx.store.sessions.get({ item_id: first.id, profile_id: 'squai', agent: 'productor' }));
  await lifecycle.remove(ctx, first.id);
  assert.equal(ctx.store.sessions.get({ item_id: first.id, profile_id: 'squai', agent: 'productor' }), null);
});

test('volver a una versión anterior empieza otra sesión: la de antes habla de un trabajo que ya no está', async () => {
  const { ctx, composed } = world();
  const { id } = await reach(ctx, 'revision', { title: 'Una idea', format: 'motion' });
  await correct(ctx, id, 'El cierre se corta');
  lifecycle.reproduceVersion(ctx, id, 1);
  await ctx.queue.work();
  await correct(ctx, id, 'Otra más');
  assert.equal(composed.at(-1)?.session?.resume, null);
});

test('la pieza sigue su sesión mientras conserve sus instrucciones; con otras, empieza de nuevo', async () => {
  const { ctx, composed } = world();
  const { id } = await reach(ctx, 'revision', { title: 'Una idea', format: 'motion' });
  const files = ctx.workspace.files(null);
  files.write('agents', 'productor.md', `${files.read('agents', 'productor.md')}\nHabla de usted.\n`, 'archivos');
  await correct(ctx, id, 'El cierre se corta');
  assert.equal(composed[1].session?.resume, 'sesion-1', 'lo aprobado conserva las suyas');
  ctx.store.updateItem(id, { insumos: null });
  await correct(ctx, id, 'Otra vez');
  assert.equal(composed[2].session?.resume, null);
  assert.match(composed[2].prompt, /<base nombre="voz-y-tono.md">/);
});

test('un turno del chat que falla también cuenta lo que gastó su sesión', async () => {
  const sessions: ExecutorInput['session'][] = [];
  const { ctx } = setup(async (input) => {
    sessions.push(input.session);
    input.onUsage?.(usage(0.2, 'hilo-1'));
    if (sessions.length === 2) throw new LimitReachedError('tope');
    return { respuesta: 'Hola', piezas: [] };
  });
  const { id } = chat.start(ctx, 'squai', { text: 'Hola', key: 'clave-uno-1' });
  await ctx.queue.work('chat');
  for (const key of ['clave-dos-2', 'clave-tres-3']) {
    chat.send(ctx, 'squai', id, { text: 'Sigue', key });
    await ctx.queue.work('chat');
  }
  assert.deepEqual(sessions.map((session) => [session?.resume, Number(session?.spentUsd?.toFixed(2))]), [[null, 0], ['hilo-1', 0.2], ['hilo-1', 0.4]]);
});

test('el chat cobra cada turno una sola vez', async () => {
  const sessions: ExecutorInput['session'][] = [];
  const { ctx } = setup(async (input) => {
    sessions.push(input.session);
    input.onUsage?.(usage(0.2, 'hilo-1'));
    return { respuesta: 'Hola', piezas: [] };
  });
  const { id } = chat.start(ctx, 'squai', { text: 'Hola', key: 'clave-uno-1' });
  await ctx.queue.work('chat');
  for (const key of ['clave-dos-2', 'clave-tres-3']) {
    chat.send(ctx, 'squai', id, { text: 'Sigue', key });
    await ctx.queue.work('chat');
  }
  assert.deepEqual(sessions.map((session) => [session?.resume, Number(session?.spentUsd?.toFixed(2))]), [[null, 0], ['hilo-1', 0.2], ['hilo-1', 0.4]]);
});
