/** Un texto de LinkedIn que sale de una versión exacta de un carrusel (#297), desde el chat y la API. IA simulada y sin envíos. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Card, ConversationView, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { linkedinAccount, login, PHOTO, setup, slide, useTool } from './support.ts';

type Assignment = Extract<Card, { type: 'encargo' }>;
const written = (copy = 'Un texto nuevo.') => ({ title: 'Derivada', copy, first_comment: '', motivo: 'Parte del carrusel.', aclaracion: '', fuentes: [], figures: [] as { text: string; source: string }[] });

async function scene() {
  let orders: Record<string, unknown>[] = [];
  const replies: { error?: string; encargo?: string; ya_existia?: boolean }[] = [];
  const prompts: string[] = [];
  const agents = { writer: (_input: ExecutorInput): unknown => written() };
  const env = setup(async (input) => {
    if (input.agent !== 'coordinador') {
      prompts.push(input.prompt);
      return agents.writer(input);
    }
    for (const order of orders) replies.push(await useTool(input, 'encargar_texto', { encargo: 'Un texto desde el carrusel', referencias: [], ...order }));
    return { respuesta: 'Va.', piezas: [] };
  });
  const { ctx, clock } = env;
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana', 'squai');
  ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
  for (const { id } of ctx.store.listHooks()) ctx.store.updateHook(id, { enabled: false });
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: unknown) =>
    (await app.request(`/api/${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json();

  const file = (asset: string) => join(ctx.config.dataDir, 'media', asset);
  /** Una versión nueva de un carrusel, con dos láminas en disco. */
  const version = (id: string, iteration: number) => {
    clock.advance(1000);
    const assets = [1, 2].map((number) => `${id}/v${iteration}-${number}.jpg`);
    for (const asset of assets) {
      mkdirSync(dirname(file(asset)), { recursive: true });
      writeFileSync(file(asset), Buffer.from(PHOTO.split(',')[1], 'base64'));
    }
    const spec = { template: '', script: '', slides: [1, 2].map((number) => ({ ...slide, title: `Lámina ${number} de la versión ${iteration}` })) };
    ctx.store.addItemVersion(id, { iteration, spec, insumos: null, music_id: null, replay: null, assets });
    ctx.store.updateItem(id, { iteration, spec, assets });
    ctx.store.setStatus(id, 'revision', null);
    clock.advance(1000);
  };
  const approve = (id: string) => lifecycle.edit(ctx, id, { status: 'aprobada', scheduled_at: new Date(ctx.now().getTime() + 86_400_000).toISOString() });
  const carousel = (profile = 'squai') => {
    const { id } = ctx.store.createItem({ title: 'Inventario al día', format: 'carrusel', profile_id: profile }, [{ profile_id: profile, network: 'instagram' }]);
    ctx.store.updatePublication(id, profile, 'instagram', { copy: 'El copy del carrusel.', first_comment: 'El comentario del original.' });
    version(id, 1);
    return id;
  };
  let keys = 0;
  /** La persona pide los textos y el coordinador los encarga. */
  const ask = async (...asked: Record<string, unknown>[]) => {
    orders = asked;
    replies.length = 0;
    const thread = (await api('POST', 'profiles/squai/conversations', { text: 'Un texto', key: `derivada-${++keys}`, refs: [] })) as ConversationView;
    await ctx.queue.work('chat');
    return { thread: thread.id, replies: [...replies] };
  };
  const cards = async (thread: string) => ((await api('GET', `profiles/squai/conversations/${thread}`)) as ConversationView).messages.flatMap((message) => message.cards) as Assignment[];
  const texts = () => ctx.store.listItems().filter(({ format }) => format === 'texto');
  const view = (id: string): Promise<ItemView> => api('GET', `items/${id}`);
  return { ...env, api, agents, prompts, file, version, approve, carousel, ask, cards, texts, view };
}

const cite = (id: string, version: number) => `pieza:${id}-v${version}`;

test('sale de la versión aprobada que se citó, aunque el carrusel ya tenga otra, y nace sin nada del original', async () => {
  const { ctx, carousel, approve, version, ask, texts, view, prompts } = await scene();
  const id = carousel();
  approve(id);
  version(id, 2);
  const before = ctx.store.getItem(id);

  const { thread, replies } = await ask({ origen: cite(id, 1), referencias: [`piezas:${id}`] });
  assert.equal(replies[0].error, undefined);
  await ctx.queue.work('encargo');
  const [text] = texts();
  assert.match(prompts[0], /Lámina 1 de la versión 1/);
  assert.doesNotMatch(prompts[0], /de la versión 2/);
  assert.match(prompts[0], /Imagen 2: /);

  assert.deepEqual([text.status, text.scheduled_at, text.conversation_id, text.assets], ['revision', null, thread, []]);
  const [publication, ...others] = ctx.store.listPublications(text.id);
  assert.deepEqual([others.length, publication.network, publication.copy, publication.first_comment, publication.permalink, publication.approved_account], [0, 'linkedin', 'Un texto nuevo.', '', null, null]);

  assert.deepEqual((await view(text.id)).links, { source: { id, title: 'Inventario al día', version: 1 }, derived: [] });
  assert.deepEqual((await view(id)).links, { source: null, derived: [{ id: text.id, title: 'Derivada', version: 1 }] });
  // Trabajar en la derivada no toca el carrusel.
  lifecycle.editPublication(ctx, text.id, 'squai', 'linkedin', { copy: 'Lo cambié.' });
  approve(text.id);
  assert.deepEqual(ctx.store.getItem(id), before);
  await lifecycle.remove(ctx, text.id);
  assert.deepEqual(ctx.store.getItem(id), before);
  assert.deepEqual((await view(id)).links, { source: null, derived: [] });
});

