import { productionRequest } from '../src/server/agents.ts';
import { execFileSync, spawnSync } from 'node:child_process';
import { assembleCharacters } from '../src/server/peeps.ts';
import { compositionCharacterViolations } from '../src/server/characters.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { nextWeek, type ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import {
  type AppStatus,
  beatSeconds,
  guionViolations,
  normalizeGuion,
  type Format,
  type Item,
  buildEdit,
  hasBackdrop,
  hasRecordedVideo,
  isRecompose,
  RECOMPOSE,
  type Slide,
  type Spec,
  unrequestedSlideChanges,
  localClock,
  normalizePlan,
  performanceOf,
  proposalViolations,
  type ItemView,
  type VideoZone,
  FinalError,
} from '../src/server/domain.ts';
import * as learnings from '../src/server/learnings.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { edit as editAutomation, tickWeekly } from '../src/server/automations.ts';
import { nextSlot } from '../src/server/pipeline.ts';
import { addEgress, transmittedBytes } from '../src/server/monitor.ts';
import { downloadPhoto, findHeadlessShell, videoComposer } from '../src/server/engines.ts';
import { readBackdrop } from '../src/server/media.ts';
import { buildCompositionHtml, buildSlideHtml } from '../src/server/render.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { disenoSonoro } from '../src/server/workspace-updates/133-diseno-sonoro.ts';
import { bibliotecaDeSonidos } from '../src/server/workspace-updates/122-biblioteca-de-sonidos.ts';
import { INITIAL_PLANNING } from '../src/server/workspace-updates/117-planificacion-y-taxonomia.ts';
import { createContext } from '../src/server/wiring.ts';
import { createWorkspace, ensureInitialFiles } from '../src/server/workspace.ts';
import { activate, copies, animation, motionComposition, fixtureCaptionRules, fixtureDesignRules, fixtureGuionRules, guiones, headlessShell, login, MP3, PHOTO, produceNew, proposal, reach, reelProposal, setup, slide, transcript, words } from './support.ts';

const design = fixtureDesignRules();

test('reglas de la propuesta', () => {
  assert.deepEqual(proposalViolations('carrusel', 'Copy 🙂', proposal.slides, design), []);
  assert.equal(proposalViolations('carrusel', 'Copy 🙂🙂', proposal.slides, design).length, 1);
  assert.equal(proposalViolations('post', 'Copy', [{ ...slide, title: 'Hola 🚀' }], design).length, 1);
  assert.equal(proposalViolations('carrusel', 'Copy', [slide], design).length, 1);
  assert.equal(proposalViolations('post', '', [slide], design).length, 1);
});

test('un carrusel lleva entre 4 y 8 láminas', () => {
  const slides = (count: number) => Array.from({ length: count }, () => slide);
  const rule = 'Un carrusel necesita entre 4 y 8 láminas.';
  assert.deepEqual(proposalViolations('carrusel', 'Copy', slides(3), design), [rule]);
  assert.deepEqual(proposalViolations('carrusel', 'Copy', slides(4), design), []);
  assert.deepEqual(proposalViolations('carrusel', 'Copy', slides(8), design), []);
  assert.deepEqual(proposalViolations('carrusel', 'Copy', slides(9), design), [rule]);
});

test('el prompt no pide kicker y el esquema acepta láminas sin kicker', async () => {
  const inputs: { prompt: string; schema: object }[] = [];
  const { ctx } = setup(async ({ prompt, schema }) => {
    inputs.push({ prompt, schema });
    return { ...proposal, slides: proposal.slides.map(({ kicker, ...rest }) => rest) };
  });
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();
  // El contrato del final repite el JSON Schema, donde kicker sigue como propiedad opcional.
  assert.doesNotMatch(inputs[0].prompt.split('Responde únicamente con un objeto JSON')[0], /kicker/);
  const schema = inputs[0].schema as { properties: { slides: { items: { required: string[] } } } };
  assert.ok(!schema.properties.slides.items.required.includes('kicker'));
  const stored = ctx.store.getItem(item.id);
  assert.equal(stored?.status, 'revision');
  assert.ok(stored?.spec?.slides.every((one) => one.kicker === ''));
});

test('html de lámina escapa contenido', () => {
  const html = buildSlideHtml('<b class="{{position}}">{{title}}</b>{{index}}/{{total}}', '', {
    ...slide,
    title: '<script>x</script>',
  }, 0, 3);
  assert.equal(html, '<b class="first">&lt;script&gt;x&lt;/script&gt;</b>1/3');
});

test('semana siguiente y reloj local', () => {
  const wednesday = new Date('2026-11-11T15:00:00Z');
  assert.deepEqual(nextWeek(wednesday, 'America/Bogota'), { from: '2026-11-16', to: '2026-11-22' });
  assert.deepEqual(localClock(new Date('2026-11-16T02:30:00Z'), 'America/Bogota'), {
    date: '2026-11-15',
    weekday: 0,
    time: '21:30',
  });
});

test('idea → propuesta → ajustes → aprobada → publicada', async () => {
  const prompts: string[] = [];
  const { ctx, rendered, published, instagram } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return prompt.includes('Anotaciones')
      ? { ...proposal, copies: copies('Copy ajustado.'), learning: 'Evitar la palabra revolución.' }
      : structuredClone(proposal);
  });
  instagram.connected = true;
  const app = createApp(ctx);
  const cookie = await login(app);
  const headers = { cookie };

  const created = await app.request('/api/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profile_id: 'squai', title: 'Mito del reemplazo', format: 'carrusel' }),
  });
  const { id } = (await created.json()) as { id: string };
  assert.equal(await ctx.queue.work(), true);
  let item = ctx.store.getItem(id);
  assert.equal(item?.status, 'revision');
  assert.equal(item?.assets.length, proposal.slides.length);
  assert.equal(rendered.length, proposal.slides.length);
  assert.equal(rendered[0].width, 1080);
  assert.match(rendered[0].html, /La IA no piensa por ti/);

  const denied = await app.request(`/api/items/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'ajustes' }),
  });
  assert.equal(denied.status, 400);

  await app.request(`/api/items/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'ajustes', notes: 'Quita revolución.' }),
  });
  assert.equal(await ctx.queue.work(), true);
  item = ctx.store.getItem(id);
  assert.equal(item?.status, 'revision');
  assert.equal(ctx.store.listPublications(id)[0].copy, 'Copy ajustado.');
  assert.equal(item?.iteration, 2);
  assert.deepEqual(item?.annotations, []);
  assert.match(prompts[1], /Quita revolución/);
  // El aprendizaje queda pendiente de aprobación, ligado a la pieza.
  assert.deepEqual(
    ctx.store.listLearnings('pendiente').map((learning) => [learning.text, learning.item_id]),
    [['Evitar la palabra revolución.', id]],
  );

  const unscheduled = await app.request(`/api/items/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'aprobada' }),
  });
  assert.equal(unscheduled.status, 400);

  const when = new Date(ctx.now().getTime() - 60000).toISOString();
  const approved = await app.request(`/api/items/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'aprobada', scheduled_at: when }),
  });
  assert.equal(approved.status, 200);
  await lifecycle.publishDue(ctx);
  item = ctx.store.getItem(id);
  assert.equal(item?.status, 'publicada');
  assert.equal(ctx.store.listPublications(id)[0].permalink, 'https://instagram.com/p/x');
  assert.equal(published[0].mediaUrls[0], `https://ce.test/media/${id}/v2-1.jpg`);
});

test('reintenta con las reglas incumplidas y falla a error', async () => {
  const prompts: string[] = [];
  const { ctx, clock } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return { ...proposal, copies: copies('Uno 🙂 dos 🙂') };
  });
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /máximo un emoji/);
  clock.advance(3600000);
  await ctx.queue.work();
  clock.advance(3600000);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'error');
  assert.equal(ctx.store.listJobs()[0].status, 'failed');
});

test('el executor recibe el prompt completo, con el contrato del JSON Schema al final', async () => {
  const inputs: { prompt: string; schema: object }[] = [];
  const { ctx } = setup(async ({ prompt, schema }) => {
    inputs.push({ prompt, schema });
    return inputs.length === 1 ? { ...proposal, copies: copies('Uno 🙂 dos 🙂') } : structuredClone(proposal);
  });
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  const contract = `Responde únicamente con un objeto JSON válido, sin texto adicional, que cumpla este JSON Schema:\n\n${JSON.stringify(inputs[0].schema)}`;
  // Las bases del manifiesto abren el prompt, para aprovechar la caché.
  assert.ok(inputs[0].prompt.startsWith('Contexto del perfil.'));
  assert.ok(inputs[0].prompt.includes('\n\nCrea la propuesta de esta pieza: un visual y un copy por canal.'));
  assert.ok(inputs[0].prompt.endsWith(`Devuelve solo el JSON pedido.\n\n${contract}`));
  assert.ok(inputs[1].prompt.endsWith(`- El copy admite máximo un emoji.\n\n${contract}`));
  const [logged] = ctx.store.listJobEvents(ctx.store.listJobs()[0].id).filter((event) => event.kind === 'prompt');
  assert.ok(logged.body.endsWith('Devuelve solo el JSON pedido.'));
});

test('planner crea ideas y encola producción', async () => {
  const { ctx, clock } = setup(async ({ agent }) =>
    agent === 'planner'
      ? {
          items: [
            {
              title: 'Idea 1',
              message: 'm',
              pillar: 'Anti-humo',
              format: 'post',
              service: 'One',
              funnel: 'TOFU',
              cta: 'Lista de espera',
              scheduled_at: '2026-11-17T12:00:00-05:00',
            },
            { title: 'Sin fecha', format: 'post', scheduled_at: 'mañana' },
            {
              title: 'Carrusel con mayúscula',
              message: 'm',
              pillar: 'Anti-humo',
              format: 'Carrusel',
              service: 'One',
              funnel: 'TOFU',
              cta: 'Lista de espera',
              scheduled_at: '2026-11-18T12:00:00-05:00',
            },
          ],
          research: '- Cierre de año: el lector planea 2027 (https://ejemplo.test/fuente).',
        }
      : { ...proposal, slides: [slide] },
  );
  clock.set('2026-11-15T23:30:00Z');
  tickWeekly(ctx);
  clock.set('2026-11-15T23:40:00Z');
  tickWeekly(ctx);
  assert.equal(ctx.store.listJobs().length, 1);
  await ctx.queue.work();
  const items = ctx.store.listItems();
  assert.equal(items.length, 2);
  assert.equal(items[0].scheduled_at, '2026-11-17T17:00:00.000Z');
  assert.equal(items[1].format, 'carrusel');
  assert.equal(ctx.store.listJobs().filter((job) => job.action === 'produce').length, 2);
  const week = nextWeek(ctx.now(), ctx.config.timezone);
  const research = readFileSync(join(ctx.workspace.root, `bases/perfiles/squai/research/${week.from}.md`), 'utf8');
  assert.ok(research.startsWith(`# Research semanal\n\nSemana del ${week.from} al ${week.to}.`));
  assert.match(research, /Cierre de año/);
});

test('el error del planner explica qué descartó', async () => {
  const { ctx } = setup(async () => ({
    items: [{ title: 'Idea rara', format: 'Infografía', scheduled_at: '2026-11-17T12:00:00-05:00' }],
    research: '',
  }));
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  assert.match(ctx.store.listJobs()[0].error ?? '', /"Idea rara" con formato "Infografía"/);

  const empty = setup(async () => ({ ideas: [], research: '' })).ctx;
  empty.store.enqueue('plan', 'planner', null);
  await empty.queue.work();
  assert.match(empty.store.listJobs()[0].error ?? '', /no propuso ninguna idea en dos intentos/);
  const steps = empty.store
    .listJobEvents(empty.store.listJobs()[0].id)
    .filter((event) => event.kind === 'step')
    .map((event) => event.name);
  assert.deepEqual(steps, ['El planner no propuso ideas', 'El planner no propuso ideas']);
});

test('un fallo de instagram deja la pieza en error con el motivo', async () => {
  const { ctx, published, instagram } = setup(async () => proposal);
  const item = await reach(ctx, 'aprobada', undefined, new Date(ctx.now().getTime() - 60000).toISOString());
  await lifecycle.publishDue(ctx);
  assert.equal(ctx.store.getItem(item.id)?.status, 'aprobada');
  instagram.connected = true;
  instagram.failure = 'Instagram: token vencido';
  await lifecycle.publishDue(ctx);
  const failed = ctx.store.getItem(item.id);
  assert.equal(failed?.status, 'error');
  assert.equal(failed?.error, 'Instagram: token vencido');
  assert.equal(published.length, 0);
});

test('api: estado, conexión y analítica de instagram', async () => {
  const { ctx, instagram } = setup(async () => proposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const status = async () => ((await (await app.request('/api/status', { headers })).json()) as { instagram: boolean }).instagram;
  assert.equal(await status(), false);
  const locked = await app.request('/api/insights', { headers });
  assert.equal(locked.status, 409);
  assert.deepEqual(await locked.json(), { error: 'Conecta Instagram para ver la analítica.' });

  instagram.connected = true;
  assert.equal(await status(), true);
  assert.deepEqual(await (await app.request('/api/insights?refresh=1', { headers })).json(), {
    ...instagram.stats,
    performance: performanceOf([], [], [], ctx.now(), ctx.store.getPlanning()),
  });
  const [channel] = (await (await app.request('/api/profiles/squai/channels', { headers })).json()) as {
    connected: boolean;
  }[];
  assert.equal(channel.connected, true);
  await app.request('/api/profiles/squai/channels/instagram', { method: 'DELETE', headers });
  assert.equal(await status(), false);
});

test('health avisa si hay una ejecución corriendo', async () => {
  let release = () => {};
  let started = () => {};
  const running = new Promise<void>((done) => {
    started = done;
  });
  const { ctx } = setup(
    () =>
      new Promise((done) => {
        release = () => done(proposal);
        started();
      }),
  );
  const app = createApp(ctx);
  const health = async () => (await app.request('/api/health')).json();
  assert.deepEqual(await health(), { ok: true, busy: false });
  lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const work = ctx.queue.work();
  await running;
  assert.deepEqual(await health(), { ok: true, busy: true });
  release();
  await work;
  assert.deepEqual(await health(), { ok: true, busy: false });
});

test('api exige sesión y protege rutas de archivos', async () => {
  const { ctx } = setup(async () => proposal);
  const app = createApp(ctx);
  assert.equal((await app.request('/api/health')).status, 200);
  assert.equal((await app.request('/api/items')).status, 401);
  const bad = await app.request('/api/login', {
    method: 'POST',
    body: JSON.stringify({ password: 'otra' }),
  });
  assert.equal(bad.status, 401);
  const headers = { cookie: await login(app) };
  assert.equal((await app.request('/api/files/skills', { headers })).status, 200);
  const traversal = await app.request('/api/files/bases/..%2F..%2Fsecreto.md', { headers });
  assert.equal(traversal.status, 400);
  await app.request('/api/files/skills/nueva', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: '# Nueva' }),
  });
  assert.equal(existsSync(join(ctx.workspace.root, '.claude/skills/nueva/SKILL.md')), true);
  writeFileSync(join(ctx.config.dataDir, 'secreto.txt'), 'RESERVADO');
  mkdirSync(join(ctx.config.dataDir, 'media'), { recursive: true });
  writeFileSync(join(ctx.config.dataDir, 'media/video.mp4'), '0123456789');
  const partial = await app.request('/media/video.mp4', { headers: { range: 'bytes=2-5' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(await partial.text(), '2345');
  const tail = await app.request('/media/video.mp4', { headers: { range: 'bytes=-3' } });
  assert.equal(await tail.text(), '789');
  assert.equal((await app.request('/media/video.mp4', { headers: { range: 'bytes=20-' } })).status, 416);
  assert.equal((await app.request('/media/video.mp4')).headers.get('accept-ranges'), 'bytes');
  for (const path of ['/media/%2e%2e/secreto.txt', '/media/..%2fsecreto.txt', '/..%2f..%2fsecreto.txt']) {
    assert.doesNotMatch(await (await app.request(path)).text(), /RESERVADO/);
  }
});

const planned = {
  title: 'Idea 1',
  message: 'm',
  pillar: 'Anti-humo',
  format: 'post',
  service: 'One',
  funnel: 'TOFU',
  cta: 'Lista de espera',
  scheduled_at: '2026-11-17T12:00:00-05:00',
};

test('el planner reintenta cuando no propone ideas', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return prompts.length === 1
      ? { items: [], research: '# Research semanal: Instagram' }
      : { items: [planned], research: '' };
  });
  ctx.store.setPlanning('squai', { ...ctx.store.getPlanning('squai'), pieces: 5, slots: [{ weekday: 2, time: '09:30' }] });
  const job = ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /Cantidad: 5 piezas/);
  assert.match(prompts[0], /martes 09:30/);
  assert.match(prompts[0], /items es obligatorio y nunca va vacío/);
  assert.match(prompts[1], /dejó items vacío/);
  assert.match(prompts[1], /# Research semanal: Instagram/);
  assert.equal(ctx.store.listItems().length, 1);
  assert.equal(ctx.store.listJobs().find((entry) => entry.id === job?.id)?.status, 'done');
  assert.match(
    ctx.workspace.latestResearch()?.content ?? '',
    /Research semanal: Instagram/,
  );
  const kinds = ctx.store.listJobEvents(job?.id as string).map((event) => event.kind);
  assert.deepEqual(kinds, ['prompt', 'step', 'prompt', 'step']);
});

test('la planificación por defecto pide 4 piezas en 4 franjas, una por día', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return { items: [planned], research: '' };
  });
  const { pieces, slots } = ctx.store.getPlanning();
  assert.equal(pieces, 4);
  assert.equal(slots.length, pieces);
  assert.equal(new Set(slots.map((slot) => slot.weekday)).size, pieces);
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  assert.match(prompts[0], /Cantidad: 4 piezas/);
  assert.match(prompts[0], /Horarios preferidos de publicación: lunes 12:00, martes 12:00, jueves 12:00, viernes 12:00\./);
});

test('cancelar una ejecución en curso y en cola', async () => {
  let started: () => void = () => {};
  const running = new Promise<void>((done) => {
    started = done;
  });
  const { ctx } = setup(
    ({ signal }) =>
      new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('Ejecución cancelada.')));
        started();
      }),
  );
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const [job] = ctx.store.listJobs();
  const work = ctx.queue.work();
  await running;
  // La primera ejecución preproduce: la pieza está en preproducción mientras el productor escribe.
  assert.equal(ctx.store.getItem(item.id)?.status, 'preproduccion');
  const response = await app.request(`/api/jobs/${job?.id}/cancel`, { method: 'POST', headers });
  assert.equal(response.status, 200);
  await work;
  assert.equal(ctx.store.getJob(job?.id as string)?.status, 'cancelled');
  assert.equal(ctx.store.getItem(item.id)?.status, 'idea');

  const queued = ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.cancel(queued?.id as string);
  assert.equal(ctx.store.getJob(queued?.id as string)?.status, 'cancelled');
  assert.equal(await ctx.queue.work(), false);
});

test('el detalle de la pieza trae sus ejecuciones en orden y solo las suyas', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const item = await reach(ctx, 'revision');
  const other = await reach(ctx, 'revision', { title: 'otra', format: 'carrusel' });
  await app.request(`/api/items/${item.id}/run`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'produce' }),
  });

  const detail = await app.request(`/api/items/${item.id}`, { headers });
  const body = (await detail.json()) as { jobs: { id: string; item_id: string; action: string; status: string }[] };
  assert.deepEqual(
    body.jobs.map((job) => [job.action, job.status]),
    [
      ['produce', 'done'],
      ['produce', 'queued'],
    ],
  );
  assert.ok(body.jobs.every((job) => job.item_id === item.id));
  const otherJobs = ctx.store.listJobs().filter((job) => job.item_id === other.id);
  assert.equal(otherJobs.length, 1);
  assert.ok(!body.jobs.some((job) => job.id === otherJobs[0].id));
});

test('regenerar una propuesta y reejecutar una ejecución', async () => {
  const { ctx, rendered } = setup(async () => structuredClone(proposal));
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const item = await reach(ctx, 'revision');
  assert.equal(ctx.store.getItem(item.id)?.iteration, 1);
  const stale = join(ctx.config.dataDir, 'media', item.id, 'v1-1.jpg');
  mkdirSync(join(ctx.config.dataDir, 'media', item.id), { recursive: true });
  writeFileSync(stale, 'x');

  const run = await app.request(`/api/items/${item.id}/run`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'produce' }),
  });
  assert.equal(run.status, 200);
  assert.equal(ctx.store.getItem(item.id)?.status, 'produciendo');
  const again = await app.request(`/api/items/${item.id}/run`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'produce' }),
  });
  assert.equal(again.status, 400);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.iteration, 2);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  assert.equal(rendered.length, 2 * proposal.slides.length);
  assert.equal(existsSync(stale), false);

  const [last] = ctx.store.listJobs();
  const rerun = await app.request(`/api/jobs/${last.id}/rerun`, { method: 'POST', headers });
  assert.equal(rerun.status, 200);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.iteration, 3);

  const detail = await app.request(`/api/jobs/${last.id}`, { headers });
  const body = (await detail.json()) as { job: { item_title: string }; events: { kind: string }[] };
  assert.equal(body.job.item_title, 'x');
  assert.deepEqual(
    body.events.map((event) => event.kind),
    ['prompt', 'step', 'step'],
  );

  const revise = await app.request(`/api/items/${item.id}/run`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'revise' }),
  });
  assert.equal(revise.status, 400);
});

test('resaltado, anotación, fuente y contexto en la lámina', () => {
  const html = buildSlideHtml(
    '{{title}}|{{body}}|{{note}}|{{source}}|{{service}}|{{seconds}}',
    '',
    { kicker: '', title: 'Una [[frase <clave>]]', body: 'b', note: 'n', source: 'NIST' },
    0,
    1,
    { service: 'Grow"', seconds: '4.5' },
  );
  assert.equal(html, 'Una <mark>frase &lt;clave&gt;</mark>|b|n|NIST|Grow&quot;|4.5');
});

