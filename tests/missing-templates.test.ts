import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Item, ItemEvent, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { activate, login, proposal, setup } from './support.ts';

const single = { ...proposal, slides: proposal.slides.slice(0, 1) };

async function harness(executor = async () => structuredClone(single) as object) {
  const world = setup(executor);
  const app = createApp(world.ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const get = async <T>(path: string) => (await (await app.request(path, { headers })).json()) as T;
  const send = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers, body: typeof body === 'string' ? body : body === undefined ? undefined : JSON.stringify(body) });
  return { ...world, get, send };
}

test('la API informa los formatos sin plantilla utilizable, con el reel de video grabado aparte', async () => {
  const { get, ctx } = await harness();
  assert.deepEqual((await get<{ missing: unknown[] }>('/api/templates')).missing, []);

  // La story de foto no usa plantilla: sin story.html no falta nada.
  ctx.workspace.remove('templates', 'story.html');
  assert.deepEqual((await get<{ missing: unknown[] }>('/api/templates')).missing, []);

  removeCarousel(ctx);
  assert.deepEqual((await get<{ missing: unknown[] }>('/api/templates')).missing, [{ format: 'carrusel', footage: false }]);

  ctx.workspace.remove('templates', 'video-hyperframes.html');
  assert.deepEqual((await get<{ missing: unknown[] }>('/api/templates')).missing, [
    { format: 'carrusel', footage: false },
    { format: 'reel', footage: true },
  ]);
});

/** Quita las plantillas de carrusel del perfil: la propia y la editorial, que también es de post. */
function removeCarousel(ctx: { workspace: { remove(kind: 'templates', name: string): void } }): void {
  ctx.workspace.remove('templates', 'carrusel-squai.html');
  ctx.workspace.remove('templates', 'editorial.html');
}

type Detail = ItemView & { events: ItemEvent[] };

test('una pieza de un formato sin plantilla se crea como idea, sin ejecución y con el motivo en su historial', async () => {
  const { get, send, ctx } = await harness(async () => structuredClone(proposal));
  const carousel = ctx.workspace.read('templates', 'carrusel-squai.html') as string;
  removeCarousel(ctx);

  activate(ctx);
  const created = await send('POST', '/api/items', { profile_id: 'squai', title: 'Sin plantilla', format: 'carrusel' });
  assert.equal(created.status, 201);
  const item = (await created.json()) as ItemView;
  assert.equal(item.status, 'idea');
  assert.equal(item.missing_template, true);
  assert.deepEqual(item.allowed.runs, []);
  assert.deepEqual(ctx.store.listJobs(), []);
  const { events } = await get<Detail>(`/api/items/${item.id}`);
  assert.deepEqual(
    events.filter((event) => event.kind === 'aviso').map((event) => event.detail),
    ['Formato sin plantilla: el perfil squai no tiene una plantilla para carrusel.'],
  );

  // Cuando aparece la plantilla, se produce a mano.
  assert.equal((await send('PUT', '/api/files/templates/carrusel-squai.html', { content: carousel })).status, 200);
  const ready = await get<ItemView>(`/api/items/${item.id}`);
  assert.equal(ready.missing_template, false);
  assert.deepEqual(ready.allowed.runs, ['produce']);
  assert.equal((await send('POST', `/api/items/${item.id}/run`, { action: 'produce' })).status, 200);
  await ctx.queue.work();
  assert.equal((ctx.store.getItem(item.id) as Item).status, 'revision');
});

