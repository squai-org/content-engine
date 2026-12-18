import assert from 'node:assert/strict';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import { type Beat, SQUAI, type Item, type ItemView, voicedBeats } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import type { VoiceLevels } from '../src/server/render.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, approveWithMusic, login, MP3, reelProposal, setup } from './support.ts';

const events = (ctx: Context, id: string) => ctx.store.listEvents(id).map((event) => `${event.kind}: ${event.detail}`);

/** La voz que lee el guion de la propuesta: una palabra cada 0,3 s desde el segundo 1. */
const reading = reelProposal.guion.beats
  .flatMap((beat) => `${beat.text} ${beat.cta}`.replace(/\[\[|\]\]/g, '').split(/\s+/).filter(Boolean))
  .map((text, index) => ({ text, start: Math.round((1 + index * 0.3) * 10) / 10, end: Math.round((1.2 + index * 0.3) * 10) / 10 }));

/** Un motion con el contexto de prueba: la biblioteca de sonidos y la voz en off que normaliza el puerto de medios. */
function voiceWorld(seconds = 16) {
  const normalized: { source: string; target: string; levels: VoiceLevels }[] = [];
  const transcribed: string[] = [];
  const prompts: string[] = [];
  const world = setup(
    async (input) => {
      if (input.agent === 'animador') prompts.push(input.prompt);
      return structuredClone(reelProposal);
    },
    {},
    {
      voice: async (source, target, levels) => {
        normalized.push({ source, target, levels });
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
  const { ctx, compositions, normalized, transcribed, prompts } = voiceWorld();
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
  assert.equal((await approveWithMusic(ctx, motion.id)).status, 'esperando-material');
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

  // La voz define la duración y los beats (cada uno empieza cuando la voz dice su primera palabra); la música baja
  // bajo sus palabras; no hay subtítulos literales.
  const [job] = compositions;
  assert.equal(job.voice, normalized[0].target);
  assert.equal(job.data.duration, 16);
  assert.deepEqual(job.data.beats.map((beat) => beat.start), [0, 2.5, 4.3, 6.1, 7.9, 9.7, 11.5]);
  assert.deepEqual(job.data.edit, { words: reading, captions: [] });
  assert.ok(job.mix?.music);
  assert.match(prompts[0], /Voz en off/);
  assert.match(prompts[0], /ideas clave/);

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
  assert.doesNotMatch(prompts[0], /Voz en off/);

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
  assert.ok(ctx.store.getItem(motion.id)?.spec?.guion);
  // Subirla antes de aprobar solo la guarda: no reescribe el guion que leyó la persona.
  await lifecycle.replaceVoice(ctx, motion.id, () => mediaFolder(ctx.config).saveVoice(motion.id, '.mp3', new Response(MP3).body as ReadableStream));
  assert.equal(ctx.store.getItem(motion.id)?.status, 'preproduccion');
  assert.equal(await ctx.queue.work(), false);
  // Con la voz ya subida, aprobar produce sin esperar.
  assert.equal((await approveWithMusic(ctx, motion.id)).status, 'produciendo');

  // Sin voz, aprobar produce directo.
  const otro = lifecycle.create(ctx, { title: 'Otro sin voz', format: 'motion', service: 'One' });
  while (await ctx.queue.work());
  assert.equal((await approveWithMusic(ctx, otro.id)).status, 'produciendo');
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
  assert.ok(prompts.some((prompt) => /Voz en off: la persona graba su voz leyendo el texto de cada beat/.test(prompt)));
});

test('la voz en off no cuenta como video grabado ni el video como voz al cambiar el formato', async () => {
  const { ctx } = voiceWorld();
  const media = mediaFolder(ctx.config);
  const motion = lifecycle.create(ctx, { title: 'Con voz', format: 'motion', service: 'One', voiceover: true });
  await lifecycle.replaceVoice(ctx, motion.id, () => media.saveVoice(motion.id, '.mp3', new Response(MP3).body as ReadableStream));
  lifecycle.edit(ctx, motion.id, { format: 'reel' });
  lifecycle.requestRun(ctx, 'produce', motion.id);
  while (await ctx.queue.work());
  assert.equal((await approveWithMusic(ctx, motion.id)).status, 'esperando-material');

  const reel = lifecycle.create(ctx, { title: 'Grabado', format: 'reel', service: 'One' });
  await lifecycle.replaceFootage(ctx, reel.id, () => media.saveFootage(reel.id, '.mov', new Blob(['video']).stream() as ReadableStream));
  // Antes de que se preproduzca como reel, la persona cancela y lo cambia a motion con voz.
  await ctx.queue.cancel(ctx.store.latestJob(reel.id)?.id as string);
  lifecycle.edit(ctx, reel.id, { format: 'motion', voiceover: true });
  lifecycle.requestRun(ctx, 'produce', reel.id);
  while (await ctx.queue.work());
  assert.equal((await approveWithMusic(ctx, reel.id)).status, 'esperando-material');
});

test('cada beat empieza cuando la voz dice su texto, aunque haga pausas, cambie palabras o agregue muletillas', () => {
  const beat = (role: string, text: string, cta = '') => ({ role, text, visual: '', characters: [], cta, seconds: 0 });
  const beats = [
    beat('gancho', '¿Sabes qué es un agente?'),
    beat('definicion', 'Un [[proceso]] que decide solo.'),
    beat('cierre', 'Escríbeme', 'y te lo muestro'),
  ];
  // Tras el gancho, una pausa larga y una muletilla («Eh, es»): el beat empieza en «un». El cierre llega a los 9 s.
  const said: [string, number][] = [
    ['Sabes', 0.4], ['qué', 0.8], ['es', 1], ['un', 1.2], ['agente.', 1.4],
    ['Eh,', 4], ['es', 4.6], ['un', 4.8], ['proceso', 5], ['que', 5.5], ['decide', 5.8], ['solo.', 6.2],
    ['Escríbeme', 9], ['y', 9.6], ['te', 9.8], ['lo', 10], ['muestro.', 10.2], ['AGENTE', 10.8],
  ];
  const voice = { duration: 11.25, words: said.map(([text, start]) => ({ text, start, end: start + 0.3 })) };
  const timed = voicedBeats(beats as Beat[], voice);
  let start = 0;
  const starts = timed.map((item) => {
    const at = start;
    start = Math.round((start + item.seconds) * 10) / 10;
    return at;
  });
  assert.deepEqual(starts, [0, 4.8, 9]);
  assert.equal(start, 11.3, 'el último termina con la voz, redondeado hacia arriba a la décima');
});
