import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { login, setup } from './support.ts';

/** Dos perfiles, la API con sesión y un coordinador falso que contesta lo mismo que le preguntan. */
async function scene() {
  const asked: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    asked.push(input);
    return { respuesta: 'Listo.', piezas: [] };
  });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(`/api/profiles/${path}`, {
      method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  let keys = 0;
  const say = async (path: string, text: string, key = `mensaje-${++keys}`) => {
    const sent = await api('POST', path, { text, key });
    await ctx.queue.work('chat');
    return sent;
  };
  return { ctx, asked, api, say };
}
const MAIN = 'squai/conversations/principal-squai';
const texts = ({ messages }: { messages: { text: string }[] }) => messages.map(({ text }) => text);

test('Principal se abre vacía antes del primer mensaje, sin guardar nada', async () => {
  const { ctx, api } = await scene();
  const { status, body } = await api('GET', MAIN);
  assert.equal(status, 200);
  assert.deepEqual(body, { id: 'principal-squai', profile_id: 'squai', title: 'Estudio', earlier: 0, record: null, messages: [] });
  assert.equal(ctx.store.conversations.get('squai', 'principal-squai'), null);
});

test('todo lo que se escribe en Principal queda en la misma conversación, y no aparece entre las demás', async () => {
  const { api, say, asked } = await scene();
  await say(`${MAIN}/messages`, 'Haz una story');
  const { body } = await say(`${MAIN}/messages`, '¿Cómo va?');
  assert.deepEqual(texts(body), ['Haz una story', 'Listo.', '¿Cómo va?']);
  assert.equal(asked.length, 2);
  await say('squai/conversations', 'Un tema aparte');
  const { body: list } = await api('GET', 'squai/conversations');
  assert.deepEqual(list.map(({ title }: { title: string }) => title), ['Un tema aparte']);
});

test('la que se abrió cuando se llamaba de otra forma se ve con el nombre de ahora', async () => {
  const { ctx, api } = await scene();
  const asked = { key: 'mensaje-de-antes', text: 'Hola', refs: [], attachments: [] };
  ctx.store.conversations.open('squai', 'Principal', asked, () => ctx.store.enqueue('chat', 'coordinador', null)!, 'principal-squai');
  assert.equal((await api('GET', MAIN)).body.title, 'Estudio');
});

test('cada perfil tiene la suya y no se llega a la de otro', async () => {
  const { api, say } = await scene();
  await say(`${MAIN}/messages`, 'Secreto de Squai');
  assert.deepEqual((await api('GET', 'ana/conversations/principal-ana')).body.messages, []);
  assert.equal((await api('GET', 'ana/conversations/principal-squai')).status, 404);
  assert.equal((await api('POST', 'ana/conversations/principal-squai/messages', { text: 'Hola', key: 'otra-clave' })).status, 404);
});

test('repetir el primer envío no lo duplica', async () => {
  const { say } = await scene();
  await say(`${MAIN}/messages`, 'Haz una story', 'misma-clave');
  const { status, body } = await say(`${MAIN}/messages`, 'Haz una story', 'misma-clave');
  assert.equal(status, 200);
  assert.deepEqual(texts(body), ['Haz una story', 'Listo.']);
});

test('de un hilo largo llega el final, desde una pregunta, y dice cuánto queda antes', async () => {
  const { api, say } = await scene();
  for (const text of ['uno', 'dos', 'tres']) await say(`${MAIN}/messages`, text);
  const all = (await api('GET', MAIN)).body;
  assert.equal(all.earlier, 0);
  assert.equal(all.messages.length, 6);
  const end = (await api('GET', `${MAIN}?ultimos=3`)).body;
  assert.deepEqual([end.earlier, ...texts(end)], [2, 'dos', 'Listo.', 'tres', 'Listo.']);
  // El mensaje que se busca siempre viene.
  const sought = (await api('GET', `${MAIN}?ultimos=1&mensaje=${all.messages[1].id}`)).body;
  assert.deepEqual([sought.earlier, sought.messages.length], [0, 6]);
  // Enviar devuelve la misma parte que se estaba viendo.
  const { body } = await say(`${MAIN}/messages?ultimos=1`, 'cuatro');
  assert.deepEqual([body.earlier, ...texts(body)], [6, 'cuatro']);
});