test('los archivos iniciales se crean solo si faltan y nunca se sobrescriben ni se borran', () => {
  const root = mkdtempSync(join(tmpdir(), 'inicial-'));
  const created = ensureInitialFiles(root);
  assert.deepEqual(created.sort(), Object.keys(INITIAL_FILES).sort());
  for (const file of created) assert.equal(readFileSync(join(root, file), 'utf8'), INITIAL_FILES[file]);

  // Lo que ya existe es de quien lo edita: ni se reescribe ni se borra, aunque no venga de los iniciales.
  writeFileSync(join(root, 'bases/perfiles/squai/estrategia.md'), 'editada');
  rmSync(join(root, 'bases/perfiles/squai/icp.md'));
  mkdirSync(join(root, 'bases/perfiles/squai/templates'), { recursive: true });
  writeFileSync(join(root, 'bases/perfiles/squai/templates/propio.html'), 'mío');
  writeFileSync(join(root, '.seed.json'), '{}');
  assert.deepEqual(ensureInitialFiles(root), ['bases/perfiles/squai/icp.md']);
  assert.equal(readFileSync(join(root, 'bases/perfiles/squai/estrategia.md'), 'utf8'), 'editada');
  assert.equal(readFileSync(join(root, 'bases/perfiles/squai/templates/propio.html'), 'utf8'), 'mío');
  assert.equal(readFileSync(join(root, '.seed.json'), 'utf8'), '{}');
  assert.deepEqual(ensureInitialFiles(root), []);
});

test('siguiente horario libre', () => {
  const slots = [
    { weekday: 1, time: '12:00' },
    { weekday: 3, time: '09:30' },
  ];
  const now = new Date('2026-11-16T18:00:00Z');
  assert.equal(nextSlot(slots, [], now, 'America/Bogota'), '2026-11-18T14:30:00.000Z');
  assert.equal(
    nextSlot(slots, ['2026-11-18T14:30:00.000Z'], now, 'America/Bogota'),
    '2026-11-23T17:00:00.000Z',
  );
  assert.equal(nextSlot([], [], now, 'America/Bogota'), null);
});

test('tráfico de salida acumulado por mes', () => {
  const table = [
    'Inter-|   Receive                                                |  Transmit',
    ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
    '    lo: 500 5 0 0 0 0 0 0 500 5 0 0 0 0 0 0',
    '  ens3: 9000 9 0 0 0 0 0 0 4000 4 0 0 0 0 0 0',
    '  ens4: 100 1 0 0 0 0 0 0 1000 1 0 0 0 0 0 0',
  ].join('\n');
  assert.equal(transmittedBytes(table), 5000);
  const first = addEgress(null, '2026-11', 5000);
  assert.deepEqual(first, { month: '2026-11', bytes: 0, last: 5000 });
  const second = addEgress(first, '2026-11', 7500);
  assert.equal(second.bytes, 2500);
  assert.equal(addEgress(second, '2026-11', 300).bytes, 2800);
  assert.equal(addEgress(second, '2026-12', 8000).bytes, 500);
});

test('api: vista previa de template, planificación y servidor', async () => {
  const { ctx } = setup(async () => proposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const content = readFileSync(join(ctx.workspace.root, 'bases/perfiles/squai/templates/carrusel-squai.html'), 'utf8');
  const preview = await app.request('/api/templates/preview', {
    method: 'POST',
    headers,
    body: JSON.stringify({ content, service: 'Learn' }),
  });
  const body = (await preview.json()) as { width: number; formats: string[]; slides: string[] };
  assert.equal(body.width, 1080);
  assert.deepEqual(body.formats, ['carrusel']);
  assert.equal(body.slides.length, 6);
  assert.match(body.slides[0], /data-service="Learn" data-index="1" data-total="6"/);
  assert.match(body.slides[0], /<mark>frase clave<\/mark>/);
  const invalid = await app.request('/api/templates/preview', {
    method: 'POST',
    headers,
    body: JSON.stringify({ content: '<p>{{title}}</p>' }),
  });
  assert.equal(invalid.status, 400);

  const planning = await app.request('/api/planning', {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      pieces: 99,
      slots: [
        { weekday: 5, time: '18:00' },
        { weekday: 9, time: '18:00' },
        { weekday: 1, time: 'tarde' },
        { weekday: 1, time: '08:00' },
      ],
    }),
  });
  // El máximo de piezas es el de la planificación del perfil: 21 al nacer.
  assert.deepEqual(await planning.json(), {
    ...INITIAL_PLANNING,
    pieces: 21,
    slots: [
      { weekday: 1, time: '08:00' },
      { weekday: 5, time: '18:00' },
    ],
  });

  const server = (await (await app.request('/api/server', { headers })).json()) as {
    limits: { ocpu: number };
    disk: { total: number };
  };
  assert.equal(server.limits.ocpu, 4);
  assert.ok(server.disk.total > 0);
});

test('un motion pasa del guion al animador y se compone con la biblioteca', async () => {
  const inputs: ExecutorInput[] = [];
  const composition = motionComposition();
  const { ctx, compositions, rendered } = setup(async (input) => {
    if (!isVisualPass(input)) inputs.push(input);
    return input.agent === 'animador' ? { composition } : { ...reelProposal, template: 'no-existe.html' };
  });
  ctx.store.addLearning({ text: 'Nada se encima con el texto del beat.', scope: { kind: 'formato', value: 'motion' }, status: 'aprobado', item_id: null });
  ctx.store.addLearning({ text: 'El carrusel cierra con una pregunta.', scope: { kind: 'formato', value: 'carrusel' }, status: 'aprobado', item_id: null });
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  assert.deepEqual(inputs.map((input) => input.agent), ['productor', 'animador']);
  assert.match(inputs[0].prompt, /para este formato: componentes\.html\./);

  const produced = ctx.store.getItem(item.id);
  assert.equal(produced?.status, 'revision');
  assert.equal(produced?.spec?.template, 'componentes.html');
  assert.equal(produced?.spec?.composition, composition);
  assert.deepEqual(produced?.assets, [`${item.id}/v1.mp4`]);
  assert.equal(rendered.length, 0);

  // El servidor es dueño del tiempo: el render y el animador reciben los mismos cortes.
  const [job] = compositions;
  assert.equal(compositions.length, 1);
  assert.equal(job.width, 1080);
  assert.equal(job.height, 1920);
  assert.equal(job.data.service, 'One');
  assert.equal(job.data.duration, 39);
  assert.deepEqual(job.data.beats.map((beat) => beat.start), [0, 5.3, 10.3, 15.3, 21.3, 26.3, 31.3]);
  assert.deepEqual(job.data.beats.map((beat) => beat.seconds), [5.3, 5, 5, 6, 5, 5, 7.7]);
  assert.equal(job.data.cta_word, produced?.cta_word);
  assert.equal(job.data.plan?.elements[0].text, 'Hola');

  // El animador: Opus, esfuerzo alto, sin herramientas de escritura, con el guion cronometrado y su contexto.
  const animador = inputs[1];
  assert.equal(animador.model, 'claude-opus-5-5');
  assert.equal(animador.effort, 'high');
  assert.deepEqual(animador.tools, ['Read', 'Glob', 'Grep', 'Skill']);
  assert.ok(animador.prompt.includes(JSON.stringify(job.data.beats)));
  assert.match(animador.prompt, /<skill nombre="animador-reel">/);
  assert.match(animador.prompt, /<base nombre="sistema-de-video\.md">/);
  assert.match(animador.prompt, /Nada se encima con el texto del beat\./);
  assert.doesNotMatch(animador.prompt, /El carrusel cierra con una pregunta\./);

  const html = buildCompositionHtml(job.template, '', job.data);
  assert.match(html, /aria-label="Squai"/);
  assert.doesNotMatch(html, /<video|id="closing"|\{\{\w+\}\}/);
  assert.deepEqual(ctx.workspace.templatesFor({ format: 'motion' }).map(template => template.name), ['componentes.html']);
});

