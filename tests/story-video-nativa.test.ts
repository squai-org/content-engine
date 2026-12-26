import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { type Item, type ItemView, SQUAI } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, copies, linkedinAccount, login, produceNew, reelProposal, setup, transcript } from './support.ts';

/** Lo que escribiría el productor sobre la grabación de la story: un corte con su voz y un subtítulo. */
const HTML = '<!doctype html><html><head></head><body><div data-composition-id="root">' +
  '<video id="a" src="grabacion/video.mp4" data-start="0" data-media-start="1" data-duration="10" data-has-audio="true"></video>' +
  '<p class="subtitulo">Sabes qué es un agente</p></div></body></html>';

/** Lo que responde el planner por pieza al nacer de un video: elige story. */
const pieza = {
  title: 'Qué es un agente',
  message: 'Un agente decide solo qué hacer.',
  pillar: 'Educación',
  format: 'story',
  service: 'One',
  funnel: 'TOFU',
  cta: '',
  hook: '',
  situation: '',
  scheduled_at: '2026-11-18T09:00:00-05:00',
  script: 'Sabes qué es un agente. Es un proceso con inteligencia artificial que decide solo.',
  cta_word: '',
  copies: copies('Copy del planner.'),
};

/**
 * Un perfil con la composición nativa sobre la grabación (actualizaciones 144 y 146), Instagram y LinkedIn conectados,
 * un productor falso que escribe en su carpeta y una API autenticada. Normalizar el video lo copia, como haría FFmpeg.
 */
async function world() {
  const productor: ExecutorInput[] = [];
  const others: ExecutorInput[] = [];
  const env = setup(async (input) => {
    if (input.writable) {
      productor.push(input);
      writeFileSync(join(input.writable, 'index.html'), HTML);
      return { copies: copies('Copy final de la story'), revision: 'Revisé el corte, la voz y los subtítulos.' };
    }
    others.push(input);
    if (input.agent === 'planner') return structuredClone(pieza);
    return structuredClone(reelProposal);
  });
  env.clock.set('2026-11-15T23:30:00Z');
  env.ctx.media.normalize = async (source, target) => {
    copyFileSync(source, target);
    return 12;
  };
  activate(env.ctx);
  env.ctx.store.saveChannel(SQUAI.id, 'linkedin', linkedinAccount(env.ctx.now()));
  applyWorkspaceUpdates(env.ctx, WORKSPACE_UPDATES.filter((update) => update.number === 144 || update.number === 146));
  const app = createApp(env.ctx);
  const cookie = await login(app);
  const request = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
  await request('/api/profiles/squai/planning', { method: 'PUT', body: JSON.stringify({ pieces: 3, slots: [{ weekday: 3, time: '09:00' }] }) });
  return { ...env, productor, others, request };
}

const video = () => ({ method: 'POST', body: new Blob(['grabacion de la persona']).stream(), duplex: 'half' }) as RequestInit;

/** La story se compuso en la carpeta sobre la grabación, sin plan ni boceto, y sigue siendo story de video. */
function assertComposedAsStory(env: Awaited<ReturnType<typeof world>>, item: Item) {
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(item.format, 'story');
  assert.equal(item.story_material, 'video');
  assert.equal(env.productor.length, 1);
  const folder = env.productor[0].writable as string;
  assert.equal(readFileSync(join(folder, 'grabacion', 'video.mp4'), 'utf8'), 'grabacion de la persona');
  const words = JSON.parse(readFileSync(join(folder, 'grabacion', 'transcripcion.json'), 'utf8')) as { words: typeof transcript };
  assert.deepEqual(words.words, transcript);
  // El productor sabe que es una story y recibe las skills de la composición sobre la grabación.
  const prompt = env.productor[0].prompt;
  assert.match(prompt, /"formato": "story"/);
  assert.match(prompt, /"material": "video"/);
  assert.match(prompt, /composicion-hyperframes/);
  assert.match(prompt, /edicion-hyperframes/);
  // El render toma la carpeta tal cual.
  assert.equal(env.folderRenders.length, 1);
  assert.equal(env.folderRenders[0].html, HTML);
  assert.match(item.assets[0], /\.mp4$/);
  assert.ok(existsSync(join(env.ctx.config.dataDir, 'media', item.assets[0])));
}

/** Se publica solo en Instagram, como story de video con el MP4. */
async function assertPublishedAsStory(env: Awaited<ReturnType<typeof world>>, id: string) {
  const publications = env.ctx.store.listPublications(id);
  assert.deepEqual(publications.map((publication) => publication.network), ['instagram']);
  assert.equal(publications[0].copy, 'Copy final de la story');
  lifecycle.edit(env.ctx, id, { status: 'aprobada', scheduled_at: new Date(env.ctx.now().getTime() - 60000).toISOString() });
  await lifecycle.publishDue(env.ctx);
  assert.equal(env.ctx.store.getItem(id)?.status, 'publicada');
  assert.equal(env.published.length, 1);
  assert.equal(env.published[0].format, 'story');
  assert.match(env.published[0].mediaUrls[0], /\.mp4$/);
  assert.equal(env.linkedin.published.length, 0);
}

