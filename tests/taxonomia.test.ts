import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { createStore } from '../src/server/db.ts';
import type { AppStatus, Planning, Taxonomy } from '../src/server/domain.ts';
import { INITIAL_PLANNING } from '../src/server/workspace-updates/117-planificacion-y-taxonomia.ts';
import { activate, login, proposal, reach, setup } from './support.ts';

/** La app con sesión y atajos para leer y escribir por la API. */
async function api(ctx: ReturnType<typeof setup>['ctx']) {
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { call, get: async <T>(path: string) => (await call(path)).body as T };
}

test('perfiles: la taxonomía y la planificación de siempre son las de squai, sin cambios', async () => {
  const { ctx } = setup(async () => proposal);
  const { get } = await api(ctx);
  const status = await get<AppStatus>('/status');
  const taxonomy = await get<Taxonomy>('/profiles/squai/taxonomy');
  assert.deepEqual(taxonomy, status.taxonomy);
  assert.deepEqual(taxonomy.services, ['One', 'Grow', 'Learn']);
  assert.ok(taxonomy.hooks.includes('Creencia corregida'));
  assert.deepEqual(await get<Planning>('/profiles/squai/planning'), status.planning);
  assert.equal((await get<Planning>('/profiles/squai/planning')).pieces, 4);
});

test('perfiles: un perfil nuevo define su taxonomía y su planificación sin tocar las de squai', async () => {
  const { ctx } = setup(async () => proposal);
  ctx.store.createProfile({ id: 'acme', name: 'Acme', type: 'empresa' });
  const { call, get } = await api(ctx);
  const squai = { taxonomy: await get<Taxonomy>('/profiles/squai/taxonomy'), planning: await get<Planning>('/profiles/squai/planning') };

  // Arranca sin taxonomía propia: no hereda los pilares de squai.
  assert.deepEqual(await get<Taxonomy>('/profiles/acme/taxonomy'), {
    pillars: [], services: [], funnel: [], ctas: [], hooks: [], situations: [],
  });
  const legacy = { pillars: ['Logística'], services: ['Envíos'], funnel: ['TOFU'], ctas: ['Cotizar'], hooks: ['Mito roto'], situations: ['Bodega llena'] };
  const taxonomy = { ...legacy, ctasWithWord: [] };
  assert.deepEqual((await call('/profiles/acme/taxonomy', 'PUT', legacy)).body, taxonomy);
  const planning = { ...INITIAL_PLANNING, pieces: 2, slots: [{ weekday: 3, time: '09:30' }] };
  assert.deepEqual((await call('/profiles/acme/planning', 'PUT', planning)).body, planning);

  assert.deepEqual(await get<Taxonomy>('/profiles/acme/taxonomy'), taxonomy);
  assert.deepEqual(await get<Planning>('/profiles/acme/planning'), planning);
  assert.deepEqual(await get<Taxonomy>('/profiles/squai/taxonomy'), squai.taxonomy);
  assert.deepEqual(await get<Planning>('/profiles/squai/planning'), squai.planning);
  const status = await get<AppStatus>('/status');
  assert.deepEqual([status.taxonomy, status.planning], [squai.taxonomy, squai.planning]);

  // Las rutas de antes siguen escribiendo las de squai.
  await call('/planning', 'PUT', { pieces: 6, slots: [] });
  assert.equal((await get<Planning>('/profiles/squai/planning')).pieces, 6);
  assert.equal((await get<Planning>('/profiles/acme/planning')).pieces, 2);
});

test('solo piden palabra las llamadas a la acción que marca el perfil', async () => {
  const { ctx } = setup(async () => proposal);
  const { call, get } = await api(ctx);
  const path = '/profiles/squai/taxonomy';
  const before = await get<Taxonomy>(path);
  assert.deepEqual(before.ctasWithWord, []);
  await call(path, 'PUT', { ...before, ctasWithWord: [' Diagnóstico ', 'Descartada'] });
  assert.deepEqual((await get<Taxonomy>(path)).ctasWithWord, ['Diagnóstico']);
  // Un cliente anterior agrega una CTA sin conocer las marcas.
  await call(path, 'PUT', { ctas: [...before.ctas, 'Guardar'] });
  assert.deepEqual((await get<Taxonomy>(path)).ctasWithWord, ['Diagnóstico']);
  await call(path, 'PUT', { ...before, ctasWithWord: [] });
  assert.deepEqual((await get<Taxonomy>(path)).ctasWithWord, []);
});

