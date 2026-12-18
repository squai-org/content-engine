import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Context } from '../src/server/context.ts';
import type { Item, ItemView } from '../src/server/domain.ts';
import * as automations from '../src/server/automations.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { createApp } from '../src/server/app.ts';
import { activate, approveWithMusic, copies, login, reelProposal, setup } from './support.ts';

const keys = (input: ExecutorInput) => (input.schema as { properties?: object }).properties ?? {};
/** El paso de ubicación pide rectángulos; el pase visual, además, un aprendizaje. */
const placing = (input: ExecutorInput) => 'boxes' in keys(input) && !('learning' in keys(input));
const editing = (input: ExecutorInput) => 'graphics' in keys(input);

/** El plan de edición que responde el productor sobre el video grabado de la story: un título con efecto. */
const edit = {
  copies: copies('Copy que el productor escribe de nuevo.'),
  rules: [],
  cta_word: 'OTRA',
  template: 'componentes.html',
  script: '',
  trim: { start: 0.5, end: 15 },
  fixes: [],
  graphics: [{ kind: 'chip', text: 'Un agente [[decide]] solo', from: 0, to: 2, x: 540, y: 500, sfx: 'pop' }],
  learning: '',
};
const placed = { seen: true, boxes: [{ element: 'grafico-1', x: 160, y: 300, w: 760, h: 240 }], problems: '' };

const events = (ctx: Context, id: string) => ctx.store.listEvents(id).map((event) => `${event.kind}: ${event.detail}`);

function upload(ctx: Context, id: string, name = '.mov') {
  const media = mediaFolder(ctx.config);
  return lifecycle.replaceFootage(ctx, id, () => media.saveFootage(id, name, new Blob(['video']).stream() as ReadableStream));
}

/** Una story de video con el contexto de prueba: la biblioteca de sonidos y los rangos de duración por formato. */
function storyWorld() {
  const asked: string[] = [];
  const prompts: string[] = [];
  const world = setup(async (input) => {
    if (placing(input)) return placed;
    prompts.push(input.prompt);
    if (editing(input)) {
      asked.push('edicion');
      return structuredClone(edit);
    }
    if ('guion' in keys(input)) asked.push('guion');
    return structuredClone(reelProposal);
  });
  applyWorkspaceUpdates(world.ctx, WORKSPACE_UPDATES.filter((update) => [120, 122].includes(update.number)));
  activate(world.ctx);
  return { ...world, asked, prompts };
}

test('la story de video sigue el flujo del reel grabado: guion, música, espera el video, plan con efectos y se publica como story', async () => {
  const { ctx, compositions, published, asked, prompts } = storyWorld();
  for (const name of ['componentes.html', 'video-hyperframes.html']) ctx.workspace.remove('templates', name);
  const story = lifecycle.create(ctx, { title: 'Detrás de cámara', format: 'story', story_material: 'video', service: 'One' });
  // Como el reel, crearla no encola nada: se preproduce cuando la persona lo pide.
  assert.equal(ctx.store.getItem(story.id)?.status, 'idea');
  assert.equal(ctx.store.listJobs().length, 0);

  lifecycle.requestRun(ctx, 'produce', story.id);
  await ctx.queue.work();
  const preproducida = ctx.store.getItem(story.id) as Item;
  assert.equal(preproducida.status, 'preproduccion');
  assert.ok(preproducida.spec?.guion?.beats.length, 'el guion por beats para grabar');
  assert.equal(compositions.length, 0);
  assert.match(prompts[0], /La suma va de 15 a 90 s/);

  // Sin música elegida no se aprueba; con música queda esperando el video.
  assert.throws(() => lifecycle.approve(ctx, story.id), /música/);
  const aprobada = await approveWithMusic(ctx, story.id);
  assert.equal(aprobada.status, 'esperando-material');
  assert.equal(await ctx.queue.work(), false);

  await upload(ctx, story.id);
  assert.equal(ctx.store.getItem(story.id)?.status, 'produciendo');
  await ctx.queue.work();
  // Como el reel, espera en el boceto: sin aprobar la hoja de escenas no se renderiza.
  const boceto = ctx.store.getItem(story.id)?.spec?.sketch;
  assert.equal(ctx.store.getItem(story.id)?.status, 'produciendo');
  assert.ok(boceto?.scenes.length, 'la hoja de escenas');
  assert.equal(compositions.length, 0);
  lifecycle.reviewSketch(ctx, story.id, { id: boceto.id, approve: true });
  await ctx.queue.work();
  const producida = ctx.store.getItem(story.id) as Item;
  assert.equal(producida.status, 'revision', producida.error ?? '');
  assert.deepEqual(asked, ['guion', 'edicion']);
  assert.match(prompts[1], /Guion aprobado que la persona leyó al grabar/);
  assert.ok(producida.spec?.edit, 'el plan con componentes');

  const [job] = compositions;
  assert.equal(job.footage, join(ctx.config.dataDir, 'media', story.id, 'material.mp4'));
  assert.ok(job.data.edit?.captions.length, 'los subtítulos');
  assert.deepEqual(job.data.plan?.elements[0].box, { x: 160, y: 300, w: 760, h: 240 });
  const track = ctx.store.getMusic(producida.music_id as string)!;
  assert.ok(job.mix?.music?.endsWith(join(...track.file.split('/'))), 'la música elegida');
  // El efecto es la copia de la pieza en sus insumos: la biblioteca no se toca.
  assert.deepEqual(job.mix?.effects, [{ path: join(ctx.config.dataDir, 'insumos', story.id, 'compartidos', 'sonidos/efectos/pop.wav'), at: 0.5 }]);
  assert.ok(!events(ctx, story.id).some((event) => event.startsWith('error')));

  // Se publica en Instagram como story de video, con el MP4 de la salida estándar.
  lifecycle.edit(ctx, story.id, { status: 'aprobada', scheduled_at: new Date(ctx.now().getTime() - 60000).toISOString() });
  await lifecycle.publishDue(ctx);
  assert.equal(ctx.store.getItem(story.id)?.status, 'publicada');
  assert.equal(published[0].format, 'story');
  assert.match(published[0].mediaUrls[0], /\.mp4$/);
});

