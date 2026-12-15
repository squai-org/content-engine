import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as automations from '../src/server/automations.ts';
import type { Context } from '../src/server/context.ts';
import { type Item, type ItemView, type Job, SISTEMA_DE_VIDEO, SQUAI } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { duracionPorFormato } from '../src/server/workspace-updates/120-duracion-por-formato.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { activate, approveWithMusic, copies, login, proposal, reelProposal, setup } from './support.ts';

/** Con la aprobación automática apagada, la pieza se detiene en preproducción para que la persona apruebe. */
function stopAtPreproduction(ctx: Context): void {
  automations.edit(ctx, 'aprobar-preproduccion', { enabled: false });
}

const events = (ctx: Context, id: string) => ctx.store.listEvents(id).map((event) => `${event.kind}: ${event.detail}`);

test('una pieza nueva se preproduce sin render y se detiene a aprobar cuando la automatización está apagada', async () => {
  const { ctx, rendered } = setup(async () => structuredClone(proposal));
  stopAtPreproduction(ctx);
  const pieza = lifecycle.create(ctx, { title: 'Mito del reemplazo', format: 'carrusel' });
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'preproduccion');
  await ctx.queue.work();
  const preproducida = ctx.store.getItem(pieza.id) as Item;
  assert.equal(preproducida.status, 'preproduccion');
  assert.equal(preproducida.iteration, 0);
  assert.deepEqual(preproducida.assets, []);
  assert.equal(rendered.length, 0);
  assert.deepEqual(preproducida.spec?.slides.map((slide) => slide.title), proposal.slides.map((slide) => slide.title));
  assert.equal(ctx.store.listPublications(pieza.id)[0].copy, proposal.copies[0].copy);
  assert.ok(events(ctx, pieza.id).includes('preproduccion: Guion, copy y campos listos para aprobar'));
  assert.equal(await ctx.queue.work(), false);
});

test('preproducción descarta la palabra propuesta si la CTA del perfil no la pide', async () => {
  const { ctx } = setup(async () => ({ ...proposal, cta_word: 'MAPA' }));
  stopAtPreproduction(ctx);
  ctx.workspace.setTaxonomy({ ...ctx.workspace.taxonomy(), ctasWithWord: [] }, 'archivos');
  const pieza = lifecycle.create(ctx, { title: 'Mito', format: 'carrusel', cta: 'Diagnóstico' });
  await ctx.queue.work();
  const saved = ctx.store.getItem(pieza.id);
  assert.equal(saved?.status, 'preproduccion');
  assert.ok(saved?.spec);
  assert.equal(saved.cta_word, '');
});

test('aprobar produce lo que la persona corrigió en preproducción, sin pedir otra propuesta', async () => {
  const asked: string[] = [];
  const { ctx, rendered } = setup(async (input) => {
    asked.push(input.agent);
    return structuredClone(proposal);
  });
  stopAtPreproduction(ctx);
  const pieza = lifecycle.create(ctx, { title: 'Mito del reemplazo', format: 'carrusel' });
  await ctx.queue.work();
  const slides = (ctx.store.getItem(pieza.id) as Item).spec?.slides.map(({ kicker, title, body }) => ({ kicker, title, body })) ?? [];
  slides[0].title = 'Título corregido a mano';
  lifecycle.editPreproduction(ctx, pieza.id, { slides });
  lifecycle.edit(ctx, pieza.id, { message: 'Mensaje corregido' });
  lifecycle.editPublication(ctx, pieza.id, 'squai', 'instagram', { copy: 'Copy corregido' });
  const proposals = asked.length;

  const aprobada = lifecycle.approve(ctx, pieza.id);
  assert.equal(aprobada.status, 'produciendo');
  assert.ok(aprobada.approved_at);
  await ctx.queue.work();

  const producida = ctx.store.getItem(pieza.id) as Item;
  assert.equal(producida.status, 'revision');
  assert.equal(producida.iteration, 1);
  assert.equal(producida.message, 'Mensaje corregido');
  assert.equal(producida.spec?.slides[0].title, 'Título corregido a mano');
  assert.match(rendered[0].html, /Título corregido a mano/);
  assert.equal(ctx.store.listPublications(pieza.id)[0].copy, 'Copy corregido');
  assert.equal(asked.filter((agent) => agent === 'productor').length, asked.slice(0, proposals).filter((agent) => agent === 'productor').length);
  const history = events(ctx, pieza.id);
  assert.ok(history.includes('aprobacion: Preproducción aprobada por la persona'));
  assert.ok(history.includes('estado: preproduccion → produciendo'));
});