test('una pieza con «Sin CTA» sin marcar se produce y se edita sin palabra de CTA', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return { ...proposal, cta_word: '', learning: '' };
  });
  const { call } = await api(ctx);
  await call('/profiles/squai/taxonomy', 'PUT', { ctas: ['Sin CTA'] });
  const item = await reach(ctx, 'revision', { title: 'Mito', format: 'carrusel', cta: 'Sin CTA' });
  assert.equal(item.status, 'revision');
  assert.equal(item.cta, 'Sin CTA');
  assert.equal(item.cta_word, '');
  const edit = await call(`/items/${item.id}`, 'PATCH', { annotations: [{ target: 'general', text: 'Más corto.' }], status: 'ajustes' });
  assert.equal(edit.status, 200);
  await ctx.queue.work();
  const revised = ctx.store.getItem(item.id);
  assert.equal(revised?.status, 'revision');
  assert.equal(revised.cta_word, '');
  assert.equal(prompts.length, 2);
  assert.doesNotMatch(prompts.join('\n'), /Falta la palabra de CTA\./);
});

test('PATCH conserva o borra la palabra según la CTA del perfil dueño, incluso si llega la anterior', async () => {
  const { ctx } = setup(async () => proposal);
  ctx.store.createProfile({ id: 'acme', name: 'Acme', type: 'empresa' });
  const { call } = await api(ctx);
  await call('/profiles/acme/taxonomy', 'PUT', {
    ctas: ['Cotizar', 'Reservar', 'Diagnóstico'], ctasWithWord: ['Cotizar', 'Reservar'],
  });
  const item = ctx.store.createItem({ profile_id: 'acme', title: 'Envíos', cta: 'Cotizar' });
  const edit = async (body: object) => (await call(`/items/${item.id}`, 'PATCH', body)).body.cta_word;
  assert.equal(await edit({ cta_word: ' guía ' }), 'GUIA');
  assert.equal(await edit({ cta: 'Reservar' }), 'GUIA');
  assert.equal(await edit({ cta: 'Diagnóstico', cta_word: 'GUIA' }), '');
  assert.equal(await edit({ cta_word: 'otra' }), '');
  assert.equal(await edit({ cta: 'Cotizar', cta_word: 'guía' }), 'GUIA');
  assert.equal(await edit({ cta_word: '' }), '');
  assert.equal(await edit({ cta_word: 'Guía' }), 'GUIA');
  assert.equal(await edit({ cta: '' }), '');
});

test('perfiles: una persona no tiene servicios en su taxonomía', async () => {
  const { ctx } = setup(async () => proposal);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  const { call, get } = await api(ctx);
  const saved = await call('/profiles/ana/taxonomy', 'PUT', { pillars: ['Liderazgo'], services: ['Mentoría'] });
  assert.deepEqual(saved.body.services, []);
  assert.deepEqual(saved.body.pillars, ['Liderazgo']);
  assert.deepEqual((await get<Taxonomy>('/profiles/ana/taxonomy')).services, []);
});

test('perfiles: un perfil que no existe responde 404', async () => {
  const { ctx } = setup(async () => proposal);
  const { call } = await api(ctx);
  assert.equal((await call('/profiles/nadie/taxonomy')).status, 404);
  assert.equal((await call('/profiles/nadie/planning', 'PUT', { pieces: 3 })).status, 404);
});

test('perfiles: la planificación guardada antes de los perfiles queda como la de squai', async () => {
  const { ctx } = setup(async () => proposal);
  const path = join(mkdtempSync(join(tmpdir(), 'ce-')), 'content.db');
  const before = createStore(path);
  const saved = { pieces: 7, slots: [{ weekday: 6, time: '08:00' }] };
  // Una base de antes de los perfiles solo tenía la planificación de todos.
  before.deleteSetting('planning:squai');
  before.setSetting('planning', saved);
  before.close();

  const store = createStore(path);
  const { get } = await api({ ...ctx, store });
  // Con los números que no guardaba, los iniciales.
  assert.deepEqual(await get<Planning>('/profiles/squai/planning'), { ...INITIAL_PLANNING, ...saved });
  assert.deepEqual((await get<AppStatus>('/status')).planning, { ...INITIAL_PLANNING, ...saved });
  // Ya migrada, la planificación de antes no queda copiada en la base.
  assert.equal(store.getSetting('planning', null), null);
});

test('perfiles: gancho y situación de una pieza de squai se validan con la taxonomía de squai', async () => {
  const { ctx } = setup(async () => proposal);
  ctx.store.createProfile({ id: 'acme', name: 'Acme', type: 'empresa' });
  activate(ctx);
  const { call } = await api(ctx);
  await call('/profiles/acme/taxonomy', 'PUT', { hooks: ['Mito roto'], situations: ['Bodega llena'] });
  const foreign = await call('/items', 'POST', { profile_id: 'squai', title: 'Ajena', hook: 'Mito roto', situation: 'Bodega llena' });
  assert.deepEqual([foreign.body.hook, foreign.body.situation], ['', '']);
  const own = await call('/items', 'POST', { profile_id: 'squai', title: 'Propia', hook: 'Creencia corregida', situation: 'Docente que debe enseñar con IA' });
  assert.deepEqual([own.body.hook, own.body.situation], ['Creencia corregida', 'Docente que debe enseñar con IA']);
});
