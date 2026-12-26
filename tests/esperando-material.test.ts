import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import type { Context } from '../src/server/context.ts';
import { createStore, MOTION_MIGRATION } from '../src/server/db.ts';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { MANIFEST as MANIFEST_NAME, parseManifest } from '../src/server/workspace.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { copies, reelProposal, setup } from './support.ts';

const MANIFEST = `contexto/${MANIFEST_NAME}`;

const events = (ctx: Context, id: string) => ctx.store.listEvents(id).map((event) => `${event.kind}: ${event.detail}`);

test('el motion se produce completo sin material: aprobada la propuesta, se compone sin esperar grabación', async () => {
  const prompts: Record<string, string> = {};
  const { ctx, folderRenders } = setup(async (input: ExecutorInput) => {
    prompts[input.agent] ??= input.prompt;
    return structuredClone(reelProposal);
  });
  for (const name of ['componentes.html', 'video-hyperframes.html']) ctx.workspace.profile('squai').remove('templates', name);
  const motion = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  assert.equal(ctx.store.getItem(motion.id)?.status, 'preproduccion');
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(motion.id)?.status, 'preproduccion', 'el motion espera la aprobación');
  assert.equal((lifecycle.approve(ctx, motion.id)).status, 'produciendo');
  await ctx.queue.work();

  const producido = ctx.store.getItem(motion.id) as Item;
  assert.equal(producido.status, 'revision');
  assert.equal(producido.iteration, 1);
  assert.equal(producido.spec?.template, '');
  assert.equal(producido.spec?.script, reelProposal.script);
  assert.deepEqual(producido.assets, [`${motion.id}/v1.mp4`]);
  assert.equal(folderRenders.length, 1);
  assert.ok(!events(ctx, motion.id).some((event) => event.includes('esperando-material')));
  // Reproducir la versión copia su MP4: no compone ni renderiza otra vez.
  lifecycle.reproduceVersion(ctx, motion.id, 1);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(motion.id)?.iteration, 2);
  assert.equal(folderRenders.length, 1);
});

test('la actualización 121 da al motion el contexto del reel animado en el manifiesto sin quitarle nada al reel, y se revierte', () => {
  const { ctx } = setup(async () => null);
  const path = join(ctx.workspace.root, MANIFEST);
  // Un manifiesto de antes del motion: con las skills de la 117 en el reel y sin líneas de motion.
  writeFileSync(path, readFileSync(path, 'utf8').replace(/^- motion: .*\r?\n/gm, ''));
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 117));
  const before = readFileSync(path, 'utf8');
  const context = (manifest: string) => parseManifest(manifest);
  assert.equal(context(before).animador.motion, undefined);

  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 121));
  const after = context(readFileSync(path, 'utf8'));
  for (const agent of ['productor', 'revisor', 'animador']) {
    assert.deepEqual(after[agent].motion, context(before)[agent].reel, agent);
    assert.deepEqual(after[agent].reel, context(before)[agent].reel, agent);
  }
  assert.ok(after.animador.motion.includes('pase-visual'));

  revertWorkspaceUpdate(ctx, 121);
  assert.equal(readFileSync(path, 'utf8'), before);
});


function upload(ctx: Context, id: string, name = '.mov') {
  const media = mediaFolder(ctx.config);
  return lifecycle.replaceFootage(ctx, id, () => media.saveFootage(id, name, new Blob(['video']).stream() as ReadableStream));
}

function rejects(fn: () => unknown, code: number, message: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof lifecycle.LifecycleError);
    assert.equal(error.code, code);
    assert.match(error.message, message);
    return true;
  });
}

