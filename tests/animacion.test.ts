import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { paqueteSquai } from '../src/server/workspace-updates/139-paquete-squai.ts';
import { createApp } from '../src/server/app.ts';
import { animationPage, prepareAnimation } from '../src/server/animacion.ts';
import { CANVAS, normalizeGuion } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { compositionData, verifyComposition } from '../src/server/render.ts';
import { approveWithMusic, fixtureGuionRules, headlessShell, login, reelProposal, setup } from './support.ts';

const shell = headlessShell();
const browser = { skip: shell ? false : 'no hay headless shell de playwright' };
const layer = {
  html: '<b>35%</b>', css: 'color:#FFFFFF; background-color:#A02572; font-size:64px', icon: 'star',
  w: 360, h: 140, from: { x: 90, y: 800 }, to: { x: 580, y: 920 }, ease: 'power2.out',
};
const draft = { beat: 1, duration: 2, reason: 'La cifra sigue al ícono, algo que no ofrece el catálogo.', timeline: [layer] };
const beats = normalizeGuion(reelProposal.guion, fixtureGuionRules()).beats;

test('una propuesta sin reloj explica el fallo y deja producir con la biblioteca y la misma selección', async () => {
  const { ctx, compositions } = setup(async () => ({ ...reelProposal, animation: { ...draft, timeline: [] } }));
  applyWorkspaceUpdates(ctx, [paqueteSquai]);
  const { id } = lifecycle.create(ctx, { title: 'Sin reloj', format: 'motion' });
  await ctx.queue.work();
  const proposed = lifecycle.view(ctx, ctx.store.getItem(id)!);
  assert.equal(proposed.status, 'preproduccion');
  const animation = proposed.spec?.animation;
  assert.ok(animation && 'problem' in animation);
  assert.match(animation.problem, /reloj/);
  assert.throws(() => lifecycle.reviewAnimation(ctx, id, null, true), /reloj/);
  await assert.rejects(approveWithMusic(ctx, id), /reloj/);
  assert.equal(compositions.length, 0);
  lifecycle.reviewAnimation(ctx, id, null, false);
  lifecycle.approve(ctx, id);
  await ctx.queue.work();
  const ready = ctx.store.getItem(id)!;
  assert.equal(ready.status, 'revision');
  assert.deepEqual(ready.spec?.skills, proposed.skills);
  assert.equal(compositions[0].animation, undefined);
  assert.ok(compositions[0].data.plan?.elements.length);
});

test('solo acepta el reloj del plan, recursos del perfil y recorridos dentro de las zonas y del beat', async () => {
  const { ctx } = setup(async () => ({}));
  const profile = ctx.workspace.profile('squai');
  async function rejects(input: unknown, why: RegExp) {
    const result = await prepareAnimation(input, beats, profile);
    assert.ok(result && 'problem' in result);
    assert.match(result.problem, why);
  }
  for (const clock of ['Math.random()', 'Date.now()', 'requestAnimationFrame']) {
    await rejects({ ...draft, timeline: [{ ...layer, ease: clock }] }, /reloj/);
  }
  await rejects({ ...draft, duration: beats[0].seconds + 1 }, /duración/);
  await rejects({ ...draft, timeline: [{ ...layer, html: '<script>1</script>' }] }, /solo b, i/);
  await rejects({ ...draft, timeline: [{ ...layer, css: 'background:url(https://example.org)' }] }, /CSS/);
  await rejects({ ...draft, timeline: [{ ...layer, icon: '../otro' }] }, /Ícono/);
  await rejects({ ...draft, timeline: [{ ...layer, to: { x: 900, y: 900 } }] }, /zona segura/);
  await rejects({ ...draft, timeline: [{ ...layer, to: { x: 600, y: 1150 } }] }, /botones/);
  await rejects({ ...draft, timeline: Array(5).fill(layer) }, /límite/);
});

test('el productor omite la propuesta si se desactivaron las animaciones y el servidor ignora una respuesta que la incluye', async () => {
  let offered = false;
  const { ctx } = setup(async input => {
    offered ||= 'animation' in (input.schema as { properties: object }).properties;
    return { ...reelProposal, animation: draft };
  });
  ctx.store.setSkillPreferences('squai', { formats: { motion: { animaciones: 'desactivado' } }, networks: {} });
  const { id } = lifecycle.create(ctx, { title: 'Solo componentes', format: 'motion' });
  await ctx.queue.work();
  assert.equal(offered, false);
  assert.equal(ctx.store.getItem(id)?.spec?.animation, undefined);
});

