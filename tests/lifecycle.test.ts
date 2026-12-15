import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import type { Executor } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { type Item, STATUSES } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as automations from '../src/server/automations.ts';
import { mediaFolder } from '../src/server/media.ts';
import { approveWithMusic, copies, login, proposal, reach, setup } from './support.ts';

test('crear una pieza encola su producción y la deja en preproducción mientras el productor escribe', () => {
  const { ctx } = setup(async () => proposal);
  const pieza = lifecycle.create(ctx, { title: 'Mito del reemplazo', format: 'carrusel' });
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'preproduccion');
  const [job] = ctx.store.listJobs();
  assert.equal(job.action, 'produce');
  assert.equal(job.item_id, pieza.id);
});

function rejects(fn: () => unknown, code: number, message: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof lifecycle.LifecycleError);
    assert.equal(error.code, code);
    assert.match(error.message, message);
    return true;
  });
}

test('una persona solo mueve la pieza por transiciones permitidas', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const pieza = await reach(ctx, 'revision');
  assert.equal(pieza.status, 'revision');
  rejects(() => lifecycle.edit(ctx, pieza.id, { status: 'publicada' }), 409, /No se puede pasar de revision a publicada/);
  rejects(() => lifecycle.edit(ctx, pieza.id, { status: 'ajustes' }), 400, /anotaciones/);
  rejects(() => lifecycle.edit(ctx, pieza.id, { status: 'aprobada' }), 400, /fecha/);
  const when = new Date(ctx.now().getTime() + 86400000).toISOString();
  const approved = lifecycle.edit(ctx, pieza.id, { status: 'aprobada', scheduled_at: when });
  assert.equal(approved.status, 'aprobada');
  assert.equal(approved.scheduled_at, when);
  assert.ok(ctx.store.listEvents(pieza.id).some((event) => event.kind === 'estado' && event.detail === 'revision → aprobada'));
});

test('pedir ajustes encola la ejecución del revisor una sola vez', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const pieza = await reach(ctx, 'revision');
  const moved = lifecycle.edit(ctx, pieza.id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Quita revolución.' }] });
  assert.equal(moved.status, 'ajustes');
  const revisions = ctx.store.listJobs().filter((job) => job.action === 'revise');
  assert.equal(revisions.length, 1);
  assert.ok(!ctx.store.listEvents(pieza.id).some((event) => event.kind === 'aviso'));
  rejects(() => lifecycle.requestRun(ctx, 'revise', pieza.id), 400, /Ya hay una ejecución/);
});

test('mientras el agente trabaja el contenido queda bloqueado, la fecha no', () => {
  const { ctx } = setup(async () => proposal);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  rejects(() => lifecycle.edit(ctx, pieza.id, { message: 'otro' }), 409, /preproduccion/);
  const when = new Date(ctx.now().getTime() + 86400000).toISOString();
  assert.equal(lifecycle.edit(ctx, pieza.id, { scheduled_at: when }).scheduled_at, when);
  assert.equal(lifecycle.edit(ctx, pieza.id, { title: 'x' }).title, 'x');
});

test('una pieza con error sin versión no puede volver a revisión', () => {
  const { ctx } = setup(async () => proposal);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const [job] = ctx.store.listJobs();
  ctx.store.failJob(job.id, 'límite de uso');
  lifecycle.runFailed(ctx, job, 'límite de uso');
  const failed = ctx.store.getItem(pieza.id) as Item;
  assert.equal(failed.status, 'error');
  assert.equal(failed.error, 'límite de uso');
  rejects(() => lifecycle.edit(ctx, pieza.id, { status: 'revision' }), 409, /versión/);
  rejects(
    () => lifecycle.edit(ctx, pieza.id, { status: 'aprobada', scheduled_at: ctx.now().toISOString() }),
    409,
    /versión/,
  );
  const retried = lifecycle.edit(ctx, pieza.id, { status: 'idea' });
  assert.equal(retried.status, 'preproduccion');
  assert.equal(retried.error, null);
});

test('cancelar una ejecución vuelve atrás sin encolar otra', async () => {
  const { ctx } = setup(async () => proposal);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const [job] = ctx.store.listJobs();
  await ctx.queue.cancel(job.id);
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'idea');
  assert.equal(ctx.store.listJobs().filter((entry) => entry.status === 'queued').length, 0);
  assert.ok(ctx.store.listEvents(pieza.id).some((event) => event.kind === 'cancelada'));
});

