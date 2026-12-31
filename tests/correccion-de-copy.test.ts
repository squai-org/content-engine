import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { currentFigures, type ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { activate, copies, login, proposal, setup, slide } from './support.ts';

const carousel = { ...proposal, slides: [slide, { ...slide, title: 'Qué delegar' }, { ...slide, title: 'Cierre' }] };

/** Una pieza en revisión. Quien la produce responde `carousel`; quien la corrige, lo que diga `revise`. */
async function inReview(revise: (input: ExecutorInput) => object, produced: object = carousel) {
  const env = setup(async (input) => (input.agent === 'productor' ? structuredClone(produced) : revise(input)));
  const { ctx } = env;
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  activate(ctx);
  const { id } = lifecycle.create(ctx, { title: 'Mito del reemplazo', format: 'carrusel' });
  await ctx.queue.work();
  const call = (method: string, path: string, body: object = {}) =>
    app.request(`/api/${path}`, { method, headers, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) });
  const read = async () => (await (await call('GET', `items/${id}`)).json()) as ItemView;
  const correct = async (text: string) => {
    assert.equal((await call('PATCH', `items/${id}`, { status: 'ajustes', annotations: [{ target: 'copy', text }] })).status, 200);
    await ctx.queue.work();
    return read();
  };
  return { ...env, id, call, read, correct };
}

test('corregir solo el copy conserva la declaración y el aviso de la lámina intacta sin reintentar', async () => {
  let revisions = 0;
  const figures = [{ text: '17 sedes', source: 'ausente.md' }];
  const { correct, ctx, id } = await inReview(
    () => {
      revisions++;
      return { ...carousel, copies: copies('Copy reescrito.'), figures: [] };
    },
    { ...carousel, figures, slides: carousel.slides.map((entry) => ({ ...entry, body: '17 sedes' })) },
  );
  const after = await correct('Más corto.');
  assert.deepEqual([revisions, after.iteration, after.publications?.[0].copy], [1, 2, 'Copy reescrito.']);
  assert.deepEqual(after.spec?.figures, figures);
  assert.equal(currentFigures(ctx.store.listEvents(id)), '17 sedes');
});

test('un copy corregido con una cifra sin respaldo se pide otra vez', async () => {
  const prompts: string[] = [];
  const { correct } = await inReview(({ prompt }) => {
    prompts.push(prompt);
    return { ...carousel, copies: copies('Ahorra un 37 % del tiempo.'), figures: [{ text: '37 %', source: 'ausente.md' }] };
  });
  await correct('Con un dato.');
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /Cifras sin respaldo[^"]*"37 %"\./);
});

test('regenerar una sola parte ya no existe: su ruta no responde y la que quedó en cola no toca la pieza', async () => {
  let revisions = 0;
  const { ctx, id, call, read } = await inReview(() => {
    revisions++;
    return { ...carousel, copies: copies('Copy reescrito.') };
  });
  assert.equal((await call('POST', `items/${id}/regenerate`, { target: 'copy' })).status, 404);

  // Como la dejó encolada una versión anterior: la pieza en ajustes y la parte en la ejecución.
  const before = await read();
  ctx.store.updateItem(id, { annotations: [{ target: 'copy', text: 'Más corto.' }] });
  const old = ctx.store.enqueue('revise', 'revisor', id, 'copy')!.id;
  ctx.store.setStatus(id, 'ajustes', null);
  await ctx.queue.work();

  const after = await read();
  assert.deepEqual([after.status, after.iteration, after.annotations, revisions], ['revision', before.iteration, [{ target: 'copy', text: 'Más corto.' }], 0]);
  assert.deepEqual([after.publications?.[0].copy, after.assets], [before.publications?.[0].copy, before.assets]);
  assert.ok(after.events?.some(({ kind, detail }) => kind === 'aviso' && /ya no existe/.test(detail)));

  // Volver a correrla hace la corrección anotada.
  assert.equal((await call('POST', `jobs/${old}/rerun`)).status, 200);
  assert.equal(ctx.store.listItemJobs(id).at(-1)?.target, null);
  await ctx.queue.work();
  assert.deepEqual([(await read()).iteration, revisions], [before.iteration + 1, 1]);
});

test('reintentar una regeneración que falló antes devuelve la pieza a revisión con el aviso', async () => {
  const { ctx, id, call, read } = await inReview(() => assert.fail('no corre ningún agente'));
  const old = ctx.store.enqueue('revise', 'revisor', id, 'copy')!.id;
  ctx.store.failJob(old, 'Se cortó');
  ctx.store.setStatus(id, 'error', 'Se cortó');
  assert.equal((await call('POST', `items/${id}/run`, { action: 'produce' })).status, 200);
  await ctx.queue.work();
  const { status, iteration, events } = await read();
  assert.deepEqual([status, iteration], ['revision', 1]);
  assert.ok(events?.some(({ kind, detail }) => kind === 'aviso' && /ya no existe/.test(detail)));
});