test('story desde un video: se confirma sin volver a subirlo, el productor compone sobre la grabación y sale como story de Instagram', async () => {
  const env = await world();
  // Con LinkedIn conectado el video saldría también ahí y la story no cabe en LinkedIn: aquí solo Instagram.
  env.ctx.store.disconnectChannel(SQUAI.id, 'linkedin');
  const created = await env.request('/api/items/from-video?name=clip.mov&profile=squai', video());
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as ItemView;
  await env.ctx.queue.work();
  assert.equal(env.ctx.store.getItem(id)?.status, 'preproduccion');
  const approved = await env.request(`/api/items/${id}/approve`, { method: 'POST' });
  assert.equal(approved.status, 200, await approved.clone().text());
  assert.equal(((await approved.json()) as ItemView).status, 'produciendo');
  await env.ctx.queue.work();
  assertComposedAsStory(env, env.ctx.store.getItem(id) as Item);
  await assertPublishedAsStory(env, id);
});

test('story de video sin grabar: la persona consulta el guion mientras espera y al subir el video se compone sobre él', async () => {
  const env = await world();
  const item = lifecycle.create(env.ctx, { title: 'Detrás de cámara', format: 'story', story_material: 'video', service: 'One', cta: 'Diagnóstico' });
  lifecycle.requestRun(env.ctx, 'produce', item.id);
  await env.ctx.queue.work();
  assert.equal(env.ctx.store.getItem(item.id)?.status, 'preproduccion');
  const approved = await env.request(`/api/items/${item.id}/approve`, { method: 'POST' });
  assert.equal(approved.status, 200, await approved.clone().text());
  assert.equal(((await approved.json()) as ItemView).status, 'esperando-material');
  const waiting = (await (await env.request(`/api/items/${item.id}`)).json()) as ItemView;
  assert.equal(waiting.spec?.script, reelProposal.script, 'el guion para grabar');
  const uploaded = await env.request(`/api/items/${item.id}/footage?name=a.mov`, video());
  assert.equal(uploaded.status, 200, await uploaded.clone().text());
  await env.ctx.queue.work();
  assertComposedAsStory(env, env.ctx.store.getItem(item.id) as Item);
  assert.ok(env.productor[0].prompt.includes('Guion aprobado'));
  await assertPublishedAsStory(env, item.id);
});

test('el selector de la story decide su material: la de video recibe el video grabado y no una foto; la de foto, al revés', async () => {
  const { ctx } = setup(async () => structuredClone(reelProposal));
  activate(ctx);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const send = (method: string, path: string, body?: BodyInit) => app.request(path, { method, headers, body });
  const created = await send('POST', '/api/items', JSON.stringify({ profile_id: 'squai', title: 'Detrás de cámara', format: 'story', story_material: 'video', service: 'One' }));
  assert.equal(created.status, 201);
  const story = (await created.json()) as ItemView;
  assert.equal(story.allowed.footage, true);
  assert.equal((await send('POST', `/api/items/${story.id}/photo?name=foto.png`, 'png')).status, 400);
  const uploaded = await send('POST', `/api/items/${story.id}/footage?name=clip.mov`, 'video');
  assert.equal(uploaded.status, 200);
  assert.equal(((await uploaded.json()) as ItemView).footage, `${story.id}/material-original.mov`);

  // La story de foto no admite video grabado; al cambiar el selector pasa a esperar el suyo.
  const foto = lifecycle.create(ctx, { title: 'El equipo', format: 'story', service: 'One' });
  assert.equal((await send('POST', `/api/items/${foto.id}/footage?name=clip.mov`, 'video')).status, 400);
  assert.equal((await send('PATCH', `/api/items/${foto.id}`, JSON.stringify({ story_material: 'video' }))).status, 200);
  lifecycle.requestRun(ctx, 'produce', foto.id);
  while (await ctx.queue.work());
  assert.equal(lifecycle.approve(ctx, foto.id).status, 'esperando-material');
});

test('un video de story fuera del rango avisa con el rango de la story de video y se usa entero', async () => {
  const { ctx } = setup(async () => structuredClone(reelProposal));
  ctx.media.normalize = async (source, target) => {
    copyFileSync(source, target);
    return 100.5;
  };
  const story = lifecycle.create(ctx, { title: 'x', format: 'story', story_material: 'video', service: 'One' });
  await lifecycle.replaceFootage(ctx, story.id, () => mediaFolder(ctx.config).saveFootage(story.id, '.mov', new Blob(['video']).stream() as ReadableStream));
  await produceNew(ctx, story.id);
  assert.equal(ctx.store.getItem(story.id)?.status, 'revision');
  assert.ok(ctx.store.listEvents(story.id).some(({ detail }) => detail === 'El video dura 100,5 s, fuera del rango de 15 a 90 s de la story de video: se usa entero.'));
});