test('publicar deja la pieza publicada o en error, y bloquea la fecha', async () => {
  const { ctx, clock, instagram } = setup(async () => structuredClone(proposal));
  instagram.connected = true;
  const ok = await reach(ctx, 'aprobada');
  await lifecycle.publishDue(ctx);
  assert.equal(ctx.store.getItem(ok.id)?.status, 'aprobada');
  clock.advance(86400000 + 60000);
  await lifecycle.publishDue(ctx);
  const done = ctx.store.getItem(ok.id) as Item;
  assert.equal(done.status, 'publicada');
  assert.equal(ctx.store.listPublications(ok.id)[0].permalink, 'https://instagram.com/p/x');
  assert.equal(instagram.published.length, 1);
  rejects(() => lifecycle.edit(ctx, ok.id, { scheduled_at: new Date().toISOString() }), 409, /publicada/);

  const failing = await reach(ctx, 'aprobada');
  clock.advance(86400000 + 60000);
  instagram.failure = 'Instagram: token vencido';
  await lifecycle.publishDue(ctx);
  const failed = ctx.store.getItem(failing.id) as Item;
  assert.equal(failed.status, 'error');
  assert.equal(failed.error, 'Instagram: token vencido');
  assert.equal(lifecycle.edit(ctx, failing.id, { status: 'aprobada' }).status, 'aprobada');
});

test('una pieza vencida hace más de un día pasa a error sin publicarse', async () => {
  const { ctx, published, instagram } = setup(async () => structuredClone(proposal));
  instagram.connected = true;
  const item = await reach(ctx, 'aprobada', undefined, new Date(ctx.now().getTime() - 3 * 86400000).toISOString());
  await lifecycle.publishDue(ctx);
  assert.equal(published.length, 0);
  const failed = ctx.store.getItem(item.id) as Item;
  assert.equal(failed.status, 'error');
  assert.match(failed.error ?? '', /venció/);
});

test('al arrancar, una pieza cortada a mitad de publicar pasa a error para revisarla en Instagram', async () => {
  const { ctx, instagram } = setup(async () => structuredClone(proposal));
  instagram.connected = true;
  // El servidor se detiene mientras Instagram publica: la promesa nunca vuelve.
  instagram.publish = () => new Promise(() => {});
  const pieza = await reach(ctx, 'aprobada', undefined, new Date(ctx.now().getTime() - 60000).toISOString());
  void lifecycle.publishDue(ctx);
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'publicando');
  const idea = ctx.store.createItem({ title: 'y', format: 'post' });
  ctx.store.enqueue('produce', 'productor', idea.id);

  lifecycle.recover(ctx);
  const recovered = ctx.store.getItem(pieza.id) as Item;
  assert.equal(recovered.status, 'error');
  assert.match(recovered.error ?? '', /Revisa en Instagram/);
  assert.ok(
    ctx.store.listEvents(pieza.id).some((event) => event.kind === 'error' && /Revisa en Instagram/.test(event.detail)),
  );
  assert.equal(lifecycle.edit(ctx, pieza.id, { status: 'aprobada' }).status, 'aprobada');
  assert.equal(ctx.store.getItem(idea.id)?.status, 'preproduccion');
});

test('borrar una pieza cancela su ejecución en curso y borra sus medios', async () => {
  let started!: () => void;
  const running = new Promise<void>((resolve) => {
    started = resolve;
  });
  const { ctx } = setup(({ signal }) => {
    started();
    return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
  });
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const media = mediaFolder(ctx.config);
  const asset = media.upload(pieza.id, '.jpg', Buffer.from('x'));
  const work = ctx.queue.work();
  await running;
  const [job] = ctx.store.listJobs();
  assert.equal(ctx.store.getJob(job.id)?.status, 'running');

  await lifecycle.remove(ctx, pieza.id);
  await work;
  assert.equal(ctx.store.getJob(job.id)?.status, 'cancelled');
  assert.equal(ctx.store.getItem(pieza.id), null);
  assert.equal(media.has(asset), false);
  assert.equal(existsSync(join(media.root, pieza.id)), false);
});

/** Escribe en disco los medios de la pieza, que el renderer falso no escribe. */
function writeAssets(ctx: ReturnType<typeof setup>['ctx'], item: Item): void {
  const media = mediaFolder(ctx.config);
  mkdirSync(join(media.root, item.id), { recursive: true });
  for (const asset of item.assets) writeFileSync(media.path(asset), 'medio');
}

