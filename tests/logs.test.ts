import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { type LogEntry, logLine } from '../src/server/domain.ts';
import { startPipeline } from '../src/server/pipeline.ts';
import { login, proposal, setup } from './support.ts';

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

  const failed = await app.request('/api/insights', { headers: { cookie } });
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