test('api: la vista previa del reel es el marco con el reel de ejemplo, con controles y muestra en video', async () => {
  const { ctx, compositions } = setup(async () => proposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const read = (name: string) => readFileSync(join(ctx.workspace.root, 'bases/perfiles/squai/templates', name), 'utf8');
  const post = (path: string, content: string) =>
    app.request(path, { method: 'POST', headers, body: JSON.stringify({ content, service: 'One' }) });
  const preview = (await (await post('/api/templates/preview', read('reel-marco.html'))).json()) as {
    engine: string;
    duration: number;
    slides: string[];
  };
  assert.equal(preview.engine, 'hyperframes');
  assert.ok(preview.duration >= 30 && preview.duration <= 45, `${preview.duration} s`);
  assert.equal(preview.slides.length, 1);
  const [page] = preview.slides;
  assert.doesNotMatch(page, /cdn\.jsdelivr\.net/);
  assert.match(page, /GSAP 3\.15\.0/);
  assert.match(page, /addEventListener\("message"/);
  // El reel de ejemplo: su guion, su composición dentro del marco y la palabra de CTA del cierre; nada de láminas viejas.
  assert.match(page, /Un agente no es \[\[chat\]\]/);
  assert.match(page, /<section class="beat" data-beat="0">/);
  assert.match(page, /"cta_word":"AGENTE"/);
  assert.doesNotMatch(page, /Paso \d|kicker|\{\{\w+\}\}/);

  const sample = await post('/api/templates/sample', read('reel-marco.html'));
  const { url } = (await sample.json()) as { url: string };
  assert.match(url, /^\/media\/_muestras\/[0-9a-f]{16}\.mp4$/);
  assert.equal(compositions.length, 1);
  assert.equal(compositions[0].data.beats.length, 7);
  assert.match(compositions[0].composition ?? '', /<section class="beat" data-beat="0">/);
  assert.equal((await post('/api/templates/sample', read('editorial.html'))).status, 400);
});

test('encuentra el headless shell de playwright', () => {
  const root = mkdtempSync(join(tmpdir(), 'pw-'));
  assert.equal(findHeadlessShell([join(root, 'nada'), root]), undefined);
  for (const build of ['chromium_headless_shell-1100', 'chromium_headless_shell-1243', 'chromium-1243']) {
    mkdirSync(join(root, build, 'chrome-headless-shell-linux64'), { recursive: true });
    writeFileSync(join(root, build, 'chrome-headless-shell-linux64', 'chrome-headless-shell'), '');
  }
  assert.equal(
    findHeadlessShell([root]),
    join(root, 'chromium_headless_shell-1243', 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
  );
});

test('plan de edición: correcciones, recorte, subtítulos y gráficos', () => {
  const source = { duration: 20, words: transcript };
  const plan = normalizePlan(
    {
      trim: { start: 0.5, end: 15 },
      fixes: [
        { from: 0, to: 0, text: '¿Sabes' },
        { from: 11, to: 12, text: 'el agente' },
        { from: 99, to: 3, text: 'x' },
      ],
      graphics: [{ kind: 'tag', x: 540, y: 500, from: 8, to: 10, text: 'IA' }],
    },
    source,
  );
  assert.equal(plan.fixes.length, 2);
  assert.equal(plan.graphics[0].text, 'IA');
  const { duration, edit } = buildEdit(source, plan, fixtureCaptionRules());
  assert.equal(duration, 14.5);
  const text = edit.words.map((word) => word.text).join(' ');
  assert.equal(text, '¿Sabes qué es un agente Es un proceso con inteligencia artificial el agente decide');
  assert.equal(edit.words[0].start, 0.5);
  assert.ok(edit.captions.every((caption) => caption.words.map((index) => edit.words[index].text).join(' ').length <= 26));
  assert.deepEqual(edit.captions.flatMap((caption) => caption.words), edit.words.map((_, index) => index));

  assert.equal(normalizePlan({ trim: { start: 5, end: 6 } }, source).trim.end, 20);
});

test('un reel con video grabado se transcribe, se planifica y se compone', async () => {
  const prompts: string[] = [];
  const answers = [
    { hook: '' },
    { hook: '¿Qué es un [[agente]]?' },
    { hook: 'Agentes, [[sin humo]]', learning: 'El hook no pregunta.' },
  ];
  const { ctx, compositions } = setup(async (input) => {
    if (placing(input) || footageLooking(input)) return placed;
    prompts.push(input.prompt);
    const answer = answers.shift()!;
    return {
      copies: copies('Un agente decide solo.'),
      rules: [{ base: 'bases/sistema-de-video.md', rule: 'Hook de máximo 9 palabras.' }],
      cta_word: 'LISTA',
      template: 'componentes.html',
      script: 'Guion corregido.',
      trim: { start: 0.5, end: 15 },
      fixes: [{ from: 11, to: 12, text: 'el agente' }],
      graphics: footagePlan.graphics.map((g, i) => i ? g : { ...g, text: answer.hook }),
      learning: answer.learning,
    };
  });
  applyWorkspaceUpdates(ctx, [bibliotecaDeSonidos, disenoSonoro]);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const item = ctx.store.createItem({ title: 'Agentes', format: 'reel', service: 'One' });
  const post = ctx.store.createItem({ title: 'Post', format: 'post' });
  const upload = (id: string, name: string) =>
    app.request(`/api/items/${id}/footage?name=${name}`, { method: 'POST', headers, body: 'video' });
  assert.equal((await upload(post.id, 'a.mov')).status, 400);
  assert.equal((await upload(item.id, 'a.txt')).status, 400);
  const uploaded = await upload(item.id, 'KGBQ2465.MOV');
  assert.equal(uploaded.status, 200);
  assert.equal(ctx.store.getItem(item.id)?.footage, `${item.id}/material-original.mov`);
  assert.equal(ctx.store.getItem(item.id)?.status, 'preproduccion');

  // Con video grabado la preproducción es obligatoria: el plan de edición espera la aprobación sin renderizar.
  await ctx.queue.work();
  const preproduced = ctx.store.getItem(item.id);
  assert.equal(preproduced?.status, 'preproduccion');
  assert.equal(compositions.length, 0);
  const preproduction = ctx.store.listJobEvents(ctx.store.latestJob(item.id)?.id as string).filter((event) => event.kind === 'step');
  assert.deepEqual(preproduction.map((event) => event.name), [
    'Preparando el video',
    'Transcribiendo el audio',
    'Transcripción lista',
    'La edición incumple reglas',
    'Preproducción lista',
  ]);
  // Sin música elegida no se aprueba; la persona sube un tema desde la tarjeta y lo marca.
  assert.equal((await app.request(`/api/items/${item.id}/approve`, { method: 'POST', headers })).status, 409);
  const withTrack = (await (await app.request(`/api/items/${item.id}/music?name=tema.mp3`, { method: 'POST', headers, body: MP3 })).json()) as ItemView;
  const chosen = await app.request(`/api/items/${item.id}/music`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ music_id: withTrack.music_choices[0].id }),
  });
  editAutomation(ctx, 'aprobar-boceto', { enabled: true });
  assert.equal(chosen.status, 200);
  assert.equal((await app.request(`/api/items/${item.id}/approve`, { method: 'POST', headers })).status, 200);
  await ctx.queue.work();
  const produced = ctx.store.getItem(item.id);
  assert.equal(produced?.status, 'revision');
  assert.equal(produced?.footage, `${item.id}/material.mp4`);
  assert.equal(existsSync(join(ctx.config.dataDir, 'media', item.id, 'material-original.mov')), false);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /<skill nombre="graficos-sobre-video">/);
  assert.match(prompts[0], /<skill nombre="diseno-sonoro">/);
  assert.doesNotMatch(prompts[0], /Reglas de la edición/);
  assert.match(prompts[0], /Duración del video: 20\.0 s/);
  assert.match(prompts[0], /\n4\t5\.00\tagente\n/);
  assert.match(prompts[0], /para video grabado: componentes\.html\./);
  assert.match(prompts[1], /«text» es un texto/);
  const [job] = compositions;
  assert.equal(job.footage, join(ctx.config.dataDir, 'media', item.id, 'material.mp4'));
  assert.deepEqual(job.data.footage, { src: '', start: 0.5 });
  assert.equal(job.data.duration, 14.5);
  assert.equal(job.data.plan?.elements[0].text, '¿Qué es un [[agente]]?');
  assert.match(job.data.edit?.words.map((word) => word.text).join(' ') ?? '', /el agente decide$/);
  assert.equal(produced?.spec?.template, 'componentes.html');
  assert.equal(produced?.spec?.edit?.graphics[1].text, 'IA');
  assert.equal(job.data.plan?.elements[1].from, 8.5);
  assert.deepEqual(produced?.spec?.rules, [{ base: 'bases/sistema-de-video.md', rule: 'Hook de máximo 9 palabras.' }]);
  const steps = ctx.store
    .listJobEvents(ctx.store.latestJob(item.id)?.id as string)
    .filter((event) => event.kind === 'step')
    .map((event) => event.name);
  assert.deepEqual(steps, [
    'Ubicando los textos',
    'Ubicación',
    'Revisión visual',
    'Propuesta lista',
  ]);

  await app.request(`/api/items/${item.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'ajustes', notes: 'El hook no debe ser pregunta.' }),
  });
  await ctx.queue.work();
  assert.match(prompts[2], /Edición actual:/);
  assert.match(prompts[2], /El hook no debe ser pregunta/);
  assert.equal(compositions[1].data.plan?.elements[0].text, 'Agentes, [[sin humo]]');
  assert.equal(ctx.store.getItem(item.id)?.iteration, 2);
  assert.equal(existsSync(join(ctx.config.dataDir, 'media', item.id, 'material.json')), true);
  assert.equal(ctx.store.listLearnings('pendiente')[0].text, 'El hook no pregunta.');

  const sample = await app.request('/api/templates/preview', {
    method: 'POST',
    headers,
    body: JSON.stringify({ content: readFileSync(join(ctx.workspace.root, 'bases/perfiles/squai/templates/componentes.html'), 'utf8') }),
  });
  const preview = (await sample.json()) as { footage: boolean; slides: string[] };
  assert.equal(preview.footage, true);
  assert.match(preview.slides[0], /"captions":\[/);
  assert.match(preview.slides[0], /data-media-start="0"/);
  assert.doesNotMatch(preview.slides[0], /id="progress"/);
});

test('POST /api/items y el planner aceptan y descartan las mismas piezas', async () => {
  const at = '2026-11-17T12:00:00-05:00';
  const ideas = [
    { title: ' ', format: 'post', scheduled_at: at },
    { title: 'Alias', format: 'video', scheduled_at: at },
    { title: 'Rara', format: 'Infografía', scheduled_at: at },
    { title: 'Fecha mala', format: 'post', scheduled_at: 'mañana' },
    { title: 'Bien', format: 'carrusel', scheduled_at: at },
  ];
  const created = (store: { listItems(): { title: string; format: string; scheduled_at: string | null }[] }) =>
    store
      .listItems()
      .map(({ title, format, scheduled_at }) => ({ title, format, scheduled_at }))
      .sort((a, b) => a.title.localeCompare(b.title));

  const web = setup(async () => proposal);
  activate(web.ctx);
  const app = createApp(web.ctx);
  const headers = { cookie: await login(app) };
  const statuses: number[] = [];
  for (const idea of ideas) {
    const response = await app.request('/api/items', { method: 'POST', headers, body: JSON.stringify({ ...idea, profile_id: 'squai' }) });
    statuses.push(response.status);
  }
  assert.deepEqual(statuses, [400, 201, 400, 400, 201]);

  const planned = setup(async ({ agent }) => (agent === 'planner' ? { items: ideas, research: '' } : proposal));
  planned.ctx.store.enqueue('plan', 'planner', null);
  await planned.ctx.queue.work();
  assert.deepEqual(created(planned.ctx.store), created(web.ctx.store));
  assert.deepEqual(created(web.ctx.store), [
    { title: 'Alias', format: 'reel', scheduled_at: '2026-11-17T17:00:00.000Z' },
    { title: 'Bien', format: 'carrusel', scheduled_at: '2026-11-17T17:00:00.000Z' },
  ]);
  const plan = planned.ctx.store.listJobs().find((job) => job.action === 'plan');
  const discarded = planned.ctx.store
    .listJobEvents(plan?.id ?? '')
    .find((event) => event.name === 'Ideas descartadas');
  assert.equal(
    discarded?.body,
    ['una idea sin título', '"Rara" con formato "Infografía"', '"Fecha mala" con fecha "mañana"'].join('\n'),
  );
});

test('api: siguiente horario libre y taxonomía', async () => {
  const { ctx, clock } = setup(async () => proposal);
  activate(ctx);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  clock.set('2026-11-16T12:00:00Z');
  const next = async (query = '') =>
    ((await (await app.request(`/api/slots/next${query}`, { headers })).json()) as { at: string | null }).at;
  assert.equal(await next(), '2026-11-16T17:00:00.000Z');
  const created = await app.request('/api/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profile_id: 'squai', title: 'Ocupa el lunes', scheduled_at: '2026-11-16T17:00:00.000Z' }),
  });
  const { id } = (await created.json()) as { id: string };
  assert.equal(await next(), '2026-11-17T17:00:00.000Z');
  assert.equal(await next(`?except=${id}`), '2026-11-16T17:00:00.000Z');

  const taxonomy = await app.request('/api/taxonomy', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ pillars: [' Anti-humo ', '', 3], services: 'One', funnel: ['TOFU'] }),
  });
  const expected = { pillars: ['Anti-humo', '3'], services: [], funnel: ['TOFU'], ctas: [], hooks: [], situations: [] };
  assert.deepEqual(await taxonomy.json(), expected);
  const status = (await (await app.request('/api/status', { headers })).json()) as AppStatus;
  assert.deepEqual(status.taxonomy, expected);
  assert.equal(status.timezone, 'America/Bogota');
});

test('api: la taxonomía trae ganchos y situaciones por defecto y se editan', async () => {
  const { ctx } = setup(async () => proposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const status = async () => ((await (await app.request('/api/status', { headers })).json()) as AppStatus).taxonomy;
  const seeded = await status();
  assert.deepEqual(seeded.hooks, [
    'Situación vivida',
    'Creencia corregida',
    'Error común con su corrección',
    'Antes/después de una instrucción',
    'Pregunta con respuesta inmediata',
    'Dato verificable de la ficha',
  ]);
  assert.ok(seeded.situations.length > 0);
  // Una taxonomía de squai guardada antes de que existieran las listas nuevas las recibe al arrancar.
  writeFileSync(
    join(ctx.workspace.root, 'bases/perfiles/squai/taxonomia.json'),
    JSON.stringify({ pillars: ['Anti-humo'], services: [], funnel: [], ctas: [] }),
  );
  const { queue: _, ...parts } = ctx;
  createContext(parts);
  assert.deepEqual((await status()).hooks, seeded.hooks);
  assert.deepEqual((await status()).pillars, ['Anti-humo']);
  const saved = await app.request('/api/taxonomy', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ hooks: [' Mito roto ', ''], situations: ['Dueño de pyme'] }),
  });
  assert.deepEqual(await saved.json(), {
    pillars: [],
    services: [],
    funnel: [],
    ctas: [],
    hooks: ['Mito roto'],
    situations: ['Dueño de pyme'],
  });
  assert.deepEqual((await status()).hooks, ['Mito roto']);
});

test('gancho y situación: el planner y la creación manual aceptan y descartan los mismos valores', async () => {
  const idea = { message: 'm', format: 'post', scheduled_at: '2026-11-17T12:00:00-05:00' };
  const ideas = [
    { ...idea, title: 'Válida', hook: 'Creencia corregida', situation: 'Dueño de pyme con datos dispersos' },
    { ...idea, title: 'Inventada', hook: 'Clickbait', situation: 'Cualquiera' },
    { ...idea, title: 'Sin etiquetas' },
  ];
  const expected = [
    { title: 'Válida', hook: 'Creencia corregida', situation: 'Dueño de pyme con datos dispersos' },
    { title: 'Inventada', hook: '', situation: '' },
    { title: 'Sin etiquetas', hook: '', situation: '' },
  ];
  const seen = (items: { title: string; hook: string; situation: string }[]) =>
    items.map(({ title, hook, situation }) => ({ title, hook, situation }));

  const inputs: { prompt: string; schema: object }[] = [];
  const planned = setup(async ({ agent, prompt, schema }) => {
    if (agent !== 'planner') return proposal;
    inputs.push({ prompt, schema });
    return { items: ideas, research: '' };
  });
  planned.ctx.store.enqueue('plan', 'planner', null);
  await planned.ctx.queue.work();
  assert.deepEqual(seen(planned.ctx.store.listItems()), expected);
  assert.match(inputs[0].prompt, /Ganchos: Situación vivida, Creencia corregida,/);
  assert.match(inputs[0].prompt, /Situaciones: Usa IA a ratos y sin criterio,/);
  const properties = JSON.stringify(inputs[0].schema);
  assert.match(properties, /"hook":\{"type":"string"\}/);
  assert.match(properties, /"situation":\{"type":"string"\}/);

  const manual = setup(async () => proposal);
  activate(manual.ctx);
  const app = createApp(manual.ctx);
  const headers = { cookie: await login(app) };
  for (const entry of ideas) {
    const created = await app.request('/api/items', { method: 'POST', headers, body: JSON.stringify({ ...entry, profile_id: 'squai' }) });
    assert.equal(created.status, 201);
  }
  assert.deepEqual(seen(manual.ctx.store.listItems()), expected);
});

test('api: la pieza guarda y edita su gancho y su situación dentro de la taxonomía', async () => {
  const { ctx } = setup(async () => proposal);
  activate(ctx);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const created = await app.request('/api/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profile_id: 'squai', title: 'Pieza', format: 'carrusel', hook: 'Situación vivida' }),
  });
  const { id, hook, situation } = (await created.json()) as { id: string; hook: string; situation: string };
  assert.deepEqual([hook, situation], ['Situación vivida', '']);
  await ctx.queue.work();
  const patch = async (body: object) =>
    (await (await app.request(`/api/items/${id}`, { method: 'PATCH', headers, body: JSON.stringify(body) })).json()) as {
      hook: string;
      situation: string;
    };
  assert.deepEqual(await patch({ hook: 'Creencia corregida', situation: 'Docente que debe enseñar con IA' }), {
    ...(await patch({})),
    hook: 'Creencia corregida',
    situation: 'Docente que debe enseñar con IA',
  });
  // Un valor fuera de la taxonomía no pisa el actual; vacío lo quita.
  const kept = await patch({ hook: 'Clickbait', situation: 'Cualquiera' });
  assert.deepEqual([kept.hook, kept.situation], ['Creencia corregida', 'Docente que debe enseñar con IA']);
  const cleared = await patch({ hook: '' });
  assert.deepEqual([cleared.hook, cleared.situation], ['', 'Docente que debe enseñar con IA']);
});

const PEXELS = 'https://images.pexels.com/photos/3184465/pexels-photo-3184465.jpeg?auto=compress&cs=tinysrgb&w=1600';
const photoPost = {
  ...proposal,
  template: 'post-foto-squai.html',
  slides: [
    {
      kicker: '',
      title: 'El problema no es el equipo, es el [[proceso]]',
      body: 'Ordénalo primero.',
      note: 'sin prisa',
      photo: PEXELS,
      align: 'right',
      position: '59% center',
    },
  ],
};

/** El pase visual se reconoce por su esquema: pregunta si el agente vio el render. */
const isVisualPass = (input: ExecutorInput) => 'seen' in ((input.schema as { properties?: object }).properties ?? {});

test('post con foto: la lámina se renderiza con la plantilla con foto y la foto incrustada', async () => {
  const fetched: string[] = [];
  const { ctx, rendered } = setup(async () => photoPost, {}, {
    photos: async (url) => {
      fetched.push(url);
      return 'data:image/jpeg;base64,QUJD';
    },
  });
  const item = lifecycle.create(ctx, { title: 'Proceso', format: 'post' });
  await ctx.queue.work();
  const saved = ctx.store.getItem(item.id);
  assert.equal(saved?.status, 'revision');
  assert.deepEqual(fetched, [PEXELS]);
  assert.equal(rendered.length, 1);
  const [{ html, width, height }] = rendered;
  assert.deepEqual([width, height], [1080, 1350]);
  assert.match(html, /url\('data:image\/jpeg;base64,QUJD'\)/);
  assert.match(html, /data-align="right"/);
  assert.match(html, /background-position: 59% center/);
  assert.match(html, /<html lang="es">/);
  assert.match(html, /<mark>proceso<\/mark>/);
  assert.doesNotMatch(html, /pexels|\{\{/);
  assert.equal(saved?.spec?.slides[0].photo, PEXELS);
  assert.equal(saved?.spec?.slides[0].align, 'right');
});

test('la plantilla con foto solo se ofrece al post y se reconoce por el placeholder de imagen', () => {
  const { ctx } = setup(async () => proposal);
  const names = (format: Format) =>
    ctx.workspace.templatesFor({ format }).map((info) => info.name);
  assert.ok(names('post').includes('post-foto-squai.html'));
  for (const format of ['carrusel', 'story', 'reel'] as const) {
    assert.ok(!names(format).includes('post-foto-squai.html'), format);
  }
  const info = ctx.workspace.templatesFor({ format: 'post' }).find((entry) => entry.name === 'post-foto-squai.html');
  assert.equal(info?.photo, true);
  assert.ok(ctx.workspace.templatesFor({ format: 'post' }).some((entry) => !entry.photo));
});

test('api: la vista previa de la plantilla con foto muestra una lámina de muestra con foto', async () => {
  const { ctx } = setup(async () => proposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const content = readFileSync(join(ctx.workspace.root, 'bases/perfiles/squai/templates/post-foto-squai.html'), 'utf8');
  const response = await app.request('/api/templates/preview', {
    method: 'POST',
    headers,
    body: JSON.stringify({ content, service: 'Learn' }),
  });
  const body = (await response.json()) as { formats: string[]; slides: string[] };
  assert.deepEqual(body.formats, ['post']);
  assert.equal(body.slides.length, 1);
  assert.match(body.slides[0], /url\('https:\/\/images\.pexels\.com\/photos\/\d+\//);
  assert.match(body.slides[0], /data-align="(left|right|center)"/);
  assert.match(body.slides[0], /data-service="Learn"/);
  assert.match(body.slides[0], /<mark>/);
  assert.doesNotMatch(body.slides[0], /\{\{/);
});

const withSlide = (patch: Record<string, unknown>) => ({ ...photoPost, slides: [{ ...photoPost.slides[0], ...patch }] });

test('post con foto válido pasa sin reintento', async () => {
  let asks = 0;
  const { ctx } = setup(async (input) => {
    if (!isVisualPass(input)) asks++;
    return photoPost;
  });
  const item = lifecycle.create(ctx, { title: 'Proceso', format: 'post' });
  await ctx.queue.work();
  assert.equal(asks, 1);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

const BROKEN_PHOTOS: [string, Record<string, unknown>, RegExp][] = [
  ['alineación inválida', { align: 'top' }, /alineación/],
  ['sin alineación', { align: undefined }, /alineación/],
  ['posición mal formada', { position: 'a la izquierda' }, /posición/],
  ['posición sin center', { position: '59% top' }, /posición/],
  ['posición fuera de rango', { position: '120% center' }, /posición/],
  ['host no permitido', { photo: 'https://example.com/photos/1/a.jpg' }, /images\.pexels\.com/],
  ['sin foto', { photo: undefined }, /images\.pexels\.com/],
  ['foto de Pexels sin forma de foto', { photo: 'https://images.pexels.com/videos/1/a.mp4' }, /images\.pexels\.com/],
  ['dos resaltados', { title: 'El [[problema]] es el [[proceso]]' }, /un solo resaltado/],
  ['sin resaltado', { title: 'El problema es el proceso' }, /un solo resaltado/],
  ['resaltado de más de 3 palabras', { title: 'El problema es [[el proceso de siempre aquí]]' }, /1 a 3 palabras/],
];

for (const [name, patch, reason] of BROKEN_PHOTOS) {
  test(`post con foto: ${name} se reintenta con el motivo y, si persiste, queda en error`, async () => {
    const prompts: string[] = [];
    const { ctx, clock } = setup(async ({ prompt }) => {
      prompts.push(prompt);
      return withSlide(patch);
    });
    const item = lifecycle.create(ctx, { title: 'Proceso', format: 'post' });
    await ctx.queue.work();
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], reason);
    clock.advance(3600000);
    await ctx.queue.work();
    clock.advance(3600000);
    await ctx.queue.work();
    assert.equal(ctx.store.getItem(item.id)?.status, 'error');
  });
}

test('post con foto: la propuesta corregida en el reintento llega a revisión', async () => {
  let asks = 0;
  const { ctx } = setup(async (input) => (isVisualPass(input) || ++asks > 1 ? photoPost : withSlide({ align: 'top' })));
  const item = lifecycle.create(ctx, { title: 'Proceso', format: 'post' });
  await ctx.queue.work();
  assert.equal(asks, 2);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

test('una plantilla sin foto no exige los campos de foto', async () => {
  const { ctx } = setup(async () => ({ ...proposal, slides: [slide] }));
  const item = lifecycle.create(ctx, { title: 'x', format: 'post' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

test('post con foto subida: no exige la URL de Pexels', async () => {
  let asks = 0;
  const { ctx, upload } = await photoApp(async (input) => {
    if (!isVisualPass(input)) asks++;
    return withSlide({ photo: undefined });
  });
  const item = ctx.store.createItem({ title: 'Proceso', format: 'post' });
  assert.equal((await upload(item.id, 'fondo.jpg', JPG)).status, 200);
  lifecycle.requestRun(ctx, 'produce', item.id);
  await ctx.queue.work();
  assert.equal(asks, 1);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

test('post con foto: si la descarga falla, la pieza termina en error con el motivo y sin enlace de respaldo', async () => {
  const { ctx, clock, rendered } = setup(async () => photoPost, {}, {
    photos: async () => {
      throw new Error('La foto pesa más de 15 MB.');
    },
  });
  const item = lifecycle.create(ctx, { title: 'Proceso', format: 'post' });
  for (let attempt = 0; attempt < 3; attempt++) {
    await ctx.queue.work();
    clock.advance(3600000);
  }
  const failed = ctx.store.getItem(item.id);
  assert.equal(failed?.status, 'error');
  assert.match(failed?.error ?? '', /La foto pesa más de 15 MB/);
  assert.equal(rendered.length, 0);
});

function stubFetch(respond: (url: string, init: RequestInit) => Promise<Response>) {
  const original = globalThis.fetch;
  globalThis.fetch = ((url: string, init: RequestInit) => respond(String(url), init)) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

const image = (body: BodyInit = 'ABC', headers: Record<string, string> = { 'content-type': 'image/jpeg' }) =>
  new Response(body, { headers });

test('downloadPhoto: una foto de Pexels queda incrustada como data URI', async () => {
  const restore = stubFetch(async () => image());
  try {
    assert.equal(await downloadPhoto(PEXELS), 'data:image/jpeg;base64,QUJD');
  } finally {
    restore();
  }
});

test('downloadPhoto: rechaza hosts que no son images.pexels.com sin llegar a pedirlos', async () => {
  let requested = 0;
  const restore = stubFetch(async () => {
    requested++;
    return image();
  });
  try {
    for (const url of [
      'https://evil.example/foto.jpg',
      'https://images.pexels.com.evil.example/foto.jpg',
      'http://images.pexels.com/foto.jpg',
      'https://www.pexels.com/foto.jpg',
      'no es una url',
    ]) {
      await assert.rejects(downloadPhoto(url), /images\.pexels\.com/, url);
    }
    assert.equal(requested, 0);
  } finally {
    restore();
  }
});

test('downloadPhoto: rechaza archivos mayores a 15 MB, anunciados o no', async () => {
  const big = new Uint8Array(15 * 1024 * 1024 + 1);
  for (const response of [
    () => image(big),
    () => image('ABC', { 'content-type': 'image/jpeg', 'content-length': String(big.length) }),
  ]) {
    const restore = stubFetch(async () => response());
    try {
      await assert.rejects(downloadPhoto(PEXELS), /15 MB/);
    } finally {
      restore();
    }
  }
});

test('downloadPhoto: rechaza lo que no es una imagen y las respuestas con error', async () => {
  for (const [response, expected] of [
    [image('<html>', { 'content-type': 'text/html' }), /no es una imagen/],
    [image('ABC', {}), /no es una imagen/],
    [new Response('', { status: 404, headers: { 'content-type': 'image/jpeg' } }), /404/],
  ] as const) {
    const restore = stubFetch(async () => response.clone());
    try {
      await assert.rejects(downloadPhoto(PEXELS), expected);
    } finally {
      restore();
    }
  }
});

test('downloadPhoto: corta a los 25 s y no sigue redirecciones', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let init: RequestInit | undefined;
  const restore = stubFetch(
    (_url, options) =>
      new Promise((_resolve, reject) => {
        init = options;
        options.signal?.addEventListener('abort', () => reject(options.signal?.reason));
      }),
  );
  try {
    const pending = assert.rejects(downloadPhoto(PEXELS), /25 s/);
    t.mock.timers.tick(25000);
    await pending;
    assert.equal(init?.redirect, 'error');
  } finally {
    restore();
  }
});

test('el workspace de ejemplo trae la skill post-foto-squai con sus referencias y los agentes la reciben con las herramientas web', async () => {
  const inputs: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    inputs.push(input);
    return input.agent === 'revisor' ? { ...photoPost, learning: '', learning_scope: 'global' } : photoPost;
  });
  const skill = join(ctx.workspace.root, 'bases/perfiles/squai/skills/post-foto-squai');
  const text = ['SKILL.md', 'references/template-rules.md', 'references/image-search.md', 'references/composition-and-alignment.md']
    .map((file) => readFileSync(join(skill, file), 'utf8'))
    .join('\n');
  // La skill habla el flujo JSON del proyecto, no el del chat original.
  for (const field of ['photo', 'align', 'position', 'post-foto-squai.html', 'WebSearch', 'WebFetch', 'autor']) assert.match(text, new RegExp(field), field);
  assert.doesNotMatch(text, /present_files|playwright|--embed|build_post|analyze_image|\.py\b|<mark>/i);
  for (const agent of ['productor', 'revisor']) {
    assert.deepEqual(ctx.workspace.agentSettings(agent).tools.slice(-2), ['WebSearch', 'WebFetch'], agent);
    assert.match(ctx.workspace.read('agents', `${agent}.md`) ?? '', /^skills:.*\bpost-foto-squai\b/m, agent);
  }

  // Un post sin foto subida ofrece la plantilla con foto, y la elegida se produce con la foto de Pexels.
  const item = lifecycle.create(ctx, { title: 'Proceso', format: 'post' });
  await ctx.queue.work();
  assert.match(inputs[0].prompt, /Templates disponibles[^\n]*post-foto-squai\.html/);
  const saved = ctx.store.getItem(item.id);
  assert.equal(saved?.status, 'revision');
  assert.equal(saved?.spec?.template, 'post-foto-squai.html');
  assert.deepEqual(
    [saved?.spec?.slides[0].photo, saved?.spec?.slides[0].align, saved?.spec?.slides[0].position],
    [PEXELS, 'right', '59% center'],
  );
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('imagen')]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('imagen')]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 imagen')]);

async function photoApp(executor: Parameters<typeof setup>[0] = async () => photoPost, ports: Parameters<typeof setup>[2] = {}) {
  const made = setup(executor, {}, ports);
  const app = createApp(made.ctx);
  const headers = { cookie: await login(app) };
  const upload = (id: string, name: string, body: BodyInit = PNG) =>
    app.request(`/api/items/${id}/photo?name=${name}`, { method: 'POST', headers, body });
  return { ...made, app, upload };
}

test('foto de fondo: el post la guarda como material en jpg, png o webp y la ventana la ve permitida', async () => {
  const { ctx, upload } = await photoApp();
  const post = ctx.store.createItem({ title: 'Post', format: 'post' });
  for (const [name, bytes, saved] of [
    ['a.PNG', PNG, 'material-foto.png'],
    ['a.jpeg', JPG, 'material-foto.jpeg'],
    ['a.webp', WEBP, 'material-foto.webp'],
  ] as const) {
    const response = await upload(post.id, name, bytes);
    assert.equal(response.status, 200, name);
    const view = (await response.json()) as { footage: string; allowed: { footage: boolean }; status: string };
    assert.equal(view.footage, `${post.id}/${saved}`);
    assert.equal(view.allowed.footage, true);
    assert.equal(view.status, 'idea');
    assert.deepEqual(readFileSync(join(ctx.config.dataDir, 'media', view.footage)), bytes);
  }
  const folder = join(ctx.config.dataDir, 'media', post.id);
  assert.deepEqual(readdirSync(folder), ['material-foto.webp']);
  assert.ok(ctx.store.listEvents(post.id).some((event) => event.kind === 'material'));
});

test('foto de fondo: rechaza otros tipos, archivos que no son la imagen que dicen y más de 15 MB, y conserva la anterior', async () => {
  const { ctx, app, upload } = await photoApp();
  const post = ctx.store.createItem({ title: 'Post', format: 'post' });
  const reel = ctx.store.createItem({ title: 'Reel', format: 'reel' });
  const carousel = ctx.store.createItem({ title: 'Carrusel', format: 'carrusel' });
  assert.equal((await upload(post.id, 'a.png')).status, 200);
  const before = ctx.store.getItem(post.id)?.footage;
  assert.equal((await upload(post.id, 'a.gif', PNG)).status, 400);
  assert.equal((await upload(post.id, 'a.mp4', PNG)).status, 400);
  assert.equal((await upload(post.id, 'a.jpg', PNG)).status, 400);
  assert.equal((await upload(post.id, 'a.png', 'no es una imagen')).status, 400);
  const tooBig = await upload(post.id, 'a.png', Buffer.concat([PNG, Buffer.alloc(15 * 1024 * 1024)]));
  assert.equal(tooBig.status, 400);
  assert.match(((await tooBig.json()) as { error: string }).error, /15 MB/);
  const noBody = await app.request(`/api/items/${post.id}/photo?name=a.png`, { method: 'POST', headers: { cookie: await login(app) } });
  assert.equal(noBody.status, 400);
  assert.equal(ctx.store.getItem(post.id)?.footage, before);
  assert.deepEqual(readdirSync(join(ctx.config.dataDir, 'media', post.id)), ['material-foto.png']);
  assert.equal((await upload(reel.id, 'a.png')).status, 400);
  assert.equal((await upload(carousel.id, 'a.png')).status, 400);
  assert.equal((await upload('no-existe', 'a.png')).status, 404);
});

test('foto de fondo: responde 409 con una ejecución en curso o en cola sin cancelarla, y en publicando y publicada', async () => {
  const { ctx, upload } = await photoApp();
  const queued = lifecycle.create(ctx, { title: 'En cola', format: 'post' });
  assert.equal(ctx.store.latestJob(queued.id)?.status, 'queued');
  assert.equal((await upload(queued.id, 'a.png')).status, 409);
  assert.equal(ctx.store.latestJob(queued.id)?.status, 'queued');
  assert.equal(ctx.store.getItem(queued.id)?.footage, '');

  const running = ctx.store.createItem({ title: 'En curso', format: 'post' });
  ctx.store.enqueue('produce', 'productor', running.id, null);
  assert.equal(ctx.store.claimJob(new Date().toISOString())?.item_id, queued.id);
  assert.equal(ctx.store.claimJob(new Date().toISOString())?.item_id, running.id);
  assert.equal(ctx.store.latestJob(running.id)?.status, 'running');
  assert.equal((await upload(running.id, 'a.png')).status, 409);
  assert.equal(ctx.store.latestJob(running.id)?.status, 'running');
  for (const status of ['publicando', 'publicada'] as const) {
    const item = ctx.store.createItem({ title: status, format: 'post' });
    ctx.store.setStatus(item.id, status, null);
    assert.equal((await upload(item.id, 'a.png')).status, 409, status);
    assert.equal(ctx.store.getItem(item.id)?.footage, '');
  }
});

test('foto de fondo subida: se incrusta desde el archivo, sobrevive a la limpieza y solo se ofrecen plantillas con foto', async () => {
  const prompts: string[] = [];
  const fetched: string[] = [];
  const { ctx, rendered, upload } = await photoApp(
    async (input) => {
      // El pase visual mira el render de la foto subida y deja la composición como está.
      if (isVisualPass(input)) return { seen: true, align: 'right', position: '59% center', problems: '' };
      prompts.push(input.prompt);
      // El agente propone una plantilla sin foto: con la foto subida la pieza solo puede usar una con foto.
      return { ...withSlide({ photo: undefined }), template: 'editorial.html' };
    },
    {
      photos: async (url) => {
        fetched.push(url);
        return PHOTO;
      },
    },
  );
  const item = ctx.store.createItem({ title: 'Proceso', format: 'post' });
  assert.equal((await upload(item.id, 'fondo.png', PNG)).status, 200);
  assert.deepEqual(ctx.workspace.templatesFor({ format: 'post', backdrop: true }).map((info) => info.name), ['post-foto-squai.html']);

  writeFileSync(join(ctx.config.dataDir, 'media', item.id, 'vieja.jpg'), 'x');
  lifecycle.requestRun(ctx, 'produce', item.id);
  await ctx.queue.work();
  const saved = ctx.store.getItem(item.id);
  assert.equal(saved?.status, 'revision');
  assert.equal(saved?.spec?.template, 'post-foto-squai.html');
  assert.equal(saved?.footage, `${item.id}/material-foto.png`);
  assert.deepEqual(fetched, []);
  assert.equal(rendered.length, 1);
  assert.ok(rendered[0].html.includes(`url('data:image/png;base64,${PNG.toString('base64')}')`));
  assert.match(prompts[0], /Templates disponibles en bases\/perfiles\/squai\/templates\/ para este formato: post-foto-squai\.html\./);
  assert.match(prompts[0], /foto de fondo subida/);
  assert.match(prompts[0], /no busques/i);
  assert.match(prompts[0], /material-foto\.png/);
  // La limpieza de versiones borra lo viejo pero conserva el material: la foto sigue ahí tras producir.
  assert.deepEqual(readdirSync(join(ctx.config.dataDir, 'media', item.id)), ['material-foto.png']);

  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'general', text: 'Más corto' }], status: 'ajustes' });
  await ctx.queue.work();
  assert.match(prompts[1], /foto de fondo subida/);
  assert.match(prompts[1], /Templates disponibles en bases\/perfiles\/squai\/templates\/ para este formato: post-foto-squai\.html\./);
  assert.ok(rendered[1].html.includes(`base64,${PNG.toString('base64')}`));
  assert.deepEqual(fetched, []);
});

test('foto de fondo subida: sin plantilla con foto el formato queda sin plantilla para producir', async () => {
  const { ctx, upload } = await photoApp();
  const item = ctx.store.createItem({ title: 'Proceso', format: 'post' });
  assert.equal((await upload(item.id, 'fondo.png', PNG)).status, 200);
  ctx.workspace.remove('templates', 'post-foto-squai.html');
  assert.equal(lifecycle.view(ctx, ctx.store.getItem(item.id)!).missing_template, true);
  assert.throws(() => lifecycle.requestRun(ctx, 'produce', item.id), /con foto de fondo/);
});

test('foto de fondo: cambiar el formato conserva el material y no confunde el video del reel con una foto ni al revés', async () => {
  const prompts: string[] = [];
  const { ctx, rendered, upload } = await photoApp(async (input) => {
    if (!isVisualPass(input)) prompts.push(input.prompt);
    return { ...photoPost, template: 'editorial.html' };
  });
  // Un reel con video grabado pasa a post: el video queda en disco y el post no lo trata como foto de fondo.
  const reel = ctx.store.createItem({ title: 'Reel', format: 'reel' });
  const video = `${reel.id}/material.mp4`;
  mkdirSync(join(ctx.config.dataDir, 'media', reel.id), { recursive: true });
  writeFileSync(join(ctx.config.dataDir, 'media', video), 'video');
  ctx.store.updateItem(reel.id, { footage: video });
  lifecycle.edit(ctx, reel.id, { format: 'post' });
  const post = ctx.store.getItem(reel.id) as NonNullable<ReturnType<typeof ctx.store.getItem>>;
  assert.equal(post.footage, video);
  assert.equal(existsSync(join(ctx.config.dataDir, 'media', video)), true);
  assert.equal(hasBackdrop(post), false);
  lifecycle.requestRun(ctx, 'produce', post.id);
  await ctx.queue.work();
  const produced = ctx.store.getItem(post.id);
  assert.equal(produced?.status, 'revision');
  // Sin foto subida se ofrecen todas las plantillas del post: el agente pudo elegir una sin foto.
  assert.equal(produced?.spec?.template, 'editorial.html');
  assert.match(prompts[0], /editorial\.html/);
  assert.doesNotMatch(prompts[0], /Esta pieza trae una foto de fondo subida/);
  assert.doesNotMatch(rendered[0].html, /material\.mp4|data:video/);

  // Un post con foto pasa a reel: la foto queda y el reel no la trata como video grabado.
  const item = ctx.store.createItem({ title: 'Post', format: 'post' });
  assert.equal((await upload(item.id, 'a.png', PNG)).status, 200);
  const file = join(ctx.config.dataDir, 'media', item.id, 'material-foto.png');
  lifecycle.edit(ctx, item.id, { format: 'reel' });
  const asReel = ctx.store.getItem(item.id) as NonNullable<ReturnType<typeof ctx.store.getItem>>;
  assert.equal(asReel.footage, `${item.id}/material-foto.png`);
  assert.equal(existsSync(file), true);
  assert.equal(hasRecordedVideo(asReel), false);
  assert.equal(hasRecordedVideo({ format: 'reel', footage: video }), true);
  assert.equal(hasBackdrop({ format: 'post', footage: `${item.id}/material-foto.webp` }), true);
});

/** Un post con foto cuyo pase visual responde `look`; devuelve las preguntas del pase y los renders. */
async function visualPass(look: (input: ExecutorInput) => object) {
  const passes: ExecutorInput[] = [];
  const { ctx, rendered } = setup(async (input) => {
    if (!isVisualPass(input)) return photoPost;
    passes.push(input);
    return look(input);
  });
  const item = lifecycle.create(ctx, { title: 'Proceso', format: 'post' });
  await ctx.queue.work();
  return { ctx, item: ctx.store.getItem(item.id), passes, rendered };
}

test('pase visual: otra composición se renderiza exactamente una vez más y queda en la versión', async () => {
  const { ctx, item, passes, rendered } = await visualPass(() => ({ seen: true, align: 'left', position: '30% center', problems: 'El título tapa la cara.' }));
  assert.equal(item?.status, 'revision');
  assert.equal(passes.length, 1);
  assert.equal(rendered.length, 2);
  // El agente mira el JPG del primer render, que vive fuera del workspace: se le da esa carpeta.
  const image = rendered[0].path;
  assert.ok(passes[0].prompt.includes(image));
  assert.match(passes[0].prompt, /right/);
  assert.deepEqual(passes[0].dirs, [dirname(image)]);
  assert.equal(rendered[1].path, image);
  assert.match(rendered[1].html, /data-align="left"/);
  assert.match(rendered[1].html, /background-position: 30% center/);
  assert.deepEqual([item?.spec?.slides[0].align, item?.spec?.slides[0].position], ['left', '30% center']);
  assert.equal(item?.spec?.slides[0].title, photoPost.slides[0].title);
  assert.ok(!ctx.store.listEvents(item!.id).some((event) => /revisión visual/i.test(event.detail)));
});

test('pase visual: la misma composición no se vuelve a renderizar', async () => {
  const { item, passes, rendered } = await visualPass(() => ({ seen: true, align: 'right', position: '59% center', problems: '' }));
  assert.equal(item?.status, 'revision');
  assert.equal(passes.length, 1);
  assert.equal(rendered.length, 1);
});

test('pase visual: si el agente no vio el render no se re-renderiza y queda aviso de revisión pendiente', async () => {
  const { ctx, item, rendered } = await visualPass(() => ({ seen: false, align: 'left', position: 'center', problems: '' }));
  assert.equal(item?.status, 'revision');
  assert.equal(rendered.length, 1);
  assert.deepEqual([item?.spec?.slides[0].align, item?.spec?.slides[0].position], ['right', '59% center']);
  assert.ok(ctx.store.listEvents(item!.id).some((event) => event.kind === 'aviso' && /revisión visual pendiente/i.test(event.detail)));
});

test('pase visual: una composición inválida se reintenta con el motivo y, si persiste, queda el primer render', async () => {
  const { ctx, item, passes, rendered } = await visualPass(() => ({ seen: true, align: 'top', position: '120% center', problems: '' }));
  assert.equal(item?.status, 'revision');
  assert.equal(passes.length, 2);
  assert.match(passes[1].prompt, /alineación/);
  assert.equal(rendered.length, 1);
  assert.equal(item?.spec?.slides[0].align, 'right');
  assert.ok(ctx.store.listEvents(item!.id).some((event) => event.kind === 'aviso' && /revisión visual pendiente/i.test(event.detail)));
});

test('pase visual: nunca más de dos renders por producción, y no corre en posts sin foto', async () => {
  let looks = 0;
  const { rendered } = await visualPass(() => ({ seen: true, align: ++looks % 2 ? 'left' : 'center', position: 'center', problems: '' }));
  assert.equal(looks, 1);
  assert.equal(rendered.length, 2);

  const inputs: ExecutorInput[] = [];
  const plain = setup(async (input) => {
    inputs.push(input);
    return { ...proposal, slides: proposal.slides.slice(0, 1) };
  });
  lifecycle.create(plain.ctx, { title: 'Sin foto', format: 'post' });
  await plain.ctx.queue.work();
  assert.equal(plain.rendered.length, 1);
  assert.ok(!inputs.some(isVisualPass));
});

/** El revisor reescribe todo y propone otra composición: el servidor solo debe tomar alineación y posición. */
const rewritten = {
  ...photoPost,
  copies: copies('Otro copy distinto'),
  slides: [
    { ...photoPost.slides[0], title: 'Otro [[título]]', body: 'Otro cuerpo.', note: 'otra nota', align: 'left', position: '30% center' },
  ],
  learning: 'Algo que no se aprendió',
};

async function recomposeApp() {
  const revisions: ExecutorInput[] = [];
  const made = await photoApp(async (input) => {
    if (isVisualPass(input)) return { seen: true, align: input.prompt.includes('`left`') ? 'left' : 'right', position: '30% center', problems: '' };
    if (input.prompt.includes('Aplica las anotaciones')) {
      revisions.push(input);
      return rewritten;
    }
    return photoPost;
  });
  return { ...made, revisions };
}

test('cambiar la foto en revisión, ajustes o aprobada manda a ajustes, recompone sin tocar el copy y vuelve a revisión', async () => {
  for (const from of ['revision', 'aprobada', 'ajustes'] as const) {
    const { ctx, upload, revisions } = await recomposeApp();
    const item = await reach(ctx, from === 'aprobada' ? 'aprobada' : 'revision', { title: 'Proceso', format: 'post' });
    // En ajustes sin ejecución en cola ni en curso la foto también se cambia.
    if (from === 'ajustes') ctx.store.setStatus(item.id, 'ajustes', null);
    const before = ctx.store.getItem(item.id) as NonNullable<ReturnType<typeof ctx.store.getItem>>;
    const [copyBefore] = ctx.store.listPublications(item.id);
    assert.equal(before.status, from);

    const response = await upload(item.id, 'nueva.png');
    assert.equal(response.status, 200, from);
    const view = (await response.json()) as { status: string; annotations: { target: string; text: string }[] };
    assert.equal(view.status, 'ajustes', from);
    assert.deepEqual(view.annotations, [{ target: 'general', text: 'Cambió la foto de fondo: recomponer' }]);
    assert.equal(ctx.store.latestJob(item.id)?.action, 'revise');

    await ctx.queue.work();
    const after = ctx.store.getItem(item.id);
    assert.equal(after?.status, 'revision', from);
    assert.equal(after?.iteration, before.iteration + 1);
    assert.deepEqual(after?.annotations, []);
    assert.equal(ctx.store.listPublications(item.id)[0].copy, copyBefore.copy);
    assert.equal(after?.cta_word, before.cta_word);
    const [was, now] = [before.spec?.slides[0], after?.spec?.slides[0]];
    assert.deepEqual([now?.title, now?.body, now?.note], [was?.title, was?.body, was?.note]);
    assert.deepEqual([now?.align, now?.position], ['left', '30% center']);
    assert.equal(after?.footage, `${item.id}/material-foto.png`);
    assert.match(revisions[0].prompt, /Cambió la foto de fondo: recomponer/);
    assert.match(revisions[0].prompt, /solo `align` y `position`/);
    assert.ok(ctx.store.listEvents(item.id).some((event) => event.kind === 'ajustes' && /recomponer/.test(event.detail)));
    assert.deepEqual(ctx.store.listLearnings(), []);
  }
});

test('en idea la foto solo se guarda: ni anotación ni ejecución', async () => {
  const { ctx, upload } = await recomposeApp();
  const item = ctx.store.createItem({ title: 'Post', format: 'post' });
  assert.equal((await upload(item.id, 'a.png')).status, 200);
  const saved = ctx.store.getItem(item.id);
  assert.equal(saved?.status, 'idea');
  assert.deepEqual(saved?.annotations, []);
  assert.equal(ctx.store.latestJob(item.id), null);
});

test('el revisor atiende "texto a la derecha" y "cambia la foto" con la validación de la foto', async () => {
  const OTHER = 'https://images.pexels.com/photos/1181675/pexels-photo-1181675.jpeg?auto=compress&cs=tinysrgb&w=1600';
  for (const [text, patch, check] of [
    ['texto a la derecha', { align: 'right', position: '20% center' }, ['right', '20% center', PEXELS]],
    ['cambia la foto', { photo: OTHER, align: 'left', position: 'center' }, ['left', 'center', OTHER]],
  ] as const) {
    let broken = true;
    const revisions: string[] = [];
    const { ctx } = setup(async (input) => {
      if (isVisualPass(input)) return { seen: true, align: check[0], position: check[1], problems: '' };
      if (!input.prompt.includes('Aplica las anotaciones')) return photoPost;
      revisions.push(input.prompt);
      // Primero responde con una foto que no es de Pexels: la validación de la foto pide reintento.
      const photo = broken ? 'https://example.com/foto.jpg' : 'photo' in patch ? patch.photo : PEXELS;
      broken = false;
      return withSlide({ ...patch, photo });
    });
    const item = await reach(ctx, 'revision', { title: 'Proceso', format: 'post' });
    lifecycle.edit(ctx, item.id, { annotations: [{ target: 1, text }], status: 'ajustes' });
    await ctx.queue.work();
    const saved = ctx.store.getItem(item.id);
    assert.equal(saved?.status, 'revision', text);
    assert.equal(revisions.length, 2, text);
    assert.match(revisions[1], /images\.pexels\.com/);
    const slide = saved?.spec?.slides[0];
    assert.deepEqual([slide?.align, slide?.position, slide?.photo], check);
  }
});

test('foto de fondo subida: el productor y el revisor reciben la carpeta de la foto para mirarla con Read', async () => {
  const inputs: ExecutorInput[] = [];
  const { ctx, upload } = await photoApp(async (input) => {
    if (isVisualPass(input)) return { seen: true, align: 'right', position: '59% center', problems: '' };
    inputs.push(input);
    return withSlide({ photo: undefined });
  });
  const item = ctx.store.createItem({ title: 'Proceso', format: 'post' });
  assert.equal((await upload(item.id, 'fondo.png', PNG)).status, 200);
  lifecycle.requestRun(ctx, 'produce', item.id);
  await ctx.queue.work();
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'general', text: 'Más corto' }], status: 'ajustes' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  const folder = join(ctx.config.dataDir, 'media', item.id);
  assert.equal(inputs.length, 2);
  for (const input of inputs) assert.deepEqual(input.dirs, [folder]);
});

test('readBackdrop: al incrustar vuelve a exigir la imagen que dice ser y hasta 15 MB', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ce-foto-'));
  const file = (name: string, bytes: Buffer | string) => {
    writeFileSync(join(dir, name), bytes);
    return join(dir, name);
  };
  assert.equal(readBackdrop(file('a.png', PNG)), `data:image/png;base64,${PNG.toString('base64')}`);
  assert.equal(readBackdrop(file('a.webp', WEBP)), `data:image/webp;base64,${WEBP.toString('base64')}`);
  assert.throws(() => readBackdrop(file('b.png', JPG)), /no es una imagen \.png/);
  assert.throws(() => readBackdrop(file('c.jpg', Buffer.concat([JPG, Buffer.alloc(15 * 1024 * 1024)]))), /15 MB/);
  assert.throws(() => readBackdrop(file('d.mp4', 'video')), /jpg, png ni webp/);
});

test('con la foto cambiada la composición puede cambiar en todas las láminas, pero el texto solo donde hay anotación', () => {
  const before: Slide[] = [
    { ...photoPost.slides[0], align: 'right' },
    { ...photoPost.slides[0], align: 'right', title: 'Dos [[dos]]' },
  ];
  const after: Slide[] = [
    { ...before[0], align: 'left', position: 'center', photo: '' },
    { ...before[1], align: 'left', photo: '', title: 'Otro [[dos]]' },
  ];
  assert.deepEqual(unrequestedSlideChanges(before, after, [RECOMPOSE]), [2]);
  assert.deepEqual(unrequestedSlideChanges(before, after, [RECOMPOSE, { target: 2, text: 'Otro título' }]), []);
  assert.deepEqual(unrequestedSlideChanges(before, after, [RECOMPOSE, { target: 'general', text: 'Más corto' }]), []);
  assert.deepEqual(unrequestedSlideChanges(before, after, [{ target: 2, text: 'Otro título' }]), [1]);
  assert.equal(isRecompose(RECOMPOSE), true);
  assert.equal(isRecompose({ target: 'general', text: 'Más corto' }), false);
});

test('al recomponer el título queda tal cual; solo si su resaltado incumple la regla se toma el del revisor', async () => {
  const moved = 'El problema no es el [[equipo]], es el proceso';
  for (const [current, expected] of [
    [photoPost.slides[0].title, photoPost.slides[0].title],
    ['El problema no es el equipo, es el proceso', moved],
  ]) {
    const { ctx, upload } = await photoApp(async (input) => {
      if (isVisualPass(input)) return { seen: true, align: 'left', position: '30% center', problems: '' };
      if (input.prompt.includes('Aplica las anotaciones')) return withSlide({ title: moved, align: 'left', position: '30% center' });
      return photoPost;
    });
    const item = await reach(ctx, 'revision', { title: 'Proceso', format: 'post' });
    const spec = ctx.store.getItem(item.id)?.spec as NonNullable<typeof item.spec>;
    ctx.store.updateItem(item.id, { spec: { ...spec, slides: [{ ...spec.slides[0], title: current }] } });
    assert.equal((await upload(item.id, 'nueva.png')).status, 200);
    await ctx.queue.work();
    const saved = ctx.store.getItem(item.id);
    assert.equal(saved?.status, 'revision', current);
    assert.equal(saved?.spec?.slides[0].title, expected, current);
  }
});

test('un productor.md sin herramientas web ni skill de foto igual produce el post con foto de Pexels', async () => {
  // Así quedó en producción: el frontmatter del productor no tenía las herramientas web ni la skill de foto.
  const inputs: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    inputs.push(input);
    return photoPost;
  });
  const frozen = (ctx.workspace.read('agents', 'productor.md') ?? '')
    .replace(/^tools:.*$/m, 'tools: Read, Glob, Grep, Skill')
    .replace(/^skills:.*$/m, 'skills: copy-instagram, diseno-pieza');
  ctx.workspace.write('agents', 'productor.md', frozen, 'archivos');

  const item = lifecycle.create(ctx, { title: 'Proceso', format: 'post' });
  await ctx.queue.work();
  assert.deepEqual(inputs[0].tools, ['Read', 'Glob', 'Grep', 'Skill', 'WebSearch', 'WebFetch']);
  assert.match(inputs[0].prompt, /Si eliges una plantilla con foto[^\n]*WebSearch[^\n]*images\.pexels\.com\/photos/);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');

  // Un formato sin foto no gana herramientas ni la instrucción.
  lifecycle.create(ctx, { title: 'Lista', format: 'carrusel' });
  await ctx.queue.work();
  assert.deepEqual(inputs.at(-1)?.tools, ['Read', 'Glob', 'Grep', 'Skill']);
  assert.doesNotMatch(inputs.at(-1)?.prompt ?? '', /Si eliges una plantilla con foto/);
});

test('un guion válido de cada variante llega a revisión con los segundos de cada beat', async () => {
  const expected = {
    concepto: [5.3, 5, 5, 6, 5, 5, 7.7],
    'mito-verdad': [4.3, 6, 5, 5, 5, 5, 7.7],
    'antes-despues': [4.3, 6, 5, 5, 5, 5, 7.7],
  };
  for (const [variant, seconds] of Object.entries(expected)) {
    const guion = guiones[variant as keyof typeof guiones];
    const { ctx, compositions } = setup(async () => ({ ...reelProposal, guion }));
    const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
    await produceNew(ctx, item.id);
    const produced = ctx.store.getItem(item.id);
    assert.equal(produced?.status, 'revision', variant);
    assert.equal(produced?.spec?.guion?.variant, variant);
    assert.deepEqual(produced?.spec?.guion?.beats.map((beat) => beat.seconds), seconds, variant);
    assert.deepEqual(produced?.spec?.slides, []);
    const total = seconds.reduce((sum, value) => sum + value, 0);
    assert.ok(total >= 30 && total <= 45, `${variant}: ${total} s`);
    // El timeline del marco dura lo que el guion y cada beat entra en su corte.
    const [job] = compositions;
    assert.equal(job.data.duration, total);
    assert.deepEqual(job.data.beats.map((beat) => beat.text), guion.beats.map((beat) => beat.text));
    assert.deepEqual(job.data.beats.map((beat) => beat.seconds), seconds);
    assert.equal(job.data.beats[1].start, seconds[0]);
  }
});

test('un guion que incumple se reintenta con el motivo y, si insiste, la pieza queda en error', async () => {
  const { beats } = guiones.concepto;
  const at = (index: number, change: object) => beats.map((beat, position) => (position === index ? { ...beat, ...change } : beat));
  const cases: [string, object[], RegExp][] = [
    ['rol fuera de orden', [beats[0], beats[3], beats[2], ...beats.slice(4)], /El guion concepto va en este orden: gancho → .*Llegó: gancho → mecanismo → definicion/],
    ['gancho largo', at(0, { text: words(7) }), /El beat 1 \(gancho\) tiene 7 palabras; el gancho admite máximo 6\./],
    ['gancho con pregunta', at(0, { text: '¿Sabes qué es un agente?' }), /el gancho no es una pregunta retórica/],
    ['beat largo', at(2, { text: words(11) }), /El beat 3 \(definicion\) tiene 11 palabras; cada beat admite máximo 10\./],
    ['sin cierre', beats.slice(0, -1), /El último beat del guion es siempre cierre\./],
    ['cierre sin llamada a la acción', at(6, { cta: '' }), /El beat 7 \(cierre\) necesita cta/],
    ['corto', beats.map((beat) => ({ ...beat, text: words(2), characters: [] })), /El guion dura 27.7 s; tiene que durar entre 30 y 45 s\./],
    ['largo', [...beats.slice(0, 4), ...Array(4).fill(beats[4]), ...beats.slice(5)], /El guion dura 54 s; tiene que durar entre 30 y 45 s\./],
  ];
  for (const [name, broken, reason] of cases) {
    const prompts: string[] = [];
    const { ctx, compositions, clock } = setup(async ({ prompt }) => {
      prompts.push(prompt);
      return { ...reelProposal, guion: { variant: 'concepto', beats: broken } };
    });
    const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
    await produceNew(ctx, item.id);
    assert.equal(prompts.length, 2, name);
    assert.match(prompts[1], reason, name);
    // La cola reintenta la ejecución hasta su máximo; después la pieza queda en error.
    for (let attempt = 0; attempt < 2; attempt++) {
      clock.advance(3600000);
      await ctx.queue.work();
    }
    const failed = ctx.store.getItem(item.id);
    assert.equal(failed?.status, 'error', name);
    assert.match(failed?.error ?? '', reason, name);
    assert.equal(compositions.length, 0, name);
  }

  // Si el reintento corrige el guion, la pieza llega a revisión.
  const answers = [{ ...reelProposal, guion: { variant: 'concepto', beats: at(0, { text: '¿Qué es un agente?' }) } }, reelProposal];
  const { ctx } = setup(async () => answers.shift());
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

test('el esquema del motion es el guion, sin láminas', async () => {
  const inputs: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    inputs.push(input);
    return reelProposal;
  });
  await produceNew(ctx, lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' }).id);
  const schema = inputs[0].schema as { properties: Record<string, { properties: Record<string, { items: { properties: object } }> }> };
  assert.equal('slides' in schema.properties, false);
  assert.deepEqual(Object.keys(schema.properties.guion.properties.beats.items.properties), ['role', 'text', 'visual', 'characters', 'cta']);
  assert.doesNotMatch(inputs[0].prompt, /"kicker"|"body"|"note"|"source"/);
  assert.match(inputs[0].prompt, /<skill nombre="video-reel">/);
});

test('el revisor ajusta el guion de un reel con el mismo esquema y el reel se compone de nuevo', async () => {
  const inputs: ExecutorInput[] = [];
  const shorter = guiones.concepto.beats.map((beat, index) => (index === 4 ? { ...beat, text: words(4) } : beat));
  const { ctx, compositions } = setup(async (input) => {
    if (!isVisualPass(input)) inputs.push(input);
    return input.agent === 'revisor'
      ? { ...reelProposal, guion: { variant: 'concepto', beats: shorter }, learning: '', learning_scope: 'formato' }
      : reelProposal;
  });
  const item = await reach(ctx, 'revision', { title: 'Qué es un agente', format: 'motion', service: 'One' });
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'guion', text: 'Ejemplo más corto' }], status: 'ajustes' });
  await ctx.queue.work();
  const revised = ctx.store.getItem(item.id);
  assert.equal(revised?.status, 'revision');
  assert.deepEqual(inputs.map((input) => input.agent), ['productor', 'animador', 'revisor', 'animador']);
  const schema = inputs[2].schema as { properties: object };
  assert.ok('guion' in schema.properties && 'learning' in schema.properties);
  assert.equal(revised?.spec?.guion?.beats[4].seconds, 3.7);
  assert.equal(compositions.length, 2);
  assert.equal(compositions[1].data.duration, 37.7);
});

test('el planner puede proponer un reel animado sin voz en off y la estrategia pone la oferta en la escena de cierre', async () => {
  const inputs: ExecutorInput[] = [];
  const { ctx, clock } = setup(async (input) => {
    inputs.push(input);
    return input.agent === 'planner'
      ? {
          items: [
            {
              title: 'Qué es un agente de IA',
              message: 'Reel animado sin voz en off: qué es un agente y cómo decide.',
              pillar: 'Entender la IA',
              format: 'motion',
              service: 'One',
              funnel: 'TOFU',
              cta: 'Lista de espera',
              scheduled_at: '2026-11-17T12:00:00-05:00',
            },
          ],
          research: '',
        }
      : { ...proposal, slides: [slide] };
  });
  clock.set('2026-11-15T23:30:00Z');
  tickWeekly(ctx);
  await ctx.queue.work();

  const [reel] = ctx.store.listItems();
  assert.equal(reel.format, 'motion');
  const planner = inputs.find((input) => input.agent === 'planner');
  assert.doesNotMatch(planner?.prompt ?? '', /únicamente con voz en off|Sin voz en off no se planifican/);
  assert.match(planner?.prompt ?? '', /Reels animados sin voz en off/);
  assert.match(planner?.prompt ?? '', /En la escena de cierre y en el cierre del copy/);
});

test('motion solo ofrece la biblioteca aunque quede un marco anterior', async () => {
  const { ctx } = setup(async () => reelProposal);
  assert.equal(ctx.workspace.list('templates').includes('reel-hyperframes.html'), false);
  const marco = ctx.workspace.read('templates', 'reel-marco.html') ?? '';
  assert.doesNotMatch(marco, /kicker|id="progress"|id="grid"|class="shape"|id="handle"|Gloria Hallelujah/);
  assert.match(marco, /Familjen\+Grotesk.*Atkinson\+Hyperlegible\+Next/);

  // Una plantilla de reel animado sin lugar para la composición no es un marco: no se ofrece.
  ctx.workspace.write('templates', 'reel-viejo.html', marco.replace('{{composition}}', ''), 'archivos');
  assert.deepEqual(ctx.workspace.templatesFor({ format: 'motion' }).map((template) => template.name), ['componentes.html']);
  assert.deepEqual(ctx.workspace.templatesFor({ format: 'reel', footage: true }).map((template) => template.name), ['componentes.html']);
  assert.deepEqual(ctx.workspace.missingTemplates(), []);
});

test('una composición vacía se reintenta con el motivo y, si insiste, la pieza queda en error sin video ni reintentos de la cola', async () => {
  const prompts: string[] = [];
  const { ctx, compositions } = setup(async ({ agent, prompt }) => {
    if (agent !== 'animador') return reelProposal;
    prompts.push(prompt);
    return { composition: '  ' };
  });
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /La composición está vacía/);
  const failed = ctx.store.getItem(item.id);
  assert.equal(failed?.status, 'error');
  assert.match(failed?.error ?? '', /La composición incumple reglas: La composición está vacía/);
  assert.equal(ctx.store.listJobs()[0].attempts, 1);
  assert.equal(compositions.length, 0);
});

test('el workspace nuevo trae al animador con Opus, esfuerzo alto, sin escritura, y su contexto del reel', () => {
  const root = mkdtempSync(join(tmpdir(), 'inicial-'));
  ensureInitialFiles(root);
  const settings = createWorkspace(root).agentSettings('animador');
  assert.deepEqual(settings, { tools: ['Read', 'Glob', 'Grep', 'Skill'], model: 'claude-opus-5-5', maxTurns: 30, effort: 'high' });
  assert.match(INITIAL_FILES['contexto/manifiesto.md'], /## animador\n\n- motion: sistema-de-video\.md, aprendizajes\.md, animador-reel\n/);
});

test('un personaje declarado en la composición llega ensamblado como SVG en línea con sus grupos', async () => {
  const peep = '<peep id="sofi" character="Sofi" poses="pie-senala-1 pie-brazos-cruzados-1" faces="sorpresa alegria" class="hero"></peep>';
  const html = assembleCharacters(peep);
  assert.doesNotMatch(html, /<peep/);
  assert.match(html, /<svg class="peep hero" id="sofi" data-peep="Sofi" data-type="pie"/);
  for (const group of ['peep-shape', 'peep-body', 'peep-head', 'peep-hair']) assert.match(html, new RegExp(`class="${group}"`), group);
  assert.match(html, /class="peep-head" data-neck="\d+ \d+"/);
  assert.match(html, /class="peep-pose" data-pose="pie-senala-1" transform="translate\(-121 634\)">/);
  assert.match(html, /class="peep-pose" data-pose="pie-brazos-cruzados-1" transform="translate\(-121 634\)" style="visibility:hidden;opacity:0">/);
  assert.match(html, /class="peep-face" data-face="sorpresa" transform="translate\(159 186\)">/);
  assert.match(html, /class="peep-face" data-face="alegria" transform="translate\(159 186\)" style="visibility:hidden;opacity:0">/);
  // Sofi no trae accesorio (Nico sí, ver el test siguiente). La línea va en --mid, sin el negro de origen.
  assert.doesNotMatch(html, /data-accessory=/);
  assert.match(html, /fill="currentColor"/);
  assert.doesNotMatch(html, /#000000/);
});

test('las composiciones históricas siguen validando personajes, poses, caras y logos', () => {
  const problems = compositionCharacterViolations('<peep character="lucas" poses="pie-volar" faces="sorpresa"></peep><peep character="nico" poses="pie-senala-1 busto-laptop" faces="enfado" accessory="sombrero"></peep><tool-logo name="copilot"></tool-logo>');
  for (const reason of [
    /No existe el personaje "lucas"\. Personajes de marca: sofi, tomas, nico\./,
    /no existe la pose "pie-volar"/,
    /no existe la cara "enfado"/,
    /no existe el accesorio "sombrero"/,
    /sus poses son todas del mismo tipo/,
    /No existe el logo "copilot"/,
  ]) assert.match(problems.join(' '), reason);
  const html = assembleCharacters('<peep character="nico" poses="busto-laptop" faces="sorpresa"></peep><tool-logo name="claude"></tool-logo>');
  assert.match(html, /data-peep="nico" data-type="busto"/);
  assert.match(html, /data-accessory="lentes"/);
  assert.match(html, /<svg class="tool-logo" data-logo="claude"/);
});

test('un guion con un personaje, cara o pose inexistente se reintenta con el motivo', async () => {
  const prompts: string[] = [];
  const invalid = {
    ...reelProposal,
    guion: { ...guiones.concepto, beats: guiones.concepto.beats.map((beat, index) => (index === 1 ? { ...beat, characters: ['Leo', 'peep-bust-2: volando'] } : beat)) },
  };
  const { ctx } = setup(async ({ agent, prompt }) => {
    if (agent === 'animador') return animation;
    prompts.push(prompt);
    return prompts.length === 1 ? invalid : reelProposal;
  });
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /El beat 2 \(tension\): No existe el personaje "Leo"/);
  assert.match(prompts[1], /El beat 2 \(tension\): "volando" no es una cara ni una pose del catálogo/);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});
/** Un animador que numera cada composición que escribe, y anota los prompts que recibe. */
function numberedAnimator(prompts: string[], answer: (input: ExecutorInput) => unknown = () => reelProposal) {
  return async (input: ExecutorInput) => {
    if (input.agent !== 'animador' || isVisualPass(input)) return answer(input);
    prompts.push(input.prompt);
    return { composition: motionComposition(`intento ${prompts.length}`) };
  };
}

test('un error técnico del render vuelve al animador con el mensaje exacto y el historial registra cada corrección', async () => {
  const prompts: string[] = [];
  const verdicts = [
    { errors: ['Error de JavaScript en la página: boom is not defined'] },
    { errors: ['El timeline dura 20 s; el guion dura 27 s.'] },
  ];
  const { ctx, compositions } = setup(numberedAnimator(prompts), {}, {
    compose: async (job) => verdicts.shift() ?? { frames: job.frames },
  });
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  const done = ctx.store.getItem(item.id);
  assert.equal(done?.status, 'revision');
  assert.equal(prompts.length, 3);
  assert.match(prompts[1], /Error de JavaScript en la página: boom is not defined/);
  assert.match(prompts[1], /intento 1/);
  assert.match(prompts[2], /El timeline dura 20 s; el guion dura 27 s\./);
  assert.match(prompts[2], /intento 2/);
  assert.equal(compositions.length, 3);
  assert.equal(done?.spec?.composition, motionComposition('intento 3'));
  const corrections = ctx.store.listEvents(item.id).filter((event) => event.kind === 'correccion').reverse();
  assert.equal(corrections.length, 2);
  assert.match(corrections[0].detail, /Corrección automática 1 de 2: Error de JavaScript en la página: boom is not defined/);
  assert.match(corrections[1].detail, /Corrección automática 2 de 2: El timeline dura 20 s/);
});

test('tras 2 correcciones fallidas la pieza queda en error con el motivo, sin reintentos ciegos, y se puede pedir un ajuste', async () => {
  const prompts: string[] = [];
  let broken = false;
  const { ctx, compositions } = setup(
    numberedAnimator(prompts, (input) =>
      input.agent === 'revisor' ? { ...reelProposal, learning: '', learning_scope: 'formato' } : reelProposal,
    ),
    {},
    { compose: async (job) => (broken ? { errors: ['El timeline main no está registrado en window.__timelines.'] } : { frames: job.frames }) },
  );
  // Primera producción: la pieza queda en error sin video, pero con su guion y la última composición,
  // así la persona pide un ajuste concreto del movimiento (o la vuelve a producir).
  broken = true;
  const first = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, first.id);
  const failed = ctx.store.getItem(first.id) as Item;
  assert.equal(failed.status, 'error');
  assert.match(failed.error ?? '', /El reel no se pudo renderizar tras 2 correcciones automáticas: El timeline main no está registrado/);
  assert.equal(prompts.length, 3);
  assert.equal(compositions.length, 3);
  assert.equal(ctx.store.listJobs()[0].status, 'failed');
  assert.equal(failed.assets.length, 0);
  assert.deepEqual(failed.spec?.guion?.beats.map((beat) => beat.text), guiones.concepto.beats.map((beat) => beat.text));
  assert.equal(failed.spec?.composition, motionComposition('intento 3'));
  assert.ok(lifecycle.allowed(failed).runs.includes('produce'));
  // Sin video no se aprueba; sí se pasa a revisión para pedir el ajuste.
  assert.deepEqual(lifecycle.allowed(failed).moves, ['idea', 'revision']);
  broken = false;
  lifecycle.edit(ctx, first.id, { status: 'revision' });
  lifecycle.edit(ctx, first.id, { annotations: [{ target: 'general', text: 'Sin el contador del beat 2' }], status: 'ajustes' });
  await ctx.queue.work();
  const adjusted = ctx.store.getItem(first.id) as Item;
  assert.equal(adjusted.status, 'revision');
  assert.equal(adjusted.assets.length, 1);
  assert.match(prompts[3], /Composición actual:\n.*intento 3/);
  assert.match(prompts[3], /Sin el contador del beat 2/);

  // Con una versión que ya renderizó, el ajuste que falla deja la pieza en error con su video, y la persona pide otro ajuste.
  broken = false;
  const item = await reach(ctx, 'revision', { title: 'Qué es un agente', format: 'motion', service: 'One' });
  const assets = item.assets;
  broken = true;
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'guion', text: 'Más lento el mecanismo' }], status: 'ajustes' });
  await ctx.queue.work();
  const errored = ctx.store.getItem(item.id) as Item;
  assert.equal(errored.status, 'error');
  assert.deepEqual(errored.assets, assets);
  broken = false;
  lifecycle.edit(ctx, item.id, { status: 'revision' });
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'guion', text: 'Más lento el mecanismo' }], status: 'ajustes' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

test('un render correcto entrega un frame clave por beat, en la carpeta de la versión', async () => {
  const { ctx, compositions } = setup(async () => reelProposal);
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  const [job] = compositions;
  assert.equal(job.frames.length, guiones.concepto.beats.length);
  assert.equal(new Set(job.frames).size, job.frames.length);
  assert.equal(new Set(job.frames.map((frame) => dirname(frame))).size, 1);
  assert.equal(dirname(job.frames[0]), dirname(job.path));
  assert.ok(job.frames.every((frame) => frame.endsWith('.jpg')));
});

const VALID_COMPOSITION = motionComposition();

const REJECTED_COMPOSITIONS: Record<string, [string, RegExp]> = {
  'un script con src': [`<script src="app.js"></script>`, /<script src>/],
  'un script de otro host': [`<script src="https://cdn.example.com/x.js"></script>`, /<script src>/],
  'una imagen externa': [`<img src="https://example.com/a.png">`, /URL externa.*example\.com/],
  'una URL externa sin protocolo': [`<img src="//example.com/a.png">`, /URL externa.*example\.com/],
  'una URL externa en CSS': [`<style>.a { background: url(http://example.com/a.png); }</style>`, /URL externa.*example\.com/],
  fetch: [`<script>fetch('/datos')</script>`, /fetch/],
  XMLHttpRequest: [`<script>new XMLHttpRequest()</script>`, /XMLHttpRequest/],
  WebSocket: [`<script>new WebSocket('ws://x')</script>`, /WebSocket/],
  'import dinámico': [`<script>import('./x.js')</script>`, /import/],
  'import estático': [`<script type="module">import gsap from 'gsap'</script>`, /import/],
  '@import de CSS': [`<style>@import 'x.css';</style>`, /import/],
  'un tamaño excesivo': [`<p>${'x'.repeat(201 * 1024)}</p>`, /KB/],
};

for (const [name, [composition, reason]] of Object.entries(REJECTED_COMPOSITIONS)) {
  test(`una composición con ${name} se rechaza con el motivo, el animador reintenta y llega la corregida`, async () => {
    const prompts: string[] = [];
    const { ctx, compositions } = setup(async (input) => {
      const { agent, prompt } = input;
      if (agent !== 'animador' || isVisualPass(input)) return reelProposal;
      prompts.push(prompt);
      return { composition: prompts.length === 1 ? composition : VALID_COMPOSITION };
    });
    const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
    await produceNew(ctx, item.id);
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], reason);
    assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
    assert.equal(compositions.length, 1);
    assert.equal(compositions[0].data.plan?.elements[0].text, 'Hola');
  });
}

test('una composición que sigue con un script externo deja la pieza en error con el motivo y sin render', async () => {
  const { ctx, compositions } = setup(async ({ agent }) =>
    agent === 'animador' ? { composition: '<script src="https://cdn.example.com/x.js"></script>' } : reelProposal,
  );
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  const failed = ctx.store.getItem(item.id);
  assert.equal(failed?.status, 'error');
  assert.match(failed?.error ?? '', /La composición incumple reglas: .*<script src>/);
  assert.equal(compositions.length, 0);
});

/** Un reel animado en revisión; el revisor responde con `revision` y los demás con el guion de concepto. */
async function reelInReview(revision: (input: ExecutorInput) => object) {
  const inputs: ExecutorInput[] = [];
  const { ctx, compositions } = setup(async (input) => {
    if (!isVisualPass(input)) inputs.push(input);
    return input.agent === 'revisor' ? revision(input) : reelProposal;
  });
  const item = await reach(ctx, 'revision', { title: 'Qué es un agente', format: 'motion', service: 'One' });
  const ask = async (annotations: { target: 'general' | 'copy' | 'guion' | number; text: string }[]) => {
    lifecycle.edit(ctx, item.id, { annotations, status: 'ajustes' });
    await ctx.queue.work();
    return ctx.store.getItem(item.id);
  };
  return { ctx, inputs, compositions, item, ask };
}

const revised = (scope: 'visual' | 'texto', beats = guiones.concepto.beats) => ({
  ...reelProposal,
  scope,
  guion: { variant: 'concepto', beats },
  learning: '',
  learning_scope: 'formato',
});

test('una anotación visual de un reel corre solo al animador y el guion queda idéntico', async () => {
  // El revisor clasifica; aunque reescriba un beat, en una anotación visual el guion no se toca.
  const rewritten = guiones.concepto.beats.map((beat, index) => (index === 2 ? { ...beat, text: words(6) } : beat));
  const { ctx, inputs, compositions, item, ask } = await reelInReview(() => revised('visual', rewritten));
  const before = ctx.store.getItem(item.id)?.spec;
  const after = await ask([{ target: 'general', text: 'El personaje más grande' }]);
  assert.equal(after?.status, 'revision');
  assert.deepEqual(after?.spec?.guion, before?.guion);
  assert.deepEqual(inputs.map((input) => input.agent), ['productor', 'animador', 'revisor', 'animador']);
  assert.deepEqual(compositions[1].data.beats, compositions[0].data.beats);
  // El animador recibe la anotación y la composición que ajusta.
  assert.match(inputs[3].prompt, /El personaje más grande/);
  assert.ok(inputs[3].prompt.includes(before?.composition ?? 'sin composición'));
  assert.ok(!ctx.store.listEvents(item.id).some((event) => event.kind === 'aviso'));
});

test('una anotación de texto sobre el beat N rehace ese beat y la composición, y deja los demás', async () => {
  const rewritten = guiones.concepto.beats.map((beat, index) => (index === 4 ? { ...beat, text: words(4) } : beat));
  const { ctx, inputs, compositions, item, ask } = await reelInReview(() => revised('texto', rewritten));
  const before = ctx.store.getItem(item.id)?.spec?.guion?.beats ?? [];
  const after = await ask([{ target: 5, text: 'Ejemplo más corto' }]);
  const beats = after?.spec?.guion?.beats ?? [];
  assert.equal(after?.status, 'revision');
  assert.equal(beats[4].text, words(4));
  assert.deepEqual(beats.filter((_, index) => index !== 4), before.filter((_, index) => index !== 4));
  assert.deepEqual(inputs.map((input) => input.agent), ['productor', 'animador', 'revisor', 'animador']);
  assert.equal(compositions.length, 2);
  assert.equal(compositions[1].data.duration, 37.7);
  assert.match(inputs[2].prompt, /- Beat 5: Ejemplo más corto/);
  assert.ok(!ctx.store.listEvents(item.id).some((event) => event.kind === 'aviso'));
  assert.ok(ctx.store.listEvents(item.id).some((event) => event.kind === 'ajustes' && /Beat 5: Ejemplo más corto/.test(event.detail)));
});

test('una anotación general de texto se clasifica por la misma regla y rehace el guion', async () => {
  const rewritten = guiones.concepto.beats.map((beat, index) => (index === 1 ? { ...beat, text: words(7) } : beat));
  const { item, ask } = await reelInReview(() => revised('texto', rewritten));
  const after = await ask([{ target: 'general', text: 'La tensión dice poco' }]);
  assert.equal(after?.spec?.guion?.beats[1].text, words(7));
  assert.equal(item.id, after?.id);
});

test('una anotación sobre un beat obliga a rehacer el texto aunque el revisor la clasifique de visual', async () => {
  const rewritten = guiones.concepto.beats.map((beat, index) => (index === 4 ? { ...beat, text: words(8) } : beat));
  const { ask } = await reelInReview(() => revised('visual', rewritten));
  const after = await ask([{ target: 5, text: 'Ejemplo más corto' }]);
  assert.equal(after?.spec?.guion?.beats[4].text, words(8));
});

test('tocar un beat sin anotación deja un aviso en el historial', async () => {
  const rewritten = guiones.concepto.beats.map((beat, index) => (index === 1 || index === 4 ? { ...beat, text: words(8) } : beat));
  const { ctx, item, ask } = await reelInReview(() => revised('texto', rewritten));
  await ask([{ target: 5, text: 'Ejemplo más corto' }]);
  const warnings = ctx.store.listEvents(item.id).filter((event) => event.kind === 'aviso');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].detail, /El revisor cambió beats sin anotación: 2\./);
});