test('cada versión sube la iteración una vez y borra la anterior después de guardar', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const pieza = await reach(ctx, 'revision');
  assert.equal(pieza.iteration, 1);
  writeAssets(ctx, pieza);
  lifecycle.edit(ctx, pieza.id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Más corto.' }] });
  await ctx.queue.work();
  const revised = ctx.store.getItem(pieza.id) as Item;
  assert.equal(revised.status, 'revision');
  assert.equal(revised.iteration, 2);
  assert.deepEqual(
    revised.assets,
    proposal.slides.map((_, index) => `${pieza.id}/v2-${index + 1}.jpg`),
  );
  const media = mediaFolder(ctx.config);
  assert.ok(pieza.assets.every((asset) => !media.has(asset)));
});

test('si guardar la versión falla, la pieza conserva sus medios anteriores', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const pieza = await reach(ctx, 'revision');
  assert.equal(pieza.assets.length, proposal.slides.length);
  writeAssets(ctx, pieza);
  // Lo que dejaría el render de la versión 2 (el renderer falso no escribe archivos).
  const media = mediaFolder(ctx.config);
  const rendered = `${pieza.id}/v2-1.jpg`;
  writeFileSync(media.path(rendered), 'medio');
  const save = ctx.store.updateItem;
  ctx.store.updateItem = (id, patch) => {
    if ('iteration' in patch) throw new Error('disco lleno');
    return save(id, patch);
  };
  lifecycle.edit(ctx, pieza.id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Más corto.' }] });
  await ctx.queue.work();
  const after = ctx.store.getItem(pieza.id) as Item;
  assert.equal(after.iteration, 1);
  assert.deepEqual(after.assets, pieza.assets);
  assert.ok(pieza.assets.every((asset) => media.has(asset)));
  assert.equal(media.has(rendered), false);
});

test('cancelar la edición de un reel a mitad del render no guarda nada', async () => {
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
  const { ctx } = setup(async () => structuredClone(edit));
  // Este test mira el render final: el boceto se aprueba solo.
  automations.edit(ctx, 'aprobar-boceto', { enabled: true });
  const reel = lifecycle.create(ctx, { title: 'x', format: 'reel', service: 'One' });
  const media = mediaFolder(ctx.config);
  await lifecycle.replaceFootage(ctx, reel.id, () =>
    media.saveFootage(reel.id, '.mov', new Blob(['video']).stream() as ReadableStream),
  );
  // Con video grabado la preproducción es obligatoria: se elige la música y se aprueba antes de editar.
  await ctx.queue.work();
  await approveWithMusic(ctx, reel.id);
  await ctx.queue.work();
  const produced = ctx.store.getItem(reel.id) as Item;
  const [copyProduced] = ctx.store.listPublications(reel.id);
  assert.equal(produced.status, 'revision');
  assert.equal(produced.iteration, 1);
  writeAssets(ctx, produced);

  // La persona cancela mientras se compone el video.
  let cancelling: Promise<unknown> | undefined;
  ctx.compose = async () => {
    cancelling = ctx.queue.cancel(ctx.store.latestJob(reel.id)?.id as string);
    return { frames: [] };
  };
  lifecycle.edit(ctx, reel.id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Más corto.' }] });
  await ctx.queue.work();
  await cancelling;
  const after = ctx.store.getItem(reel.id) as Item;
  assert.equal(after.status, 'revision');
  assert.equal(after.iteration, 1);
  assert.equal(ctx.store.listPublications(reel.id)[0].copy, copyProduced.copy);
  assert.deepEqual(after.assets, produced.assets);
  assert.deepEqual(after.spec, produced.spec);
  assert.ok(produced.assets.every((asset) => media.has(asset)));
});

test('reemplazar el video grabado cancela la ejecución en cola y produce de nuevo', async () => {
  const { ctx } = setup(async () => proposal);
  const reel = lifecycle.create(ctx, { title: 'x', format: 'reel' });
  lifecycle.requestRun(ctx, 'produce', reel.id);
  const [first] = ctx.store.listJobs();
  const updated = await lifecycle.replaceFootage(ctx, reel.id, async () => `${reel.id}/material-original.mov`);
  assert.equal(updated.footage, `${reel.id}/material-original.mov`);
  assert.equal(updated.status, 'preproduccion');
  assert.equal(ctx.store.getJob(first.id)?.status, 'cancelled');
  const queued = ctx.store.listJobs().filter((job) => job.status === 'queued');
  assert.equal(queued.length, 1);
  assert.notEqual(queued[0].id, first.id);

  const post = lifecycle.create(ctx, { title: 'p', format: 'post' });
  await assert.rejects(lifecycle.replaceFootage(ctx, post.id, async () => 'x'), /Solo un reel/);
});

test('la pieza dice qué permite su estado', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const nueva = lifecycle.create(ctx, { title: 'x', format: 'reel' });
  lifecycle.requestRun(ctx, 'produce', nueva.id);
  // Mientras el productor la preproduce, su contenido espera y no hay nada que aprobar.
  assert.deepEqual(lifecycle.view(ctx, ctx.store.getItem(nueva.id) as Item).allowed, {
    moves: [],
    runs: ['produce'],
    content: false,
    conversions: false,
    format: false,
    date: true,
    footage: true,
    regenerate: false,
    approve: false,
    as_is: false,
    music: false,
    skills: false,
  });
  const revisada = await reach(setup(async () => structuredClone(proposal)).ctx, 'revision');
  assert.deepEqual(lifecycle.allowed(revisada), {
    moves: ['ajustes', 'aprobada'],
    runs: ['produce', 'revise'],
    content: true,
    conversions: false,
    format: false,
    date: true,
    footage: false,
    regenerate: true,
    approve: false,
    as_is: false,
    music: false,
    skills: false,
  });
});

