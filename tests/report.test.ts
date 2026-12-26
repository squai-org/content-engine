import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as automations from '../src/server/automations.ts';
import type { FileVersion, MediaInsight } from '../src/server/domain.ts';
import * as profiles from '../src/server/profiles.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { insights, linkedinAccount, login, proposal, setup } from './support.ts';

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
  ctx.store.updatePublication(item.id, 'squai', 'instagram', { permalink: `https://instagram.com/p/${title}` });
  ctx.store.updateItem(item.id, { conversions });
}

async function runReport(ctx: ReturnType<typeof setup>['ctx'], clock: ReturnType<typeof setup>['clock']) {
  clock.set(MONDAY_AT);
  assert.deepEqual(automations.tickWeekly(ctx).map((hook) => hook.id), ['informe-semanal']);
  assert.equal(await ctx.queue.work(), true);
}

/** Lee un informe y sus versiones por la API de archivos, como Analítica. */
async function readReport(ctx: ReturnType<typeof setup>['ctx'], name: string) {
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const file = (await (await app.request(`/api/files/informes/${name}?profile=squai`, { headers })).json()) as { content?: string };
  const versions = (await (await app.request(`/api/files/informes/${name}/versions?profile=squai`, { headers })).json()) as FileVersion[];
  const list = (await (await app.request('/api/files/informes?profile=squai', { headers })).json()) as string[];
  return { report: file.content ?? '', versions, list };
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

  const { report, versions, list } = await readReport(ctx, '2026-11-30.md');
  assert.deepEqual(list, ['2026-11-30.md']);
  assert.match(report, /Semana del 2026-11-23 al 2026-11-30/);
  assert.match(report, /Piezas publicadas con métricas: 2/);
  assert.match(report, /Alcance: 1500/);
  assert.match(report, /- Guardados: 31\n- Compartidos: 10\n/);
  assert.match(report, /Conversiones registradas: 3 en 1 pieza/);
  assert.match(
    report,
    /## Mejores\n- 4,0 % · post · \[ganadora\]\(https:\/\/instagram\.com\/p\/ganadora\) · guardados 30 · compartidos 10 · alcance 1000 · conversiones: 3/,
  );
  assert.match(report, /## Peores/);
  assert.doesNotMatch(report, /antigua/);
  assert.equal(versions[0].origin, 'informe');
});

test('el informe cuenta las publicadas sin métricas y avisa la muestra chica con el umbral de una semana', async () => {
  const { ctx, clock, instagram } = setup(async () => proposal);
  published(ctx, 'una');
  published(ctx, 'dos');
  // Publicada en la semana, pero Instagram todavía no trae sus métricas.
  const pending = ctx.store.createItem({ title: 'sin datos', format: 'post' } as Parameters<typeof ctx.store.createItem>[0]);
  ctx.store.updateItem(pending.id, { scheduled_at: '2026-11-28T17:00:00Z' });
  ctx.store.setStatus(pending.id, 'publicada', null);
  instagram.connected = true;
  instagram.stats = { ...insights, media: [metrics('una', { saved: 5 }), metrics('dos', { shares: 2 })] };

  await runReport(ctx, clock);
  const two = (await readReport(ctx, '2026-11-30.md')).report;
  assert.match(two, /Publicadas sin métricas: 1/);
  assert.match(two, /Muestra chica: 2 piezas publicadas con métricas en los últimos 7 días/);

  published(ctx, 'tres');
  instagram.stats = { ...insights, media: [...instagram.stats.media, metrics('tres', {})] };
  await automations.fire(ctx.store, 'informe-semanal');
  await ctx.queue.work();
  assert.doesNotMatch((await readReport(ctx, '2026-11-30.md')).report, /Muestra chica/);
});