test('un reel anota sus beats por número y rechaza uno que no existe', async () => {
  const { ctx, item } = await reelInReview(() => revised('texto'));
  assert.throws(
    () => lifecycle.edit(ctx, item.id, { annotations: [{ target: 8, text: 'x' }] }),
    /La pieza no tiene beat 8\./,
  );
  const saved = lifecycle.edit(ctx, item.id, { annotations: [{ target: 7, text: 'Cierre más claro' }] });
  assert.deepEqual(saved.annotations, [{ target: 7, text: 'Cierre más claro' }]);
});

/** El pase visual del animador: el que pide los frames de los beats con `seen` en su esquema. */
const isReelLook = (input: ExecutorInput) => input.agent === 'animador' && isVisualPass(input);

const CORRECTED = motionComposition('Corregida');
const looked = (answer: object = {}) => ({ seen: true, composition: '', problems: '', learning: '', ...answer });

async function reelLook(look: (input: ExecutorInput) => object, ports: Parameters<typeof setup>[2] = {}) {
  const passes: ExecutorInput[] = [];
  const animations: string[] = [];
  const { ctx, compositions } = setup(async (input) => {
    if (input.agent === 'animador' && !isReelLook(input)) animations.push(input.prompt);
    if (!isReelLook(input)) return input.agent === 'animador' ? { composition: VALID_COMPOSITION } : reelProposal;
    passes.push(input);
    return look(input);
  }, {}, ports);
  const created = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, created.id);
  return { ctx, item: ctx.store.getItem(created.id), passes, compositions, animations };
}