test('con una versión producida el formato ya no cambia', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const pieza = await reach(ctx, 'revision');
  rejects(() => lifecycle.edit(ctx, pieza.id, { format: 'post' }), 409, /formato/);
  assert.equal(lifecycle.edit(ctx, pieza.id, { format: 'carrusel', message: 'nuevo' }).message, 'nuevo');
});

test('pedir ajustes encola al revisor aunque la automatización esté apagada', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const pieza = await reach(ctx, 'revision');
  for (const hook of ctx.store.listHooks()) ctx.store.updateHook(hook.id, { enabled: false });
  const moved = lifecycle.edit(ctx, pieza.id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Quita revolución.' }] });
  assert.equal(moved.status, 'ajustes');
  const revisions = ctx.store.listJobs().filter((job) => job.action === 'revise' && job.status === 'queued');
  assert.equal(revisions.length, 1);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'revision');
});

/** Executor que no suelta hasta que lo aborten. `started` resuelve cuando ya está corriendo. */
function blocking(): { executor: Executor; started: Promise<void> } {
  let start: () => void = () => {};
  const started = new Promise<void>((done) => {
    start = done;
  });
  const executor: Executor = ({ signal }) =>
    new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('Ejecución cancelada.')));
      start();
    });
  return { executor, started };
}

test('cancelar una ejecución en curso espera a que termine y la pieza vuelve atrás', async () => {
  const { executor, started } = blocking();
  const { ctx } = setup(executor);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const [job] = ctx.store.listJobs();
  const work = ctx.queue.work();
  await started;
  const cancelled = await ctx.queue.cancel(job.id);
  assert.equal(cancelled?.status, 'cancelled');
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'idea');
  assert.equal(await work, true);
});

test('reemplazar el video durante una ejecución en curso la cancela y produce de nuevo', async () => {
  const { executor, started } = blocking();
  const { ctx } = setup(executor);
  const reel = lifecycle.create(ctx, { title: 'x', format: 'reel' });
  lifecycle.requestRun(ctx, 'produce', reel.id);
  const [first] = ctx.store.listJobs();
  const work = ctx.queue.work();
  await started;
  const updated = await lifecycle.replaceFootage(ctx, reel.id, async () => `${reel.id}/material-original.mov`);
  assert.equal(ctx.store.getJob(first.id)?.status, 'cancelled');
  assert.equal(updated.status, 'preproduccion');
  const queued = ctx.store.listJobs().filter((job) => job.status === 'queued');
  assert.equal(queued.length, 1);
  await work;
});

