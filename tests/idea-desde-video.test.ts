import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import * as automations from '../src/server/automations.ts';
import type { Context } from '../src/server/context.ts';
import { carriesMusic, type Item, type ItemView, type Job, type Usage, type Word } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, approveWithMusic, copies, login, reelProposal, setup, transcript } from './support.ts';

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
  cta_word: '',
  copies: copies('Copy que propone el planner desde el video.'),
});

/** El plan de edición del productor sobre el video grabado. */
const edit = {
  copies: copies('Copy que el productor escribe de nuevo.'),
  cta_word: '',
  template: 'componentes.html',
  script: 'Guion del video.',
  trim: { start: 0.5, end: 15 },
  fixes: [],
  graphics: [{ kind: 'tag', text: 'IA', x: 540, y: 500, from: 8, to: 9 }],
  learning: '',
};

const editing = (input: ExecutorInput) => 'graphics' in ((input.schema as { properties?: object }).properties ?? {});
const events = (ctx: Context, id: string) => ctx.store.listEvents(id).map((event) => `${event.kind}: ${event.detail}`);

// Domingo 15 de noviembre de 2026, 18:30 en Bogotá. Los horarios del perfil: lunes y miércoles a las 09:00.
const NOW = '2026-11-15T23:30:00Z';
const MONDAY = '2026-11-16T14:00:00.000Z';
const WEDNESDAY = '2026-11-18T14:00:00.000Z';

async function world(answers: (input: ExecutorInput, call: number) => unknown, transcribe?: () => Promise<Word[]>) {
  const prompts: string[] = [];
  const result = setup(async (input) => {
    const skills = (input.schema as { properties?: { skills?: { properties: Record<string, { properties: { option: { enum: string[] } } }> } } }).properties?.skills;
    // Quien preproduce elige la primera opción de cada función, con su motivo.
    if (skills) return { skills: Object.fromEntries(Object.entries(skills.properties).map(([category, schema]) => [category, { option: schema.properties.option.enum[0], reason: 'La idea lo pide.' }])) };
    if (input.agent === 'planner') {
      prompts.push(input.prompt);
      input.onUsage?.(usage(0.25));
      return answers(input, prompts.length);
    }
    // Una pieza sin gráficos recibe un plan sin ellos.
    const graphics = (input.schema as { properties?: { graphics?: { maxItems?: number } } }).properties?.graphics;
    return editing(input) ? structuredClone(graphics?.maxItems === 0 ? { ...edit, graphics: [] } : edit) : structuredClone(reelProposal);
  }, {}, transcribe ? { transcribe } : {});
  result.clock.set(NOW);
  activate(result.ctx);
  const app = createApp(result.ctx);
  const cookie = await login(app);
  const request = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
  await request('/api/planning', {
    method: 'PUT',
    body: JSON.stringify({ pieces: 3, slots: [{ weekday: 1, time: '09:00' }, { weekday: 3, time: '09:00' }] }),
  });
  // El lunes ya está ocupado por otra pieza del perfil.
  result.ctx.store.createItem({ title: 'Ya programada', format: 'post', scheduled_at: MONDAY });
  const upload = (name = 'clip.mov', profile = 'squai') =>
    request(`/api/items/from-video?name=${name}&profile=${profile}`, { method: 'POST', body: new Blob(['video']).stream(), duplex: 'half' } as RequestInit);
  return { ...result, prompts, request, upload };
}

test('una pieza nace de un video sin título: el planner por pieza la completa, la ubica en un hueco libre y al aprobar se produce sin esperar material', async () => {
  const { ctx, compositions, prompts, request, upload } = await world(() => pieza('2026-11-18T09:00:00-05:00'));
  // Este test mira el render final: el boceto se aprueba solo.
  automations.edit(ctx, 'aprobar-boceto', { enabled: true });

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

  // El planner recibe la transcripción con tiempos, la estrategia, la taxonomía y solo los huecos libres.
  assert.match(prompts[0], /1\.00\tSabes/);
  assert.match(prompts[0], /Pilares:/);
  assert.match(prompts[0], /miércoles 2026-11-18 09:00: 2026-11-18T14:00:00\.000Z/);
  assert.doesNotMatch(prompts[0], /lunes 2026-11-16 09:00/, 'el lunes ya está ocupado');

  // Su costo queda en la pieza como cualquier ejecución.
  const detail = (await (await request(`/api/items/${nueva.id}`)).json()) as ItemView & { cost: Usage };
  assert.equal(detail.cost.cost_usd, 0.25);

  // La persona puede mover la fecha propuesta.
  const moved = await request(`/api/items/${nueva.id}`, { method: 'PATCH', body: JSON.stringify({ scheduled_at: '2026-11-19T15:00:00.000Z' }) });
  assert.equal(moved.status, 200);
  assert.equal(ctx.store.getItem(nueva.id)?.scheduled_at, '2026-11-19T15:00:00.000Z');

  const aprobada = await approveWithMusic(ctx, nueva.id);
  assert.equal(aprobada.status, 'produciendo', 'el video ya está: no espera material');
  await ctx.queue.work();
  const producida = ctx.store.getItem(nueva.id) as Item;
  assert.equal(producida.status, 'revision');
  assert.equal(producida.iteration, 1);
  assert.equal(compositions.length, 1);
  assert.equal(ctx.store.listPublications(nueva.id)[0].copy, 'Copy que propone el planner desde el video.');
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
  const saved = await request('/api/planning', {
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

test('con una sola transcripción la persona cambia el estilo de subtítulos que eligió Claude y la producción no vuelve a transcribir', async () => {
  let transcriptions = 0;
  const { ctx, compositions, upload } = await world(() => pieza(WEDNESDAY), async () => (transcriptions += 1, transcript));
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 140));
  automations.edit(ctx, 'aprobar-boceto', { enabled: true });
  const { id } = (await (await upload()).json()) as ItemView;
  await ctx.queue.work();
  assert.equal(transcriptions, 1, 'el planner por pieza transcribe el video al llegar');
  const subtitles = () => (lifecycle.view(ctx, ctx.store.getItem(id) as Item).skills ?? []).find((choice) => choice.category === 'subtitulos');
  assert.equal(subtitles()?.option, 'subtitulos-editorial');
  assert.match(subtitles()?.reason ?? '', /Claude la eligió según la idea/);

  lifecycle.chooseSkill(ctx, id, 'subtitulos', 'fijo:subtitulos-karaoke');
  assert.equal(subtitles()?.option, 'subtitulos-karaoke');
  lifecycle.approve(ctx, id);
  while (await ctx.queue.work());
  const produced = ctx.store.getItem(id) as Item;
  assert.equal(produced.status, 'revision', produced.error ?? '');
  assert.equal(transcriptions, 1, 'producir con otro estilo usa la misma transcripción');
  const [job] = compositions;
  assert.equal(job.data.edit?.style, 'karaoke');
  // Las palabras son las de la transcripción dentro del corte del plan (0,5 a 15 s): «sola» (15–15,8) queda fuera.
  assert.deepEqual(job.data.edit?.words.map((word) => word.text), transcript.slice(0, -1).map((word) => word.text));
  assert.equal(job.data.edit?.words[0].start, 0.5);
  assert.deepEqual(job.data.plan?.captions, { top: 1420, bottom: 1500 });
});