const lookEvents = (ctx: Parameters<typeof lifecycle.edit>[0], id: string) =>
  ctx.store.listEvents(id).filter((event) => event.kind === 'revision-visual' || event.kind === 'aviso');

test('pase visual del reel: corre una vez, mira la carpeta de los frames y, si todo está bien, no renderiza más', async () => {
  const { ctx, item, passes, compositions } = await reelLook(() => looked());
  assert.equal(item?.status, 'revision');
  assert.equal(passes.length, 1);
  assert.equal(compositions.length, 1);
  assert.deepEqual(passes[0].dirs, [dirname(compositions[0].frames[0])]);
  for (const frame of compositions[0].frames) assert.ok(passes[0].prompt.includes(frame));
  assert.match(passes[0].prompt, /Read/);
  assert.equal(item?.spec?.composition, VALID_COMPOSITION);
  assert.match(lookEvents(ctx, item!.id)[0].detail, /queda igual/i);
});

test('pase visual del reel: una corrección válida se renderiza una vez más y queda en la versión', async () => {
  const { ctx, item, passes, compositions } = await reelLook(() => looked({ composition: CORRECTED, problems: 'El título desborda en el beat 3.' }));
  assert.equal(passes.length, 1);
  assert.equal(compositions.length, 2);
  assert.equal(compositions[0].data.plan?.elements[0].text, 'Hola');
  assert.equal(compositions[1].data.plan?.elements[0].text, 'Corregida');
  // La corrección va a su propio archivo: el primer render queda intacto hasta que la corrección sale bien.
  assert.notEqual(compositions[1].path, compositions[0].path);
  assert.ok(compositions[1].path.replace(/\\/g, '/').endsWith(item?.assets[0] ?? '?'));
  assert.equal(item?.spec?.composition, CORRECTED);
  const [event] = lookEvents(ctx, item!.id);
  assert.equal(event.kind, 'revision-visual');
  assert.match(event.detail, /El título desborda en el beat 3\./);
});

