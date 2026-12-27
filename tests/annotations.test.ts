import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { Executor } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { addColumn, createStore } from '../src/server/db.ts';
import { type ItemView, unrequestedSlideChanges } from '../src/server/domain.ts';
import { activate, copies, login, proposal, setup, slide } from './support.ts';

const fourSlides = {
  ...proposal,
  slides: [slide, { ...slide, title: 'Qué delegar' }, { ...slide, title: 'Cómo empezar' }, { ...slide, title: 'Cierre' }],
};

async function inReview(executor: Executor) {
  const { ctx } = setup(executor);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  activate(ctx);
  const created = await app.request('/api/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profile_id: 'squai', title: 'Mito del reemplazo', format: 'carrusel' }),
  });
  const { id } = (await created.json()) as { id: string };
  await ctx.queue.work();
  const patch = (body: unknown) =>
    app.request(`/api/items/${id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });
  const read = async () => (await (await app.request(`/api/items/${id}`, { headers })).json()) as ItemView;
  return { ctx, id, patch, read };
}

test('la API guarda las anotaciones por destino con la pieza', async () => {
  const { patch, read } = await inReview(async () => structuredClone(fourSlides));
  const annotations = [
    { target: 'copy', text: 'Más corto.' },
    { target: 2, text: 'Otro título.' },
  ];
  const saved = await patch({ annotations });
  assert.equal(saved.status, 200);
  assert.deepEqual((await read()).annotations, annotations);

  assert.equal((await patch({ annotations: [{ target: 'portada', text: 'x' }] })).status, 400);
  assert.equal((await patch({ annotations: [{ target: 5, text: 'x' }] })).status, 400);
  assert.deepEqual((await read()).annotations, annotations);
});

test('el revisor recibe la lista de anotaciones y la orden de cambiar solo esos destinos', async () => {
  const prompts: string[] = [];
  const { ctx, patch, read } = await inReview(async ({ prompt }) => {
    prompts.push(prompt);
    return structuredClone(fourSlides);
  });
  await patch({
    status: 'ajustes',
    annotations: [
      { target: 'copy', text: 'Más corto.' },
      { target: 2, text: 'Otro título.' },
    ],
  });
  await ctx.queue.work();
  assert.match(prompts[1], /- Copy: Más corto\.\n- Lámina 2: Otro título\./);
  assert.match(prompts[1], /Cambia solo los destinos anotados/);
  const item = await read();
  assert.equal(item.status, 'revision');
  assert.deepEqual(item.annotations, []);
  assert.ok(item.events?.some((event) => event.kind === 'ajustes' && /Lámina 2: Otro título\./.test(event.detail)));
});

test('una anotación libre de antes sigue funcionando como general', async () => {
  const prompts: string[] = [];
  const { ctx, patch, read } = await inReview(async ({ prompt }) => {
    prompts.push(prompt);
    return structuredClone(fourSlides);
  });
  await patch({ notes: 'Quita revolución.' });
  assert.deepEqual((await read()).annotations, [{ target: 'general', text: 'Quita revolución.' }]);
  await patch({ status: 'ajustes' });
  await ctx.queue.work();
  assert.match(prompts[1], /- General: Quita revolución\./);
});

test('si el revisor cambia una lámina no anotada, esa lámina sigue como estaba', async () => {
  let calls = 0;
  const { ctx, patch, read } = await inReview(async () => {
    calls += 1;
    if (calls === 1) return structuredClone(fourSlides);
    const slides = structuredClone(fourSlides.slides);
    slides[1].title = 'Título nuevo';
    slides[2].body = 'Cuerpo cambiado sin pedirlo.';
    return { ...fourSlides, slides, learning: '' };
  });
  await patch({ status: 'ajustes', annotations: [{ target: 2, text: 'Otro título.' }] });
  await ctx.queue.work();
  const item = await read();
  assert.equal(item.spec?.slides[1].title, 'Título nuevo');
  assert.deepEqual(item.spec?.slides[2], { ...fourSlides.slides[2], source: item.spec?.slides[2].source, note: item.spec?.slides[2].note });
  assert.equal(item.events?.some((event) => event.kind === 'aviso'), false);
});

test('sin cambios fuera de lo anotado no hay aviso', async () => {
  let calls = 0;
  const { ctx, patch, read } = await inReview(async () => {
    calls += 1;
    const slides = structuredClone(fourSlides.slides);
    if (calls > 1) slides[1].title = 'Título nuevo';
    return { ...fourSlides, slides, copies: calls > 1 ? copies('Copy nuevo.') : fourSlides.copies };
  });
  await patch({ status: 'ajustes', annotations: [{ target: 2, text: 'Otro título.' }] });
  await ctx.queue.work();
  const item = await read();
  assert.equal(item.iteration, 2);
  assert.equal(item.events?.some((event) => event.kind === 'aviso'), false);
});

test('qué láminas cambiaron sin anotación', () => {
  const before = [slide, { ...slide, title: 'Dos' }];
  const after = [{ ...slide, body: 'Otro.' }, { ...slide, title: 'Dos' }, { ...slide, title: 'Nueva' }];
  assert.deepEqual(unrequestedSlideChanges(before, after, [{ target: 'copy', text: 'x' }]), [1, 3]);
  assert.deepEqual(unrequestedSlideChanges(before, after, [{ target: 1, text: 'x' }]), [3]);
  assert.deepEqual(unrequestedSlideChanges(before, [slide], [{ target: 'copy', text: 'x' }]), [2]);
  // Una anotación general vale para toda la pieza.
  assert.deepEqual(unrequestedSlideChanges(before, after, [{ target: 'general', text: 'x' }]), []);
});

test('las anotaciones libres guardadas antes pasan a ser generales', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-')), 'db.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE items (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', pillar TEXT NOT NULL DEFAULT '',
    format TEXT NOT NULL DEFAULT 'post', service TEXT NOT NULL DEFAULT '', funnel TEXT NOT NULL DEFAULT '',
    cta TEXT NOT NULL DEFAULT '', network TEXT NOT NULL DEFAULT 'instagram', scheduled_at TEXT,
    status TEXT NOT NULL DEFAULT 'idea', copy TEXT NOT NULL DEFAULT '', spec TEXT, assets TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '', iteration INTEGER NOT NULL DEFAULT 0, permalink TEXT, error TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  old.exec(`INSERT INTO items (id, title, status, notes, created_at, updated_at) VALUES
    ('a', 'Con nota', 'revision', ' Quita revolución. ', 'x', 'x'), ('b', 'Sin nota', 'revision', '', 'x', 'x')`);
  old.close();
  const store = createStore(path);
  assert.deepEqual(store.getItem('a')?.annotations, [{ target: 'general', text: 'Quita revolución.' }]);
  assert.deepEqual(store.getItem('b')?.annotations, []);
  store.updateItem('a', { annotations: [] });
  assert.deepEqual(createStore(path).getItem('a')?.annotations, []);
});

test('una migración cortada a mitad del relleno no deja la columna sin sus datos', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE items (id TEXT PRIMARY KEY, notes TEXT NOT NULL DEFAULT '')`);
  db.exec(`INSERT INTO items (id, notes) VALUES ('a', 'Quita revolución.')`);
  const columns = () => (db.prepare('PRAGMA table_info(items)').all() as { name: string }[]).map((column) => column.name);
  assert.throws(
    () =>
      addColumn(db, 'items', 'annotations', "TEXT NOT NULL DEFAULT '[]'", () => {
        throw new Error('corte');
      }),
    /corte/,
  );
  assert.deepEqual(columns(), ['id', 'notes']);
  // El siguiente arranque vuelve a migrar, ahora con el relleno completo.
  addColumn(db, 'items', 'annotations', "TEXT NOT NULL DEFAULT '[]'", () => {
    db.exec(`UPDATE items SET annotations = '["x"]', notes = ''`);
  });
  assert.deepEqual({ ...db.prepare('SELECT annotations, notes FROM items').get() }, { annotations: '["x"]', notes: '' });
  // Con la columna ya creada no hace nada.
  addColumn(db, 'items', 'annotations', 'TEXT', () => assert.fail('no debe rellenar de nuevo'));
});
