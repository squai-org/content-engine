import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { createStore } from '../src/server/db.ts';
import type { ConversationView, Profile } from '../src/server/domain.ts';
import { createContext } from '../src/server/wiring.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { login, setup, useTool } from './support.ts';

test('el alta desde el chat corrige, descarta y crea una sola vez un perfil vacío recuperable tras reiniciar', async () => {
  let name = 'Borrador';
  let result: { propuesta?: string; error?: string } = {};
  const { ctx: base } = setup(async (input) => {
    if (name) result = await useTool(input, 'proponer_alta_perfil', { nombre: name, tipo: 'empresa' });
    return { respuesta: 'Revisa el alta.', piezas: [] };
  });
  const db = join(base.config.dataDir, 'alta.sqlite');
  const { queue: _queue, ...parts } = base;
  let ctx = createContext({ ...parts, store: createStore(db, base.now) });
  let app = createApp(ctx);
  let cookie = await login(app);
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const response = await app.request(`/api${path}`, { method, headers: { cookie }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const origin = '/profiles/squai';
  const started = await call(`${origin}/conversations`, 'POST', { text: 'Quiero crear Borrador', key: 'alta-perfil-1' });
  const thread = `${origin}/conversations/${started.body.id}`;
  await ctx.queue.work('chat');
  const first = result.propuesta;
  const cards = async () => ((await call(thread)).body as ConversationView).messages.flatMap(({ cards }) => cards);
  const action = (id: string | undefined, verb: string) => call(`${origin}/proposals/${id}/${verb}`, 'POST');
  assert.ok(first, result.error);
  assert.equal((await cards())[0]?.status, 'propuesta');
  assert.equal((await call('/profiles/borrador')).status, 404);

  name = 'Taller Norte';
  await call(`${thread}/messages`, 'POST', { text: 'Corrige el nombre a Taller Norte', key: 'alta-perfil-2' });
  await ctx.queue.work('chat');
  assert.equal((await action(first, 'confirm')).status, 409);
  assert.equal((await action(result.propuesta, 'discard')).body.status, 'descartada');
  assert.equal((await action(result.propuesta, 'confirm')).status, 409);
  assert.equal((await call('/profiles/taller-norte')).status, 404);

  await call(`${thread}/messages`, 'POST', { text: 'Prepara el alta de Taller Norte de nuevo', key: 'alta-perfil-3' });
  await ctx.queue.work('chat');
  const created = result.propuesta;
  await Promise.all([action(created, 'confirm'), action(created, 'confirm')]);
  assert.equal((await action(created, 'confirm')).body.status, 'confirmada');
  assert.equal(((await call('/profiles')).body as Profile[]).filter(({ id }) => id === 'taller-norte').length, 1);

  name = 'Táller Norte';
  await call(`${thread}/messages`, 'POST', { text: 'Crea otro perfil con el mismo nombre', key: 'alta-perfil-4' });
  await ctx.queue.work('chat');
  assert.match(result.error ?? '', /Ya existe un perfil con ese nombre/);
  assert.equal((await cards()).length, 3);

  ctx = createContext({ ...parts, workspace: createWorkspace(join(base.config.dataDir, 'workspace')), store: createStore(db, base.now) });
  app = createApp(ctx);
  cookie = await login(app);
  const profile = '/profiles/taller-norte';
  const { body } = await call(profile);
  assert.equal(body.name, 'Taller Norte');
  assert.equal(body.type, 'empresa');
  assert.equal(body.active, false);
  assert.deepEqual((await call(`${profile}/taxonomy`)).body, {
    pillars: [], services: [], funnel: [], ctas: [], hooks: [], situations: [],
  });
  assert.equal((await call('/files/bases/personajes.md?profile=taller-norte')).status, 404);
  for (const file of (await call('/files/bases?profile=taller-norte')).body as string[]) {
    const { content } = (await call(`/files/bases/${file}?profile=taller-norte`)).body as { content: string };
    assert.doesNotMatch(content, /squai|sofi/i, file);
  }
  assert.equal((await call('/files/redes/instagram.md?profile=taller-norte')).status, 200);
  assert.deepEqual((await call(`${profile}/conversations`)).body, []);
  name = '';
  const next = await call(`${profile}/conversations`, 'POST', { text: '¿Qué puedo consultar?', key: 'nuevo-perfil-1' });
  assert.equal(next.status, 201);
  await ctx.queue.work('chat');
  const recovered = await call(`${profile}/conversations/${next.body.id}`);
  assert.equal(recovered.body.messages.at(-1)?.text, 'Revisa el alta.');
});
