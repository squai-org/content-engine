import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { ctaWordViolations } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { activate, login, proposal, reach, setup } from './support.ts';

test('reglas de la palabra de CTA', () => {
  assert.deepEqual(ctaWordViolations('AGENTE', ['PROMPT', 'GUIA']), []);
  assert.equal(ctaWordViolations('', []).length, 1);
  assert.equal(ctaWordViolations('dos palabras', []).length, 1);
  const repeated = ctaWordViolations('agénte', ['PROMPT', 'AGENTE']);
  assert.equal(repeated.length, 1);
  assert.match(repeated[0], /AGENTE/);
});

test('la propuesta del productor trae la palabra de CTA y la API la devuelve', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return { ...proposal, cta_word: 'Agénte' };
  });
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  activate(ctx);
  const created = await app.request('/api/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profile_id: 'squai', title: 'Mito del reemplazo', format: 'carrusel' }),
  });
  const { id, cta_word, conversions } = (await created.json()) as Record<string, unknown>;
  assert.equal(cta_word, '');
  assert.equal(conversions, null);

  await ctx.queue.work();
  assert.match(prompts[0] ?? '', /cta_word/);
  const item = (await (await app.request(`/api/items/${id}`, { headers })).json()) as Record<string, unknown>;
  assert.equal(item.cta_word, 'AGENTE');
  assert.equal(item.conversions, null);
});

test('una palabra de CTA repetida en las últimas piezas provoca un reintento con el motivo', async () => {
  const prompts: string[] = [];
  const words = ['Agente', 'Guía'];
  const { ctx } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return { ...proposal, cta_word: words[prompts.length - 1] };
  });
  const earlier = ctx.store.createItem({ title: 'Anterior' });
  ctx.store.updateItem(earlier.id, { cta_word: 'AGENTE', scheduled_at: ctx.now().toISOString() });

  const item = lifecycle.create(ctx, { title: 'Nueva', format: 'carrusel' });
  await ctx.queue.work();

  assert.match(prompts[0], /No repitas las de las últimas piezas: AGENTE/);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /La palabra de CTA AGENTE ya se usó/);
  const saved = ctx.store.getItem(item.id);
  assert.equal(saved?.status, 'revision');
  assert.equal(saved?.cta_word, 'GUIA');
});

test('una pieza puede conservar su palabra al revisarse y no se compara consigo misma', async () => {
  const { ctx } = setup(async () => ({ ...proposal, cta_word: 'Agente', learning: '' }));
  const item = await reach(ctx, 'revision', { title: 'x', format: 'carrusel' });
  assert.equal(item.cta_word, 'AGENTE');
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'general', text: 'Más corto.' }], status: 'ajustes' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

test('las conversiones se cargan a mano solo en una pieza publicada', async () => {
  const { ctx, instagram } = setup(async () => ({ ...proposal, cta_word: 'Agente' }));
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const patch = (id: string, body: object) =>
    app.request(`/api/items/${id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });

  const item = await reach(ctx, 'aprobada', undefined, new Date(ctx.now().getTime() - 60000).toISOString());
  const early = await patch(item.id, { conversions: 3 });
  assert.equal(early.status, 409);

  instagram.connected = true;
  await lifecycle.publishDue(ctx);
  assert.equal(ctx.store.getItem(item.id)?.status, 'publicada');

  const saved = await patch(item.id, { conversions: 7 });
  assert.equal(saved.status, 200);
  assert.equal(((await saved.json()) as { conversions: number }).conversions, 7);
  const read = (await (await app.request(`/api/items/${item.id}`, { headers })).json()) as Record<string, unknown>;
  assert.equal(read.conversions, 7);
  assert.equal(read.cta_word, 'AGENTE');

  assert.equal((await patch(item.id, { conversions: -1 })).status, 400);
  assert.equal((await patch(item.id, { conversions: 2.5 })).status, 400);
  const cleared = await patch(item.id, { conversions: null });
  assert.equal(((await cleared.json()) as { conversions: number | null }).conversions, null);
});
