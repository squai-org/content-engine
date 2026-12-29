import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import type { Item, ItemView, Usage } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { activate, copies, login, setup } from './support.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('imagen')]);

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

/** Lo que responde el planner por pieza al mirar la foto: todo lo que le falta a la pieza, su fecha y el texto para la foto. */
const pieza = (scheduled_at: string) => ({
  title: 'El equipo en la oficina',
  message: 'Así trabajamos en equipo.',
  pillar: 'Educación',
  format: 'story',
  service: 'One',
  funnel: 'TOFU',
  cta: '',
  hook: '',
  situation: '',
  scheduled_at,
  kicker: '',
  text: 'Así trabajamos en [[equipo]]',
  body: 'Sin humo.',
  copies: copies('Copy que propone el planner desde la foto.'),
});

const events = (ctx: Context, id: string) => ctx.store.listEvents(id).map((event) => `${event.kind}: ${event.detail}`);

// Domingo 15 de noviembre de 2026, 18:30 en Bogotá. Los horarios del perfil: lunes y miércoles a las 09:00.
const NOW = '2026-11-15T23:30:00Z';
const MONDAY = '2026-11-16T14:00:00.000Z';
const WEDNESDAY = '2026-11-18T14:00:00.000Z';

async function world(answers: (input: ExecutorInput, call: number) => unknown = () => pieza('2026-11-18T09:00:00-05:00')) {
  const planner: ExecutorInput[] = [];
  const others: ExecutorInput[] = [];
  const result = setup(async (input) => {
    if (input.agent === 'planner') {
      planner.push(input);
      input.onUsage?.(usage(0.2));
      return answers(input, planner.length);
    }
    others.push(input);
    // El productor solo compone sobre la foto: el texto ya lo aprobó la persona.
    return {};
  }, {}, { composes: true });
  result.clock.set(NOW);
  activate(result.ctx);
  const app = createApp(result.ctx);
  const cookie = await login(app);
  const request = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
  await request('/api/profiles/squai/planning', {
    method: 'PUT',
    body: JSON.stringify({ pieces: 3, slots: [{ weekday: 1, time: '09:00' }, { weekday: 3, time: '09:00' }] }),
  });
  result.ctx.store.createItem({ title: 'Ya programada', format: 'post', scheduled_at: MONDAY });
  const upload = (name = 'foto.png', profile = 'squai') => request(`/api/items/from-photo?name=${name}&profile=${profile}`, { method: 'POST', body: PNG });
  return { ...result, planner, others, request, upload };
}

/** Sube la foto y deja que el planner complete la pieza. */
async function planned(w: Awaited<ReturnType<typeof world>>): Promise<Item> {
  const { id } = (await (await w.upload()).json()) as ItemView;
  await w.ctx.queue.work();
  return w.ctx.store.getItem(id) as Item;
}

test('una pieza nace de una foto sin título: el planner mira la foto y completa campos, texto, copy y fecha', async () => {
  const w = await world();
  const { ctx, planner, upload } = w;

  const created = await upload();
  assert.equal(created.status, 201);
  const nueva = (await created.json()) as ItemView;
  assert.equal(nueva.title, '');
  assert.equal(nueva.status, 'preproduccion');
  assert.equal(nueva.format, 'story');
  assert.equal(nueva.story_material, 'foto');
  const [plan] = ctx.store.listItemJobs(nueva.id);
  assert.equal(plan.action, 'plan');
  assert.equal(plan.agent, 'planner');

  await ctx.queue.work();
  const completa = ctx.store.getItem(nueva.id) as Item;
  assert.equal(completa.status, 'preproduccion');
  assert.equal(completa.title, 'El equipo en la oficina');
  assert.equal(completa.message, 'Así trabajamos en equipo.');
  assert.equal(completa.pillar, 'Educación');
  assert.equal(completa.scheduled_at, WEDNESDAY);
  assert.deepEqual(completa.spec?.slides.map(({ title, body }) => ({ title, body })), [{ title: 'Así trabajamos en [[equipo]]', body: 'Sin humo.' }]);
  assert.equal(ctx.store.listPublications(nueva.id)[0].copy, 'Copy que propone el planner desde la foto.');
  assert.ok(events(ctx, nueva.id).some((event) => event.startsWith('planner: ') && event.includes('foto')));

  // El planner recibe la foto para mirarla, no una transcripción.
  const [input] = planner;
  assert.match(input.prompt, /Read/);
  assert.doesNotMatch(input.prompt, /corto y, si suman|no repita su composición/);
  assert.ok(input.prompt.includes(completa.footage.split('/').pop() as string), 'el prompt nombra la foto');
  assert.ok(input.dirs?.length, 'el planner puede leer la carpeta de la foto');
  assert.doesNotMatch(input.prompt, /Transcripción/);
});