test('con la automatización prendida, post y carrusel pasan por preproducción y siguen solos en la misma ejecución', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'preproduccion');
  await ctx.queue.work();
  const producida = ctx.store.getItem(pieza.id) as Item;
  assert.equal(producida.status, 'revision');
  assert.equal(producida.iteration, 1);
  assert.equal(ctx.store.listJobs().length, 1);
  const history = events(ctx, pieza.id);
  assert.ok(history.includes('preproduccion: Guion, copy y campos listos para aprobar'));
  assert.ok(history.includes('aprobacion: Preproducción aprobada por la automatización Aprobar preproducción'));
  assert.ok(ctx.store.listLogs({}).some((entry) => entry.event === 'automatizacion.disparada' && entry.item_id === pieza.id));
});

/** El plan de edición que responde el productor para un reel grabado. */
const edit = {
  copies: copies('Un agente decide solo.'),
  cta_word: 'LISTA',
  template: 'componentes.html',
  script: 'Guion corregido.',
  trim: { start: 0.5, end: 15 },
  fixes: [{ from: 11, to: 12, text: 'el agente' }],
  graphics: [{ kind: 'tag', text: '¿Qué es un [[agente]]?', x: 540, y: 500, from: 0, to: 2 }],
  learning: '',
};

test('un reel con video grabado necesita material: se detiene en preproducción aunque la automatización esté prendida', async () => {
  const plans: unknown[] = [];
  const { ctx, compositions, rendered } = setup(async (input) => {
    if ('graphics' in ((input.schema as { properties?: object }).properties ?? {})) plans.push(input.prompt);
    return structuredClone(edit);
  });
  // Este test mira el render final: el boceto se aprueba solo.
  automations.edit(ctx, 'aprobar-boceto', { enabled: true });
  const reel = lifecycle.create(ctx, { title: 'x', format: 'reel', service: 'One' });
  const media = mediaFolder(ctx.config);
  await lifecycle.replaceFootage(ctx, reel.id, () => media.saveFootage(reel.id, '.mov', new Blob(['video']).stream() as ReadableStream));
  await ctx.queue.work();

  const preproducido = ctx.store.getItem(reel.id) as Item;
  assert.equal(preproducido.status, 'preproduccion');
  assert.equal(preproducido.iteration, 0);
  assert.equal(preproducido.spec?.script, 'Guion corregido.');
  assert.equal(preproducido.spec?.edit?.graphics[0].text, '¿Qué es un [[agente]]?');
  assert.equal(rendered.length + compositions.length, 0);
  assert.ok(!events(ctx, reel.id).some((event) => event.startsWith('aprobacion')));

  await approveWithMusic(ctx, reel.id);
  await ctx.queue.work();
  const producido = ctx.store.getItem(reel.id) as Item;
  assert.equal(producido.status, 'revision');
  assert.equal(producido.iteration, 1);
  assert.equal(producido.spec?.script, 'Guion corregido.');
  assert.equal(plans.length, 1);
});

function rejects(fn: () => unknown, code: number, message: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof lifecycle.LifecycleError);
    assert.equal(error.code, code);
    assert.match(error.message, message);
    return true;
  });
}

