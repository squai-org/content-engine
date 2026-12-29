import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import { SQUAI, type Item, type ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import type { VoiceLevels } from '../src/server/render.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, login, MP3, reelProposal, setup } from './support.ts';

const events = (ctx: Context, id: string) => ctx.store.listEvents(id).map((event) => `${event.kind}: ${event.detail}`);

/** La voz que lee el guion: una palabra cada 0,3 s desde el segundo 1. */
const reading = reelProposal.script.split(' ')
  .map((text, index) => ({ text, start: Math.round((1 + index * 0.3) * 10) / 10, end: Math.round((1.2 + index * 0.3) * 10) / 10 }));

/** Un motion con el contexto de prueba: la biblioteca de sonidos y la voz en off que normaliza el puerto de medios. */
function voiceWorld(seconds = 16) {
  const normalized: { source: string; target: string; levels: VoiceLevels }[] = [];
  const transcribed: string[] = [];
  const prompts: string[] = [];
  const world = setup(
    async (input) => {
      if (input.writable) prompts.push(input.prompt);
      return structuredClone(reelProposal);
    },
    {},
    {
      voice: async (source, target, levels) => {
        normalized.push({ source, target, levels });
        copyFileSync(source, target);
        return seconds;
      },
      transcribe: async (path) => {
        transcribed.push(path);
        return reading;
      },
    },
  );
  applyWorkspaceUpdates(world.ctx, WORKSPACE_UPDATES.filter((update) => update.number === 122));
  activate(world.ctx);
  return { ...world, normalized, transcribed, prompts };
}

test('motion con voz espera la voz en off; al subirla se normaliza, se transcribe y la producción sigue sus tiempos', async () => {
  const { ctx, folderRenders, normalized, transcribed, prompts } = voiceWorld();
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const created = await app.request('/api/items', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ profile_id: 'squai', title: 'Qué es un agente', format: 'motion', service: 'One', voiceover: true }),
  });
  const motion = (await created.json()) as ItemView;
  assert.equal(motion.voiceover, true);
  // Como toda pieza que espera material de la persona, no se preproduce sola: la persona lo pide.
  assert.equal(motion.status, 'idea');
  lifecycle.requestRun(ctx, 'produce', motion.id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(motion.id)?.status, 'preproduccion');

  // El pasa-altos y los niveles de la voz salen de la mezcla del sistema de video del perfil, tal como estaba al aprobar.
  const files = ctx.workspace.profile(SQUAI.id);
  const sistema = files.read('bases', 'sistema-de-video.md') ?? '';
  files.write('bases', 'sistema-de-video.md', sistema.replace(/^mezcla\.voz-hz:.*$/m, 'mezcla.voz-hz: 95'), 'archivos');

  // Con voz, aprobar deja la pieza esperando el audio: no se produce todavía.
  assert.equal((lifecycle.approve(ctx, motion.id)).status, 'esperando-material');
  assert.equal(await ctx.queue.work(), false);

  // Solo se acepta audio: otra extensión o un archivo que no es audio no reemplazan nada.
  const voice = (name: string, body: BodyInit) => app.request(`/api/items/${motion.id}/voice?name=${name}`, { method: 'POST', headers, body });
  assert.equal((await voice('voz.mp4', 'video')).status, 400);
  assert.equal((await voice('voz.mp3', 'no es audio')).status, 400);
  assert.equal(ctx.store.getItem(motion.id)?.footage, '');

  // Un cambio del perfil después de aprobar no llega a la producción pendiente: sigue la mezcla aprobada.
  files.write('bases', 'sistema-de-video.md', sistema.replace(/^mezcla\.voz-hz:.*$/m, 'mezcla.voz-hz: 120'), 'archivos');
  const uploaded = await voice('voz.mp3', MP3);
  assert.equal(uploaded.status, 200);
  assert.equal(((await uploaded.json()) as ItemView).status, 'produciendo');
  await ctx.queue.work();

  const producido = ctx.store.getItem(motion.id) as Item;
  assert.equal(producido.status, 'revision', producido.error ?? '');
  assert.equal(producido.format, 'motion');
  const media = mediaFolder(ctx.config);
  assert.deepEqual(normalized.map(({ source }) => source), [media.path(`${motion.id}/material-original.mp3`)]);
  assert.deepEqual(transcribed, [normalized[0].target]);
  assert.deepEqual(normalized[0].levels, { highpass: 95, lufs: -14, peakDb: -1.5 });

  // Quien compone recibe la voz normalizada en la carpeta.
  assert.equal(folderRenders.length, 1);
  assert.match(prompts[0], /Voz en off/);

  // Fuera del rango del perfil, avisa y usa la voz entera.
  assert.ok(events(ctx, motion.id).includes('material: Voz en off subida'));
  assert.ok(events(ctx, motion.id).includes('aviso: La voz en off dura 16 s, fuera del rango de 30 a 45 s del motion: se usa entera.'));
});

