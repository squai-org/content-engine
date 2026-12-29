// El agente ve lo último que hizo el perfil (gancho, estructura e imagen), no solo sus títulos, para no repetirse.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as assignments from '../src/server/assignments.ts';
import * as chat from '../src/server/chat.ts';
import type { Context } from '../src/server/context.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import * as profiles from '../src/server/profiles.ts';
import { proposal, setup, useTool } from './support.ts';

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('imagen')]);

/** Una pieza ya producida, con su imagen en disco. */
function produced(ctx: Context, profile_id: string, title: string, hook: string) {
  const { id } = ctx.store.createItem({ title, format: 'carrusel', profile_id }, [{ profile_id, network: 'instagram' }]);
  const asset = `${id}/v1-lamina-1.jpg`;
  const path = mediaFolder(ctx.config).path(asset);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JPG);
  ctx.store.updateItem(id, { hook, assets: [asset], iteration: 1, status: 'revision', spec: { template: '', script: '', slides: [{ kicker: '', title: `Portada de ${title}`, body: '' }, { kicker: '', title: 'Tres pasos', body: '' }] } } as never);
  ctx.store.updatePublication(id, profile_id, 'instagram', { copy: `Así abre ${title}.\n\nY sigue.` });
  return { id, path };
}

function world() {
  const inputs: ExecutorInput[] = [];
  const env = setup(async (input) => {
    inputs.push(input);
    if (input.agent === 'coordinador') return { respuesta: 'Va', piezas: [] };
    return input.agent === 'planner' ? { items: [], research: '', aclaracion: '¿Para quién?', idea: null } : structuredClone(proposal);
  });
  profiles.create(env.ctx, { name: 'Ana', type: 'persona' });
  const own = produced(env.ctx, 'squai', 'El freno', 'Miedo');
  const other = produced(env.ctx, 'ana', 'Lo de Ana', 'Duda');
  return { ...env, inputs, own, other };
}

test('al proponer una pieza, el productor recibe cómo abrió, cómo se armó y la imagen de las últimas del perfil', async () => {
  const { ctx, inputs, own } = world();
  const { id } = lifecycle.create(ctx, { title: 'Otra idea', format: 'carrusel' });
  await ctx.queue.work();
  const [{ prompt, dirs }] = inputs;
  for (const known of ['Miedo', 'Así abre El freno.', 'Portada de El freno', 'Tres pasos', JSON.stringify(own.path)]) assert.ok(prompt.includes(known), known);
  assert.doesNotMatch(prompt, /no repita su composición/);
  assert.ok(dirs?.includes(dirname(own.path)), 'puede abrir la imagen');
  assert.doesNotMatch(prompt, /Lo de Ana/);
  assert.doesNotMatch(prompt, new RegExp(`"id":"${id}"`), 'no es su propia pieza');
});

test('la parrilla de la semana también las tiene', async () => {
  const { ctx, inputs, own } = world();
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  const planner = inputs.find(({ prompt }) => prompt.includes('Planifica la parrilla de squai')) as ExecutorInput;
  assert.ok(planner.prompt.includes('Tres pasos') && planner.prompt.includes(JSON.stringify(own.path)));
  assert.doesNotMatch(planner.prompt, /no repita su composición/);
  assert.ok(planner.dirs?.includes(dirname(own.path)));
  assert.doesNotMatch(planner.prompt, /Lo de Ana/);
});

test('quien responde un encargo las recibe y las abre con su imagen, solo las de su perfil', async () => {
  const opened: Record<string, unknown>[] = [];
  let next: (input: ExecutorInput) => Promise<void> = async () => {};
  const env = setup(async (input) => {
    if (input.agent === 'coordinador') return { respuesta: 'Va', piezas: [] };
    await next(input);
    return { aclaracion: '¿Para quién?', idea: null };
  });
  const { ctx } = env;
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  const own = produced(ctx, 'squai', 'El freno', 'Miedo');
  const other = produced(ctx, 'ana', 'Lo de Ana', 'Duda');
  next = async (input) => {
    assert.ok(input.prompt.includes('Tres pasos') && input.prompt.includes(`piezas:${own.id}`));
    assert.ok(!input.prompt.includes(own.path), 'no lee archivos: la abre con su herramienta');
    assert.doesNotMatch(input.prompt, /Lo de Ana/);
    const server = input.servers?.find((candidate) => 'url' in candidate) as { url: string; headers: Record<string, string> };
    const response = await fetch(server.url, { method: 'POST', headers: { ...server.headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'abrir', arguments: { id: `piezas:${own.id}` } } }) });
    opened.push(...((await response.json()) as { result: { content: Record<string, unknown>[] } }).result.content);
    assert.match((await useTool(input, 'abrir', { id: `piezas:${other.id}` })).error, /No existe/);
  };
  const { id } = chat.start(ctx, 'squai', { text: 'Una idea', key: 'clave-uno-1' });
  await ctx.queue.work('chat');
  const [message] = ctx.store.conversations.messages(id);
  const { id: assignment } = assignments.assign(ctx, { profile_id: 'squai', conversation_id: id, message_id: message.id }, 'idea', { brief: 'Una idea', refs: [] });
  await ctx.queue.work('encargo');
  assert.equal(ctx.store.coordination.assignment('squai', assignment)?.status, 'aclaracion', ctx.store.coordination.assignment('squai', assignment)?.error ?? '');
  assert.deepEqual(opened.map(({ type }) => type), ['text', 'image']);
  assert.equal(opened[1].data, JPG.toString('base64'));
});
