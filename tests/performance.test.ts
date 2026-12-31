import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { type InsightsView, type Item, type MediaInsight, performanceOf, type PublishedLink } from '../src/server/domain.ts';
import { INITIAL_PLANNING } from '../src/server/workspace-updates/117-planificacion-y-taxonomia.ts';
import { linkedinAccount, login, proposal, setup } from './support.ts';

const NOW = new Date('2026-11-30T12:00:00Z');

const metrics = (
  permalink: string,
  values: Partial<Pick<MediaInsight, 'saved' | 'shares' | 'reach' | 'likes' | 'timestamp'>>,
): MediaInsight => ({
  id: permalink,
  caption: '',
  type: 'IMAGE',
  permalink,
  thumbnail: '',
  timestamp: '2026-11-20T12:00:00+0000',
  likes: 0,
  comments: 0,
  reach: 100,
  saved: 0,
  shares: 0,
  views: null,
  ...values,
});

/** Las piezas guardadas y dónde quedó publicada cada una (las no publicadas, sin permalink). */
function pieces(
  rows: { title: string; format?: string; hook?: string; situation?: string; conversions?: number | null; published?: boolean }[],
): { items: Item[]; links: PublishedLink[] } {
  const { ctx } = setup(async () => ({}));
  const items = rows.map(({ conversions = null, published = true, ...input }) => {
    const created = ctx.store.createItem({ format: 'post', ...input } as Parameters<typeof ctx.store.createItem>[0]);
    if (published) ctx.store.updatePublication(created.id, 'squai', 'instagram', { permalink: `https://instagram.com/p/${input.title}` });
    return ctx.store.updateItem(created.id, { conversions });
  });
  return { items, links: ctx.store.listPermalinks() };
}

test('rendimiento reciente: ranking por (guardados + compartidos) / alcance, agregados y conversiones de los últimos 28 días', () => {
  const { items, links } = pieces([
    { title: 'a', format: 'reel', hook: 'Creencia corregida', conversions: 3 },
    { title: 'b', hook: 'Creencia corregida', conversions: 0 },
    { title: 'c', hook: 'Situación vivida' },
    { title: 'd', format: 'carrusel', hook: 'Situación vivida', situation: 'Dirige un colegio', conversions: 2 },
    { title: 'e', hook: 'Situación vivida' },
    { title: 'f', format: 'carrusel', hook: 'Creencia corregida' },
    { title: 'g' },
    { title: 'h', format: 'story' },
    { title: 'vieja', hook: 'Creencia corregida', conversions: 50 },
    { title: 'borrador', hook: 'Creencia corregida', published: false },
  ]);
  const media = [
    metrics('https://instagram.com/p/a', { saved: 10, shares: 10, likes: 7 }),
    metrics('https://instagram.com/p/b', { saved: 5 }),
    metrics('https://instagram.com/p/c', { saved: 3, shares: 3, reach: 200 }),
    metrics('https://instagram.com/p/d', { saved: 30, shares: 10 }),
    metrics('https://instagram.com/p/e', { saved: 1 }),
    metrics('https://instagram.com/p/f', { saved: 8, shares: 2 }),
    metrics('https://instagram.com/p/g', { reach: 50 }),
    // Meta no entregó alcance: cuenta en los agregados, pero no se puede rankear.
    metrics('https://instagram.com/p/h', { reach: null, saved: null, shares: null }),
    // Publicada hace más de 28 días: queda fuera.
    metrics('https://instagram.com/p/vieja', { saved: 90, timestamp: '2026-10-01T12:00:00+0000' }),
    metrics('https://instagram.com/p/ajena', { saved: 90 }),
  ];
  const performance = performanceOf(items, links, media, NOW, INITIAL_PLANNING);

  assert.equal(performance.days, 28);
  assert.equal(performance.pieces, 8);
  assert.deepEqual(
    performance.best.map((piece) => [piece.title, piece.rate]),
    [['d', 0.4], ['a', 0.2], ['f', 0.1], ['b', 0.05], ['c', 0.03]],
  );
  // Las peores van de la peor hacia arriba y no repiten las mejores.
  assert.deepEqual(performance.worst.map((piece) => piece.title), ['g', 'e']);
  assert.deepEqual(performance.best[0], {
    id: items[3].id,
    title: 'd',
    permalink: 'https://instagram.com/p/d',
    saved: 30,
    shares: 10,
    format: 'carrusel',
    pillar: '',
    cta: '',
    hook: 'Situación vivida',
    situation: 'Dirige un colegio',
    saves_shares: 40,
    reach: 100,
    rate: 0.4,
    conversions: 2,
  });

  // Cada grupo va de la mejor a la peor tasa de guardados y compartidos sobre alcance.
  assert.deepEqual(performance.groups.hook, [
    { value: 'Situación vivida', pieces: 3, interactions: 47, saves_shares: 47, reach: 400, conversions: 2 },
    { value: 'Creencia corregida', pieces: 3, interactions: 42, saves_shares: 35, reach: 300, conversions: 3 },
    { value: '', pieces: 2, interactions: 0, saves_shares: 0, reach: 50, conversions: null },
  ]);
  assert.deepEqual(performance.groups.format.map((group) => group.value), ['carrusel', 'reel', 'post', 'story']);
  assert.deepEqual(performance.groups.situation.map((group) => group.value), ['Dirige un colegio', '']);
  assert.deepEqual(Object.keys(performance.groups), ['hook', 'situation', 'pillar', 'format', 'cta']);

  // Conversiones registradas: un 0 cargado cuenta como registrado; null no.
  assert.deepEqual(performance.conversions, { total: 5, pieces: 3 });
  assert.match(performance.warning, /Muestra chica: 8 piezas/);
});