test('en preproducción se elige con voz o sin voz: sin voz el motion no espera y no admite voz en off', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async (input) => {
    prompts.push(input.prompt);
    return structuredClone(reelProposal);
  });
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 122));
  activate(ctx);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const motion = lifecycle.create(ctx, { title: 'Sin voz', format: 'motion', service: 'One' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(motion.id)?.status, 'preproduccion');
  assert.match(prompts[0], /La pieza no lleva grabación ni voz de la persona\./);

  // Sin voz no se sube voz en off.
  const voice = await app.request(`/api/items/${motion.id}/voice?name=voz.mp3`, { method: 'POST', headers, body: MP3 });
  assert.equal(voice.status, 400);

  // La persona la cambia a con voz en preproducción: el guion se conserva y al aprobar espera la voz.
  const patched = await app.request(`/api/items/${motion.id}`, {
    method: 'PATCH',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ voiceover: true }),
  });
  assert.equal(((await patched.json()) as ItemView).voiceover, true);
  assert.ok(ctx.store.getItem(motion.id)?.spec?.script);
  // Subirla antes de aprobar solo la guarda: no reescribe el guion que leyó la persona.
  await lifecycle.replaceVoice(ctx, motion.id, () => mediaFolder(ctx.config).stageVoice(motion.id, '.mp3', new Response(MP3).body as ReadableStream));
  assert.equal(ctx.store.getItem(motion.id)?.status, 'preproduccion');
  assert.equal(await ctx.queue.work(), false);
  // Con la voz ya subida, aprobar produce sin esperar.
  assert.equal((lifecycle.approve(ctx, motion.id)).status, 'produciendo');

  // Sin voz, aprobar produce directo.
  const otro = lifecycle.create(ctx, { title: 'Otro sin voz', format: 'motion', service: 'One' });
  while (await ctx.queue.work());
  assert.equal((lifecycle.approve(ctx, otro.id)).status, 'produciendo');
});

test('el planner propone con voz o sin voz para cada motion, y el guion con voz se escribe para decirse', async () => {
  let plan = '';
  const prompts: string[] = [];
  const { ctx, clock } = setup(async (input) => {
    if (input.agent !== 'planner') {
      prompts.push(input.prompt);
      return structuredClone(reelProposal);
    }
    plan = input.prompt;
    const idea = { message: 'm', pillar: 'Anti-humo', format: 'motion', service: 'One', funnel: 'TOFU', cta: 'Lista de espera', scheduled_at: '2026-11-17T12:00:00-05:00' };
    return { items: [{ ...idea, title: 'Narrado', voiceover: true }, { ...idea, title: 'Mudo', voiceover: false }], research: '- Nada nuevo.' };
  });
  clock.set('2026-11-15T23:30:00Z');
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  assert.match(plan, /voiceover/);
  const items = ctx.store.listItems();
  const narrado = items.find((item) => item.title === 'Narrado') as Item;
  assert.equal(narrado.voiceover, true);
  assert.equal(narrado.status, 'idea');
  assert.equal((items.find((item) => item.title === 'Mudo') as Item).voiceover, false);

  lifecycle.requestRun(ctx, 'produce', narrado.id);
  while (await ctx.queue.work());
  assert.ok(prompts.some((prompt) => /[Vv]oz en off/.test(prompt)));
});

test('la voz en off no cuenta como video grabado ni el video como voz al cambiar el formato', async () => {
  const { ctx } = voiceWorld();
  const media = mediaFolder(ctx.config);
  const motion = lifecycle.create(ctx, { title: 'Con voz', format: 'motion', service: 'One', voiceover: true });
  await lifecycle.replaceVoice(ctx, motion.id, () => media.stageVoice(motion.id, '.mp3', new Response(MP3).body as ReadableStream));
  lifecycle.edit(ctx, motion.id, { format: 'reel' });
  lifecycle.requestRun(ctx, 'produce', motion.id);
  while (await ctx.queue.work());
  assert.equal((lifecycle.approve(ctx, motion.id)).status, 'esperando-material');

  const reel = lifecycle.create(ctx, { title: 'Grabado', format: 'reel', service: 'One' });
  await lifecycle.replaceFootage(ctx, reel.id, () => media.stageFootage(reel.id, '.mov', new Blob(['video']).stream() as ReadableStream));
  // Antes de que se preproduzca como reel, la persona cancela y lo cambia a motion con voz.
  await ctx.queue.cancel(ctx.store.latestJob(reel.id)?.id as string);
  lifecycle.edit(ctx, reel.id, { format: 'motion', voiceover: true });
  lifecycle.requestRun(ctx, 'produce', reel.id);
  while (await ctx.queue.work());
  assert.equal((lifecycle.approve(ctx, reel.id)).status, 'esperando-material');
});