test('pedir producir a mano una pieza sin aprobar la vuelve a preproducir: la aprobación no se salta', async () => {
  const { ctx, rendered } = setup(async () => structuredClone(proposal));
  stopAtPreproduction(ctx);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  rejects(() => lifecycle.approve(ctx, pieza.id), 409, /se está escribiendo/);
  await ctx.queue.work();
  const job = lifecycle.requestRun(ctx, 'produce', pieza.id);
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'preproduccion');
  await ctx.queue.work();
  assert.equal(ctx.store.getJob(job.id)?.status, 'done');
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'preproduccion');
  assert.equal(rendered.length, 0);
  rejects(() => lifecycle.edit(ctx, pieza.id, { status: 'produciendo' }), 409, /No se puede pasar/);
});

test('una pieza que falla al producir lo aprobado vuelve a una etapa coherente sin perder la preproducción', async () => {
  let failing = false;
  const { ctx } = setup(async () => {
    if (failing) throw new Error('límite de uso');
    return structuredClone(proposal);
  });
  stopAtPreproduction(ctx);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();
  lifecycle.editPreproduction(ctx, pieza.id, { script: 'Guion aprobado' });
  lifecycle.approve(ctx, pieza.id);
  const job = ctx.store.listJobs().find((candidate) => candidate.item_id === pieza.id && candidate.status === 'queued') as Job;
  ctx.store.failJob(job.id, 'render caído');
  lifecycle.runFailed(ctx, job, 'render caído');
  const fallida = ctx.store.getItem(pieza.id) as Item;
  assert.equal(fallida.status, 'error');
  assert.ok(fallida.approved_at);
  assert.deepEqual(lifecycle.allowed(fallida).moves, ['idea', 'preproduccion']);

  // Producir de nuevo usa lo aprobado: el productor no vuelve a escribir la propuesta.
  failing = true;
  lifecycle.requestRun(ctx, 'produce', pieza.id);
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'produciendo');
  await ctx.queue.work();
  const producida = ctx.store.getItem(pieza.id) as Item;
  assert.equal(producida.status, 'revision');
  assert.equal(producida.spec?.script, 'Guion aprobado');

  // Volver de error a preproducción conserva todo y pide aprobar otra vez.
  const otra = lifecycle.create(ctx, { title: 'y', format: 'carrusel' });
  failing = false;
  await ctx.queue.work();
  lifecycle.approve(ctx, otra.id);
  const [last] = ctx.store.listJobs().filter((candidate) => candidate.item_id === otra.id && candidate.status === 'queued');
  ctx.store.failJob(last.id, 'render caído');
  lifecycle.runFailed(ctx, last, 'render caído');
  const vuelta = lifecycle.edit(ctx, otra.id, { status: 'preproduccion' });
  assert.equal(vuelta.status, 'preproduccion');
  assert.equal(vuelta.approved_at, null);
  assert.deepEqual(vuelta.spec?.slides.length, proposal.slides.length);
  assert.equal(await ctx.queue.work(), false);
});

test('cambiar el formato en preproducción descarta la preproducción y su aprobación', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  stopAtPreproduction(ctx);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();
  const cambiada = lifecycle.edit(ctx, pieza.id, { format: 'post' });
  assert.equal(cambiada.spec, null);
  assert.equal(cambiada.approved_at, null);
  assert.equal(lifecycle.allowed(cambiada).approve, false);
  rejects(() => lifecycle.approve(ctx, pieza.id), 409, /no tiene una preproducción/);
});

const VIDEO = 'sistema-de-video.md';

