import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { connected } from '../src/server/channels.ts';
import { type Channel, type LogEntry, logLine } from '../src/server/domain.ts';
import { tickWeekly } from '../src/server/automations.ts';
import { graphInstagram } from '../src/server/instagram.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { startPipeline } from '../src/server/pipeline.ts';
import { login, proposal, reach, setup } from './support.ts';

const DAY = 24 * 60 * 60 * 1000;

async function consult(app: ReturnType<typeof createApp>, cookie: string, query = ''): Promise<LogEntry[]> {
  const response = await app.request(`/api/logs${query}`, { headers: { cookie } });
  assert.equal(response.status, 200);
  return (await response.json()) as LogEntry[];
}

test('una ruta que lanza deja un error con ruta, request id y stack', async () => {
  const { ctx, instagram } = setup(async () => proposal);
  instagram.connected = true;
  instagram.insights = async () => {
    throw new Error('Graph caído');
  };
  const app = createApp(ctx);
  const cookie = await login(app);

  const failed = await app.request('/api/insights?profile=squai', { headers: { cookie } });
  assert.equal(failed.status, 500);
  const requestId = failed.headers.get('x-request-id');
  assert.ok(requestId);

  const [entry, ...rest] = await consult(app, cookie, '?level=error');
  assert.equal(rest.length, 0);
  assert.equal(entry.event, 'http.error');
  assert.equal(entry.request_id, requestId);
  assert.match(entry.message, /Graph caído/);
  assert.equal(entry.details?.route, 'GET /api/insights');
  assert.match(String(entry.details?.stack), /Graph caído/);
});

test('un error de validación sigue siendo 400 y no deja registro', async () => {
  const { ctx } = setup(async () => proposal);
  const app = createApp(ctx);
  const cookie = await login(app);
  const rejected = await app.request('/api/hooks/parrilla-semanal', {
    method: 'PATCH',
    headers: { cookie },
    body: JSON.stringify({ nombre: 'x' }),
  });
  assert.equal(rejected.status, 400);
  assert.deepEqual(await consult(app, cookie), []);
});

test('el arranque deja un info con el commit', async () => {
  const { ctx } = setup(async () => proposal, { COMMIT_SHA: 'abc1234' });
  const stop = startPipeline(ctx);
  stop();
  const app = createApp(ctx);
  const [entry] = await consult(app, await login(app), '?level=info');
  assert.equal(entry.event, 'servidor.arranque');
  assert.match(entry.message, /abc1234/);
  assert.equal(entry.details?.commit, 'abc1234');
});

test('cada evento sale también por la salida estándar como JSON', () => {
  const { ctx, output } = setup(async () => proposal);
  ctx.log.warn('prueba', 'algo raro', { job_id: 'j1', details: { dato: 1 } });
  const lines = output.filter((line) => JSON.parse(line).event === 'prueba');
  assert.equal(lines.length, 1);
  const printed = JSON.parse(lines[0]);
  assert.equal(printed.level, 'warn');
  assert.equal(printed.message, 'algo raro');
  assert.equal(printed.job_id, 'j1');
  assert.deepEqual(printed.details, { dato: 1 });
});

test('los registros exigen sesión', async () => {
  const { ctx } = setup(async () => proposal);
  assert.equal((await createApp(ctx).request('/api/logs')).status, 401);
});

test('los filtros devuelven lo esperado, del más reciente al más antiguo', async () => {
  const { ctx, clock } = setup(async () => proposal);
  clock.set('2026-11-10T10:00:00Z');
  ctx.log.info('uno', 'Publicó la pieza', { item_id: 'p1', job_id: 'j1' });
  clock.advance(DAY);
  ctx.log.warn('dos', 'Instagram lento', { item_id: 'p2' });
  clock.advance(DAY);
  ctx.log.error('tres', 'Falló el render', { item_id: 'p1', job_id: 'j2', details: { motivo: 'sin memoria' } });
  const app = createApp(ctx);
  const cookie = await login(app);
  const events = async (query: string) => (await consult(app, cookie, query)).map((entry) => entry.event);

  assert.deepEqual(await events(''), ['tres', 'dos', 'uno']);
  assert.deepEqual(await events('?level=warn'), ['dos']);
  assert.deepEqual(await events('?q=RENDER'), ['tres']);
  assert.deepEqual(await events('?q=sin%20memoria'), ['tres']);
  assert.deepEqual(await events('?item=p1'), ['tres', 'uno']);
  assert.deepEqual(await events('?job=j1'), ['uno']);
  assert.deepEqual(await events('?from=2026-11-11T00:00:00Z&to=2026-11-12T00:00:00Z'), ['dos']);
  assert.deepEqual(await events('?limit=2'), ['tres', 'dos']);
  assert.deepEqual(await events('?q=%25'), []);
});