test('rendimiento reciente: sin aviso de muestra chica desde 10 piezas, y sin piezas no hay ranking', () => {
  const titles = Array.from({ length: 10 }, (_, index) => `p${index}`);
  const { items, links } = pieces(titles.map((title) => ({ title })));
  const enough = performanceOf(items, links, titles.map((title) => metrics(`https://instagram.com/p/${title}`, {})), NOW, INITIAL_PLANNING);
  assert.equal(enough.pieces, 10);
  assert.equal(enough.warning, '');
  assert.equal(enough.best.length + enough.worst.length, 10);

  const empty = performanceOf(items, links, [], NOW, INITIAL_PLANNING);
  assert.equal(empty.pieces, 0);
  assert.deepEqual([empty.best, empty.worst, empty.groups.hook], [[], [], []]);
  assert.deepEqual(empty.conversions, { total: 0, pieces: 0 });
});

test('api: Analítica entrega el mismo rendimiento reciente que lee el planner', async () => {
  const { ctx, clock, instagram } = setup(async () => ({}));
  clock.set(NOW);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const item = ctx.store.createItem({ title: 'p', format: 'post', hook: 'Dato verificable de la ficha' });
  ctx.store.updatePublication(item.id, 'squai', 'instagram', { permalink: 'https://instagram.com/p/x' });
  instagram.connected = true;
  instagram.stats = { ...instagram.stats, media: [metrics('https://instagram.com/p/x', { saved: 4, shares: 4, reach: 80 })] };
  const body = (await (await app.request('/api/insights?refresh=1&profile=squai', { headers })).json()) as InsightsView;
  assert.deepEqual(body.performance, performanceOf(ctx.store.listItems(), ctx.store.listPermalinks(), instagram.stats.media, NOW, ctx.store.getPlanning('squai')));
  assert.deepEqual(
    body.performance.best.map((piece) => [piece.title, piece.rate]),
    [['p', 0.1]],
  );
});

const idea = {
  title: 'Idea nueva',
  message: 'm',
  pillar: 'Anti-humo',
  format: 'post',
  service: 'One',
  funnel: 'TOFU',
  cta: 'Lista de espera',
  scheduled_at: '2026-12-08T12:00:00-05:00',
};

function planner() {
  const prompts: string[] = [];
  const app = setup(async ({ agent, prompt }) => {
    if (agent === 'planner') prompts.push(prompt);
    return agent === 'planner' ? { items: [idea], research: '' } : proposal;
  });
  app.clock.set(NOW);
  return { ...app, prompts };
}