test('pase visual del reel: si no vio los frames queda el primer render y el aviso de revisión pendiente', async () => {
  const { ctx, item, passes, compositions } = await reelLook(() => looked({ seen: false, composition: CORRECTED }));
  assert.equal(item?.status, 'revision');
  assert.equal(passes.length, 1);
  assert.equal(compositions.length, 1);
  assert.equal(item?.spec?.composition, VALID_COMPOSITION);
  const [event] = lookEvents(ctx, item!.id);
  assert.equal(event.kind, 'aviso');
  assert.match(event.detail, /Revisión visual pendiente: el agente no pudo ver los frames/);
});

test('pase visual del reel: una corrección inválida se reintenta una vez y, si sigue inválida, queda el primer render con el aviso', async () => {
  const { ctx, item, passes, compositions } = await reelLook(() => looked({ composition: '<script src="https://cdn.example.com/x.js"></script>' }));
  assert.equal(passes.length, 2);
  assert.match(passes[1].prompt, /<script src>/);
  assert.equal(compositions.length, 1);
  assert.equal(item?.spec?.composition, VALID_COMPOSITION);
  assert.match(lookEvents(ctx, item!.id)[0].detail, /Revisión visual pendiente: .*incumple reglas/);
});

test('pase visual del reel: si la corrección falla al verificarse, queda el primer render y nunca hay más de dos renders', async () => {
  const { ctx, item, passes, compositions } = await reelLook(
    () => looked({ composition: CORRECTED }),
    { compose: async (job) => (job.data.plan?.elements[0].text === 'Corregida' ? { errors: ['El timeline dura 20 s; el guion dura 27 s.'] } : { frames: job.frames }) },
  );
  assert.equal(item?.status, 'revision');
  assert.equal(passes.length, 1);
  assert.equal(compositions.length, 2);
  assert.equal(item?.spec?.composition, VALID_COMPOSITION);
  assert.match(lookEvents(ctx, item!.id)[0].detail, /Revisión visual pendiente: la corrección no se pudo renderizar/);
  assert.ok(!ctx.store.listEvents(item!.id).some((event) => event.kind === 'correccion'));
});

test('pase visual del reel: si el segundo render se cae por cualquier motivo, queda el primer render intacto con el aviso', async () => {
  const { ctx, item, compositions } = await reelLook(
    () => looked({ composition: CORRECTED }),
    {
      compose: async (job) => {
        if (job.data.plan?.elements[0].text === 'Corregida') throw new Error('ffmpeg terminó con código 1');
        return { frames: job.frames };
      },
    },
  );
  assert.equal(item?.status, 'revision');
  assert.equal(compositions.length, 2);
  assert.ok(compositions[0].path.replace(/\\/g, '/').endsWith(item?.assets[0] ?? '?'));
  assert.equal(item?.spec?.composition, VALID_COMPOSITION);
  assert.match(lookEvents(ctx, item!.id)[0].detail, /Revisión visual pendiente: la corrección no se pudo renderizar/);
});

test('pase visual del reel: si el pase falla, el reel sigue con el primer render y el aviso', async () => {
  const { ctx, item, compositions } = await reelLook(() => {
    throw new Error('sin cuota');
  });
  assert.equal(item?.status, 'revision');
  assert.equal(compositions.length, 1);
  assert.match(lookEvents(ctx, item!.id)[0].detail, /Revisión visual pendiente: falló el pase del agente/);
});

test('pase visual del reel: un error generalizable queda como aprendizaje pendiente de formato motion y, aprobado, llega al animador', async () => {
  const learning = 'Los títulos de más de 6 palabras desbordan: bajar el tamaño del texto.';
  let looks = 0;
  const { ctx, item, animations } = await reelLook(() =>
    ++looks === 1 ? looked({ composition: CORRECTED, problems: 'Desborda.', learning }) : looked(),
  );
  const [pending] = ctx.store.listLearnings('pendiente');
  assert.equal(pending.text, learning);
  assert.deepEqual(pending.scope, { kind: 'formato', value: 'motion' });
  assert.equal(pending.item_id, item?.id);
  assert.equal(item?.spec?.composition, CORRECTED);
  // Nada se aplica sin aprobación: el animador de la siguiente pieza no lo ve hasta entonces.
  await produceNew(ctx, lifecycle.create(ctx, { title: 'Otro reel', format: 'motion', service: 'One' }).id);
  assert.ok(!animations[1].includes(learning));
  learnings.approve(ctx, pending.id, { scope: 'formato', value: 'motion' });
  await produceNew(ctx, lifecycle.create(ctx, { title: 'Un tercer reel', format: 'motion', service: 'One' }).id);
  assert.ok(animations[2].includes(learning));
});

test('un workspace que ya existía recibe el marco y la skill del animador sin perder nada, y el animador tiene su contexto aunque el manifiesto no lo nombre', () => {
  const root = mkdtempSync(join(tmpdir(), 'prod-'));
  // Así está producción: la plantilla vieja del reel, un manifiesto sin animador y bases propias.
  const old = '<!-- reel viejo -->\n<html><head><meta name="formats" content="reel"></head><body>{{data}}</body></html>';
  const manifest = '# Manifiesto\n\n## productor\n\n- todos: voz-y-tono.md\n- reel: sistema-de-video.md, video-reel\n';
  mkdirSync(join(root, 'templates'), { recursive: true });
  mkdirSync(join(root, 'contexto'), { recursive: true });
  mkdirSync(join(root, 'bases'), { recursive: true });
  writeFileSync(join(root, 'templates/reel-hyperframes.html'), old);
  writeFileSync(join(root, 'contexto/manifiesto.md'), manifest);
  writeFileSync(join(root, 'bases/sistema-de-video.md'), '# Sistema de video\n\nReglas propias del video.\n');
  const workspace = createWorkspace(root);
  assert.ok(existsSync(join(root, 'bases/perfiles/squai/templates/reel-marco.html')));
  assert.ok(existsSync(join(root, '.claude/skills/animador-reel/SKILL.md')));
  assert.equal(readFileSync(join(root, 'bases/perfiles/squai/templates/reel-hyperframes.html'), 'utf8'), old);
  assert.equal(readFileSync(join(root, 'contexto/manifiesto.md'), 'utf8'), manifest);
  assert.equal(readFileSync(join(root, 'bases/perfiles/squai/sistema-de-video.md'), 'utf8'), '# Sistema de video\n\nReglas propias del video.\n');

  assert.ok(workspace.templatesFor({ format: 'motion' }).some((template) => template.name === 'componentes.html'));
  const context = workspace.agentContext('animador', 'motion', ['Un aprendizaje aprobado del reel.']);
  assert.deepEqual(context.skills.map((skill) => skill.name), ['animador-reel']);
  assert.deepEqual(context.bases.map((base) => base.name), ['sistema-de-video.md', 'aprendizajes.md']);
  assert.match(context.bases[0].text, /Reglas propias del video/);
  assert.match(context.bases[1].text, /Un aprendizaje aprobado del reel/);
  // Lo que el manifiesto sí nombra manda: el productor recibe solo lo suyo.
  assert.deepEqual(workspace.agentContext('productor', 'reel').bases.map((base) => base.name), ['voz-y-tono.md', 'sistema-de-video.md']);
});

/** El plan de edición de los tests de ubicación: título, una etiqueta, un logo y una nota. */
const footagePlan = {
  copies: copies('Un agente decide solo.'),
  rules: [],
  cta_word: 'LISTA',
  template: 'componentes.html',
  script: '',
  trim: { start: 0.5, end: 15 },
  fixes: [],
  graphics: [
    { kind: 'chip', text: 'Un agente [[decide]] solo', from: 0, to: 2, x: 540, y: 500, sfx: 'pop' },
    { kind: 'tag', text: 'IA', from: 8, to: 9, x: 540, y: 700 },
    { kind: 'lockup', from: 10, to: 11, x: 230, y: 340 },
    { kind: 'note', text: 'Ojo aquí', from: 12, to: 14, x: 540, y: 900 },
  ],
};
const titleBox = { x: 160, y: 300, w: 760, h: 240 };
const tagBox = { x: 600, y: 700, w: 360, h: 140 };
const logoBox = { x: 120, y: 300, w: 320, h: 120 };
const noteBox = { x: 120, y: 900, w: 400, h: 160 };
const placed = {
  seen: true,
  boxes: [
    { element: 'grafico-1', ...titleBox },
    { element: 'grafico-2', ...tagBox },
    { element: 'grafico-4', ...noteBox },
    { element: 'grafico-3', ...logoBox },
  ],
  problems: '',
};
const schemaKeys = (input: ExecutorInput) => (input.schema as { properties?: object }).properties ?? {};
/** El paso de ubicación pide rectángulos; el pase visual del reel grabado, además, un aprendizaje. */
const placing = (input: ExecutorInput) => 'boxes' in schemaKeys(input) && !('learning' in schemaKeys(input));
const footageLooking = (input: ExecutorInput) => 'boxes' in schemaKeys(input) && 'learning' in schemaKeys(input);

/** Una cara que el motor detecta, con sus puntos en el orden de BlazeFace: ojos, nariz, boca, orejas. */
type FaceAt = { box: { x: number; y: number; w: number; h: number }; points: { x: number; y: number }[] };

/**
 * Un reel con video grabado producido; `place` responde el paso de ubicación y `faces`, las caras
 * que el motor de footage detecta en cada frame (ninguna si no se da) y `keepVisible` llena «qué no tapar».
 * `look` responde el pase visual sobre el render (por defecto, vio los frames y no cambia nada) y
 * `ports`, el render simulado.
 */
async function recordedReel(
  place: (input: ExecutorInput) => unknown,
  faces: (instant: { element: string; at: number }) => FaceAt[] = () => [],
  keepVisible = '',
  look: (input: ExecutorInput) => unknown = () => ({ seen: true, boxes: [], problems: '', learning: '' }),
  ports: Parameters<typeof setup>[2] = {},
  plan = footagePlan,
  automatic = true,
) {
  const prompts: string[] = [];
  const placements: ExecutorInput[] = [];
  const looks: ExecutorInput[] = [];
  const env = setup(async (input) => {
    prompts.push(input.prompt);
    if (footageLooking(input)) {
      looks.push(input);
      return look(input);
    }
    if (!placing(input)) return input.prompt.includes('Gráfico 2: Cambia IA')
      ? { ...footagePlan, trim: { start: 0, end: 20 }, graphics: footagePlan.graphics.map(g => ({ ...g, text: 'Nuevo' })) }
      : plan;
    placements.push(input);
    return place(input);
  }, {}, {
    ...ports,
    compose: ports.compose ?? (async job => ({
      frames: job.frames,
      faces: job.scenes?.map(({ number, at }) => faces({ element: `grafico-${number}`, at })),
    })),
  });
  applyWorkspaceUpdates(env.ctx, [bibliotecaDeSonidos]);
  const instants: { element: string; at: number }[][] = [];
  const zones: VideoZone[] = [];
  const media = env.ctx.media;
  const original = media.frames;
  media.frames = async (video, wanted, folder, zone, signal) => {
    instants.push(wanted);
    zones.push(zone);
    return (await original(video, wanted, folder, zone, signal)).map((frame) => ({ ...frame, faces: faces(frame) }));
  };
  const app = createApp(env.ctx);
  const headers = { cookie: await login(app) };
  const item = env.ctx.store.createItem({ title: 'Agentes', format: 'reel', service: 'One' });
  if (keepVisible) {
    await app.request(`/api/items/${item.id}`, { method: 'PATCH', headers, body: JSON.stringify({ keep_visible: keepVisible }) });
  }
  await app.request(`/api/items/${item.id}/footage?name=a.mov`, { method: 'POST', headers, body: 'video' });
  // Con video grabado la preproducción es obligatoria: la persona elige la música y aprueba el plan antes de editarlo.
  if (automatic) editAutomation(env.ctx, 'aprobar-boceto', { enabled: true });
  await produceNew(env.ctx, item.id);
  return { ...env, app, headers, item, prompts, placements, looks, instants, zones };
}

test('mezcla del reel recibe el tema elegido y el efecto en segundos del corte, copiado en los insumos de la pieza', async () => {
  const { ctx, item, compositions } = await recordedReel(() => placed);
  const mix = compositions[0].mix;
  assert.ok(mix);
  const track = ctx.store.getMusic(ctx.store.getItem(item.id)!.music_id!)!;
  assert.ok(mix.music?.endsWith(join(...track.file.split('/'))));
  assert.deepEqual(mix.effects, [{ path: join(ctx.config.dataDir, 'insumos', item.id, 'compartidos', 'sonidos/efectos/pop.wav'), at: 0.5 }]);
  assert.equal(mix.bed?.bedDb, -16.5);
});

test('anotación música cambia solo el tema y reutiliza la imagen de la versión, con la mezcla de los insumos aprobados', async () => {
  const { ctx, app, headers, item, prompts, compositions } = await recordedReel(() => placed);
  const before = ctx.store.getItem(item.id)!;
  const count = prompts.length;
  const track = ctx.store.addMusic('_musica/otro.mp3', 'Otro');
  const profile = ctx.workspace.profile(before.profile_id);
  const file = 'sistema-de-video.md';
  const settings = profile.read('bases', file)!;
  profile.write('bases', file, settings.replace('mezcla.lufs: -14', 'mezcla.lufs: -20'), 'archivos');
  const result = await app.request(`/api/items/${item.id}`, {
    method: 'PATCH', headers,
    body: JSON.stringify({ status: 'ajustes', annotations: [{ target: 'musica', text: track.id }] }),
  });
  assert.equal(result.status, 200);
  await ctx.queue.work();
  const after = ctx.store.getItem(item.id)!;
  assert.equal(after.status, 'revision');
  assert.equal(after.music_id, track.id);
  assert.equal(after.iteration, before.iteration + 1);
  assert.deepEqual(after.spec, before.spec);
  assert.deepEqual(after.annotations, []);
  assert.equal(prompts.length, count);
  // El volumen del perfil cambió después de aprobar: el ajuste sigue con el aprobado.
  assert.equal(compositions[1].mix?.lufs, -14);
  assert.match(eventsOf(ctx, item.id, 'ajustes').join(' '), /Música: Otro/);
  assert.equal(compositions[1].picture, compositions[0].path);
  assert.notEqual(compositions[1].path, compositions[0].path);
  assert.ok(compositions[1].mix?.music?.endsWith('otro.mp3'));
  assert.deepEqual(compositions[1].mix?.effects, compositions[0].mix?.effects);
});

test('una versión antigua sin música conserva su imagen y exige elegir tema antes de producir otra', async () => {
  const { ctx, item } = await recordedReel(() => placed);
  const legacy = ctx.store.updateItem(item.id, { music_id: null });
  for (const status of ['revision', 'error'] as const) {
    ctx.store.setStatus(item.id, status, null);
    assert.throws(() => lifecycle.requestRun(ctx, 'produce', item.id), /música/);
    assert.deepEqual(ctx.store.getItem(item.id)?.assets, legacy.assets);
    assert.ok(lifecycle.view(ctx, ctx.store.getItem(item.id)!).allowed.music);
  }
  lifecycle.chooseMusic(ctx, item.id, legacy.music_options[0]);
  lifecycle.requestRun(ctx, 'produce', item.id);
  assert.equal(ctx.store.getItem(item.id)?.status, 'produciendo');
});