test('la retención borra lo de más de 30 días y conserva lo reciente', async () => {
  const { ctx, clock } = setup(async () => proposal);
  ctx.log.info('viejo', 'de hace tiempo');
  clock.advance(20 * DAY);
  ctx.log.info('medio', 'de hace 20 días');
  clock.advance(11 * DAY);
  ctx.log.info('nuevo', 'de hoy');
  ctx.log.prune();
  const app = createApp(ctx);
  const events = (await consult(app, await login(app))).map((entry) => entry.event);
  assert.deepEqual(events, ['nuevo', 'medio']);
});

test('un registro se copia como una línea de texto plano con sus referencias y detalles', () => {
  const line = logLine({
    id: 1,
    at: '2026-11-10T10:00:00.000Z',
    level: 'error',
    event: 'http.error',
    message: 'GET /api/insights: Graph caído',
    item_id: 'p1',
    job_id: null,
    request_id: 'r1',
    details: { stack: 'Error: Graph caído' },
  });
  assert.equal(
    line,
    '2026-11-10T10:00:00.000Z | ERROR | http.error | GET /api/insights: Graph caído | pieza=p1 | request=r1 | {"stack":"Error: Graph caído"}',
  );
});

const MINUTE = 60 * 1000;

test('un executor que falla deja un aviso por reintento y un error por el fallo final, con pieza y ejecución', async () => {
  const { ctx, clock } = setup(async () => {
    throw new Error('agente caído');
  });
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const job = ctx.store.latestJob(item.id);
  assert.ok(job);
  await ctx.queue.work();
  clock.advance(10 * MINUTE);
  await ctx.queue.work();
  clock.advance(20 * MINUTE);
  await ctx.queue.work();

  const app = createApp(ctx);
  const entries = await consult(app, await login(app), `?job=${job.id}&q=agente%20ca%C3%ADdo`);
  assert.deepEqual(
    entries.map((entry) => entry.level),
    ['error', 'warn', 'warn'],
  );
  for (const entry of entries) {
    assert.equal(entry.item_id, item.id);
    assert.equal(entry.job_id, job.id);
  }
  assert.deepEqual(entries.map((entry) => entry.event), ['cola.fallo', 'cola.reintento', 'cola.reintento']);
});

test('un Instagram que falla al publicar deja un error de la pieza', async () => {
  const { ctx, clock, instagram } = setup(async () => proposal);
  instagram.connected = true;
  const item = await reach(ctx, 'aprobada');
  instagram.failure = 'Meta caído';
  clock.advance(DAY + MINUTE);
  await lifecycle.publishDue(ctx);

  const app = createApp(ctx);
  const [entry, ...rest] = await consult(app, await login(app), `?item=${item.id}&level=error`);
  assert.equal(rest.length, 0);
  assert.equal(entry.event, 'instagram.publicar');
  assert.match(entry.message, /Meta caído/);
});

test('un primer comentario que falla al publicar deja un error de la pieza', async () => {
  const { ctx, clock, instagram } = setup(async () => proposal);
  instagram.connected = true;
  const item = await reach(ctx, 'aprobada');
  instagram.warning = 'No se publicó el primer comentario. Sin permiso';
  clock.advance(DAY + MINUTE);
  await lifecycle.publishDue(ctx);

  const app = createApp(ctx);
  const entries = await consult(app, await login(app), `?item=${item.id}&level=error`);
  assert.deepEqual(entries.map((entry) => entry.event), ['instagram.aviso']);
  assert.match(entries[0].message, /Sin permiso/);
});