test('una ejecución cancelada no guarda contenido', async () => {
  let cancel: () => void = () => {};
  const { ctx, rendered } = setup(async () => structuredClone(proposal));
  ctx.renderer = async (jobs) => {
    rendered.push(...jobs);
    cancel();
  };
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const [job] = ctx.store.listJobs();
  cancel = () => void ctx.queue.cancel(job.id);
  await ctx.queue.work();
  const after = ctx.store.getItem(pieza.id) as Item;
  assert.equal(rendered.length, proposal.slides.length);
  // La versión no se guarda: la pieza vuelve a su preproducción, que conserva y pide aprobar otra vez.
  assert.equal(after.status, 'preproduccion');
  assert.equal(after.approved_at, null);
  assert.equal(ctx.store.listPublications(pieza.id)[0].copy, proposal.copies[0].copy);
  assert.deepEqual(after.assets, []);
  assert.equal(after.iteration, 0);
});

test('un intento fallido del agente se reintenta y la pieza llega a revisión', async () => {
  let calls = 0;
  const { ctx, clock } = setup(async () => {
    calls += 1;
    if (calls === 1) throw new Error('límite de uso');
    return structuredClone(proposal);
  });
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'preproduccion');
  clock.advance(10 * 60000);
  assert.equal(await ctx.queue.work(), true);
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'revision');
});

test('ningún camino de la API publica una pieza que no está aprobada', async () => {
  const { ctx, clock, instagram } = setup(async () => ({ ...structuredClone(proposal), learning: 'Abre con una tesis.', learning_scope: 'global' }));
  instagram.connected = true;
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const patch = (id: string, body: object) =>
    app.request(`/api/items/${id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });
  const dueAt = new Date(ctx.now().getTime() - 60000).toISOString();

  // Una pieza con fecha vencida en cada estado menos aprobada, sin versión producida.
  const pending = STATUSES.filter((status) => status !== 'aprobada').map((status) => {
    const item = lifecycle.create(ctx, { title: status, format: 'carrusel' });
    ctx.store.updateItem(item.id, { scheduled_at: dueAt });
    ctx.store.setStatus(item.id, status, null);
    return item.id;
  });
  // Y una que sí pasó por revisión, a la espera de que la persona decida.
  pending.push((await reach(ctx, 'revision')).id);

  const post = (path: string, body: object = {}) =>
    app.request(`/api/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  for (const id of pending) {
    for (const status of STATUSES.filter((to) => to !== 'aprobada')) await patch(id, { status });
    await post(`items/${id}/run`, { action: 'produce' });
    await post(`items/${id}/run`, { action: 'revise' });
    for (const target of ['copy', 1]) await post(`items/${id}/regenerate`, { target });
  }
  while (await ctx.queue.work());

  // Volver a correr cada ejecución, terminada o fallida, tampoco publica.
  for (const id of pending) {
    const { jobs } = (await (await app.request(`/api/items/${id}`, { headers })).json()) as { jobs: { id: string }[] };
    for (const job of jobs) await post(`jobs/${job.id}/rerun`);
  }
  while (await ctx.queue.work());

  // Ni decidir sobre los aprendizajes que propuso el revisor.
  const ajustes = (await reach(ctx, 'revision')).id;
  await patch(ajustes, { annotations: [{ target: 'copy', text: 'Más directo.' }] });
  await patch(ajustes, { status: 'ajustes' });
  while (await ctx.queue.work());
  pending.push(ajustes);
  for (const learning of ctx.store.listLearnings()) {
    await app.request(`/api/aprendizajes/${learning.id}`, { method: 'PATCH', headers, body: JSON.stringify({ text: 'Regla editada.' }) });
    await post(`aprendizajes/${learning.id}/aprobar`, { scope: 'global' });
    await post(`aprendizajes/${learning.id}/promover`, { kind: 'bases', name: 'voz-y-tono.md' });
    await post(`aprendizajes/${learning.id}/archivar`);
    await post(`aprendizajes/${learning.id}/descartar`);
  }
  assert.ok(ctx.store.listLearnings().length > 0, 'el revisor propuso un aprendizaje');

  await lifecycle.publishDue(ctx);
  assert.equal(instagram.published.length, 0);

  // La aprobación de una persona es lo único que la habilita.
  const reviewed = (await reach(ctx, 'revision')).id;
  assert.equal((await patch(reviewed, { scheduled_at: dueAt })).status, 200);
  assert.equal((await patch(reviewed, { status: 'aprobada' })).status, 200);
  await lifecycle.publishDue(ctx);
  assert.equal(instagram.published.length, 1);
  assert.equal(ctx.store.getItem(reviewed)?.status, 'publicada');
});
