// El MP4 de un motion, un reel o una story de video se corrige por instante y vuelve a una versión anterior desde el hilo
// (#225). El productor y el render son de prueba; la cola, la carpeta, las versiones y el hilo son los de verdad.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ConversationView, Item, ItemView, Output } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { type Call, type Proposal, scene as chat } from './chat-support.ts';
import { linkedinAccount, setup } from './support.ts';

const TITLE = 'Qué es un agente';

/** Un motion con su primera versión hecha. Cada render deja un MP4 distinto. */
async function scene() {
  const env = await chat();
  const { ctx, call, cards, say } = env;
  ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
  let renders = 0;
  const render = ctx.renderFolder;
  ctx.renderFolder = async (job) => {
    await render(job);
    renders += 1;
    writeFileSync(job.output, `mp4 ${renders}`);
  };
  const drain = async () => { while (await ctx.queue.work()); };
  const { id } = lifecycle.create(ctx, { title: TITLE, format: 'motion', profile_id: 'squai' });
  await drain();
  lifecycle.approve(ctx, id);
  await drain();
  const item = () => ctx.store.getItem(id) as Item;
  assert.deepEqual([item().status, item().iteration], ['revision', 1], item().error ?? '');
  const view = async () => (await call('GET', `/items/${id}`)).body as ItemView;
  const propose = async (next: Call, refs: object[] = []) => {
    const path = await say('Cambia esto', next, [], undefined, refs);
    return { path, card: (await cards(path)).at(-1) as Proposal | undefined, answer: env.results.at(-1) ?? '' };
  };
  const confirm = async (next: Call, refs?: object[]) => {
    const { path, card, answer } = await propose(next, refs);
    assert.ok(card, answer);
    const done = await env.decide(card.id, 'confirm');
    assert.equal(done.status, 200, JSON.stringify(done.body));
    await drain();
    return { path, card };
  };
  const adjust = (instantes: object[], extra: object = {}): Call => ['proponer_ajuste', { pieza: id, indicacion: '', laminas: [], instantes, version: item().iteration, guion: 'igual', ...extra }];
  const watch = async (version: number) => {
    const response = await env.request(`/items/${id}/composicion/video?version=${version}`);
    return { status: response.status, text: await response.text() };
  };
  return { ...env, id, item, view, drain, propose, confirm, adjust, watch, renders: () => renders };
}

test('se cita un instante del MP4 que se mira: el hilo guarda la versión y el coordinador recibe el instante y el archivo', async () => {
  const { id, item, propose, adjust, inputs, call } = await scene();
  const [video] = item().assets;
  const { path } = await propose(adjust([{ segundo: 3.5, cambio: 'Texto más grande' }]), [{ kind: 'pieza', id, version: 1, second: 3.5 }]);
  const asked = inputs.findLast(({ agent }) => agent === 'coordinador')?.prompt ?? '';
  assert.ok(asked.includes(`"instante_citado":{"segundo":3.5,"marca":"0:03.5","video":"${video}"}`), asked.slice(-1500));
  const [ref] = ((await call('GET', path)).body as ConversationView).messages[0].refs;
  assert.deepEqual([ref.version, ref.second], [1, 3.5]);
  for (const second of [-1, 'uno', null]) {
    const { status } = await call('POST', '/profiles/squai/conversations', { text: 'x', key: crypto.randomUUID(), refs: [{ kind: 'pieza', id, version: 1, second }] });
    assert.equal(status, 400, String(second));
  }
});

