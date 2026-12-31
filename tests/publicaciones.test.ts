import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { createStore } from '../src/server/db.ts';
import type { Item } from '../src/server/domain.ts';
import { activate, login, proposal, reach, setup, seeing } from './support.ts';

/** Lo que la pieza guardaba antes de tener publicaciones. */
const LEGACY = ['copy', 'first_comment', 'permalink', 'network'];

/** La app con sesión y un atajo para llamar la API. */
async function api(ctx: ReturnType<typeof setup>['ctx']) {
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  return async (path: string, method = 'GET', body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
}

test('publicaciones: una pieza creada a mano nace de squai con su publicación en Instagram', async () => {
  const { ctx } = setup(async () => proposal);
  activate(ctx);
  const call = await api(ctx);
  const created = await call('/items', 'POST', { profile_id: 'squai', title: 'A mano', format: 'post', first_comment: 'Link en bio' });
  assert.equal(created.status, 201);
  const item = created.body as Item;
  assert.equal(item.profile_id, 'squai');
  assert.deepEqual(
    ctx.store.listPublications(item.id).map(({ profile_id, network, copy, first_comment, status, permalink, error, attempts }) => ({
      profile_id, network, copy, first_comment, status, permalink, error, attempts,
    })),
    [{ profile_id: 'squai', network: 'instagram', copy: '', first_comment: 'Link en bio', status: 'programada', permalink: null, error: null, attempts: 0 }],
  );
});

test('publicaciones: las ideas del planner nacen de squai con su publicación en Instagram', async () => {
  const { ctx } = setup(async ({ agent }) =>
    agent === 'planner'
      ? { items: [{ title: 'Idea', format: 'post', scheduled_at: '2026-11-17T12:00:00-05:00' }], research: '' }
      : proposal,
  );
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  const [item] = ctx.store.listItems();
  assert.equal(item.profile_id, 'squai');
  assert.deepEqual(
    ctx.store.listPublications(item.id).map(({ profile_id, network, status }) => [profile_id, network, status]),
    [['squai', 'instagram', 'programada']],
  );
});

test('publicaciones: el copy y el primer comentario viven en las publicaciones, no en la pieza', async () => {
  const { ctx } = setup(async () => proposal);
  const call = await api(ctx);
  const item = await reach(ctx, 'revision');
  assert.equal(ctx.store.listPublications(item.id)[0].copy, proposal.copies[0].copy);
  for (const field of LEGACY) assert.equal(field in item, false, field);

  // La pieza ya no acepta copy ni primer comentario: se escriben en la publicación.
  await call(`/items/${item.id}`, 'PATCH', { copy: 'Copy a mano', first_comment: 'Comenta GUIA' });
  assert.equal(ctx.store.listPublications(item.id)[0].copy, proposal.copies[0].copy);
  const edited = await call(`/items/${item.id}/publications/squai/instagram`, 'PATCH', seeing(ctx, item.id, 'squai/instagram', { copy: 'Copy a mano', first_comment: 'Comenta GUIA' }));
  assert.equal(edited.status, 200);
  const [publication] = ctx.store.listPublications(item.id);
  assert.deepEqual([publication.copy, publication.first_comment], ['Copy a mano', 'Comenta GUIA']);
  for (const field of LEGACY) assert.equal(field in edited.body, false, field);

  await call(`/items/${item.id}`, 'DELETE');
  assert.deepEqual(ctx.store.listPublications(item.id), []);
});

test('publicaciones: las piezas de antes quedan de squai con su publicación en Instagram, una sola vez y sin perder nada', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-publicaciones-')), 'content.db');
  // Una base de antes de los perfiles: piezas sin dueño, con su copy, primer comentario, permalink e historial.
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE items (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', pillar TEXT NOT NULL DEFAULT '',
      format TEXT NOT NULL DEFAULT 'post', service TEXT NOT NULL DEFAULT '', funnel TEXT NOT NULL DEFAULT '',
      cta TEXT NOT NULL DEFAULT '', network TEXT NOT NULL DEFAULT 'instagram', scheduled_at TEXT,
      status TEXT NOT NULL DEFAULT 'idea', copy TEXT NOT NULL DEFAULT '', spec TEXT, assets TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '', iteration INTEGER NOT NULL DEFAULT 0, permalink TEXT, error TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, first_comment TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE item_events (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
    INSERT INTO items (id, title, status, copy, first_comment, permalink, created_at, updated_at) VALUES
      ('salio', 'Ya salió', 'publicada', 'Copy publicado', 'Comenta GUIA', 'https://instagram.com/p/abc', '2026-10-01T00:00:00.000Z', '2026-10-02T00:00:00.000Z'),
      ('pendiente', 'En revisión', 'revision', 'Copy en revisión', '', NULL, '2026-10-03T00:00:00.000Z', '2026-10-03T00:00:00.000Z');
    INSERT INTO item_events (item_id, at, kind, detail) VALUES
      ('salio', '2026-10-01T00:00:00.000Z', 'creada', ''), ('salio', '2026-10-02T00:00:00.000Z', 'publicada', 'https://instagram.com/p/abc');
  `);
  old.close();

  const expected = {
    salio: [{ profile_id: 'squai', network: 'instagram', copy: 'Copy publicado', first_comment: 'Comenta GUIA', status: 'publicada', permalink: 'https://instagram.com/p/abc' }],
    pendiente: [{ profile_id: 'squai', network: 'instagram', copy: 'Copy en revisión', first_comment: '', status: 'programada', permalink: null }],
  };
  for (let start = 0; start < 2; start++) {
    const store = createStore(path);
    for (const id of ['salio', 'pendiente'] as const) {
      const item = store.getItem(id) as Item;
      assert.equal(item.profile_id, 'squai');
      for (const field of LEGACY) assert.equal(field in item, false, field);
      assert.deepEqual(
        store.listPublications(id).map(({ profile_id, network, copy, first_comment, status, permalink }) => ({ profile_id, network, copy, first_comment, status, permalink })),
        expected[id],
      );
    }
    assert.deepEqual(store.listEvents('salio').map((event) => event.kind), ['publicada', 'creada']);
  }
});

test('publicaciones: la pieza de la transición suelta su copy, primer comentario, permalink y red sin perder lo publicado', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-contract-')), 'content.db');
  // Una base de la transición: la pieza ya tiene dueño y publicación, y todavía guarda su copy reflejado.
  createStore(path);
  const old = new DatabaseSync(path);
  for (const [column, ddl] of [['network', "TEXT NOT NULL DEFAULT 'instagram'"], ['copy', "TEXT NOT NULL DEFAULT ''"], ['permalink', 'TEXT'], ['first_comment', "TEXT NOT NULL DEFAULT ''"]]) {
    old.exec(`ALTER TABLE items ADD COLUMN ${column} ${ddl}`);
  }
  old.exec(`
    INSERT INTO items (id, profile_id, title, status, copy, first_comment, permalink, created_at, updated_at) VALUES
      ('salio', 'squai', 'Ya salió', 'publicada', 'Copy publicado', 'Comenta GUIA', 'https://instagram.com/p/abc', '2026-10-01T00:00:00.000Z', '2026-10-02T00:00:00.000Z');
    INSERT INTO publications (item_id, profile_id, network, copy, first_comment, status, permalink, created_at, updated_at) VALUES
      ('salio', 'squai', 'instagram', 'Copy publicado', 'Comenta GUIA', 'publicada', 'https://instagram.com/p/abc', '2026-10-01T00:00:00.000Z', '2026-10-02T00:00:00.000Z');
  `);
  old.close();

  for (let start = 0; start < 2; start++) {
    const store = createStore(path);
    const item = store.getItem('salio') as Item;
    assert.equal(item.title, 'Ya salió');
    for (const field of LEGACY) assert.equal(field in item, false, field);
    assert.deepEqual(
      store.listPublications('salio').map(({ copy, first_comment, status, permalink }) => ({ copy, first_comment, status, permalink })),
      [{ copy: 'Copy publicado', first_comment: 'Comenta GUIA', status: 'publicada', permalink: 'https://instagram.com/p/abc' }],
    );
  }
});
