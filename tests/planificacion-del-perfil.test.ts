import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as automations from '../src/server/automations.ts';
import * as channels from '../src/server/channels.ts';
import { createStore } from '../src/server/db.ts';
import type { Channel, MediaInsight, Planning } from '../src/server/domain.ts';
import { INITIAL_PLANNING } from '../src/server/workspace-updates/117-planificacion-y-taxonomia.ts';
import { login, proposal, setup } from './support.ts';

const NOW = '2026-11-30T13:00:00Z';

const metrics = (title: string, timestamp: string): MediaInsight => ({
  id: title,
  caption: '',
  type: 'IMAGE',
  permalink: `https://instagram.com/p/${title}`,
  thumbnail: '',
  timestamp,
  likes: 0,
  comments: 0,
  reach: 100,
  saved: 5,
  shares: 0,
  views: null,
});

const idea = (title: string) => ({
  title,
  message: 'm',
  pillar: 'Anti-humo',
  format: 'post',
  service: 'One',
  funnel: 'TOFU',
  cta: 'Lista de espera',
  scheduled_at: '2026-12-08T12:00:00-05:00',
});

/** El planner que propone `ideas`, con la API con sesión. */
async function planner(ideas: ReturnType<typeof idea>[] = [idea('Una idea')]) {
  const prompts: string[] = [];
  const made = setup(async ({ agent, prompt }) => {
    if (agent === 'planner') prompts.push(prompt);
    return agent === 'planner' ? { items: ideas, research: '' } : proposal;
  });
  made.clock.set(NOW);
  const app = createApp(made.ctx);
  const headers = { cookie: await login(app) };
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  const plan = async () => {
    made.ctx.store.enqueue('plan', 'planner', null);
    await made.ctx.queue.work();
    return prompts.at(-1) ?? '';
  };
  return { ...made, call, plan, prompts };
}

/** Una pieza de squai publicada en Instagram con métricas de esa fecha. */
function published(ctx: ReturnType<typeof setup>['ctx'], title: string) {
  const item = ctx.store.createItem({ title, format: 'post' } as Parameters<typeof ctx.store.createItem>[0]);
  ctx.store.updatePublication(item.id, 'squai', 'instagram', { permalink: `https://instagram.com/p/${title}` });
}

test('la planificación respeta el máximo de piezas configurado en el perfil', async () => {
  const { ctx, call, plan } = await planner(['A', 'B', 'C', 'D'].map(idea));
  const saved = await call('/profiles/squai/planning', 'PUT', { pieces: 5, slots: [], max_pieces: 3 });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.pieces, 3);
  assert.equal(saved.body.max_pieces, 3);

  const prompt = await plan();
  assert.match(prompt, /Cantidad: 3 piezas.*nunca más de 3\./);
  assert.deepEqual(ctx.store.listItems().map((item) => item.title).sort(), ['A', 'B', 'C']);

  // Sin max_pieces en el pedido queda el guardado.
  assert.equal((await call('/profiles/squai/planning', 'PUT', { pieces: 9, slots: [] })).body.pieces, 3);
  assert.equal((await call('/profiles/squai/planning', 'PUT', { pieces: 2, slots: [], max_pieces: 0 })).status, 400);
});

