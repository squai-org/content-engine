import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { proposal, reach, setup } from './support.ts';

test('crear una pieza encola su producción y la deja produciendo', () => {
  const { ctx } = setup(async () => proposal);
  const pieza = lifecycle.create(ctx, { title: 'Mito del reemplazo', format: 'carrusel' });
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'produciendo');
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
  const moved = lifecycle.edit(ctx, pieza.id, { status: 'ajustes', notes: 'Quita revolución.' });
  assert.equal(moved.status, 'ajustes');
  const revisions = ctx.store.listJobs().filter((job) => job.action === 'revise');
  assert.equal(revisions.length, 1);
  assert.ok(!ctx.store.listEvents(pieza.id).some((event) => event.kind === 'aviso'));
  rejects(() => lifecycle.requestRun(ctx, 'revise', pieza.id), 400, /Ya hay una ejecución/);
});

test('mientras el agente trabaja el contenido queda bloqueado, la fecha no', () => {
  const { ctx } = setup(async () => proposal);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  rejects(() => lifecycle.edit(ctx, pieza.id, { copy: 'otro' }), 409, /produciendo/);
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
  assert.equal(retried.status, 'produciendo');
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
  const { ctx } = setup(async () => structuredClone(proposal));
  const ok = await reach(ctx, 'aprobada');
  lifecycle.published(ctx, lifecycle.publishStarted(ctx, ok), { id: '1', permalink: 'https://instagram.com/p/x' });
  const done = ctx.store.getItem(ok.id) as Item;
  assert.equal(done.status, 'publicada');
  assert.equal(done.permalink, 'https://instagram.com/p/x');
  rejects(() => lifecycle.edit(ctx, ok.id, { scheduled_at: new Date().toISOString() }), 409, /publicada/);

  const failing = await reach(ctx, 'aprobada');
  lifecycle.publishFailed(ctx, lifecycle.publishStarted(ctx, failing), 'Instagram: token vencido');
  const failed = ctx.store.getItem(failing.id) as Item;
  assert.equal(failed.status, 'error');
  assert.equal(failed.error, 'Instagram: token vencido');
  assert.equal(lifecycle.edit(ctx, failing.id, { status: 'aprobada' }).status, 'aprobada');
});

test('reemplazar el video grabado cancela la ejecución en cola y produce de nuevo', async () => {
  const { ctx } = setup(async () => proposal);
  const reel = lifecycle.create(ctx, { title: 'x', format: 'reel' });
  const [first] = ctx.store.listJobs();
  const updated = await lifecycle.replaceFootage(ctx, reel.id, async () => `${reel.id}/material-original.mov`);
  assert.equal(updated.footage, `${reel.id}/material-original.mov`);
  assert.equal(updated.status, 'produciendo');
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
  assert.deepEqual(lifecycle.allowed(ctx.store.getItem(nueva.id) as Item), {
    moves: [],
    runs: [],
    content: false,
    format: false,
    date: true,
    footage: true,
  });
  const revisada = await reach(setup(async () => structuredClone(proposal)).ctx, 'revision');
  assert.deepEqual(lifecycle.allowed(revisada), {
    moves: ['ajustes', 'aprobada'],
    runs: ['produce', 'revise'],
    content: true,
    format: false,
    date: true,
    footage: false,
  });
});

test('con una versión producida el formato ya no cambia', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const pieza = await reach(ctx, 'revision');
  rejects(() => lifecycle.edit(ctx, pieza.id, { format: 'post' }), 409, /formato/);
  assert.equal(lifecycle.edit(ctx, pieza.id, { format: 'carrusel', copy: 'nuevo' }).copy, 'nuevo');
});

test('pedir ajustes encola al revisor aunque la automatización esté apagada', async () => {
  const { ctx } = setup(async () => structuredClone(proposal));
  const pieza = await reach(ctx, 'revision');
  for (const hook of ctx.store.listHooks()) ctx.store.updateHook(hook.id, { enabled: false });
  const moved = lifecycle.edit(ctx, pieza.id, { status: 'ajustes', notes: 'Quita revolución.' });
  assert.equal(moved.status, 'ajustes');
  const revisions = ctx.store.listJobs().filter((job) => job.action === 'revise' && job.status === 'queued');
  assert.equal(revisions.length, 1);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'revision');
});
