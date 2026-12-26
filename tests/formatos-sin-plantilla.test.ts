import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { ItemEvent, ItemView } from '../src/server/domain.ts';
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

/** Quita las plantillas de carrusel del perfil: la propia y la editorial, que también es de post. */
function removeCarousel(ctx: ReturnType<typeof setup>['ctx']): void {
  ctx.workspace.profile('squai').remove('templates', 'carrusel-squai.html');
  ctx.workspace.profile('squai').remove('templates', 'editorial.html');
}

test('una pieza de un formato sin plantilla se produce como cualquier otra, sin avisos', async () => {
  const { get, send, ctx } = await harness(async () => structuredClone(proposal));
  removeCarousel(ctx);
  activate(ctx);
  const created = await send('POST', '/api/items', { profile_id: 'squai', title: 'Sin plantilla', format: 'carrusel' });
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as ItemView;
  while (await ctx.queue.work());
  const item = await get<ItemView & { events: ItemEvent[] }>(`/api/items/${id}`);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(item.assets.length, proposal.slides.length);
  assert.deepEqual(item.events.filter((event) => event.kind === 'aviso'), []);
});

test('el planner propone cualquier formato que se sepa producir, tenga o no plantilla', async () => {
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

  assert.match(prompts[0], /\nFormatos: post, carrusel, reel \([^)]+\), motion \([^)]+\), story \([^)]+\)\.\n/);
  assert.deepEqual(ctx.store.listItems().map((item) => item.title).sort(), ['Idea carrusel', 'Idea post']);
});

test('la vista previa de un template usa los tokens del perfil del template', async () => {
  const { send, ctx } = await harness();
  profiles.create(ctx, { name: 'Acme', type: 'empresa', copyFrom: 'squai' });
  const acme = ctx.workspace.profile('acme');
  acme.write('templates', 'tokens.css', ':root { --acme-tinta: #123456; }\n', 'archivos');
  const editorial = acme.read('templates', 'editorial.html') as string;
  const preview = (await (await send('POST', '/api/templates/preview', { content: editorial, service: '', profile: 'acme' })).json()) as {
    slides: string[];
  };
  assert.match(preview.slides[0], /--acme-tinta/);
  const squai = (await (await send('POST', '/api/templates/preview', { content: editorial, service: '', profile: 'squai' })).json()) as { slides: string[] };
  assert.doesNotMatch(squai.slides[0], /--acme-tinta/);

  assert.equal((await send('POST', '/api/templates/preview', { content: editorial, profile: 'nadie' })).status, 404);
});