test('producir la imagen: aprobar encola la producción con la foto como material y el texto aprobado encima', async () => {
  const w = await world();
  const { ctx, request, rendered, others } = w;
  const pieza = await planned(w);
  const view = (await (await request(`/api/items/${pieza.id}`)).json()) as ItemView;
  assert.equal(view.allowed.approve, true);
  assert.equal(view.allowed.as_is, true, 'en preproducción se elige producir o solo refinar');

  const approved = await request(`/api/items/${pieza.id}/approve`, { method: 'POST' });
  assert.equal(approved.status, 200);
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'produciendo', 'la foto ya está: no espera material');
  assert.ok(ctx.store.listItemJobs(pieza.id).some((job) => job.action === 'produce' && job.status === 'queued'));

  await ctx.queue.work();
  const producida = ctx.store.getItem(pieza.id) as Item;
  assert.equal(producida.status, 'revision');
  assert.equal(producida.iteration, 1);
  assert.equal(producida.assets.length, 1);
  assert.equal(others.length, 1, 'el productor solo compone sobre la foto');
  const last = rendered[rendered.length - 1];
  assert.match(last.html, /Así trabajamos en/);
  assert.deepEqual(readFileSync(join(others[0].writable as string, 'foto/persona.png')), PNG);
  assert.equal(ctx.store.listPublications(pieza.id)[0].copy, 'Copy que propone el planner desde la foto.');
});

test('solo refinar: la persona corrige la información y aprueba; la pieza va a revisión con la foto original como lámina, sin producción', async () => {
  const w = await world();
  const { ctx, request, rendered, others } = w;
  const pieza = await planned(w);

  const refined = await request(`/api/items/${pieza.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Nuestro equipo', message: 'Un día en la oficina.' }),
  });
  assert.equal(refined.status, 200);
  const approved = await request(`/api/items/${pieza.id}/approve-as-is`, { method: 'POST' });
  assert.equal(approved.status, 200);

  const revisada = ctx.store.getItem(pieza.id) as Item;
  assert.equal(revisada.status, 'revision');
  assert.equal(revisada.iteration, 1);
  assert.ok(revisada.approved_at);
  assert.equal(revisada.title, 'Nuestro equipo');
  assert.equal(revisada.assets.length, 1);
  assert.deepEqual(revisada.spec?.slides, [], 'la foto va sola, sin texto encima');
  assert.ok(!ctx.store.listItemJobs(pieza.id).some((job) => job.action === 'produce'), 'sin producción');
  assert.equal(others.length, 0, 'ningún agente compone sobre la foto');
  const last = rendered[rendered.length - 1];
  assert.match(last.html, /data:image\/png;base64,/);
  assert.doesNotMatch(last.html, /Así trabajamos en|class="texto"/);
  assert.equal(last.path, mediaFolder(ctx.config).path(revisada.assets[0]));
  assert.equal(ctx.store.listPublications(pieza.id)[0].copy, 'Copy que propone el planner desde la foto.');
  assert.ok(events(ctx, pieza.id).includes('estado: preproduccion → revision'));

  // Solo se aprueba tal cual en preproducción.
  assert.equal((await request(`/api/items/${pieza.id}/approve-as-is`, { method: 'POST' })).status, 409);

  // Se publica la foto sola, como lámina de la story.
  const when = new Date(ctx.now().getTime() - 60000).toISOString();
  const lista = await request(`/api/items/${pieza.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'aprobada', scheduled_at: when }),
  });
  assert.equal(lista.status, 200);
  await lifecycle.publishDue(ctx);
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'publicada');
  assert.deepEqual(w.published[0].mediaUrls.map((url) => url.replace(/publica\/[^/]+\//, '')), [`https://ce.test/media/${revisada.assets[0]}`]);
});

test('una entrada inválida no crea una pieza huérfana y una pieza sin foto no se aprueba tal cual', async () => {
  const { ctx, upload, request } = await world();
  const before = ctx.store.listItems().length;
  assert.equal((await upload('notas.txt')).status, 400);
  assert.equal((await upload('clip.mov')).status, 400, 'un video no es una foto');
  assert.equal((await upload('foto.png', 'nadie')).status, 400);
  assert.equal(ctx.store.listItems().length, before);
  assert.equal(ctx.store.listJobs().length, 0);

  // Una story preproducida que todavía espera su foto solo se aprueba para producirse cuando llegue.
  const story = lifecycle.create(ctx, { title: 'El equipo', format: 'story', service: 'One' });
  ctx.store.updateItem(story.id, { spec: { template: '', slides: [{ kicker: '', title: 'Hola', body: '', note: '', source: '' }], script: '', rules: [] } });
  ctx.store.setStatus(story.id, 'preproduccion', null);
  const view = (await (await request(`/api/items/${story.id}`)).json()) as ItemView;
  assert.equal(view.allowed.approve, true);
  assert.equal(view.allowed.as_is, false);
  assert.equal((await request(`/api/items/${story.id}/approve-as-is`, { method: 'POST' })).status, 409);
  assert.equal(ctx.store.getItem(story.id)?.status, 'preproduccion');
});