test('se rechaza lo que no dice una versión exacta, lo ajeno y lo que nadie aprobó', async () => {
  const { carousel, approve, version, ask, cards, texts } = await scene();
  const own = carousel();
  approve(own);
  version(own, 2);
  const foreign = carousel('ana');
  approve(foreign);
  const { thread, replies } = await ask(
    { origen: own }, { origen: `${cite(own, 1)} ${cite(foreign, 1)}` }, { origen: 'Inventario al día' }, { origen: cite(foreign, 1) }, { origen: cite(own, 2) }, { origen: cite(own, 7) },
  );
  const expected = [/versión exacta/, /versión exacta/, /versión exacta/, /no está en este perfil/, /versión 2 .* no está aprobada/, /ya no se conserva la versión 7/];
  assert.equal(replies.length, expected.length);
  expected.forEach((reason, index) => assert.match(replies[index].error ?? '', reason));
  assert.doesNotMatch(replies[3].error ?? '', /Inventario/);
  assert.deepEqual([(await cards(thread)).length, texts().length], [0, 0]);
});

test('un reintento o un reinicio recuperan la misma derivada, y un pedido nuevo hace otra', async () => {
  const { ctx, agents, carousel, approve, ask, cards, api, texts, view } = await scene();
  const id = carousel();
  approve(id);
  agents.writer = () => { throw new Error('se cortó'); };
  const { thread } = await ask({ origen: cite(id, 1) });
  await ctx.queue.work('encargo');
  const [failed] = await cards(thread);
  assert.deepEqual([failed.status, texts().length], ['fallido', 0]);

  agents.writer = () => written();
  await api('POST', `profiles/squai/assignments/${failed.id}/retry`);
  await ctx.queue.work('encargo');
  const [done] = await cards(thread);
  assert.deepEqual([done.id, done.status, done.piece?.id], [failed.id, 'hecho', texts()[0].id]);

  // El servidor se cayó tras guardar: la misma ejecución vuelve a la cola.
  const job = ctx.store.coordination.assignment('squai', done.id)!.job_id;
  const { runAssignment } = await import('../src/server/assignments.ts');
  await runAssignment({ ctx, job: ctx.store.getJob(job)! });
  assert.equal(texts().length, 1);
  assert.equal((await view(texts()[0].id)).links?.source?.version, 1);

  await ask({ origen: cite(id, 1) });
  await ctx.queue.work('encargo');
  assert.deepEqual([texts().length, (await view(id)).links?.derived.length], [2, 2]);
});

test('si el original se retira mientras se escribe no se crea nada, y retirado después no deja su título', async () => {
  const { ctx, agents, carousel, approve, ask, cards, texts, view } = await scene();
  const lost = carousel();
  approve(lost);
  const { thread } = await ask({ origen: cite(lost, 1) });
  agents.writer = async () => { await lifecycle.remove(ctx, lost); return written(); };
  await ctx.queue.work('encargo');
  const [failed] = await cards(thread);
  assert.deepEqual([failed.status, texts().length], ['fallido', 0]);
  assert.match(failed.error ?? '', /ya no|no está en este perfil/);

  const id = carousel();
  approve(id);
  agents.writer = async (input) => { await useTool(input, 'abrir', { id: `piezas:${id}` }); return written(); };
  const { thread: second } = await ask({ origen: cite(id, 1) });
  await ctx.queue.work('encargo');
  await lifecycle.remove(ctx, id);
  const seen = await view(texts()[0].id);
  assert.deepEqual(seen.links, { source: null, derived: [] });
  assert.doesNotMatch(JSON.stringify([seen.links, (await cards(second))[0].used]), /Inventario/);
});

test('lo publicado sirve después de su limpieza; si le falta una lámina se dice cuál versión recuperar', async () => {
  const { ctx, clock, file, carousel, version, approve, ask, texts } = await scene();
  const id = carousel();
  approve(id);
  version(id, 2);
  approve(id);
  ctx.store.updatePublication(id, 'squai', 'instagram', { status: 'publicada', assets: ctx.store.getItem(id)!.assets });
  ctx.store.setStatus(id, 'publicada', null);
  ctx.store.updateItem(id, { finished_at: ctx.now().toISOString() });
  clock.advance(365 * 86_400_000);
  ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
  assert.deepEqual(lifecycle.purgeFinished(ctx), [id]);
  assert.ok(!existsSync(file(`${id}/v1-1.jpg`)));

  const first = await ask({ origen: cite(id, 1) }, { origen: cite(id, 2) });
  assert.match(first.replies[0].error ?? '', /ya no se conserva la versión 1/);
  assert.equal(first.replies[1].error, undefined);
  await ctx.queue.work('encargo');
  assert.equal(texts().length, 1);

  rmSync(file(`${id}/v2-2.jpg`));
  const { replies } = await ask({ origen: cite(id, 2) });
  assert.match(replies[0].error ?? '', /versión 2 .* le faltan 1 de sus 2 láminas/);
});

test('una cifra que solo está en el carrusel no queda respaldada por él', async () => {
  const { ctx, agents, carousel, approve, ask, cards, texts } = await scene();
  const id = carousel();
  approve(id);
  agents.writer = () => ({ ...written('Ahorra 37 % del tiempo.'), figures: [{ text: '37 %', source: cite(id, 1) }] });
  const { thread } = await ask({ origen: cite(id, 1) });
  await ctx.queue.work('encargo');
  const [card] = await cards(thread);
  assert.deepEqual([card.status, texts().length], ['aclaracion', 0]);
  assert.match(card.question ?? '', /37 %/);
});