test('las métricas y el permalink que Instagram niega quedan registrados, con la pieza cuando se conoce', async () => {
  const { ctx } = setup(async () => proposal, {
    IG_USER_ID: '99',
    IG_ACCESS_TOKEN: 'tok',
    IG_GRAPH_URL: 'https://graph.test',
  });
  const item = ctx.store.createItem({ title: 'Publicada', format: 'post' });
  ctx.store.updatePublication(item.id, 'squai', 'instagram', { permalink: 'https://instagram.com/p/mia' });
  const instagram = graphInstagram({
    ...ctx,
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/insights')) return Response.json({ error: { message: 'sin permiso' } }, { status: 400 });
      if (url.includes('/media')) {
        return Response.json({
          data: [
            { id: '1', permalink: 'https://instagram.com/p/mia' },
            { id: '2', permalink: 'https://instagram.com/p/ajena' },
          ],
        });
      }
      return Response.json({ username: 'heysquai', followers_count: 1, media_count: 2 });
    }) as typeof fetch,
  });
  await instagram.insights(connected(ctx, 'squai', 'instagram') as Channel);

  const app = createApp(ctx);
  const cookie = await login(app);
  const mine = await consult(app, cookie, `?item=${item.id}`);
  assert.deepEqual(mine.map((entry) => [entry.level, entry.event]), [['error', 'instagram.metricas']]);
  assert.match(mine[0].message, /sin permiso/);
  const all = await consult(app, cookie, '?level=error');
  assert.equal(all.length, 2);
});

test('un fallo de render deja un error de la pieza', async () => {
  const { ctx } = setup(async () => proposal);
  ctx.renderSlides = async () => {
    throw new Error('chromium cerrado');
  };
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();

  const app = createApp(ctx);
  const entries = await consult(app, await login(app), `?item=${item.id}&q=chromium`);
  const render = entries.find((entry) => entry.event === 'render.error');
  assert.ok(render);
  assert.equal(render.level, 'error');
  assert.equal(render.job_id, ctx.store.latestJob(item.id)?.id);
  assert.match(render.message, /chromium cerrado/);
});

test('un fallo de transcripción deja un error de la pieza', async () => {
  const { ctx } = setup(async () => proposal);
  ctx.media.transcribe = async () => {
    throw new Error('whisper cerrado');
  };
  const item = ctx.store.createItem({ title: 'Reel', format: 'reel' });
  const app = createApp(ctx);
  const cookie = await login(app);
  await app.request(`/api/items/${item.id}/footage?name=a.mov`, { method: 'POST', headers: { cookie }, body: 'video' });
  await ctx.queue.work();

  const entries = await consult(app, cookie, `?item=${item.id}&level=error`);
  const transcription = entries.find((entry) => entry.event === 'transcripcion.error');
  assert.ok(transcription);
  assert.match(transcription.message, /whisper cerrado/);
});

test('al dispararse una automatización queda un info con la automatización y la pieza', async () => {
  const { ctx, clock } = setup(async () => proposal);
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  clock.set('2026-11-08T23:30:00Z');
  tickWeekly(ctx);

  const app = createApp(ctx);
  const entries = await consult(app, await login(app), '?level=info&q=automatiz');
  const byAutomation = new Map(entries.map((entry) => [entry.details?.automation, entry]));
  const status = byAutomation.get('producir-propuesta');
  assert.equal(status?.event, 'automatizacion.disparada');
  assert.equal(status?.item_id, item.id);
  assert.equal(status?.job_id, ctx.store.latestJob(item.id)?.id);
  const weekly = byAutomation.get('parrilla-semanal');
  assert.equal(weekly?.event, 'automatizacion.disparada');
  assert.equal(weekly?.item_id, null);
  assert.ok(weekly?.job_id);
});

test('el arranque vacía lo que quedó en cache de un render cortado y no toca nada más', () => {
  const { ctx } = setup(async () => proposal);
  const cache = join(ctx.config.dataDir, 'cache');
  const left = join(cache, 'ubicacion', 'a1b2', 'frame.jpg');
  mkdirSync(dirname(left), { recursive: true });
  writeFileSync(left, 'x');
  writeFileSync(join(cache, 'mezcla-suelta.wav'), 'x');
  mkdirSync(join(cache, 'camara'), { recursive: true });
  const media = join(ctx.config.dataDir, 'media', 'pieza', 'v1.jpg');
  mkdirSync(dirname(media), { recursive: true });
  writeFileSync(media, 'final');
  const base = ctx.workspace.profile('squai').read('templates', 'tokens.css');
  const stop = startPipeline(ctx);
  stop();
  assert.deepEqual(readdirSync(cache).sort(), ['camara', 'ubicacion'], 'quedan las carpetas por tipo');
  assert.deepEqual(readdirSync(join(cache, 'ubicacion')), []);
  assert.equal(readFileSync(media, 'utf8'), 'final', 'fuera de cache no se borra nada');
  assert.equal(ctx.workspace.profile('squai').read('templates', 'tokens.css'), base);
  // Sin cache, arrancar no falla.
  rmSync(cache, { recursive: true });
  startPipeline(ctx)();
});