test('el motion usa la misma huella y los mismos píxeles de la vista previa tras aprobar y cambiar el ícono', browser, async () => {
  const { ctx, compositions } = setup(async () => ({
    ...reelProposal, animation: { ...draft, timeline: [{ ...layer, to: { x: 400, y: 1350 } }] },
  }), { HEADLESS_SHELL_PATH: shell! });
  const { id } = lifecycle.create(ctx, { title: 'Etiqueta', format: 'motion' });
  await ctx.queue.work();
  const animation = ctx.store.getItem(id)?.spec?.animation;
  assert.ok(animation && 'artifact' in animation, JSON.stringify(animation));
  const { hash, artifact } = animation;
  assert.deepEqual(artifact.resources, ['star']);
  assert.equal(artifact.duration, 2);
  assert.equal(animation.accepted, false);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const url = '/api/items/' + id + '/animation';
  const preview = async () => (await (await app.request(url, { headers })).json()) as { hash: string; html: string };
  const before = await preview();
  assert.equal(before.hash, hash);
  assert.ok(before.html.includes(artifact.timeline[0].png));
  assert.ok(!before.html.includes(layer.html));
  assert.match(before.html, /default-src 'none'/);
  assert.match(before.html, /script-src 'sha256-/);
  await assert.rejects(approveWithMusic(ctx, id), /Acepta la animación/);
  const decide = (hash: string) => app.request(url, { method: 'PUT', headers, body: JSON.stringify({ hash, accept: true }) });
  assert.equal((await decide('anterior')).status, 409);
  assert.equal((await decide(hash)).status, 200);
  writeFileSync(join(ctx.workspace.root, 'assets/video/icons/star.svg'), 'cambió');
  lifecycle.approve(ctx, id);
  await ctx.queue.work();
  const ready = ctx.store.getItem(id)!;
  assert.equal(ready.status, 'revision', ready.error ?? '');
  assert.deepEqual(compositions[0].animation, { ...animation, accepted: true });
  assert.deepEqual(ready.spec?.animation, compositions[0].animation);
  assert.deepEqual(await preview(), before);
  assert.throws(() => animationPage({ ...animation, artifact: { ...artifact, duration: 1 } }), /huella/);
});

test('si falla el render, la cola sigue y la persona reintenta con los componentes sin cambiar las skills aprobadas', browser, async () => {
  const { ctx, compositions } = setup(async () => ({ ...reelProposal, animation: draft }), { HEADLESS_SHELL_PATH: shell! }, {
    compose: async job => {
      if (job.animation) throw new Error('El reloj no llegó al fotograma de muestra.');
      return { frames: job.frames };
    },
  });
  const { id } = lifecycle.create(ctx, { title: 'Cifra', format: 'motion' });
  await ctx.queue.work();
  const proposed = ctx.store.getItem(id)?.spec?.animation;
  assert.ok(proposed && 'hash' in proposed);
  lifecycle.reviewAnimation(ctx, id, proposed.hash, true);
  const approved = await approveWithMusic(ctx, id);
  const other = lifecycle.create(ctx, { title: 'Otra pieza', format: 'motion' });
  await ctx.queue.work();
  const failed = ctx.store.getItem(id)!;
  assert.equal(failed.status, 'error');
  assert.match(failed.error!, /fotograma de muestra/);
  assert.equal(compositions.length, 1);
  assert.equal(await ctx.queue.work(), true);
  assert.ok(ctx.store.getItem(other.id)?.spec?.guion);
  lifecycle.reviewAnimation(ctx, id, proposed.hash, false);
  lifecycle.requestRun(ctx, 'produce', id);
  await ctx.queue.work();
  const ready = ctx.store.getItem(id)!;
  assert.equal(ready.status, 'revision');
  assert.equal(ready.spec?.animation, undefined);
  assert.deepEqual(ready.spec?.skills, approved.spec?.skills);
  assert.equal(compositions[1].animation, undefined);
});

test('el navegador corta una animación que no termina a tiempo y deja verificar la siguiente', browser, async () => {
  const { ctx } = setup(async () => ({}));
  const profile = ctx.workspace.profile('squai');
  const animation = await prepareAnimation(draft, beats, profile, shell);
  assert.ok(animation && 'artifact' in animation, JSON.stringify(animation));
  const job = { ...CANVAS, animation, frames: [], data: compositionData('', beats, '') };
  const stalled = '<script>window.__timelines = { main: { duration: () => new Promise(() => {}) } }</script>';
  const slow = structuredClone(job);
  slow.animation.artifact.limits.validationMs = 1500;
  await assert.rejects(verifyComposition(shell, stalled, slow), /tiempo|Timeout/);
  const next = await prepareAnimation(draft, beats, profile, shell);
  assert.ok(next && 'hash' in next);
  assert.equal(next.hash, animation.hash);
});