test('el prompt del planner trae el rendimiento reciente de la cuenta de Instagram', async () => {
  const { ctx, instagram, prompts } = planner();
  const published = ctx.store.createItem({ title: 'El error de copiar prompts', format: 'carrusel', hook: 'Situación vivida' });
  ctx.store.updatePublication(published.id, 'squai', 'instagram', { permalink: 'https://instagram.com/p/top' });
  ctx.store.updateItem(published.id, { conversions: 4 });
  instagram.connected = true;
  instagram.stats = { ...instagram.stats, media: [metrics('https://instagram.com/p/top', { saved: 20, shares: 5, reach: 100 })] };
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  const [prompt] = prompts;
  assert.match(prompt, /Rendimiento reciente \(últimos 28 días/);
  assert.match(prompt, /"titulo":"El error de copiar prompts".*"publicada":"2026-11-20.*"guardados":20,"compartidos":5.*"conversiones":4/);
  assert.doesNotMatch(prompt, /Mejores:|Peores:|25,0 %|Gancho: Situación vivida|noticias de IA/);
  assert.match(prompt, /Muestra chica: 1 pieza publicada/);
  assert.equal(ctx.store.listItems().filter((item) => item.title === 'Idea nueva').length, 1);
});

test('sin cuenta de Instagram conectada el planner planifica igual y el bloque dice que no hay datos', async () => {
  const { ctx, prompts } = planner();
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  assert.match(prompts[0], /Rendimiento reciente: no hay datos porque no hay cuentas conectadas\./);
  assert.equal(ctx.store.listItems().filter((item) => item.title === 'Idea nueva').length, 1);
});

test('si Instagram falla o no hay piezas medidas, el bloque lo explica y el planner sigue', async () => {
  const failing = planner();
  failing.instagram.connected = true;
  failing.instagram.insights = async () => {
    throw new Error('Instagram: token inválido');
  };
  failing.ctx.store.enqueue('plan', 'planner', null);
  await failing.ctx.queue.work();
  assert.match(failing.prompts[0], /Rendimiento reciente: no hay datos porque no se pudo leer la analítica \(Instagram: token inválido\)\./);
  assert.equal(failing.ctx.store.listItems().length, 1);

  const empty = planner();
  empty.instagram.connected = true;
  empty.ctx.store.enqueue('plan', 'planner', null);
  await empty.ctx.queue.work();
  assert.match(empty.prompts[0], /Rendimiento reciente: no hay datos porque no hay piezas publicadas con métricas en los últimos 28 días\./);
});

test('planner y aprendizajes distinguen el rendimiento de LinkedIn de empresa', async () => {
  const { ctx, prompts } = planner();
  ctx.store.saveChannel('squai', 'linkedin', { ...linkedinAccount(NOW), accountId: 'urn:li:organization:42' });
  const item = ctx.store.createItem({ title: 'Prueba de alcance', format: 'texto' }, [{ profile_id: 'squai', network: 'linkedin' }]);
  const permalink = 'https://www.linkedin.com/feed/update/urn:li:share:7/';
  ctx.store.updatePublication(item.id, 'squai', 'linkedin', { permalink });
  ctx.networks.linkedin.insights = async () => ({ fetchedAt: NOW.getTime(), username: 'Squai', warning: '',
    followers: 0, mediaCount: 1, media: [metrics(permalink, { shares: 7 })] });
  ctx.store.addLearning({ profile_id: 'squai', text: 'Mostrar el ejemplo primero', scope: { kind: 'global', value: '' }, status: 'pendiente', item_id: item.id });
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  assert.match(prompts[0], /squai\/linkedin[\s\S]*Prueba de alcance.*"compartidos":7/);
  const app = createApp(ctx);
  const result = await app.request('/api/aprendizajes?profile=squai', { headers: { cookie: await login(app) } });
  assert.equal((await result.json()).learnings[0].metrics['squai/linkedin'].shares, 7);
});