test('el selector de la story decide su material: la de video recibe el video grabado y no una foto; la de foto, al revés', async () => {
  const { ctx } = storyWorld();
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const json = { ...headers, 'content-type': 'application/json' };
  const created = await app.request('/api/items', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ profile_id: 'squai', title: 'Detrás de cámara', format: 'story', story_material: 'video', service: 'One' }),
  });
  assert.equal(created.status, 201);
  const story = (await created.json()) as ItemView;
  assert.equal(story.story_material, 'video');
  assert.equal(story.allowed.footage, true);
  assert.equal((await app.request(`/api/items/${story.id}/photo?name=foto.png`, { method: 'POST', headers, body: 'png' })).status, 400);
  const uploaded = await app.request(`/api/items/${story.id}/footage?name=clip.mov`, { method: 'POST', headers, body: 'video' });
  assert.equal(uploaded.status, 200);
  assert.equal(((await uploaded.json()) as ItemView).footage, `${story.id}/material-original.mov`);

  // La story de foto no admite video grabado.
  const foto = lifecycle.create(ctx, { title: 'El equipo', format: 'story', service: 'One' });
  assert.equal((await app.request(`/api/items/${foto.id}/footage?name=clip.mov`, { method: 'POST', headers, body: 'video' })).status, 400);

  // Cambiar el selector a video la vuelve una pieza que espera su video y lleva música.
  const changed = await app.request(`/api/items/${foto.id}`, { method: 'PATCH', headers: json, body: JSON.stringify({ story_material: 'video' }) });
  assert.equal(changed.status, 200);
  lifecycle.requestRun(ctx, 'produce', foto.id);
  while (await ctx.queue.work());
  assert.ok(ctx.store.getItem(foto.id)?.spec?.guion, 'el guion para grabar, sin lámina');
  assert.equal((await approveWithMusic(ctx, foto.id)).status, 'esperando-material');
});

test('un video de story fuera del rango de la story de video avisa con ese rango y se edita entero', async () => {
  const { ctx, compositions } = storyWorld();
  ctx.media.normalize = async () => 100.5;
  // Este test mira el render final: el boceto se aprueba solo.
  automations.edit(ctx, 'aprobar-boceto', { enabled: true });
  const story = lifecycle.create(ctx, { title: 'x', format: 'story', story_material: 'video', service: 'One' });
  await upload(ctx, story.id);
  await ctx.queue.work();
  await approveWithMusic(ctx, story.id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(story.id)?.status, 'revision');
  assert.ok(events(ctx, story.id).includes('aviso: El video dura 100,5 s, fuera del rango de 15 a 90 s de la story de video: se usa entero.'));
  assert.equal(compositions[0].data.duration, 100.5);
});

test('en revisión la story de video cambia solo su música: reutiliza la imagen de la versión, sin agentes', async () => {
  const { ctx, compositions, prompts } = storyWorld();
  // Este test mira el render final: el boceto se aprueba solo.
  automations.edit(ctx, 'aprobar-boceto', { enabled: true });
  const story = lifecycle.create(ctx, { title: 'x', format: 'story', story_material: 'video', service: 'One' });
  await upload(ctx, story.id);
  await ctx.queue.work();
  await approveWithMusic(ctx, story.id);
  await ctx.queue.work();
  const before = ctx.store.getItem(story.id) as Item;
  assert.equal(before.status, 'revision');
  const asked = prompts.length;
  const track = ctx.store.addMusic('_musica/otro.mp3', 'Otro');
  lifecycle.edit(ctx, story.id, { status: 'ajustes', annotations: [{ target: 'musica', text: track.id }] });
  await ctx.queue.work();
  const after = ctx.store.getItem(story.id) as Item;
  assert.equal(after.status, 'revision');
  assert.equal(after.music_id, track.id);
  assert.deepEqual(after.spec, before.spec);
  assert.equal(prompts.length, asked);
  assert.equal(compositions[1].picture, compositions[0].path);
  assert.ok(compositions[1].mix?.music?.endsWith('otro.mp3'));
  assert.deepEqual(compositions[1].mix?.effects, compositions[0].mix?.effects);
});