test('remezcla real mide el AAC final y respeta el objetivo de volumen del perfil', async t => {
  if (spawnSync('ffmpeg', ['-version']).error) return t.skip('Se necesita FFmpeg');
  const { ctx, compositions } = await recordedReel(() => placed);
  const job = compositions[0];
  const picture = join(ctx.config.dataDir, 'imagen.mp4');
  const music = join(ctx.config.dataDir, 'cama.wav');
  const path = join(ctx.config.dataDir, 'mezcla.mp4');
  const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', ...args]);
  ffmpeg('-i', 'color=s=1080x1920:r=25:d=3', '-f', 'lavfi', '-i', 'sine=440:d=3', '-c:v', 'libx264', '-preset', 'veryfast', picture);
  ffmpeg('-i', 'sine=700:d=0.75', music);
  const compose = videoComposer(ctx.config);
  const mix = job.mix!;
  for (const lufs of [-14, -20]) {
    await compose({
      ...job, fps: '25', picture, footage: picture, path,
      data: { ...job.data, duration: 3, edit: {
        words: [{ text: 'voz', start: 0, end: 1.1 }], captions: [],
      } },
      mix: { ...mix, music, lufs, effects: [...mix.effects, ...mix.effects] },
    });
    const report = spawnSync('ffmpeg', ['-i', path, '-vn', '-af', 'ebur128=peak=sample', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.split('Summary:').pop()!;
    assert.ok(Math.abs(Number(/I:\s+(-?[\d.]+) LUFS/.exec(report)?.[1]) - lufs) <= 1, report);
    assert.ok(Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(report)?.[1]) <= -1.5, report);
    // Aísla el tono de la cama (700 Hz) de la voz (440 Hz) en dos ventanas sin fundido.
    const samples = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', path, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
    function bed(at: number) {
      let cos = 0, sin = 0;
      for (let i = 0; i < 9600; i++) {
        const angle = 2 * Math.PI * 700 * i / 48000;
        const sample = samples.readFloatLE((at * 48000 + i) * 4);
        cos += sample * Math.cos(angle);
        sin += sample * Math.sin(angle);
      }
      return Math.hypot(cos, sin);
    }
    const change = 20 * Math.log10(bed(0.85) / bed(1.6));
    assert.ok(Math.abs(change + 7) < 1, `Ducking medido: ${change} dB`);
  }
});

const eventsOf = (ctx: ReturnType<typeof setup>['ctx'], id: string, kind: string) =>
  ctx.store.listEvents(id).filter((event) => event.kind === kind).map((event) => event.detail);

test('ubicación del reel grabado: el agente mira 3 frames por elemento y sus rectángulos llegan a la composición y a la versión', async () => {
  const { ctx, item, placements, instants, zones, compositions } = await recordedReel(() => placed);
  assert.equal(placements.length, 1);
  // La zona segura y la franja de subtítulos del sistema de video marcan los frames y llegan a la composición.
  const zone = { safe: { left: 65, right: 1015, top: 250, bottom: 1580 }, captions: { top: 1420, bottom: 1500 } };
  assert.deepEqual(zones[0], { ...zone, buttons: { left: 900, top: 1100 }, ctaY: 1290, bounce: 1.21, float: 10 });
  assert.deepEqual(instants[0], [
    { element: 'grafico-1', at: 1 },
    { element: 'grafico-1', at: 2.4 },
    { element: 'grafico-1', at: 3.8 },
    { element: 'grafico-2', at: 9 },
    { element: 'grafico-2', at: 9.9 },
    { element: 'grafico-2', at: 10.8 },
    { element: 'grafico-3', at: 11 },
    { element: 'grafico-3', at: 11.9 },
    { element: 'grafico-3', at: 12.8 },
    { element: 'grafico-4', at: 13 },
    { element: 'grafico-4', at: 14 },
    { element: 'grafico-4', at: 15 },
  ]);
  const [input] = placements;
  const frames = [...input.prompt.matchAll(/`([^`]+\.jpg)`/g)].map((match) => match[1]);
  assert.equal(frames.length, 12);
  assert.ok(frames.every((frame) => input.dirs?.includes(dirname(frame))));
  assert.match(input.prompt, /`grafico-1`[^\n]*Un agente \[\[decide\]\] solo/);
  assert.match(input.prompt, /`grafico-2`[^\n]*IA/);
  assert.match(input.prompt, /`grafico-4`[^\n]*Ojo aquí/);
  assert.match(input.prompt, /`grafico-3`/);

  const [job] = compositions;
  assert.deepEqual(job.data.plan?.elements[0].box, titleBox);
  assert.deepEqual(job.data.plan?.elements.slice(1).map((moment) => moment.box), [tagBox, logoBox, noteBox]);
  assert.deepEqual({ safe: job.data.plan?.safe, captions: job.data.plan?.captions }, zone);
  assert.match(input.prompt, /x ≥ 65, x \+ w ≤ 1015, y ≥ 250, y \+ h ≤ 1580/);
  assert.match(input.prompt, /franja de subtítulos \(y 1420–1500\)/);
  const produced = ctx.store.getItem(item.id);
  assert.deepEqual(produced?.spec?.edit?.graphics[0].box, titleBox);
  assert.deepEqual(produced?.spec?.edit?.graphics.slice(1).map((moment) => moment.box), [tagBox, logoBox, noteBox]);
  assert.equal(eventsOf(ctx, item.id, 'ubicacion').length, 1);
  assert.deepEqual(eventsOf(ctx, item.id, 'aviso'), []);
});

test('ubicación del reel grabado: un rectángulo fuera de la zona segura, en los subtítulos o chico se reintenta con el motivo', async () => {
  const wrong = {
    ...placed,
    boxes: [
      { element: 'grafico-1', ...titleBox, x: 40 },
      { element: 'grafico-2', ...tagBox, y: 1400 },
      { element: 'grafico-4', ...noteBox, w: 200 },
    ],
  };
  const answers = [wrong, placed];
  const { ctx, item, placements, compositions } = await recordedReel(() => answers.shift());
  assert.equal(placements.length, 2);
  assert.match(placements[1].prompt, /`grafico-1` sale de la zona segura: x entre 65 y 1015, y entre 250 y 1580/);
  assert.match(placements[1].prompt, /`grafico-2` toca la franja de subtítulos \(y 1420–1500\)/);
  assert.match(placements[1].prompt, /`grafico-4` mide 200×160: el mínimo es 260×110/);
  assert.deepEqual(compositions[0].data.plan?.elements[0].box, titleBox);
  assert.deepEqual(eventsOf(ctx, item.id, 'aviso'), []);
});

/** Una cara de frente a media altura: ojos en y 420, nariz en 520, boca en 620, orejas en 450. */
const face: FaceAt = {
  box: { x: 300, y: 250, w: 500, h: 500 },
  points: [
    { x: 450, y: 420 },
    { x: 650, y: 420 },
    { x: 550, y: 520 },
    { x: 550, y: 620 },
    { x: 320, y: 450 },
    { x: 780, y: 450 },
  ],
};

test('ubicación del reel grabado: un rectángulo sobre ojos, nariz o boca de una cara en cualquiera de sus 3 frames se reintenta con el motivo', async () => {
  const lowered = { x: 160, y: 800, w: 760, h: 240 };
  const answers = [placed, { ...placed, boxes: [{ element: 'grafico-1', ...lowered }, ...placed.boxes.slice(1)] }];
  // La cara aparece solo en el frame de la mitad del título; la etiqueta y la nota quedan lejos.
  const { ctx, item, placements, compositions } = await recordedReel(
    () => answers.shift(),
    (instant) => (instant.element === 'grafico-1' && instant.at === 2.4 ? [face] : []),
  );
  assert.match(placements[0].prompt, /evita la caja de la cara/i);
  assert.doesNotMatch(placements[0].prompt, /frente o borde/);
  assert.match(placements[0].prompt, /nunca quites un texto/i);
  assert.equal(placements.length, 2);
  assert.match(placements[1].prompt, /`grafico-1` tapa ojos y nariz de una cara en el frame de 2\.40 s/);
  assert.doesNotMatch(placements[1].prompt, /`grafico-[24]` tapa/);
  assert.deepEqual(compositions[0].data.plan?.elements[0].box, lowered);
  assert.deepEqual(eventsOf(ctx, item.id, 'aviso'), []);
});

test('ubicación del reel grabado: protege toda la caja de la cara aunque solo roce una oreja', async () => {
  // A mitad de la etiqueta la cara baja: ojos en y 680, nariz en 780, boca en 880, oreja derecha en (320, 710).
  const lower = { box: { ...face.box, y: 510 }, points: face.points.map((point) => ({ ...point, y: point.y + 260 })) };
  const overMouth = { x: 400, y: 820, w: 300, h: 110 };
  const overEar = { x: 110, y: 650, w: 300, h: 110 };
  const answers = [
    { ...placed, boxes: [placed.boxes[0], { element: 'grafico-2', ...overMouth }, placed.boxes[2], placed.boxes[3]] },
    { ...placed, boxes: [placed.boxes[0], { element: 'grafico-2', ...overEar }, placed.boxes[2], placed.boxes[3]] },
  ];
  const { placements, ctx, item } = await recordedReel(
    () => answers.shift(),
    (instant) => (instant.at === 9.9 ? [lower] : []),
  );
  assert.equal(placements.length, 2);
  assert.match(placements[1].prompt, /`grafico-2` tapa boca de una cara en el frame de 9\.90 s/);
  assert.doesNotMatch(placements[1].prompt, /`(grafico-1|grafico-4)` tapa/);
  const warnings = eventsOf(ctx, item.id, 'aviso');
  assert.ok(warnings.some((warning) => /grafico-2. tapa una cara/.test(warning)));
  // La posición fija de la etiqueta también tapa la cara: no se dibuja y el aviso lo dice.
  assert.ok(warnings.includes('Gráficos omitidos: grafico-2 (tag «IA») no tiene una posición fija segura.'));
});

test('ubicación del reel grabado: si los rectángulos siguen inválidos, quedan las posiciones fijas y el aviso', async () => {
  const wrong = { ...placed, boxes: [{ element: 'grafico-1', ...titleBox, h: 100 }] };
  const { ctx, item, placements, compositions } = await recordedReel(() => wrong);
  assert.equal(placements.length, 2);
  assert.equal(compositions.length, 1);
  assert.deepEqual(compositions[0].data.plan?.elements[0].box, { x: 440, y: 455, w: 200, h: 90 });
  assert.equal(compositions[0].data.plan?.elements.length, 4);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  assert.equal(ctx.store.getItem(item.id)?.spec?.edit?.graphics[0].box, undefined);
  const [warning] = eventsOf(ctx, item.id, 'aviso');
  assert.match(warning, /^Ubicación pendiente: los rectángulos incumplen reglas/);
  assert.match(warning, /Falta el rectángulo de `grafico-2`/);
  assert.deepEqual(eventsOf(ctx, item.id, 'ubicacion'), []);
});

test('ubicación del reel grabado: si el agente no vio los frames, quedan las posiciones fijas y el aviso', async () => {
  const { ctx, item, placements, compositions } = await recordedReel(() => ({ seen: false, boxes: [], problems: '' }));
  assert.equal(placements.length, 1);
  assert.deepEqual(compositions[0].data.plan?.elements[0].box, { x: 440, y: 455, w: 200, h: 90 });
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  assert.deepEqual(eventsOf(ctx, item.id, 'aviso'), [
    'Ubicación pendiente: el agente no pudo ver los frames; los textos quedan en sus posiciones fijas.',
  ]);
});

test('ubicación del reel grabado: si fallan los frames, el reel sigue con las posiciones fijas y el aviso', async () => {
  const { ctx, item, placements, compositions, app, headers } = await recordedReel(() => placed);
  ctx.media.frames = async () => {
    throw new Error('ffmpeg cerrado');
  };
  await app.request(`/api/items/${item.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'ajustes', notes: 'Cambia el hook.' }),
  });
  await ctx.queue.work();
  assert.equal(placements.length, 1);
  assert.equal(compositions.length, 2);
  assert.deepEqual(compositions[1].data.plan?.elements[0].box, { x: 440, y: 455, w: 200, h: 90 });
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  assert.deepEqual(eventsOf(ctx, item.id, 'aviso').filter((detail) => detail.startsWith('Ubicación')), [
    'Ubicación pendiente: falló el paso de ubicación; los textos quedan en sus posiciones fijas.',
  ]);
});

test('ubicación del reel grabado: una revisión pedida por la persona vuelve a sacar frames y a ubicar', async () => {
  const moved = { x: 160, y: 320, w: 760, h: 220 };
  const answers = [placed, { ...placed, boxes: [{ element: 'grafico-1', ...moved }, ...placed.boxes.slice(1)] }];
  const { ctx, item, placements, instants, compositions, app, headers, prompts } = await recordedReel(() => answers.shift());
  await app.request(`/api/items/${item.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'ajustes', notes: 'Cambia el hook.' }),
  });
  await ctx.queue.work();
  // El revisor ve la edición actual sin rectángulos: los vuelve a poner el paso de ubicación.
  const revising = prompts.find((prompt) => prompt.includes('Edición actual:')) ?? '';
  assert.match(revising, /"text": "Un agente \[\[decide\]\] solo"/);
  assert.doesNotMatch(revising, /hook_box|"box"/);
  // Cada producción saca frames del material.
  assert.equal(instants.length, 2);
  assert.equal(placements.length, 2);
  assert.deepEqual(compositions[1].data.plan?.elements[0].box, moved);
  const revised = ctx.store.getItem(item.id);
  assert.equal(revised?.iteration, 2);
  assert.deepEqual(revised?.spec?.edit?.graphics[0].box, moved);
  assert.equal(eventsOf(ctx, item.id, 'ubicacion').length, 2);
});

test('qué no tapar: se guarda al crear la pieza por la API', async () => {
  const { ctx } = setup(async () => ({}));
  activate(ctx);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const created = await app.request('/api/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profile_id: 'squai', title: 'Agentes', format: 'reel', keep_visible: ' la taza ' }),
  });
  const { id } = (await created.json()) as { id: string };
  assert.equal(ctx.store.getItem(id)?.keep_visible, 'la taza');
});

test('qué no tapar: se edita por la API de la pieza en revisión y la siguiente ubicación lo recibe', async () => {
  const { ctx, app, headers, item, placements } = await recordedReel(() => placed);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  const edited = await app.request(`/api/items/${item.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ keep_visible: 'la pantalla del laptop', status: 'ajustes', notes: 'Cambia el hook.' }),
  });
  assert.equal(((await edited.json()) as { keep_visible: string }).keep_visible, 'la pantalla del laptop');
  const read = await app.request(`/api/items/${item.id}`, { headers });
  assert.equal(((await read.json()) as { keep_visible: string }).keep_visible, 'la pantalla del laptop');
  await ctx.queue.work();
  assert.equal(placements.length, 2);
  assert.doesNotMatch(placements[0].prompt, /no tapes:/);
  assert.match(placements[1].prompt, /Además de la cara, no tapes: la pantalla del laptop\./);
});

test('qué no tapar: el paso de ubicación recibe el texto de la pieza', async () => {
  const { placements } = await recordedReel(() => placed, undefined, 'la taza, la pantalla del laptop');
  assert.match(placements[0].prompt, /Además de la cara, no tapes: la taza, la pantalla del laptop/);
});

test('qué no tapar: vacío, el paso de ubicación solo protege la cara', async () => {
  const { placements } = await recordedReel(() => placed);
  assert.doesNotMatch(placements[0].prompt, /Además de la cara/);
  assert.doesNotMatch(placements[0].prompt, /no tapes:/);
});

/** Lo que responde el pase visual del reel grabado. */
const footageLooked = (answer: object = {}) => ({ seen: true, boxes: [], problems: '', learning: '', ...answer });
const movedTitle = { x: 160, y: 320, w: 760, h: 260 };
const correctedBoxes = [{ element: 'grafico-1', ...movedTitle }, ...placed.boxes.slice(1)];
const visualEvents = (ctx: ReturnType<typeof setup>['ctx'], id: string) =>
  ctx.store
    .listEvents(id)
    .filter((event) => event.kind === 'revision-visual' || (event.kind === 'aviso' && /Revisión visual/.test(event.detail)));

test('pase visual del reel grabado: corre una vez, mira la hoja de escenas y «qué no tapar» y, si todo está bien, no renderiza más', async () => {
  const { ctx, item, looks, instants, sheets, compositions } = await recordedReel(() => placed, undefined, 'la taza');
  assert.equal(looks.length, 1);
  assert.equal(compositions.length, 1);
  assert.equal(instants.length, 1);
  assert.deepEqual(sheets[0].scenes?.map(s => s.at), [1.9, 9.4, 11.4, 13.5]);
  const [input] = looks;
  const frames = [...input.prompt.matchAll(/`([^`]+\.jpg)`/g)].map((match) => match[1]);
  assert.equal(frames.length, 4);
  assert.ok(frames.every((frame) => input.dirs?.includes(dirname(frame))));
  assert.match(input.prompt, /Read/);
  assert.match(input.prompt, /`grafico-1`[^\n]*Un agente \[\[decide\]\] solo/);
  assert.match(input.prompt, /"x":160,"y":300,"w":760,"h":240/);
  assert.match(input.prompt, /Además de la cara, no tapes: la taza\./);
  assert.match(input.prompt, /no cambias los textos ni los tiempos/i);
  const produced = ctx.store.getItem(item.id);
  assert.equal(produced?.status, 'revision');
  assert.deepEqual(produced?.spec?.edit?.graphics[0].box, titleBox);
  const [event] = visualEvents(ctx, item.id);
  assert.equal(event.kind, 'revision-visual');
  assert.match(event.detail, /quedan igual/i);
});

test('pase visual del reel grabado: devolver los mismos rectángulos no renderiza de nuevo', async () => {
  const { ctx, item, compositions } = await recordedReel(() => placed, undefined, '', () => footageLooked({ boxes: placed.boxes }));
  assert.equal(compositions.length, 1);
  assert.match(visualEvents(ctx, item.id)[0].detail, /quedan igual/i);
});

test('pase visual del reel grabado: una corrección válida regenera solo la hoja y queda en la versión', async () => {
  const { ctx, item, looks, sheets, compositions } = await recordedReel(
    () => placed,
    undefined,
    '',
    () => footageLooked({ boxes: correctedBoxes, problems: 'El título desborda su rectángulo.' }),
  );
  assert.equal(looks.length, 1);
  assert.equal(compositions.length, 1);
  assert.equal(sheets.length, 2);
  assert.deepEqual(compositions[0].data.plan?.elements[0].box, movedTitle);
  assert.deepEqual(sheets[0].data.plan?.elements[0].box, titleBox);
  assert.deepEqual(sheets[1].data.plan?.elements[0].box, movedTitle);
  assert.deepEqual(sheets[1].data.plan?.elements.slice(1).map((moment) => moment.box), [tagBox, logoBox, noteBox]);
  // Los textos y los tiempos no cambian: solo los rectángulos.
  assert.equal(sheets[1].data.plan?.elements[0].text, sheets[0].data.plan?.elements[0].text);
  assert.deepEqual(
    sheets[1].data.plan?.elements.slice(1).map(({ from, text }) => [from, text]),
    sheets[0].data.plan?.elements.slice(1).map(({ from, text }) => [from, text]),
  );
  assert.notEqual(sheets[1].path, sheets[0].path);
  const produced = ctx.store.getItem(item.id);
  assert.ok(compositions[0].path.replace(/\\/g, '/').endsWith(produced?.assets[0] ?? '?'));
  assert.deepEqual(produced?.spec?.edit?.graphics[0].box, movedTitle);
  const [event] = visualEvents(ctx, item.id);
  assert.equal(event.kind, 'revision-visual');
  assert.match(event.detail, /El título desborda su rectángulo\./);
  assert.match(event.detail, /corregid/i);
});

test('pase visual del reel grabado: si no vio los frames queda el primer render con el aviso', async () => {
  const { ctx, item, compositions } = await recordedReel(() => placed, undefined, '', () => footageLooked({ seen: false, boxes: correctedBoxes }));
  assert.equal(compositions.length, 1);
  const produced = ctx.store.getItem(item.id);
  assert.equal(produced?.status, 'revision');
  assert.deepEqual(produced?.spec?.edit?.graphics[0].box, titleBox);
  const [event] = visualEvents(ctx, item.id);
  assert.equal(event.kind, 'aviso');
  assert.match(event.detail, /Revisión visual pendiente: el agente no pudo ver los frames/);
});

test('pase visual del reel grabado: una corrección inválida se reintenta con el motivo y, si sigue inválida, queda el primer render con el aviso', async () => {
  const wrong = footageLooked({ boxes: [{ element: 'grafico-1', ...movedTitle, y: 1200 }, ...placed.boxes.slice(1)] });
  const { ctx, item, looks, compositions } = await recordedReel(() => placed, undefined, '', () => wrong);
  assert.equal(looks.length, 2);
  assert.match(looks[1].prompt, /`grafico-1` toca la franja de subtítulos/);
  assert.equal(compositions.length, 1);
  assert.deepEqual(ctx.store.getItem(item.id)?.spec?.edit?.graphics[0].box, titleBox);
  const [event] = visualEvents(ctx, item.id);
  assert.equal(event.kind, 'aviso');
  assert.match(event.detail, /Revisión visual pendiente: .*incumplen reglas/);
});

test('pase visual del reel grabado: una corrección sobre los ojos de una cara en los frames del render se rechaza', async () => {
  // A mitad del título en el render (1.5 s) la cara baja 140 px: sus ojos (y 560) caen en el rectángulo corregido, no en el original.
  const lowered = { ...face, points: face.points.map((point) => ({ ...point, y: point.y + 140 })) };
  const answers = [footageLooked({ boxes: correctedBoxes }), footageLooked({ boxes: placed.boxes })];
  const { looks, compositions } = await recordedReel(
    () => placed,
    (instant) => (instant.element === 'grafico-1' && instant.at === 1.9 ? [lowered] : []),
    '',
    () => answers.shift(),
  );
  assert.equal(looks.length, 2);
  assert.match(looks[1].prompt, /`grafico-1` tapa ojos/);
  assert.equal(compositions.length, 1);
});

test('pase visual del reel grabado: si la segunda hoja falla, se conserva la primera con aviso', async () => {
  let renders = 0;
  const { ctx, item, sheets, compositions } = await recordedReel(
    () => placed,
    undefined,
    '',
    () => footageLooked({ boxes: correctedBoxes }),
    {
      compose: async (job) => {
        if (++renders === 2) throw new Error('ffmpeg terminó con código 1');
        return { frames: job.frames };
      },
    },
  );
  assert.equal(sheets.length, 2);
  assert.equal(compositions.length, 1);
  const produced = ctx.store.getItem(item.id);
  assert.equal(produced?.status, 'revision');
  assert.ok(compositions[0].path.replace(/\\/g, '/').endsWith(produced?.assets[0] ?? '?'));
  assert.deepEqual(produced?.spec?.edit?.graphics[0].box, titleBox);
  assert.match(visualEvents(ctx, item.id)[0].detail, /Revisión visual pendiente: la corrección no se pudo renderizar/);
});

test('pase visual del reel grabado: si el pase falla, el reel sigue con el primer render y el aviso', async () => {
  const { ctx, item, compositions } = await recordedReel(() => placed, undefined, '', () => {
    throw new Error('sin cuota');
  });
  assert.equal(compositions.length, 1);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  assert.match(visualEvents(ctx, item.id)[0].detail, /Revisión visual pendiente: falló el pase del agente/);
});

test('pase visual del reel grabado: un error generalizable queda como aprendizaje pendiente de formato reel', async () => {
  const learning = 'Las etiquetas largas desbordan su rectángulo: dales más ancho.';
  const { ctx, item } = await recordedReel(() => placed, undefined, '', () => footageLooked({ boxes: correctedBoxes, learning }));
  const [pending] = ctx.store.listLearnings('pendiente');
  assert.equal(pending.text, learning);
  assert.deepEqual(pending.scope, { kind: 'formato', value: 'reel' });
  assert.equal(pending.item_id, item.id);
});

test('pase visual del reel grabado: una revisión pedida por la persona vuelve a pasar por el pase visual', async () => {
  const { ctx, item, looks, app, headers } = await recordedReel(() => placed);
  await app.request(`/api/items/${item.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'ajustes', notes: 'Cambia el hook.' }),
  });
  await ctx.queue.work();
  assert.equal(looks.length, 2);
  assert.equal(ctx.store.listEvents(item.id).filter((event) => event.kind === 'revision-visual').length, 2);
});