test('sin cuenta conectada el informe se genera con el aviso', async () => {
  const { ctx, clock } = setup(async () => proposal);
  await runReport(ctx, clock);
  const { report } = await readReport(ctx, '2026-11-30.md');
  assert.match(report, /no tiene cuentas conectadas/);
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
  assert.deepEqual(await (await app.request('/api/files/informes?profile=squai', { headers })).json(), ['2026-11-30.md']);
  const opened = await app.request('/api/files/informes/2026-11-30.md?profile=squai', { headers });
  assert.match(((await opened.json()) as { content: string }).content, /^# Informe semanal/);
});

test('cada perfil tiene su informe, con todas sus cuentas y su planificación, y nada de los demás', async () => {
  const { ctx, clock, instagram, linkedin } = setup(async () => proposal);
  clock.set(MONDAY_AT);
  const titles = { ana: 'De ana', bruno: 'De bruno' };
  for (const [id, title] of Object.entries(titles)) {
    profiles.create(ctx, { name: id, type: 'empresa' });
    ctx.store.saveChannel(id, 'instagram', { accountId: id, username: `ig-${id}`, avatar: '', token: 'tok', expiresAt: null });
    ctx.store.setPlanning(id, { ...ctx.store.getPlanning(id), pieces: id === 'ana' ? 3 : 5, report_days: id === 'ana' ? 7 : 2 });
    const item = ctx.store.createItem({ title, format: 'post', profile_id: id });
    // La pieza de Ana salió también en la cuenta de Bruno: es rendimiento de Ana, no de él.
    if (id === 'ana') ctx.store.addPublication(item.id, 'bruno', 'instagram');
    for (const account of id === 'ana' ? ['ana', 'bruno'] : ['bruno']) ctx.store.updatePublication(item.id, account, 'instagram', { status: 'publicada', permalink: `https://instagram.com/p/${id}` }, account);
    ctx.store.createItem({ title: `Próxima de ${id}`, format: 'post', profile_id: id, scheduled_at: '2026-12-01T17:00:00.000Z' });
  }
  ctx.store.saveChannel('ana', 'linkedin', linkedinAccount(ctx.now()));
  linkedin.insights = async () => ({ ...insights, username: 'Ana Funda', media: [] });
  instagram.stats = { ...insights, media: Object.keys(titles).map((id) => metrics(id, { saved: 3, timestamp: '2026-11-29T12:00:00+0000' })) };
  ctx.store.enqueue('report', '', null);
  await ctx.queue.work();

  const report = (id: string) => ctx.workspace.profile(id).read('informes', '2026-11-30.md') ?? '';
  assert.match(report('ana'), /## Instagram · @ig-ana[\s\S]*## LinkedIn · @Ana Funda/, 'todas sus cuentas');
  assert.match(report('ana'), /Semana del 2026-11-23 al 2026-11-30/);
  assert.match(report('bruno'), /Semana del 2026-11-28 al 2026-11-30/);
  for (const [own, other, pieces] of [['ana', 'bruno', 3], ['bruno', 'ana', 5]] as const) {
    assert.match(report(own), new RegExp(`\\[De ${own}\\]`));
    assert.match(report(own), new RegExp(`Piezas por semana que pide: ${pieces}`));
    assert.match(report(own), new RegExp(`Próxima de ${own}`));
    assert.doesNotMatch(report(own), new RegExp(`de ${other}|ig-${other}`, 'i'));
  }
});

test('una cuenta que no responde no deja sin informe a los demás, y la cola lo vuelve a intentar', async () => {
  const { ctx, clock, instagram } = setup(async () => proposal);
  clock.set(MONDAY_AT);
  instagram.connected = true;
  profiles.create(ctx, { name: 'Ana', type: 'empresa' });
  ctx.store.saveChannel('ana', 'instagram', { accountId: 'ana', username: 'ana', avatar: '', token: 'tok', expiresAt: null });
  const read = instagram.insights;
  instagram.insights = async (channel, previous) => {
    if (channel.profile_id === 'ana') throw new Error('Graph caído');
    return read(channel, previous);
  };
  ctx.store.enqueue('report', '', null);
  await ctx.queue.work();
  assert.match(ctx.workspace.profile('ana').read('informes', '2026-11-30.md') ?? '', /No se pudo leer[^\n]*Graph caído/);
  assert.match(ctx.workspace.profile('squai').read('informes', '2026-11-30.md') ?? '', /Piezas publicadas con métricas: 0/);
  assert.equal(ctx.store.listJobs()[0].status, 'queued');
});

test('los informes de antes pasan a la carpeta de squai con su historial', () => {
  const { ctx } = setup(async () => proposal);
  const { root } = ctx.workspace;
  mkdirSync(join(root, 'informes'), { recursive: true });
  mkdirSync(join(root, '.versiones', 'informes'), { recursive: true });
  writeFileSync(join(root, 'informes', '2026-11-23.md'), '# Informe semanal\n');
  const history = [{ id: 1, at: '2026-11-23T13:00:00.000Z', origin: 'informe', size: 18, content: '# Informe semanal\n' }];
  writeFileSync(join(root, '.versiones', 'informes', '2026-11-23.md.json'), JSON.stringify(history));
  for (let start = 0; start < 2; start++) {
    const squai = createWorkspace(root).profile('squai');
    assert.deepEqual(squai.list('informes'), ['2026-11-23.md']);
    assert.equal(squai.read('informes', '2026-11-23.md'), '# Informe semanal\n');
    assert.deepEqual(squai.versions('informes', '2026-11-23.md').map(({ origin }) => origin), ['informe']);
    assert.ok(!existsSync(join(root, 'informes')) && !existsSync(join(root, '.versiones', 'informes')));
  }
});
