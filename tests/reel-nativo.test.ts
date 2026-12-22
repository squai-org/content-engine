import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Item, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, copies, login, reelProposal, setup, transcript } from './support.ts';

/** Lo que escribiría el productor sobre la grabación: dos cortes del mismo video con su voz y un subtítulo. */
const HTML = '<!doctype html><html><head></head><body><div data-composition-id="root">' +
  '<video id="a" src="grabacion/video.mp4" data-start="0" data-media-start="1" data-duration="4" data-has-audio="true"></video>' +
  '<video id="b" src="grabacion/video.mp4" data-start="4" data-media-start="7" data-duration="6" data-has-audio="true"></video>' +
  '<p class="subtitulo">Sabes qué es un agente</p></div></body></html>';

type Answer = { copies: ReturnType<typeof copies>; revision: string };

/** Lo que responde el planner por pieza al nacer de un video. */
const pieza = {
  title: 'Qué es un agente',
  message: 'Un agente decide solo qué hacer.',
  pillar: 'Educación',
  format: 'reel',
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
 * Un perfil con la composición nativa del reel grabado (actualizaciones 144 y 146), un productor falso que escribe en
 * su carpeta y una API autenticada. Normalizar el video lo copia, como haría FFmpeg.
 */
async function world(write: (input: ExecutorInput, turn: number) => Answer = (input) => {
  writeFileSync(join(input.writable as string, 'index.html'), HTML);
  return { copies: copies('Copy final del reel'), revision: 'Revisé cortes, voz y subtítulos.' };
}) {
  const productor: ExecutorInput[] = [];
  const others: ExecutorInput[] = [];
  const env = setup(async (input) => {
    const skills = (input.schema as { properties?: { skills?: { properties: Record<string, { properties: { option: { enum: string[] } } }> } } }).properties?.skills;
    if (skills) return { skills: Object.fromEntries(Object.entries(skills.properties).map(([category, schema]) => [category, { option: schema.properties.option.enum[0], reason: 'La idea lo pide.' }])) };
    if (input.writable) {
      productor.push(input);
      return write(input, productor.length);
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
  applyWorkspaceUpdates(env.ctx, WORKSPACE_UPDATES.filter((update) => update.number === 144 || update.number === 146));
  const app = createApp(env.ctx);
  const cookie = await login(app);
  const request = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
  await request('/api/planning', { method: 'PUT', body: JSON.stringify({ pieces: 3, slots: [{ weekday: 3, time: '09:00' }] }) });
  return { ...env, productor, others, request };
}

const video = () => ({ method: 'POST', body: new Blob(['grabacion de la persona']).stream(), duplex: 'half' }) as RequestInit;

/** La grabación y su transcripción están en la carpeta del productor, que es la que se renderizó. */
function assertComposedOnRecording(env: Awaited<ReturnType<typeof world>>, item: Item) {
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(item.iteration, 1);
  assert.equal(env.productor.length, 1);
  const folder = env.productor[0].writable as string;
  // La grabación normalizada, tal cual, y la transcripción local con tiempos por palabra.
  assert.equal(readFileSync(join(folder, 'grabacion', 'video.mp4'), 'utf8'), 'grabacion de la persona');
  const words = JSON.parse(readFileSync(join(folder, 'grabacion', 'transcripcion.json'), 'utf8')) as { duration: number; words: typeof transcript };
  assert.deepEqual(words.words, transcript);
  assert.equal(words.duration, 12);
  assert.ok(env.productor[0].prompt.includes('grabacion/video.mp4'));
  assert.ok(env.productor[0].prompt.includes('grabacion/transcripcion.json'));
  // El productor recibe las skills de la composición sobre la grabación.
  assert.match(env.productor[0].prompt, /composicion-hyperframes/);
  assert.match(env.productor[0].prompt, /edicion-hyperframes/);
  // Sin consola ni red.
  for (const tool of ['Bash', 'WebFetch', 'WebSearch']) assert.ok(!env.productor[0].tools.includes(tool), tool);
  // El render toma la carpeta tal cual: el montaje y la mezcla son los del productor.
  assert.equal(env.folderRenders.length, 1);
  assert.equal(env.folderRenders[0].html, HTML);
  assert.match(item.assets[0], /\.mp4$/);
  assert.ok(existsSync(join(env.ctx.config.dataDir, 'media', item.assets[0])));
  // Sin plantilla, boceto, plan de edición pedido en la producción, animador ni revisor.
  assert.equal(env.compositions.length, 0);
  assert.equal(env.sheets.length, 0);
  assert.equal(item.spec?.sketch, undefined);
  assert.equal(item.spec?.template ?? '', '');
  assert.ok(!env.others.some((input) => 'graphics' in ((input.schema as { properties?: object }).properties ?? {})), 'no se pide un plan JSON');
  assert.equal(env.ctx.store.listPublications(item.id)[0].copy, 'Copy final del reel');
  // El progreso del render se ve en la ejecución.
  const steps = env.ctx.store.listItemJobs(item.id).flatMap((job) => env.ctx.store.listJobEvents(job.id).map((event) => event.name));
  assert.ok(steps.some((name) => /^Render \d+%$/.test(name)), steps.join(', '));
}

test('idea desde video: se aprueba sin música y el productor compone sobre la grabación hasta el MP4 en revisión', async () => {
  const env = await world();
  const created = await env.request('/api/items/from-video?name=clip.mov&profile=squai', video());
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as ItemView;
  await env.ctx.queue.work();
  assert.equal(env.ctx.store.getItem(id)?.status, 'preproduccion');
  const approved = await env.request(`/api/items/${id}/approve`, { method: 'POST' });
  assert.equal(approved.status, 200, await approved.clone().text());
  assert.equal(((await approved.json()) as ItemView).status, 'produciendo');
  await env.ctx.queue.work();
  assertComposedOnRecording(env, env.ctx.store.getItem(id) as Item);
});

test('grabación subida tras confirmar: el reel espera su video y al subirlo se compone sobre él', async () => {
  const env = await world();
  const item = lifecycle.create(env.ctx, { title: 'Una idea', format: 'reel', service: 'One', cta: 'Diagnóstico' });
  lifecycle.requestRun(env.ctx, 'produce', item.id);
  await env.ctx.queue.work();
  assert.equal(env.ctx.store.getItem(item.id)?.status, 'preproduccion');
  const approved = await env.request(`/api/items/${item.id}/approve`, { method: 'POST' });
  assert.equal(approved.status, 200, await approved.clone().text());
  assert.equal(((await approved.json()) as ItemView).status, 'esperando-material');
  const uploaded = await env.request(`/api/items/${item.id}/footage?name=a.mov`, video());
  assert.equal(uploaded.status, 200, await uploaded.clone().text());
  await env.ctx.queue.work();
  assertComposedOnRecording(env, env.ctx.store.getItem(item.id) as Item);
  // El guion aprobado llega al productor.
  assert.ok(env.productor[0].prompt.includes('Guion aprobado'));
});

test('una corrección técnica: el render falla, el productor recibe el diagnóstico y corrige su carpeta', async () => {
  const env = await world((input, turn) => {
    writeFileSync(join(input.writable as string, 'index.html'), turn === 1 ? HTML.replace(' data-has-audio="true"', '') : HTML);
    return { copies: copies('Copy final del reel'), revision: 'ok' };
  });
  env.failRender((html) => (html.includes('data-has-audio') && (html.match(/data-has-audio/g) ?? []).length === 2 ? null : 'video_missing_muted: un <video> sin data-has-audio'));
  const created = await env.request('/api/items/from-video?name=clip.mov&profile=squai', video());
  const { id } = (await created.json()) as ItemView;
  await env.ctx.queue.work();
  await env.request(`/api/items/${id}/approve`, { method: 'POST' });
  await env.ctx.queue.work();
  const item = env.ctx.store.getItem(id) as Item;
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(env.productor.length, 2);
  assert.match(env.productor[1].prompt, /video_missing_muted/);
  // Corrige sobre la misma carpeta, que conserva la grabación.
  assert.equal(env.productor[1].writable, env.productor[0].writable);
  assert.ok(existsSync(join(env.productor[1].writable as string, 'grabacion', 'video.mp4')));
});

test('un ajuste sobre el reel lo hace el mismo productor en su carpeta, con la grabación', async () => {
  const env = await world();
  const created = await env.request('/api/items/from-video?name=clip.mov&profile=squai', video());
  const { id } = (await created.json()) as ItemView;
  await env.ctx.queue.work();
  await env.request(`/api/items/${id}/approve`, { method: 'POST' });
  await env.ctx.queue.work();
  lifecycle.edit(env.ctx, id, { annotations: [{ target: 'general', text: 'Corta la pausa del inicio' }] });
  lifecycle.requestRun(env.ctx, 'revise', id);
  await env.ctx.queue.work();
  const revised = env.ctx.store.getItem(id) as Item;
  assert.equal(revised.status, 'revision', revised.error ?? '');
  assert.equal(revised.iteration, 2);
  assert.equal(env.productor.length, 2);
  assert.equal(env.productor[1].writable, env.productor[0].writable);
  assert.match(env.productor[1].prompt, /Corta la pausa del inicio/);
  assert.equal(env.compositions.length, 0);
});

test('sin la actualización 146 el reel grabado sigue el camino anterior', async () => {
  const env = await world();
  revertWorkspaceUpdate(env.ctx, 146);
  const item = lifecycle.create(env.ctx, { title: 'Una idea', format: 'reel', service: 'One', cta: 'Diagnóstico' });
  lifecycle.requestRun(env.ctx, 'produce', item.id);
  await env.ctx.queue.work();
  assert.throws(() => lifecycle.approve(env.ctx, item.id), /música/);
  assert.equal(env.productor.length, 0);
});