test('la actualización 120 suma el rango de duración por formato de video al sistema de video de cada perfil', () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana');
  const videoOf = (id: string) => join(ctx.workspace.root, `bases/perfiles/${id}/${VIDEO}`);
  const before = '---\nduracion.motion: 30 a 45\n---\n# Sistema de video\n\n| Instagram Reels | 1080×1920, 9:16 | El reel animado, la de `duracion.motion`; 15 a 90 segundos el video grabado | MP4, H.264, 30 fps, AAC |\n';
  for (const id of [SQUAI.id, 'ana']) writeFileSync(videoOf(id), before);

  applyWorkspaceUpdates(ctx, [duracionPorFormato]);

  for (const id of [SQUAI.id, 'ana']) {
    const text = readFileSync(videoOf(id), 'utf8');
    assert.match(text, /^duracion\.motion: 30 a 45$/m);
    assert.match(text, /^duracion\.reel-grabado: 15 a 90$/m);
    assert.match(text, /^duracion\.story-video: 15 a 90$/m);
    assert.doesNotMatch(text.slice(text.indexOf('# Sistema de video')), /15 a 90/);
    assert.deepEqual(ctx.workspace.profile(id).values(SISTEMA_DE_VIDEO).range('duracion.reel-grabado'), { min: 15, max: 90 });
  }
  revertWorkspaceUpdate(ctx, 120);
  assert.equal(readFileSync(videoOf('ana'), 'utf8'), before);

  // Un perfil nuevo sin copia nace con los rangos.
  ctx.store.createProfile({ id: 'luz', name: 'Luz', type: 'persona' });
  ctx.workspace.createProfile('luz');
  assert.match(ctx.workspace.profile('luz').read('bases', VIDEO) ?? '', /^duracion\.story-video: 15 a 90$/m);
});

test('la duración objetivo de una pieza de video cae dentro del rango de su formato y reemplaza al rango del guion del motion', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async ({ agent, prompt }) => {
    if (agent === 'productor') prompts.push(prompt);
    return structuredClone(reelProposal);
  });
  stopAtPreproduction(ctx);
  const carrusel = ctx.store.createItem({ title: 'c', format: 'carrusel' });
  rejects(() => lifecycle.edit(ctx, carrusel.id, { target_seconds: 40 }), 400, /Solo una pieza de video/);

  const reel = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await ctx.queue.work();
  const preproducido = ctx.store.getItem(reel.id) as Item;
  // Creada a mano, sin planner, nadie propuso duración: manda el rango del formato.
  assert.equal(preproducido.target_seconds, null);
  assert.deepEqual(lifecycle.view(ctx, preproducido).duration_range, { min: 30, max: 45 });
  rejects(() => lifecycle.edit(ctx, reel.id, { target_seconds: 50 }), 400, /va de 30 a 45 s/);
  assert.equal(lifecycle.edit(ctx, reel.id, { target_seconds: 40 }).target_seconds, 40);

  // Con duración objetivo, el guion del motion se ajusta a ella y no al rango del formato.
  lifecycle.requestRun(ctx, 'produce', reel.id);
  await ctx.queue.work();
  const sums = prompts.map((prompt) => /La suma va de [\d,]+ a [\d,]+ s/.exec(prompt)?.[0]).filter(Boolean);
  assert.deepEqual(sums, ['La suma va de 30 a 45 s', 'La suma va de 38,3 a 41,8 s']);
});

test('el planner propone la duración objetivo de cada motion dentro del rango', async () => {
  const { ctx } = setup(async ({ agent }) => {
    if (agent !== 'planner') return structuredClone(reelProposal);
    const idea = { message: 'm', pillar: '', format: 'motion', service: '', funnel: '', cta: '', hook: '', situation: '', channels: [] };
    return {
      research: '',
      items: [
        { ...idea, title: 'Dentro', scheduled_at: '2026-11-17T12:00:00-05:00', target_seconds: 35 },
        { ...idea, title: 'Fuera', scheduled_at: '2026-11-18T12:00:00-05:00', target_seconds: 80 },
        { ...idea, title: 'Carrusel', format: 'carrusel', scheduled_at: '2026-11-19T12:00:00-05:00', target_seconds: 35 },
      ],
    };
  });
  activate(ctx);
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  const target = (title: string) => ctx.store.listItems({}).find((item) => item.title === title)?.target_seconds;
  assert.equal(target('Dentro'), 35);
  assert.equal(target('Fuera'), 45);
  assert.equal(target('Carrusel'), null);
});

