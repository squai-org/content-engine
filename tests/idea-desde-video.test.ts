import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import { carriesMusic, type Item, type ItemView, type Job, type Usage, type Word } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { activate, copies, login, reelProposal, setup } from './support.ts';

const usage = (cost_usd: number): Usage => ({
  cost_usd,
  input_tokens: 10,
  output_tokens: 5,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  turns: 1,
  duration_ms: 100,
  session_id: 's',
});

/** Lo que responde el planner por pieza: todo lo que le falta a la pieza y su fecha. */
const pieza = (scheduled_at: string) => ({
  title: 'Qué es un agente',
  message: 'Un agente decide solo qué hacer.',
  pillar: 'Educación',
  format: 'reel',
  service: 'One',
  funnel: 'TOFU',
  cta: '',
  hook: '',
  situation: '',
  scheduled_at,
  script: 'Sabes qué es un agente. Es un proceso con inteligencia artificial que decide solo.',
  copies: copies('Copy que propone el planner desde el video.'),
});
const events = (ctx: Context, id: string) => ctx.store.listEvents(id).map((event) => `${event.kind}: ${event.detail}`);

// Domingo 15 de noviembre de 2026, 18:30 en Bogotá. Los horarios del perfil: lunes y miércoles a las 09:00.
const NOW = '2026-11-15T23:30:00Z';
const MONDAY = '2026-11-16T14:00:00.000Z';
const WEDNESDAY = '2026-11-18T14:00:00.000Z';

async function world(answers: (input: ExecutorInput, call: number) => unknown, transcribe?: () => Promise<Word[]>) {
  const prompts: string[] = [];
  const composed: string[] = [];
  const result = setup(async (input) => {
    if (input.agent === 'planner') {
      prompts.push(input.prompt);
      input.onUsage?.(usage(0.25));
      return answers(input, prompts.length);
    }
    if (input.writable) composed.push(input.prompt);
    return structuredClone(reelProposal);
  }, {}, transcribe ? { transcribe } : {});
  result.clock.set(NOW);
  activate(result.ctx);
  const app = createApp(result.ctx);
  const cookie = await login(app);
  const request = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
  await request('/api/profiles/squai/planning', {
    method: 'PUT',
    body: JSON.stringify({ pieces: 3, slots: [{ weekday: 1, time: '09:00' }, { weekday: 3, time: '09:00' }] }),
  });
  // El lunes ya está ocupado por otra pieza del perfil.
  result.ctx.store.createItem({ title: 'Ya programada', format: 'post', scheduled_at: MONDAY });
  const upload = (name = 'clip.mov', profile = 'squai') =>
    request(`/api/items/from-video?name=${name}&profile=${profile}`, { method: 'POST', body: new Blob(['video']).stream(), duplex: 'half' } as RequestInit);
  return { ...result, prompts, composed, request, upload };
}

test('una pieza nace de un video sin título: el planner por pieza la completa, la ubica en un hueco libre y al aprobar se produce sin esperar material', async () => {
  const { ctx, folderRenders, prompts, composed, request, upload } = await world(() => pieza('2026-11-18T09:00:00-05:00'));

  // Un respaldo puede traer de vuelta las listas de antes: no llegan al planner.
  writeFileSync(join(ctx.workspace.root, 'bases/perfiles/squai/taxonomia.json'), JSON.stringify({ pillars: ['Pilar del catálogo antiguo'], hooks: ['Gancho del catálogo antiguo'] }));
  const created = await upload();
  assert.equal(created.status, 201);
  const nueva = (await created.json()) as ItemView;
  assert.equal(nueva.title, '');
  assert.equal(nueva.status, 'preproduccion');
  assert.equal(nueva.format, 'reel');
  const [plan] = ctx.store.listItemJobs(nueva.id);
  assert.equal(plan.action, 'plan', 'el planner por pieza es una ejecución de la cola');
  assert.equal(plan.agent, 'planner');

  await ctx.queue.work();
  const completa = ctx.store.getItem(nueva.id) as Item;
  assert.equal(completa.status, 'preproduccion');
  assert.equal(completa.title, 'Qué es un agente');
  assert.equal(completa.message, 'Un agente decide solo qué hacer.');
  assert.equal(completa.pillar, 'Educación');
  assert.equal(completa.service, 'One');
  assert.equal(completa.funnel, 'TOFU');
  assert.equal(completa.scheduled_at, WEDNESDAY);
  assert.match(completa.spec?.script ?? '', /proceso con inteligencia artificial/);
  assert.equal(ctx.store.listPublications(nueva.id)[0].copy, 'Copy que propone el planner desde el video.');
  assert.ok(events(ctx, nueva.id).some((event) => event.startsWith('planner: ')));

  // El planner recibe la transcripción con tiempos, la estrategia y solo los huecos libres, sin listas que llenar.
  assert.match(prompts[0], /1\.00\tSabes/);
  assert.match(prompts[0], /Entender la IA \(sin jerga\)/, 'la estrategia sí puede nombrar sus pilares');
  assert.doesNotMatch(prompts[0], /Pilar del catálogo antiguo|Gancho del catálogo antiguo/);
  assert.match(prompts[0], /miércoles 2026-11-18 09:00: 2026-11-18T14:00:00\.000Z/);
  assert.doesNotMatch(prompts[0], /lunes 2026-11-16 09:00/, 'el lunes ya está ocupado');

  // Su costo queda en la pieza como cualquier ejecución.
  const detail = (await (await request(`/api/items/${nueva.id}`)).json()) as ItemView & { cost: Usage };
  assert.equal(detail.cost.cost_usd, 0.25);

  // La persona puede mover la fecha propuesta.
  const moved = await request(`/api/items/${nueva.id}`, { method: 'PATCH', body: JSON.stringify({ scheduled_at: '2026-11-19T15:00:00.000Z' }) });
  assert.equal(moved.status, 200);
  assert.equal(ctx.store.getItem(nueva.id)?.scheduled_at, '2026-11-19T15:00:00.000Z');

  const aprobada = lifecycle.approve(ctx, nueva.id);
  assert.equal(aprobada.status, 'produciendo', 'el video ya está: no espera material');
  await ctx.queue.work();
  const producida = ctx.store.getItem(nueva.id) as Item;
  assert.equal(producida.status, 'revision');
  assert.equal(producida.iteration, 1);
  assert.equal(folderRenders.length, 1);
  assert.ok(composed[0].includes('Copy que propone el planner desde el video.'), 'quien compone recibe el copy aprobado');
  assert.ok(!events(ctx, nueva.id).some((event) => event.includes('esperando-material')));
});