test('el reel se preproduce, espera el video con su guion aprobado y al subirlo se produce solo', async () => {
  const asked: string[] = [];
  let editPrompt = '';
  let scriptPrompt = '';
  const { ctx, folderRenders } = setup(async (input) => {
    const properties = (input.schema as { properties?: object }).properties ?? {};
    if (input.writable) {
      asked.push('composicion');
      editPrompt = input.prompt;
    } else if ('propuesta' in properties) {
      asked.push('propuesta');
      scriptPrompt = input.prompt;
    }
    return {};
  });
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 120));
  for (const name of ['componentes.html', 'video-hyperframes.html']) ctx.workspace.profile('squai').remove('templates', name);
  const reel = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'reel', service: 'One' });
  // Sin video, crear el reel no encola nada: la automatización de producir no se dispara.
  assert.equal(ctx.store.getItem(reel.id)?.status, 'idea');
  assert.equal(ctx.store.listJobs().length, 0);

  lifecycle.requestRun(ctx, 'produce', reel.id);
  assert.equal(ctx.store.getItem(reel.id)?.status, 'preproduccion');
  await ctx.queue.work();
  const preproducido = ctx.store.getItem(reel.id) as Item;
  assert.equal(preproducido.status, 'preproduccion');
  assert.equal(preproducido.spec?.script, reelProposal.script, 'el guion para grabar');
  assert.equal(folderRenders.length, 0);
  assert.match(scriptPrompt, /de 15 a 90 s/);
  lifecycle.editPublication(ctx, reel.id, 'squai', 'instagram', { copy: 'Copy aprobado' });

  const aprobado = lifecycle.approve(ctx, reel.id);
  assert.equal(aprobado.status, 'esperando-material');
  assert.ok(aprobado.approved_at);
  assert.equal(await ctx.queue.work(), false, 'esperar el material no encola nada');
  assert.ok(events(ctx, reel.id).includes('estado: preproduccion → esperando-material'));
  assert.deepEqual(lifecycle.allowed(aprobado).runs, []);
  rejects(() => lifecycle.requestRun(ctx, 'produce', reel.id), 400, /no está en un estado/);

  await upload(ctx, reel.id);
  assert.equal(ctx.store.getItem(reel.id)?.status, 'produciendo');
  await ctx.queue.work();
  const producido = ctx.store.getItem(reel.id) as Item;
  assert.equal(producido.status, 'revision');
  assert.equal(producido.iteration, 1);
  assert.equal(folderRenders.length, 1);
  assert.deepEqual(asked, ['propuesta', 'composicion']);
  assert.ok(editPrompt.includes(reelProposal.script));
  // Quien compone recibe el copy como lo aprobó la persona, y la palabra de CTA queda igual.
  assert.ok(editPrompt.includes('Copy aprobado'));
  assert.equal(producido.cta_word, aprobado.cta_word);
});

test('un video fuera del rango de duración del perfil avisa pero no se corta: se edita entero', async () => {
  const { ctx, folderRenders } = setup(async () => ({}));
  // El rango del reel grabado llega con la actualización 120: 15 a 90 s.
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 120));
  const lasts = (seconds: number) => async (source: string, target: string) => {
    copyFileSync(source, target);
    return seconds;
  };
  ctx.media.normalize = lasts(200.5);
  const reel = lifecycle.create(ctx, { title: 'x', format: 'reel', service: 'One' });
  lifecycle.requestRun(ctx, 'produce', reel.id);
  await ctx.queue.work();
  lifecycle.approve(ctx, reel.id);
  await upload(ctx, reel.id);
  await ctx.queue.work();

  const producido = ctx.store.getItem(reel.id) as Item;
  assert.equal(producido.status, 'revision');
  assert.ok(events(ctx, reel.id).includes('aviso: El video dura 200,5 s, fuera del rango de 15 a 90 s del reel: se usa entero.'));


  // Dentro del rango no hay aviso.
  ctx.media.normalize = lasts(30);
  const otro = lifecycle.create(ctx, { title: 'y', format: 'reel', service: 'One' });
  await upload(ctx, otro.id);
  await ctx.queue.work();
  assert.ok(!events(ctx, otro.id).some((event) => event.startsWith('aviso')));
});