test('los prompts de la foto subida y del pase visual nombran la skill y la carpeta del perfil dueño, no las de squai', async () => {
  const inputs: ExecutorInput[] = [];
  const { ctx, upload } = await photoApp(async (input) => {
    inputs.push(input);
    if (isVisualPass(input)) return { seen: true, align: 'right', position: '59% center', problems: '' };
    return {
      ...photoPost,
      copies: copies('Tesis directa.', 'acme/instagram'),
      template: 'post-foto-acme.html',
      slides: [{ ...photoPost.slides[0], photo: undefined }],
    };
  });
  profiles.create(ctx, { name: 'Acme', type: 'empresa', copyFrom: 'squai' });
  const dir = join(ctx.workspace.root, 'bases/perfiles/acme');
  renameSync(join(dir, 'templates/post-foto-squai.html'), join(dir, 'templates/post-foto-acme.html'));
  renameSync(join(dir, 'skills/post-foto-squai'), join(dir, 'skills/post-foto-acme'));
  const item = ctx.store.createItem({ title: 'Proceso', format: 'post', profile_id: 'acme' });
  assert.equal((await upload(item.id, 'fondo.png', PNG)).status, 200);
  lifecycle.requestRun(ctx, 'produce', item.id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');

  const produce = inputs.find((input) => !isVisualPass(input)) as ExecutorInput;
  // Las bases copiadas de squai pueden nombrar su plantilla; la instrucción de la foto nombra la del perfil dueño.
  assert.match(produce.prompt, /según la skill post-foto-acme\./);
  assert.doesNotMatch(produce.prompt, /según la skill post-foto-squai/);
  const look = inputs.find(isVisualPass) as ExecutorInput;
  assert.match(look.prompt, /bases\/perfiles\/acme\/skills\/post-foto-acme\/references\/composition-and-alignment\.md/);
  assert.doesNotMatch(look.prompt, /squai/);
});

test('el productor recibe el ritmo del guion desde el servidor y, si se pasa, cuánto recortar y los segundos de cada beat', async () => {
  // Un guion de 9 beats de 10 palabras: con el ritmo de lectura del servidor dura 68,9 s.
  const long = {
    variant: 'concepto',
    beats: [
      { ...guiones.concepto.beats[0] },
      ...['tension', 'definicion', 'mecanismo', 'mecanismo', 'ejemplo', 'ejemplo', 'remate'].map((role) => ({ ...guiones.concepto.beats[1], role, text: words(10) })),
      guiones.concepto.beats[6],
    ],
  };
  const prompts: string[] = [];
  const answers = [{ ...reelProposal, guion: long }, reelProposal];
  const { ctx } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return answers.shift();
  });
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  // El ritmo llega en el mensaje, no depende de que la skill del workspace esté al día.
  assert.match(prompts[0], /1 s de entrada más el texto a 1,5 palabras por segundo, mínimo 3,5 s/);
  assert.match(prompts[0], /manda sobre cualquier skill o base/);
  // El reintento dice cuánto sobra y lo que dura cada beat.
  assert.match(prompts[1], /El guion dura 68.9 s; tiene que durar entre 30 y 45 s\./);
  assert.match(prompts[1], /Sobran 23.9 s\./);
  assert.match(prompts[1], /1 gancho 5\.3 s · 2 tension 7\.7 s · 3 definicion 7\.7 s · 4 mecanismo 8\.7 s/);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

test('al ajustar un reel que ya no cabe en el ritmo, el revisor puede recortar beats sin anotación', async () => {
  const { inputs, ask } = await reelInReview(() => revised('texto'));
  await ask([{ target: 7, text: 'Se corta el nombre del programa' }]);
  const revise = inputs.find((input) => input.agent === 'revisor');
  assert.match(revise?.prompt ?? '', /1 s de entrada más el texto a 1,5 palabras por segundo/);
  assert.match(revise?.prompt ?? '', /Si el guion actual no cabe entre 30 y 45 s, recorta o junta los beats que haga falta, aunque no tengan anotación\./);
});

test('el ritmo del reel animado deja leer el texto con las animaciones: 1,5 palabras por segundo, mínimo 3,5 s y de 30 a 45 s', () => {
  const rules = fixtureGuionRules();
  const beat = (text: string, characters: string[] = []) => ({ role: 'definicion', text, characters, cta: '' });
  // 1 s de entrada más 6 palabras a 1,5 por segundo.
  assert.equal(beatSeconds(beat(words(6)), rules), 5);
  // Un beat corto dura al menos 3,5 s.
  assert.equal(beatSeconds(beat(words(2)), rules), 3.5);
  // Con personaje, 1 s más.
  assert.equal(beatSeconds(beat(words(6), ['Ana']), rules), 6);
  assert.deepEqual(rules.seconds, { min: 30, max: 45 });
});

test('el gancho del reel animado admite 6 palabras y no 7', () => {
  const { beats } = guiones.concepto;
  const rules = fixtureGuionRules();
  const withHook = (text: string) => normalizeGuion({ variant: 'concepto', beats: beats.map((entry, index) => (index === 0 ? { ...entry, text } : entry)) }, rules);
  const hookProblems = (text: string) => guionViolations(withHook(text), rules).filter((problem) => /gancho admite/.test(problem));
  assert.deepEqual(hookProblems(words(6)), []);
  assert.deepEqual(hookProblems(words(7)), ['El beat 1 (gancho) tiene 7 palabras; el gancho admite máximo 6.']);
});

test('anotar un gráfico conserva corte y ubicación de los demás aunque el agente proponga reemplazarlos', async () => {
  let first = true;
  const { ctx, item, headers, app } = await recordedReel(() => {
    if (first) {
      first = false;
      return placed;
    }
    return { ...placed, boxes: [{ element: 'grafico-1', ...titleBox, y: 600 }, ...placed.boxes.slice(1)] };
  });
  const before = ctx.store.getItem(item.id)!.spec!.edit!;
  const response = await app.request(`/api/items/${item.id}`, {
    method: 'PATCH', headers,
    body: JSON.stringify({ status: 'ajustes', annotations: [{ target: 2, text: 'Cambia IA' }] }),
  });
  assert.equal(response.status, 200);
  await ctx.queue.work();
  const after = ctx.store.getItem(item.id)!.spec!.edit!;
  assert.equal(after.graphics[1].text, 'Nuevo');
  assert.deepEqual(after, { ...before, graphics: before.graphics.map((g, i) => i === 1 ? { ...g, text: 'Nuevo' } : g) });
});

test('ubicación: el rebote y el flote invaden margen, botones y franja aunque las cajas quietas caben', async () => {
  const wrong = { ...placed, boxes: [
    { element: 'grafico-1', ...titleBox, x: 80 },
    { element: 'grafico-2', ...tagBox, y: 950 },
    { element: 'grafico-4', ...noteBox, y: 1250 },
  ] };
  const answers = [wrong, placed];
  const { placements, compositions } = await recordedReel(() => answers.shift());
  assert.equal(placements.length, 2);
  assert.match(placements[1].prompt, /grafico-1. sale de la zona segura/);
  assert.match(placements[1].prompt, /grafico-2. toca la columna de botones/);
  assert.match(placements[1].prompt, /grafico-4. toca la franja de subtítulos/);
  assert.deepEqual(compositions[0].data.plan?.elements[1].box, tagBox);
});

test('palabra de CTA: exige la palabra completa durante el mínimo dentro del corte', () => {
  const { ctx } = setup(async () => null);
  ctx.workspace.setTaxonomy({ ...ctx.workspace.taxonomy(), ctasWithWord: ['Diagnóstico'] }, 'archivos');
  const item = ctx.store.createItem({ title: 'Agentes', format: 'reel', service: 'One', cta: 'Diagnóstico' });
  const { check } = productionRequest(ctx, 'productor', item, { duration: 20, words: transcript });
  const cta = { kind: 'cta', text: 'Escribe LISTA', x: 540, y: 1290, from: 12, to: 14 };
  const problems = (change: object) => check({ ...footagePlan, graphics: [{ ...cta, ...change }] }).join(' ');
  assert.match(problems({ text: 'LISTADO' }), /LISTA.*1.5 s/);
  assert.match(problems({ from: 13 }), /LISTA.*1.5 s/);
  assert.equal(problems({}), '');
});

test('ubicación pendiente: tampoco se compone una posición fija que tapa la cara', async () => {
  const { compositions, ctx, item } = await recordedReel(() => placed, frame => frame.element === 'grafico-1' ? [face] : []);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  assert.equal(compositions[0].data.plan?.elements.some(g => g.kind === 'chip'), false);
  assert.ok(eventsOf(ctx, item.id, 'aviso').some(detail => /grafico-1.*cara/.test(detail)));
});

test('pase visual: avisa si el render revela un rostro bajo el gráfico aunque el agente no corrija', async () => {
  const { ctx, item, looks } = await recordedReel(() => placed,
    frame => frame.element === 'grafico-1' && frame.at === 1.9 ? [face] : []);
  assert.equal(looks.length, 2);
  assert.match(looks[1].prompt, /grafico-1.*cara/);
  assert.ok(eventsOf(ctx, item.id, 'aviso').some(detail => /Revisión visual pendiente.*cara/.test(detail)));
});

test('ubicación del CTA: rechaza el centro incorrecto y el rebote sobre subtítulos antes de componer', async () => {
  const box = { element: 'grafico-1', x: 300, y: 1235, w: 480, h: 110 };
  const answers = [{ ...box, x: 250, y: 1290 }, box];
  const plan = { ...footagePlan, graphics: [{ kind: 'cta', text: 'Escribe LISTA', x: 540, y: 1290, from: 12, to: 14 }] };
  const { placements, compositions } = await recordedReel(
    () => ({ seen: true, boxes: [answers.shift()], problems: '' }), undefined, '', undefined, {}, plan,
  );
  assert.equal(placements.length, 2);
  assert.match(placements[1].prompt, /debe estar centrado en \(540, 1290\)/);
  assert.match(placements[1].prompt, /grafico-1. toca la franja de subtítulos/);
  assert.deepEqual(compositions[0].data.plan?.elements[0].box, { x: 300, y: 1235, w: 480, h: 110 });
});

test('boceto: el agente revisa una captura por gráfico y la pieza espera sin MP4', async () => {
  const { ctx, item, looks, compositions, sheets } = await recordedReel(() => placed, undefined, '', undefined, {}, footagePlan, false);
  const saved = ctx.store.getItem(item.id)!;
  assert.equal(saved.status, 'produciendo');
  assert.equal(saved.iteration, 0);
  assert.equal(compositions.length, 0);
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].frames.length, 4);
  assert.equal(looks.length, 1);
  assert.deepEqual(saved.spec?.sketch?.scenes.map(s => s.number), [1, 2, 3, 4]);
  for (const path of sheets[0].frames) assert.ok(looks[0].prompt.includes(path));
});

test('boceto: aprobar encola una sola mezcla con la composición revisada', async () => {
  const { ctx, item, app, headers, looks, placements, sheets, compositions } = await recordedReel(() => placed, undefined, '', undefined, {}, footagePlan, false);
  const id = ctx.store.getItem(item.id)!.spec!.sketch!.id;
  const approve = () => app.request(`/api/items/${item.id}/sketch`, { method: 'POST', headers, body: JSON.stringify({ id, approve: true }) });
  assert.equal((await approve()).status, 200);
  assert.equal(ctx.store.latestJob(item.id)?.status, 'queued');
  assert.equal((await approve()).status, 409);
  await ctx.queue.work();
  assert.equal(looks.length, 1);
  assert.equal(placements.length, 1);
  assert.equal(compositions.length, 1);
  assert.ok(compositions[0].mix);
  assert.deepEqual(compositions[0].data.plan, JSON.parse(JSON.stringify(sheets[0].data.plan)));
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

test('boceto: anotar solo la escena 2 conserva las demás y exige aprobar la hoja nueva', async () => {
  const { ctx, item, app, headers, sheets, compositions } = await recordedReel(() => placed, undefined, '', undefined, {}, footagePlan, false);
  const before = ctx.store.getItem(item.id)!.spec!;
  const review = (body: object) => app.request(`/api/items/${item.id}/sketch`, {
    method: 'POST', headers, body: JSON.stringify({ id: before.sketch!.id, ...body }),
  });
  assert.equal((await review({ annotations: [{ target: 5, text: 'No existe' }] })).status, 400);
  assert.equal((await review({ annotations: [{ target: 2, text: 'Cambia IA' }] })).status, 200);
  await ctx.queue.work();
  assert.equal(sheets.length, 2);
  assert.equal(compositions.length, 0);
  const [first, second] = sheets.map(sheet => sheet.data.plan!.elements);
  assert.equal(second[1].text, 'Nuevo');
  for (const i of [0, 2, 3]) assert.deepEqual(second[i], first[i]);
  assert.equal(sheets[1].data.footage?.start, sheets[0].data.footage?.start);
  assert.equal((await review({ approve: true })).status, 409);
  assert.ok(ctx.store.listEvents(item.id).some(e => e.kind === 'anotacion-boceto' && e.detail.includes('Escena 2: Cambia IA')));

  // La hoja nueva se aprueba y el render final usa exactamente su plan.
  const next = ctx.store.getItem(item.id)!.spec!.sketch!;
  await app.request(`/api/items/${item.id}/sketch`, { method: 'POST', headers, body: JSON.stringify({ id: next.id, approve: true }) });
  await ctx.queue.work();
  assert.deepEqual(compositions[0].data.plan, JSON.parse(JSON.stringify(sheets[1].data.plan)));
  assert.equal(ctx.store.getItem(item.id)?.spec?.edit?.graphics[1].text, 'Nuevo');
});

test('boceto: si el render final falla, reintentar reanuda la hoja aprobada y el historial la registra', async () => {
  let failing = true;
  const { ctx, item, app, headers, sheets, compositions } = await recordedReel(() => placed, undefined, '', undefined, {
    compose: async job => {
      if (!job.scenes && failing) throw new FinalError('HyperFrames se cayó');
      return { frames: job.frames };
    },
  }, footagePlan, false);
  const first = ctx.store.getItem(item.id)!.spec!.sketch!;
  await app.request(`/api/items/${item.id}/sketch`, { method: 'POST', headers, body: JSON.stringify({ id: first.id, approve: true }) });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'error');

  // Reintentar desde el error renderiza exactamente lo aprobado, sin otra hoja ni otro plan.
  failing = false;
  lifecycle.requestRun(ctx, 'produce', item.id);
  await ctx.queue.work();
  const done = ctx.store.getItem(item.id)!;
  assert.equal(done.status, 'revision');
  assert.equal(sheets.length, 1);
  assert.deepEqual(compositions.at(-1)?.data.plan, JSON.parse(JSON.stringify(sheets[0].data.plan)));
  assert.equal(done.spec?.sketch, undefined);
  const kinds = ctx.store.listEvents(item.id).map(e => e.kind);
  assert.ok(['boceto', 'aprobacion-boceto', 'propuesta'].every(kind => kinds.includes(kind)));
});

test('boceto: volver a preproducción descarta la hoja aprobada y pide una nueva', async () => {
  let failing = true;
  const { ctx, item, app, headers, sheets, compositions } = await recordedReel(() => placed, undefined, '', undefined, {
    compose: async job => {
      if (!job.scenes && failing) throw new FinalError('HyperFrames se cayó');
      return { frames: job.frames };
    },
  }, footagePlan, false);
  const first = ctx.store.getItem(item.id)!.spec!.sketch!;
  await app.request(`/api/items/${item.id}/sketch`, { method: 'POST', headers, body: JSON.stringify({ id: first.id, approve: true }) });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'error');

  failing = false;
  lifecycle.edit(ctx, item.id, { status: 'preproduccion' });
  assert.equal(ctx.store.getItem(item.id)?.spec?.sketch, undefined);
  lifecycle.approve(ctx, item.id);
  await ctx.queue.work();
  const again = ctx.store.getItem(item.id)!;
  assert.equal(again.status, 'produciendo');
  assert.equal(sheets.length, 2);
  assert.notEqual(again.spec?.sketch?.id, first.id);
  assert.equal(compositions.length, 1, 'solo el render que falló');
});

test('boceto real: cada escena es el fotograma del video con la composición, la zona segura y su número', async t => {
  const shell = headlessShell();
  if (!shell || spawnSync('ffmpeg', ['-version']).error) return t.skip('Se necesita FFmpeg y el headless shell');
  const { ctx, sheets } = await recordedReel(() => placed, undefined, '', undefined, {}, footagePlan, false);
  const footage = join(ctx.config.dataDir, 'rojo.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=1080x1920:r=25:d=20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', footage]);
  const result = await videoComposer({ ...ctx.config, headlessShellPath: shell })({ ...sheets[0], footage });
  assert.ok('frames' in result, JSON.stringify(result));
  assert.equal(result.frames.length, 4);
  assert.equal(result.faces?.length, 4);
  const pixel = (file: string, x: number, y: number) => [...execFileSync('ffmpeg', [
    '-loglevel', 'error', '-i', file, '-vf', `format=rgb24,crop=2:2:${x}:${y}`, '-frames:v', '1', '-f', 'rawvideo', '-',
  ])].slice(0, 3);
  const { left } = sheets[0].data.plan!.safe;
  for (const frame of result.frames) {
    assert.ok(existsSync(frame));
    // Fuera de la zona segura se ve el video; su borde lleva la guía.
    const [r, g, b] = pixel(frame, 20, 960);
    assert.ok(r > 180 && g < 80 && b < 80, `video ${[r, g, b]}`);
    const [gr, gg, gb] = pixel(frame, left - 2, 960);
    assert.ok(gg > 180 && gb > 130 && gr < gg - 60, `guía ${[gr, gg, gb]}`);
  }
});

test('personajes del reel grabado: tamaño mínimo y protagonista distinto de las últimas piezas, como en el motion', () => {
  const { ctx } = setup(async () => null);
  const before = ctx.store.createItem({ title: 'Anterior', format: 'reel', service: 'One' });
  const hero = { kind: 'peep', src: 'peep-bust-2', x: 800, y: 1100, from: 3, to: 6 };
  ctx.store.updateItem(before.id, { spec: { template: 'componentes.html', slides: [], script: '', rules: [], edit: { ...footagePlan, graphics: [hero] } } as Spec });
  const item = ctx.store.createItem({ title: 'Agentes', format: 'reel', service: 'One', cta: 'Diagnóstico' });
  const { check, prompt } = productionRequest(ctx, 'productor', item, { duration: 20, words: transcript });
  const cta = { kind: 'cta', text: 'Escribe LISTA', x: 540, y: 1290, from: 12, to: 14 };
  const problems = (change: object) => check({ ...footagePlan, graphics: [cta, { ...hero, ...change }] }).join(' ');
  assert.match(problems({}), /protagonista peep-bust-2 se repite en las últimas 5 piezas/);
  assert.match(problems({ src: 'peep-standing-2', h: 300 }), /personaje debe medir al menos 470 px/);
  assert.equal(problems({ src: 'peep-standing-2' }), '');
  assert.match(prompt, /Personajes de al menos 470 px\. El primero en pantalla es protagonista\. Evita los de las últimas 5 piezas: peep-bust-2/);
});

test('ubicación pendiente: si el CTA o el logo no tienen posición fija segura, el aviso los nombra y dice que se pierde el logo', async () => {
  const near = (x: number, y: number): FaceAt => ({
    box: { x: x - 60, y: y - 60, w: 120, h: 120 },
    points: [{ x, y }, { x: x + 5, y }, { x, y: y + 5 }, { x: x + 5, y: y + 5 }, { x: x - 5, y }, { x, y: y - 5 }],
  });
  const plan = { ...footagePlan, graphics: [
    { kind: 'lockup', x: 230, y: 340, from: 0, to: 2 },
    { kind: 'cta', text: 'Escribe LISTA', x: 540, y: 1290, from: 12, to: 14 },
  ] };
  const { ctx, item, compositions } = await recordedReel(
    () => ({ seen: false, boxes: [], problems: '' }), () => [near(230, 340), near(540, 1290)], '', undefined, {}, plan,
  );
  const reel = ctx.store.getItem(item.id);
  assert.equal(reel?.status, 'revision');
  assert.deepEqual(compositions[0].data.plan?.elements, []);
  assert.deepEqual(eventsOf(ctx, item.id, 'aviso').sort(), [
    `Gráficos omitidos: grafico-1 (lockup) y grafico-2 (cta «Escribe LISTA») no tienen una posición fija segura; el video queda sin el logo.`,
    'Ubicación pendiente: el agente no pudo ver los frames; los textos quedan en sus posiciones fijas.',
  ]);
});

/** La composición sin rutas de archivos: la reproducción lee las copias de la pieza, no los originales. */
const withoutFiles = (job: object) =>
  JSON.parse(JSON.stringify(job, (key, value) => (key === 'signal' || key === 'path' || key === 'frames' ? undefined : typeof value === 'string' && isAbsolute(value) ? 'ARCHIVO' : value)));

test('reproducir una versión del reel grabado repite su composición sin Claude aunque cambien la marca y la biblioteca', async () => {
  const { ctx, item, prompts, compositions } = await recordedReel(() => placed);
  const produced = ctx.store.getItem(item.id) as Item;
  assert.equal(produced.status, 'revision');
  const [first] = compositions;
  // El efecto es la copia de la pieza; el de la biblioteca sigue ahí, igual.
  const base = join(ctx.workspace.root, 'sonidos/efectos/pop.wav');
  const before = readFileSync(base);
  const effect = first.mix?.effects[0]?.path ?? '';
  assert.ok(effect.startsWith(join(ctx.config.dataDir, 'insumos', item.id)), effect);
  assert.deepEqual(readFileSync(effect), before);

  // Cambian la marca y el efecto de la biblioteca después de producir.
  const files = ctx.workspace.profile(item.profile_id);
  files.write('templates', 'tokens.css', `${files.read('templates', 'tokens.css')}\n:root { --color-marca: #123456; }\n`, 'archivos');
  writeFileSync(base, Buffer.concat([before, Buffer.from('otro')]));
  const calls = prompts.length;

  lifecycle.reproduceVersion(ctx, item.id, 1);
  await ctx.queue.work();
  const reproduced = ctx.store.getItem(item.id) as Item;
  assert.equal(reproduced.status, 'revision', reproduced.error ?? '');
  assert.equal(reproduced.iteration, 2);
  assert.equal(prompts.length, calls, 'sin llamadas a Claude');
  const again = compositions.at(-1) as (typeof compositions)[number];
  assert.notEqual(again, first);
  assert.deepEqual(withoutFiles(again), withoutFiles(first), 'el mismo corte, encuadre, ubicación y mezcla');
  assert.ok(!again.tokens.includes('#123456'));
  assert.deepEqual(readFileSync(again.mix?.effects[0]?.path ?? ''), before, 'el efecto con que se produjo');
});