test('un ajuste por instantes dice qué cambia, lo hace el mismo productor y conserva el copy y la versión anterior', async () => {
  const { id, item, confirm, adjust, inputs, ctx, watch } = await scene();
  const before = { copy: ctx.store.listPublications(id)[0].copy, assets: item().assets };
  const composer = inputs.find(({ writable }) => writable)?.agent;
  const since = inputs.length;
  const { card } = await confirm(adjust([{ segundo: 3.5, cambio: 'Texto más grande' }, { segundo: 8, cambio: 'Sin el golpe' }]));
  assert.equal(card.summary.title, `Ajustar el video «${TITLE}»`);
  assert.match(card.summary.detail, /En 0:03\.5: Texto más grande\nEn 0:08\.0: Sin el golpe\nEl guion queda igual\. .*versión 1/s);

  const correction = inputs.slice(since).find(({ writable }) => writable);
  assert.equal(correction?.agent, composer, 'corrige quien lo compuso');
  assert.match(correction?.prompt ?? '', /pidió conservar el guion/);
  assert.match(correction?.prompt ?? '', /- General en 0:03\.5: Texto más grande\n- General en 0:08\.0: Sin el golpe/);
  assert.deepEqual([item().status, item().iteration], ['revision', 2]);
  assert.notDeepEqual(item().assets, before.assets);
  assert.equal(ctx.store.listPublications(id)[0].copy, before.copy);
  assert.deepEqual([await watch(1), await watch(2)], [{ status: 200, text: 'mp4 1' }, { status: 200, text: 'mp4 2' }]);
});

test('un instante de un MP4 que ya no es el de la pieza no se corrige: ni al proponerlo ni si cambia antes de confirmar', async () => {
  const { id, item, propose, confirm, adjust, decide, drain, call, renders } = await scene();
  const pending = await propose(adjust([{ segundo: 2, cambio: 'Más lento' }]));
  assert.ok(pending.card);
  await confirm(adjust([{ segundo: 1, cambio: 'Más aire' }]));
  assert.notEqual((await decide(pending.card.id, 'confirm')).status, 200);
  await drain();
  const late = await propose(adjust([{ segundo: 2, cambio: 'Más lento' }], { version: 1 }));
  assert.equal(late.card, undefined);
  assert.match(late.answer, /versión 1/);
  const saved = await call('PATCH', `/items/${id}`, { status: 'ajustes', annotations: [{ target: 'general', at: 2, version: 1, text: 'Más lento' }] });
  assert.equal(saved.status, 409);
  assert.deepEqual([item().status, item().iteration, renders()], ['revision', 2, 2]);
});

test('un instante mal escrito o en una pieza sin video no se propone', async () => {
  const { propose, adjust, ctx, drain } = await scene();
  for (const instantes of [[{ segundo: -1, cambio: 'x' }], [{ segundo: '3', cambio: 'x' }], [{ segundo: 3, cambio: ' ' }], 'tres']) {
    const { card, answer } = await propose(adjust(instantes as object[]));
    assert.equal(card, undefined, JSON.stringify(instantes));
    assert.match(answer, /instante/i);
  }
  const post = lifecycle.create(ctx, { title: 'Un post', format: 'post', profile_id: 'squai' }).id;
  await drain();
  assert.match((await propose(adjust([{ segundo: 1, cambio: 'x' }], { pieza: post }))).answer, /no tiene un video/);
});

test('cambiar solo el copy conserva el MP4 y los demás destinos, y el instante citado antes sigue valiendo', async () => {
  const { id, item, ctx, confirm, adjust, renders, view } = await scene();
  lifecycle.activateChannel(ctx, id, 'squai', 'linkedin');
  lifecycle.editPublication(ctx, id, 'squai', 'linkedin', { copy: 'El de LinkedIn' });
  const [assets, seen] = [item().assets, item().iteration];
  lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 'squai/instagram', text: 'Más corto' }] });
  while (await ctx.queue.work());
  assert.equal(item().status, 'revision', item().error ?? '');
  assert.deepEqual([item().assets, renders(), item().iteration], [assets, 1, seen + 1]);
  assert.equal(ctx.store.listPublications(id).find(({ network }) => network === 'linkedin')?.copy, 'El de LinkedIn');
  assert.deepEqual((await view()).looks?.map(({ from, iteration, usable }) => [from, iteration, usable]), [[1, 2, true]], 'es el mismo video');
  await confirm(adjust([{ segundo: 1, cambio: 'Más aire' }], { version: seen }));
  assert.deepEqual([item().iteration, renders()], [3, 2]);
});

