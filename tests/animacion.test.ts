import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { paqueteSquai } from '../src/server/workspace-updates/139-paquete-squai.ts';
import { estilosDeSubtitulos } from '../src/server/workspace-updates/140-estilos-de-subtitulos.ts';
import { createApp } from '../src/server/app.ts';
import { animationPage, prepareAnimation } from '../src/server/animacion.ts';
import { CANVAS, normalizeGuion } from '../src/server/domain.ts';
import { videoComposer } from '../src/server/engines.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { compositionData, verifyComposition, withBrowser } from '../src/server/render.ts';
import { previewAnimation } from '../src/server/rendering.ts';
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

test('el recorrido respeta la franja de la opción de subtítulos al proponer y al aprobar', browser, async () => {
  // El borde inferior llega a 1410: invade la franja editorial (1400), pero no la del perfil (1420).
  const animation = { ...draft, timeline: [{ ...layer, to: { x: 400, y: 1270 } }] };
  const { ctx } = setup(async () => ({ ...reelProposal, animation }), { HEADLESS_SHELL_PATH: shell! });
  applyWorkspaceUpdates(ctx, [estilosDeSubtitulos]);
  const propose = async (title: string) => {
    const { id } = lifecycle.create(ctx, { title, format: 'motion', voiceover: true });
    lifecycle.requestRun(ctx, 'produce', id);
    await ctx.queue.work();
    return ctx.store.getItem(id)!;
  };
  const silent = await propose('Sin subtítulos');
  const valid = silent.spec?.animation;
  assert.ok(valid && 'artifact' in valid, silent.error ?? JSON.stringify(valid));
  lifecycle.reviewAnimation(ctx, silent.id, valid.hash, true);
  lifecycle.chooseSkill(ctx, silent.id, 'subtitulos', 'fijo:subtitulos-editorial');
  assert.throws(() => lifecycle.approve(ctx, silent.id), /franja de subtítulos.*1400/);
  lifecycle.reviewAnimation(ctx, silent.id, valid.hash, false);
  const approved = lifecycle.approve(ctx, silent.id);
  assert.equal(approved.spec?.skills?.find(s => s.category === 'subtitulos')?.option, 'subtitulos-editorial');

  ctx.store.setSkillPreferences('squai', { formats: { motion: { subtitulos: 'fijo:subtitulos-editorial' } }, networks: {} });
  const proposed = await propose('Con subtítulos');
  const invalid = proposed.spec?.animation;
  assert.ok(invalid && 'problem' in invalid, proposed.error ?? JSON.stringify(invalid));
  assert.match(invalid.problem, /franja de subtítulos.*1400/);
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

test('el MP4 reproduce la capa de la vista previa solo en su intervalo del segundo beat', { ...browser, timeout: 300_000 }, async t => {
  if (spawnSync('ffmpeg', ['-version']).error) return t.skip('Se necesita FFmpeg');
  const { ctx } = setup(async () => ({}), { HEADLESS_SHELL_PATH: shell! });
  const profile = ctx.workspace.profile('squai');
  const script = [{ ...beats[0], seconds: 0.2 }, { ...beats[1], seconds: 0.8 }];
  const proposal = await prepareAnimation({ ...draft, beat: 2, duration: 0.64, timeline: [{ ...layer, ease: 'none' }] }, script, profile, shell);
  assert.ok(proposal && 'artifact' in proposal, JSON.stringify(proposal));
  const preview = previewAnimation(proposal);
  const requests: string[] = [];
  const sample = await withBrowser(shell, async browser => {
    const page = await browser.newPage({ viewport: CANVAS });
    page.on('request', request => requests.push(request.url()));
    await page.setContent('<body style="margin:0"><iframe sandbox="allow-scripts" width="1080" height="1920" style="border:0"></iframe></body>');
    await page.evaluate(html => { document.querySelector('iframe')!.srcdoc = html; }, preview.html);
    const image = page.frameLocator('iframe').locator('img[data-animation="' + preview.hash + '"]');
    await image.waitFor({ state: 'attached' });
    await page.evaluate(time => new Promise<void>(resolve => {
      const player = document.querySelector('iframe')!.contentWindow!;
      window.addEventListener('message', event => {
        if (event.source === player && event.data?.player?.time === time && !event.data.player.playing) resolve();
      });
      player.postMessage({ player: { seek: time } }, '*');
    }), proposal.artifact.duration / 2);
    assert.deepEqual(await image.boundingBox(), { x: 335, y: 860, width: layer.w, height: layer.h });
    assert.equal(await image.evaluate(() => {
      try { return !!parent.document; } catch { return false; }
    }), false);
    return image.screenshot();
  }, proposal.artifact.limits.validationMs);
  assert.deepEqual(requests, []);

  const path = join(ctx.config.dataDir, 'motion.mp4');
  const frames = script.map((_, i) => join(ctx.config.dataDir, i + '.jpg'));
  const result = await videoComposer(ctx.config)({
    ...CANVAS, path, frames, fps: '25', template: INITIAL_FILES['bases/perfiles/squai/templates/componentes.html'], tokens: profile.tokens(),
    data: compositionData('', script, ''), animation: { ...proposal, accepted: true },
  });
  assert.deepEqual(result, { frames });
  // Compara la misma región antes, durante y después de la animación. El MP4 pierde algo de color al comprimir.
  const rgb = (args: string[], filter: string) => execFileSync('ffmpeg', [
    '-loglevel', 'error', ...args, '-frames:v', '1', '-vf', filter + 'scale=36:14', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-',
  ], { input: sample });
  const expected = rgb(['-i', '-'], '');
  const difference = (at: number) => {
    const actual = rgb(['-ss', String(at), '-i', path], 'crop=360:140:335:860:exact=1,');
    assert.equal(actual.length, expected.length);
    return actual.reduce((sum, value, i) => sum + Math.abs(value - expected[i]), 0) / actual.length;
  };
  assert.ok(difference(0.08) > 50);
  assert.ok(difference(0.52) < 10);
  assert.ok(difference(0.92) > 50);
});
