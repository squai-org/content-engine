import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { ctaWordViolations, SQUAI } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { activate, fixtureDesignRules, login, proposal, reach, setup } from './support.ts';

const design = fixtureDesignRules();

function setupWithCtaWord(executor: Parameters<typeof setup>[0]) {
  const fixture = setup(executor);
  const { workspace } = fixture.ctx;
  workspace.setTaxonomy({ ...workspace.taxonomy(SQUAI), ctasWithWord: ['Diagnóstico'] }, 'archivos', SQUAI);
  return fixture;
}

test('reglas de la palabra de CTA', () => {
  assert.deepEqual(ctaWordViolations('AGENTE', ['PROMPT', 'GUIA'], design, true), []);
  // Sin palabra es válido: la CTA de la pieza puede no pedirla (enlace, suave o sin CTA).
  assert.deepEqual(ctaWordViolations('', [], design, false), []);
  assert.equal(ctaWordViolations('dos palabras', [], design, true).length, 1);
  const repeated = ctaWordViolations('agénte', ['PROMPT', 'AGENTE'], design, true);
  assert.equal(repeated.length, 1);
  assert.match(repeated[0], /AGENTE/);
});

test('una CTA marcada exige palabra al productor y permite cambiarla al revisar', async () => {
  const prompts: string[] = [];
  const { ctx } = setupWithCtaWord(async ({ prompt }) => {
    prompts.push(prompt);
    return { ...proposal, cta_word: ['', 'guía', 'mapa'][prompts.length - 1], learning: '' };
  });
  const item = await reach(ctx, 'revision', { title: 'Guía', format: 'carrusel', cta: 'Diagnóstico' });
  assert.equal(item.cta_word, 'GUIA');
  assert.match(prompts[1], /Falta la palabra de CTA/);
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'general', text: 'Cambia la palabra a MAPA.' }], status: 'ajustes' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.cta_word, 'MAPA');
});

test('la propuesta del productor trae la palabra de CTA y la API la devuelve', async () => {
  const prompts: string[] = [];
  const { ctx } = setupWithCtaWord(async ({ prompt }) => {
    prompts.push(prompt);
    return { ...proposal, cta_word: 'Agénte' };
  });
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  activate(ctx);
  const created = await app.request('/api/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profile_id: 'squai', title: 'Mito del reemplazo', format: 'carrusel', cta: 'Diagnóstico' }),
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
  const { ctx } = setupWithCtaWord(async ({ prompt }) => {
    prompts.push(prompt);
    return { ...proposal, cta_word: words[prompts.length - 1] };
  });
  const earlier = ctx.store.createItem({ title: 'Anterior' });
  ctx.store.updateItem(earlier.id, { cta_word: 'AGENTE', scheduled_at: ctx.now().toISOString() });

  const item = lifecycle.create(ctx, { title: 'Nueva', format: 'carrusel', cta: 'Diagnóstico' });
  await ctx.queue.work();

  assert.match(prompts[0], /No repitas las de las últimas 10 piezas: AGENTE/);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /La palabra de CTA AGENTE ya se usó/);
  const saved = ctx.store.getItem(item.id);
  assert.equal(saved?.status, 'revision');
  assert.equal(saved?.cta_word, 'GUIA');
});

test('una pieza puede conservar su palabra al revisarse y no se compara consigo misma', async () => {
  const { ctx } = setupWithCtaWord(async () => ({ ...proposal, cta_word: 'Agente', learning: '' }));
  const item = await reach(ctx, 'revision', { title: 'x', format: 'carrusel', cta: 'Diagnóstico' });
  assert.equal(item.cta_word, 'AGENTE');
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'general', text: 'Más corto.' }], status: 'ajustes' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

test('las conversiones se cargan a mano solo en una pieza publicada', async () => {
  const { ctx, instagram } = setupWithCtaWord(async () => ({ ...proposal, cta_word: 'Agente' }));
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const patch = (id: string, body: object) =>
    app.request(`/api/items/${id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });

  const item = await reach(ctx, 'aprobada', { title: 'x', format: 'carrusel', cta: 'Diagnóstico' }, new Date(ctx.now().getTime() - 60000).toISOString());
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

test('al cambiar la CTA la palabra vieja no se queda pegada: el panel la borra y el agente puede dejarla vacía', async () => {
  const prompts: string[] = [];
  const answers = [{ ...proposal, cta_word: 'Agente', learning: '' }, { ...proposal, cta_word: 'palabra sobrante', learning: '' }];
  const { ctx } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return answers.shift();
  });
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const patch = (id: string, body: object) =>
    app.request(`/api/items/${id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });

  ctx.workspace.setTaxonomy({ ...ctx.workspace.taxonomy(SQUAI), ctas: ['Palabra clave', 'Enlace', 'Diagnóstico'], ctasWithWord: ['Palabra clave', 'Diagnóstico'] }, 'archivos', SQUAI);
  const earlier = ctx.store.createItem({ title: 'Anterior', cta: 'Diagnóstico' });
  ctx.store.updateItem(earlier.id, { cta_word: 'RECIENTE', scheduled_at: ctx.now().toISOString() });
  const item = await reach(ctx, 'revision', { title: 'x', format: 'carrusel', cta: 'Palabra clave' });
  assert.equal(item.cta_word, 'AGENTE');
  assert.match(prompts[0], /La CTA de esta pieza es Palabra clave/);

  // La pieza pasa a una CTA de enlace: el prompt no le pide al agente conservar la palabra vieja.
  const moved = await patch(item.id, { cta: 'Enlace', annotations: [{ target: 'general', text: 'Quita la palabra clave.' }], status: 'ajustes' });
  assert.equal(moved.status, 200);
  await ctx.queue.work();
  assert.match(prompts[1], /La CTA de esta pieza es Enlace/);
  assert.doesNotMatch(prompts[1], /AGENTE|RECIENTE|palabra_cta/);
  assert.match(prompts[1], /deja cta_word vacío/);
  // Aunque el agente devuelva dos palabras, se descartan sin pedir reintento.
  assert.equal(prompts.length, 2);
  const revised = ctx.store.getItem(item.id);
  assert.equal(revised?.status, 'revision');
  assert.equal(revised?.cta_word, '');

  // El panel la edita y la borra.
  const set = (await (await patch(item.id, { cta: 'Diagnóstico', cta_word: 'guía' })).json()) as { cta_word: string };
  assert.equal(set.cta_word, 'GUIA');
  const cleared = (await (await patch(item.id, { cta_word: '' })).json()) as { cta_word: string };
  assert.equal(cleared.cta_word, '');
});