test('si el planner propone una fecha fuera de los huecos libres se le pide otra', async () => {
  const { ctx, prompts, upload } = await world((_input, call) => pieza(call === 1 ? '2026-11-16T09:00:00-05:00' : '2026-11-18T09:00:00-05:00'));
  const { id } = (await (await upload()).json()) as ItemView;
  await ctx.queue.work();
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /hueco libre/);
  assert.equal(ctx.store.getItem(id)?.scheduled_at, WEDNESDAY);
});

test('si la transcripción falla la pieza queda en error con el motivo', async () => {
  const { ctx, clock, prompts, upload } = await world(() => pieza(WEDNESDAY));
  ctx.media.transcribe = async () => {
    throw new Error('whisper no respondió');
  };
  const { id } = (await (await upload()).json()) as ItemView;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await ctx.queue.work();
    clock.advance(60 * 60 * 1000);
  }
  const fallida = ctx.store.getItem(id) as Item;
  assert.equal(fallida.status, 'error');
  assert.match(fallida.error ?? '', /whisper no respondió/);
  assert.equal(prompts.length, 0);
  assert.equal((ctx.store.listItemJobs(id) as Job[])[0].status, 'failed');
});

test('una entrada inválida no crea una pieza huérfana', async () => {
  const { ctx, upload } = await world(() => pieza(WEDNESDAY));
  const before = ctx.store.listItems().length;
  assert.equal((await upload('notas.txt')).status, 400);
  assert.equal((await upload('clip.mov', 'nadie')).status, 400);
  assert.equal(ctx.store.listItems().length, before);
  assert.equal(ctx.store.listJobs().length, 0);
});

test('cuántos huecos libres recibe el planner por pieza sale de la planificación del perfil', async () => {
  const { ctx, prompts, request, upload } = await world(() => pieza('2026-11-18T09:00:00-05:00'));
  assert.equal(ctx.store.getPlanning('squai').piece_slots, 12);
  const saved = await request('/api/profiles/squai/planning', {
    method: 'PUT',
    body: JSON.stringify({ pieces: 3, slots: [{ weekday: 1, time: '09:00' }, { weekday: 3, time: '09:00' }], piece_slots: 1 }),
  });
  assert.equal(saved.status, 200);
  await upload();
  await ctx.queue.work();
  assert.match(prompts[0], /miércoles 2026-11-18 09:00/);
  assert.doesNotMatch(prompts[0], /lunes 2026-11-23 09:00/, 'solo el primer hueco libre');
});

test('desde un video el planner elige entre reel y story de video; la story queda con su video', async () => {
  const schemas: unknown[] = [];
  const { ctx, prompts, upload } = await world((input) => {
    schemas.push(input.schema);
    return { ...pieza('2026-11-18T09:00:00-05:00'), format: 'story' };
  });
  const created = (await (await upload()).json()) as ItemView;
  await ctx.queue.work();

  const format = (schemas[0] as { properties: { format: { enum: string[] } } }).properties.format;
  assert.deepEqual(format.enum, ['reel', 'story']);
  assert.match(prompts[0], /story \(el mismo video, publicado como story de video\)/);
  const completa = ctx.store.getItem(created.id) as Item;
  assert.equal(completa.format, 'story');
  assert.equal(completa.story_material, 'video', 'la story nace del video: es story de video, no de foto');
  assert.equal(completa.status, 'preproduccion');
  assert.ok(carriesMusic(completa), 'la story de video lleva música como el reel');
});