test('el rendimiento usa la ventana, el ranking y la muestra configurados en el perfil', async () => {
  const { ctx, call, plan, instagram } = await planner();
  for (const title of ['reciente', 'otra', 'vieja']) published(ctx, title);
  instagram.connected = true;
  instagram.stats = {
    ...instagram.stats,
    media: [
      metrics('reciente', '2026-11-28T12:00:00+0000'),
      metrics('otra', '2026-11-27T12:00:00+0000'),
      metrics('vieja', '2026-11-20T12:00:00+0000'),
    ],
  };
  await call('/profiles/squai/planning', 'PUT', {
    pieces: 2, slots: [], performance_days: 7, performance_ranking: 1, performance_min_sample: 2, recent_titles: 1,
  });

  const prompt = await plan();
  assert.match(prompt, /Rendimiento reciente \(últimos 7 días, 2 piezas publicadas/);
  assert.doesNotMatch(prompt, /Muestra chica/);
  assert.doesNotMatch(prompt, /· vieja/);
  assert.match(prompt, /Títulos recientes:\n(reciente|otra|vieja)\n\n/);

  const performance = channels.performance(ctx, ctx.store.getChannel('squai', 'instagram') as Channel, instagram.stats);
  assert.equal(performance.days, 7);
  assert.equal(performance.pieces, 2);
  assert.equal(performance.best.length, 1);
});

test('el informe mira los días configurados en el perfil de squai', async () => {
  const { ctx, call, clock } = await planner();
  await call('/profiles/squai/planning', 'PUT', { pieces: 2, slots: [], report_days: 3 });
  clock.set(NOW);
  assert.deepEqual(automations.tickWeekly(ctx).map((hook) => hook.id), ['informe-semanal']);
  await ctx.queue.work();
  const report = (await call('/files/informes/2026-11-30.md?profile=squai')).body.content as string;
  assert.match(report, /Semana del 2026-11-27 al 2026-11-30\./);
});

test('squai conserva su planificación y un perfil nuevo nace con la inicial, sin los horarios de squai', async () => {
  const { ctx, call } = await planner();
  const squai = (await call('/profiles/squai/planning')).body as Planning;
  assert.equal(squai.pieces, 4);
  assert.equal(squai.slots.length, 4);
  assert.equal(squai.max_pieces, 21);
  assert.equal(squai.recent_titles, 40);
  assert.deepEqual([squai.performance_days, squai.performance_ranking, squai.performance_min_sample], [28, 5, 10]);
  assert.equal(squai.report_days, 7);

  const created = await call('/profiles', 'POST', { name: 'Acme', type: 'empresa' });
  assert.equal(created.status, 201);
  const acme = (await call('/profiles/acme/planning')).body as Planning;
  assert.deepEqual(acme.slots, []);
  assert.equal(acme.max_pieces, 21);
});

test('la migración solo agrega: un perfil de antes sin planificación guardada conserva la de squai', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-')), 'content.db');
  const before = createStore(path);
  before.createProfile({ id: 'acme', name: 'Acme', type: 'empresa' });
  // Antes de #117 un perfil podía no tener planificación guardada: tomaba la del código.
  before.deleteSetting('planning:acme');
  before.setPlanning('squai', { ...before.getPlanning('squai'), pieces: 6 });
  before.close();

  const store = createStore(path);
  assert.equal(store.getPlanning('squai').pieces, 6);
  const acme = store.getPlanning('acme');
  assert.equal(acme.pieces, 4);
  assert.equal(acme.slots.length, 4);
  assert.equal(acme.max_pieces, 21);
});

test('cada perfil guarda su planificación sin tocar la de otro, y uno que no existe responde 404', async () => {
  const { ctx, call } = await planner();
  ctx.store.createProfile({ id: 'acme', name: 'Acme', type: 'empresa' });
  const squai = (await call('/profiles/squai/planning')).body;
  const planning = { ...INITIAL_PLANNING, pieces: 2, slots: [{ weekday: 3, time: '09:30' }] };
  assert.deepEqual((await call('/profiles/acme/planning', 'PUT', planning)).body, planning);
  assert.deepEqual((await call('/profiles/squai/planning')).body, squai);
  await call('/profiles/squai/planning', 'PUT', { pieces: 6, slots: [] });
  assert.equal((await call('/profiles/squai/planning')).body.pieces, 6);
  assert.deepEqual((await call('/profiles/acme/planning')).body, planning);
  assert.equal((await call('/profiles/nadie/planning', 'PUT', { pieces: 3 })).status, 404);
});

test('la planificación guardada antes de los perfiles queda como la de squai', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-')), 'content.db');
  const before = createStore(path);
  const saved = { pieces: 7, slots: [{ weekday: 6, time: '08:00' }] };
  // Una base de antes de los perfiles solo tenía la planificación de todos.
  before.deleteSetting('planning:squai');
  before.setSetting('planning', saved);
  before.close();

  const store = createStore(path);
  // Con los números que no guardaba, los iniciales.
  assert.deepEqual(store.getPlanning('squai'), { ...INITIAL_PLANNING, ...saved });
  // Ya migrada, la planificación de antes no queda copiada en la base.
  assert.equal(store.getSetting('planning', null), null);
});