test('una foto de fondo que quedó de otro formato no es el video del reel: aprobado, el reel espera su material', async () => {
  const { ctx } = setup(async () => structuredClone(reelProposal));
  const pieza = ctx.store.createItem({ title: 'Post', format: 'post' });
  ctx.store.updateItem(pieza.id, { footage: `${pieza.id}/material-foto.png` });
  lifecycle.edit(ctx, pieza.id, { format: 'reel' });
  lifecycle.requestRun(ctx, 'produce', pieza.id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'preproduccion');
  assert.equal((lifecycle.approve(ctx, pieza.id)).status, 'esperando-material');

  // Esperando el material, la pieza puede volver a preproducción para corregir el guion y aprobarlo otra vez.
  const vuelta = lifecycle.edit(ctx, pieza.id, { status: 'preproduccion' });
  assert.equal(vuelta.status, 'preproduccion');
  assert.equal(vuelta.approved_at, null);
  assert.equal(await ctx.queue.work(), false);
});

test('la migración solo agrega: los reels animados de antes quedan como motion, una sola vez', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-')), 'content.db');
  const before = createStore(path);
  const animado = before.createItem({ title: 'Animado', format: 'reel' });
  const grabado = before.createItem({ title: 'Grabado', format: 'reel' });
  before.updateItem(grabado.id, { footage: `${grabado.id}/material.mp4` });
  const conFoto = before.createItem({ title: 'Con foto', format: 'reel' });
  before.updateItem(conFoto.id, { footage: `${conFoto.id}/material-foto.png` });
  const aprendido = before.addLearning({ profile_id: 'squai', text: 'Nada se encima.', scope: { kind: 'formato', value: 'reel' }, status: 'aprobado', item_id: animado.id });
  const delGrabado = before.addLearning({ profile_id: 'squai', text: 'Subtítulos grandes.', scope: { kind: 'formato', value: 'reel' }, status: 'aprobado', item_id: grabado.id });
  // Una base de antes de #100 no tiene la marca de la migración.
  before.deleteSetting(MOTION_MIGRATION);
  before.close();

  const store = createStore(path);
  assert.equal(store.getItem(animado.id)?.format, 'motion');
  assert.equal(store.getItem(conFoto.id)?.format, 'motion');
  assert.equal(store.getItem(grabado.id)?.format, 'reel');
  const scope = (id: number) => store.listLearnings().find((learning) => learning.id === id)?.scope;
  assert.deepEqual(scope(aprendido.id), { kind: 'formato', value: 'motion' });
  assert.deepEqual(scope(delGrabado.id), { kind: 'formato', value: 'reel' });

  // Un reel nuevo sin video espera su material: no vuelve a migrarse al arrancar otra vez.
  const nuevo = store.createItem({ title: 'Para grabar', format: 'reel' });
  store.close();
  assert.equal(createStore(path).getItem(nuevo.id)?.format, 'reel');
});

test('el planner distingue el motion del reel: propone ambos con su duración y solo el motion se produce solo', async () => {
  let prompt = '';
  const idea = (title: string, format: string, target_seconds: number) => ({
    title,
    message: 'm',
    pillar: 'Anti-humo',
    format,
    service: 'One',
    funnel: 'TOFU',
    cta: 'Lista de espera',
    scheduled_at: '2026-11-17T12:00:00-05:00',
    target_seconds,
  });
  const { ctx, clock } = setup(async (input) => {
    if (input.agent !== 'planner') return structuredClone(reelProposal);
    prompt = input.prompt;
    return { items: [idea('Animado', 'motion', 60), idea('Grabado', 'reel', 10)], research: '- Nada nuevo.' };
  });
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 120));
  clock.set('2026-11-15T23:30:00Z');
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();

  assert.match(prompt, /reel \(lo graba la persona a cámara con el guion aprobado\)/);
  assert.match(prompt, /motion \(video animado que producen los agentes, sin grabación\)/);
  assert.match(prompt, /reel, entre 15 y 90; motion, entre 30 y 45/);
  const items = ctx.store.listItems();
  const motion = items.find((item) => item.format === 'motion') as Item;
  const reel = items.find((item) => item.format === 'reel') as Item;
  assert.equal(motion.target_seconds, 45);
  assert.equal(reel.target_seconds, 15);
  const produce = ctx.store.listJobs().filter((job) => job.action === 'produce');
  assert.deepEqual(produce.map((job) => job.item_id), [motion.id]);
  assert.equal(reel.status, 'idea');
});