test('por HTTP la persona corrige la preproducción, la duración y la aprueba', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  stopAtPreproduction(ctx);
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = (path: string, method: string, body?: unknown) =>
    app.request(path, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();

  const slides = proposal.slides.map(({ kicker, title, body }) => ({ kicker, title, body }));
  slides[1].body = 'Cuerpo corregido';
  const edited = await call(`/api/items/${pieza.id}`, 'PATCH', { message: 'Nuevo mensaje', slides, script: 'Nota' });
  assert.equal(edited.status, 200);
  const view = (await edited.json()) as ItemView;
  assert.equal(view.message, 'Nuevo mensaje');
  assert.equal(view.spec?.slides[1].body, 'Cuerpo corregido');
  assert.equal(view.spec?.script, 'Nota');
  assert.equal(view.allowed.approve, true);

  const wrong = await call(`/api/items/${pieza.id}`, 'PATCH', { slides: slides.slice(1) });
  assert.equal(wrong.status, 400);
  assert.equal((await call(`/api/items/${pieza.id}`, 'PATCH', { target_seconds: 30 })).status, 400);

  const approved = await call(`/api/items/${pieza.id}/approve`, 'POST');
  assert.equal(approved.status, 200);
  assert.equal(((await approved.json()) as ItemView).status, 'produciendo');
  assert.equal((await call(`/api/items/${pieza.id}/approve`, 'POST')).status, 409);
});

test('al producir se comprueba el plan aprobado contra el factor vigente del perfil', async () => {
  const { ctx, compositions } = setup(async () => ({
    ...edit, graphics: [{ kind: 'sticker', icon: 'bulb', size: 160, x: 220, y: 500, from: 0, to: 2 }],
  }));
  const reel = lifecycle.create(ctx, { title: 'Idea', format: 'reel', service: 'One' });
  const media = mediaFolder(ctx.config);
  await lifecycle.replaceFootage(ctx, reel.id, () => media.saveFootage(reel.id, '.mov', new Blob(['video']).stream() as ReadableStream));
  await ctx.queue.work();
  const files = ctx.workspace.profile('squai');
  const video = files.read('bases', 'sistema-de-video.md')!;
  files.write('bases', 'sistema-de-video.md', video.replace('graficos.sticker.factor: 1,5', 'graficos.sticker.factor: 2'), 'archivos');
  await approveWithMusic(ctx, reel.id);
  await ctx.queue.work();
  assert.equal(compositions.length, 0);
  assert.equal(ctx.store.getItem(reel.id)?.status, 'error');
  assert.match(ctx.store.latestJob(reel.id)?.error ?? '', /320 px/);
});

test('la ubicación no puede reducir la zona reservada al sticker por debajo de su ancho real', async () => {
  const prompts: string[] = [];
  const { ctx, compositions } = setup(async (input) => {
    const schema = (input.schema as { properties: object }).properties;
    if ('learning' in schema) return { seen: true, boxes: [], problems: '', learning: '' };
    if ('boxes' in schema) {
      prompts.push(input.prompt);
      return { seen: true, boxes: [{ element: 'grafico-1', x: 100, y: 400, w: prompts.length === 1 ? 170 : 240, h: 240 }], problems: '' };
    }
    return { ...edit, graphics: [{ kind: 'sticker', icon: 'bulb', size: 160, x: 450, y: 500, from: 0, to: 2 }] };
  });
  // Este test mira el render final: el boceto se aprueba solo.
  automations.edit(ctx, 'aprobar-boceto', { enabled: true });
  const reel = lifecycle.create(ctx, { title: 'Idea', format: 'reel', service: 'One' });
  const media = mediaFolder(ctx.config);
  await lifecycle.replaceFootage(ctx, reel.id, () => media.saveFootage(reel.id, '.mov', new Blob(['video']).stream() as ReadableStream));
  await ctx.queue.work();
  await approveWithMusic(ctx, reel.id);
  await ctx.queue.work();
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /240×240/);
  assert.deepEqual(compositions[0].data.plan?.elements[0].box, { x: 100, y: 400, w: 240, h: 240 });
  assert.ok(compositions[0].data.plan?.assets['sticker/secundario/bulb']);
});