test('una corrección que falla deja ver y recuperar el video, y reintentarla conserva lo anotado', async () => {
  const { id, item, view, confirm, adjust, failRender, drain, renders, inputs, watch } = await scene();
  failRender(() => 'Falta la línea de tiempo.');
  await confirm(adjust([{ segundo: 3.5, cambio: 'Texto más grande' }]));
  assert.equal(item().status, 'error');
  assert.match(item().error ?? '', /línea de tiempo/);
  assert.deepEqual((await view()).looks?.map(({ iteration, usable }) => [iteration, usable]), [[1, true]]);
  assert.equal((await watch(1)).text, 'mp4 1');
  failRender(() => null);
  const since = inputs.length;
  await confirm(['proponer_produccion', { pieza: id }]);
  await drain();
  assert.deepEqual([item().status, item().iteration, renders()], ['revision', 2, 2]);
  assert.match(inputs.slice(since).find(({ writable }) => writable)?.prompt ?? '', /en 0:03\.5: Texto más grande/);
});

test('volver a un video anterior lo trae como versión nueva, sin render ni perder el de ahora', async () => {
  const { id, item, view, confirm, adjust, renders, watch, ctx } = await scene();
  await confirm(adjust([{ segundo: 1, cambio: 'Más aire' }]));
  await confirm(['proponer_version_visual', { pieza: id, version: 1 }]);
  assert.deepEqual([item().iteration, renders()], [3, 2]);
  assert.equal(readFileSync(join(ctx.config.dataDir, 'media', item().assets[0]), 'utf8'), 'mp4 1');
  assert.deepEqual((await view()).looks?.map(({ iteration, usable }) => [iteration, usable]), [[1, true], [2, true], [3, true]]);
  assert.equal((await watch(2)).text, 'mp4 2');
});

test('no se aprueba un video que cambió, y corregirlo no toca el que ya se publicó', async () => {
  const { id, item, ctx, call, confirm, adjust } = await scene();
  const output = (await call('GET', `/items/${id}/output`)).body as Output;
  const sent = item().assets;
  ctx.store.updatePublication(id, 'squai', 'instagram', { status: 'publicada', assets: sent } as never);
  lifecycle.activateChannel(ctx, id, 'squai', 'linkedin');
  await confirm(adjust([{ segundo: 1, cambio: 'Más aire' }]));
  const stale = await call('POST', `/items/${id}/schedule`, { at: '2099-01-01T10:00:00Z', seen: output.seen });
  assert.equal(stale.status, 409);
  assert.equal(item().status, 'revision');
  const published = ctx.store.listPublications(id).find(({ network }) => network === 'instagram');
  assert.deepEqual([published?.status, published?.assets], ['publicada', sent]);
  assert.equal(readFileSync(join(ctx.config.dataDir, 'media', sent[0]), 'utf8'), 'mp4 1');
  assert.notDeepEqual(item().assets, sent);
});

test('la actualización 225 enseña al coordinador a pedir cambios por instante, una sola vez, y se puede deshacer', () => {
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 225);
  assert.equal(update.length, 1);
  const { ctx } = setup(async () => null, {}, { updates: [201, 223] });
  const read = () => readFileSync(join(ctx.workspace.root, '.claude/agents/coordinador.md'), 'utf8');
  const before = read();
  applyWorkspaceUpdates(ctx, update);
  const after = read();
  assert.ok(after.startsWith(before.trimEnd()), 'lo que ya decía sigue igual');
  for (const word of ['`instantes`', '`instante_citado`', '`corregir_texto`', '`proponer_version_visual`']) assert.ok(after.includes(word), word);
  applyWorkspaceUpdates(ctx, update);
  assert.equal(read(), after);
  revertWorkspaceUpdate(ctx, 225);
  assert.equal(read(), before);
});
