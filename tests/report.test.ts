import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as automations from '../src/server/automations.ts';
import type { MediaInsight } from '../src/server/domain.ts';
import { insights, login, proposal, setup } from './support.ts';

// El informe semanal de fábrica sale los lunes a las 08:00 en America/Bogota (13:00 UTC).
const MONDAY_AT = '2026-11-30T13:00:00Z';

const metrics = (slug: string, values: Partial<MediaInsight>): MediaInsight => ({
  id: slug,
  caption: '',
  type: 'IMAGE',
  permalink: `https://instagram.com/p/${slug}`,
  thumbnail: '',
  timestamp: '2026-11-27T12:00:00+0000',
  likes: 0,
  comments: 0,
  reach: 100,
  saved: 0,
  shares: 0,
  views: null,
  ...values,
});

function published(ctx: ReturnType<typeof setup>['ctx'], title: string, conversions: number | null = null) {
  const item = ctx.store.createItem({ title, format: 'post' } as Parameters<typeof ctx.store.createItem>[0]);
  ctx.store.updateItem(item.id, { permalink: `https://instagram.com/p/${title}`, conversions });
}

async function runReport(ctx: ReturnType<typeof setup>['ctx'], clock: ReturnType<typeof setup>['clock']) {
  clock.set(MONDAY_AT);
  assert.deepEqual(automations.tickWeekly(ctx).map((hook) => hook.id), ['informe-semanal']);
  assert.equal(await ctx.queue.work(), true);
}

test('el informe semanal deja en el workspace lo publicado y medido en la semana', async () => {
  const { ctx, clock, instagram } = setup(async () => proposal);
  published(ctx, 'ganadora', 3);
  published(ctx, 'floja');
  published(ctx, 'antigua', 9);
  instagram.connected = true;
  instagram.stats = {
    ...insights,
    media: [
      metrics('ganadora', { saved: 30, shares: 10, reach: 1000 }),
      metrics('floja', { saved: 1, reach: 500 }),
      // Publicada hace más de una semana: no entra al informe.
      metrics('antigua', { saved: 99, reach: 100, timestamp: '2026-11-10T12:00:00+0000' }),
    ],
  };

  await runReport(ctx, clock);

  assert.deepEqual(ctx.workspace.list('informes'), ['2026-11-30.md']);
  const report = ctx.workspace.read('informes', '2026-11-30.md') ?? '';
  assert.match(report, /Semana del 2026-11-23 al 2026-11-30/);
  assert.match(report, /Piezas publicadas con métricas: 2/);
  assert.match(report, /Alcance: 1500/);
  assert.match(report, /Guardados \+ compartidos: 41/);
  assert.match(report, /Conversiones registradas: 3 en 1 pieza/);
  assert.match(report, /## Mejores\n- \[ganadora\]\(https:\/\/instagram\.com\/p\/ganadora\) · 4.0% · guardados \+ compartidos 40 · alcance 1000 · 3 conversiones/);
  assert.match(report, /## Peores/);
  assert.doesNotMatch(report, /antigua/);
  assert.equal(ctx.workspace.versions('informes', '2026-11-30.md')[0].origin, 'informe');
});

test('sin cuenta conectada el informe se genera con el aviso', async () => {
  const { ctx, clock } = setup(async () => proposal);
  await runReport(ctx, clock);
  const report = ctx.workspace.read('informes', '2026-11-30.md') ?? '';
  assert.match(report, /La cuenta de Instagram no está conectada/);
  assert.equal(ctx.store.listJobs()[0].status, 'done');
});

test('el informe semanal se apaga y se edita como las demás automatizaciones, sin agente', async () => {
  const { ctx, clock } = setup(async () => proposal);
  automations.edit(ctx, 'informe-semanal', { enabled: false });
  clock.set(MONDAY_AT);
  assert.deepEqual(automations.tickWeekly(ctx), []);
  assert.equal(automations.edit(ctx, 'informe-semanal', { weekday: 2, time: '09:00' })?.time, '09:00');
  assert.throws(() => automations.edit(ctx, 'informe-semanal', { agent: 'planner' }), /agente/);
  assert.equal(automations.fire(ctx.store, 'informe-semanal'), true);
  assert.equal(ctx.store.listJobs()[0].action, 'report');
});

test('los informes se listan y se leen por la API de archivos', async () => {
  const { ctx, clock } = setup(async () => proposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  await runReport(ctx, clock);
  assert.deepEqual(await (await app.request('/api/files/informes', { headers })).json(), ['2026-11-30.md']);
  const opened = await app.request('/api/files/informes/2026-11-30.md', { headers });
  assert.match(((await opened.json()) as { content: string }).content, /^# Informe semanal/);
});