test('el planner solo enumera los formatos con plantilla y descarta sus ideas de un formato sin plantilla', async () => {
  const prompts: string[] = [];
  const idea = (format: string, day: number) => ({
    title: `Idea ${format}`,
    message: 'm',
    pillar: 'Anti-humo',
    format,
    service: 'One',
    funnel: 'TOFU',
    cta: 'Lista de espera',
    scheduled_at: `2026-11-${day}T12:00:00-05:00`,
  });
  const { ctx } = await harness(async (input?: { agent: string; prompt: string }) => {
    if (input?.agent !== 'planner') return structuredClone(single);
    prompts.push(input.prompt);
    return { items: [idea('carrusel', 17), idea('post', 18)], research: '' };
  });
  removeCarousel(ctx);
  lifecycle.requestRun(ctx, 'plan', null);
  await ctx.queue.work();

  assert.match(prompts[0], /\nFormatos: post, reel \([^)]+\), motion \([^)]+\), story \([^)]+\)\.\n/);
  assert.deepEqual(ctx.store.listItems().map((item) => [item.title, item.status]), [['Idea post', 'preproduccion']]);
  const plan = ctx.store.listJobs().find((job) => job.action === 'plan');
  const discarded = ctx.store.listJobEvents(plan?.id as string).find((event) => event.name === 'Ideas descartadas');
  assert.match(discarded?.body ?? '', /"Idea carrusel" con formato "carrusel", sin template en Squai/);
});

test('un reel con video grabado sin plantilla de video grabado recibe el mismo tratamiento', async () => {
  const { get, send, ctx } = await harness();
  const video = ctx.workspace.read('templates', 'video-hyperframes.html') as string;
  ctx.workspace.remove('templates', 'video-hyperframes.html');
  const reel = ctx.store.createItem({ title: 'Reel', format: 'reel' });

  const uploaded = await send('POST', `/api/items/${reel.id}/footage?name=a.mov`, 'video');
  assert.equal(uploaded.status, 200);
  const item = (await uploaded.json()) as ItemView;
  assert.equal(item.status, 'idea');
  assert.equal(item.missing_template, true);
  assert.deepEqual(ctx.store.listJobs(), []);
  const { events } = await get<Detail>(`/api/items/${reel.id}`);
  assert.ok(events.some((event) => event.kind === 'aviso' && /reel con video grabado/.test(event.detail)));

  await send('PUT', '/api/files/templates/video-hyperframes.html', { content: video });
  assert.equal((await send('POST', `/api/items/${reel.id}/run`, { action: 'produce' })).status, 200);
  assert.equal(ctx.store.listJobs().length, 1);
});

test('los formatos sin plantilla son los del perfil pedido: un perfil nuevo solo trae el marco del reel animado', async () => {
  const { get, send, ctx } = await harness();
  profiles.create(ctx, { name: 'Acme', type: 'empresa' });
  assert.deepEqual((await get<{ missing: unknown[] }>('/api/templates?profile=acme')).missing, [
    { format: 'post', footage: false },
    { format: 'carrusel', footage: false },
    { format: 'reel', footage: true },
  ]);
  assert.deepEqual((await get<{ missing: unknown[] }>('/api/templates?profile=squai')).missing, []);
  assert.equal((await send('GET', '/api/templates?profile=nadie')).status, 404);
});

test('la vista previa y la muestra de un template usan los tokens del perfil del template', async () => {
  const { send, ctx, compositions } = await harness();
  profiles.create(ctx, { name: 'Acme', type: 'empresa', copyFrom: 'squai' });
  const acme = ctx.workspace.profile('acme');
  acme.write('templates', 'tokens.css', ':root { --acme-tinta: #123456; }\n', 'archivos');
  const editorial = acme.read('templates', 'editorial.html') as string;
  const preview = (await (await send('POST', '/api/templates/preview', { content: editorial, service: '', profile: 'acme' })).json()) as {
    slides: string[];
  };
  assert.match(preview.slides[0], /--acme-tinta/);
  const squai = (await (await send('POST', '/api/templates/preview', { content: editorial, service: '' })).json()) as { slides: string[] };
  assert.doesNotMatch(squai.slides[0], /--acme-tinta/);

  const marco = acme.read('templates', 'reel-marco.html') as string;
  assert.equal((await send('POST', '/api/templates/sample', { content: marco, service: '', profile: 'acme' })).status, 200);
  assert.match(compositions[0].tokens, /--acme-tinta/);
  assert.equal((await send('POST', '/api/templates/preview', { content: editorial, profile: 'nadie' })).status, 404);
});
