import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { componentMatches, splitComponent } from '../src/web/views/component-search.ts';
import { copies, login, reelProposal, setup } from './support.ts';

/** Un componente mínimo: comentario con su descripción y una subcomposición de HyperFrames. */
const component = (description: string, text = 'Hola') => `<!-- ${description} -->
<template>
  <div id="root" data-composition-id="chip" data-width="1080" data-height="1920"><span class="chip">${text}</span></div>
  <script>window.__timelines["chip"] = gsap.timeline({ paused: true });</script>
</template>
`;

async function instance(t: TestContext) {
  const { ctx } = setup(async () => assert.fail('No debe llamar a Claude'));
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  const app = createApp(ctx);
  const cookie = await login(app);
  const json = async <T>(path: string, body?: object, method?: string) => {
    const response = await app.request(path, {
      method: method ?? (body ? 'PUT' : 'GET'),
      headers: { cookie, 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: (await response.json()) as T };
  };
  return { ctx, app, json };
}

test('la búsqueda de componentes encuentra por nombre o por descripción, sin distinguir mayúsculas', () => {
  const { description } = splitComponent('<!--\nChip con el Personaje de marca.\n-->\n<template></template>');
  assert.equal(description, 'Chip con el Personaje de marca.');
  assert.ok(componentMatches('squai-chip.html', description, 'CHIP'));
  assert.ok(componentMatches('squai-chip.html', description, '  personaje '));
  assert.ok(componentMatches('squai-chip.html', description, ''));
  assert.ok(!componentMatches('squai-chip.html', description, 'burbuja'));
  assert.ok(componentMatches('Squai-Cierre.html', '', 'cierre'));
});

test('Componentes separa General de cada perfil y guarda historial, restaura y retira', async t => {
  const { json } = await instance(t);
  assert.equal((await json('/api/profiles', { name: 'Lago', type: 'empresa' }, 'POST')).status, 201);

  // Uno general lo ven todos los perfiles como general; uno de Lago no llega a Squai ni a General.
  assert.equal((await json('/api/files/componentes/sello.html?profile=general', { content: component('Sello común') })).status, 200);
  assert.equal((await json('/api/files/componentes/chip.html?profile=lago', { content: component('Chip de Lago') })).status, 200);
  assert.deepEqual((await json<string[]>('/api/files/componentes?profile=lago')).data, ['chip.html', 'sello.html']);
  assert.deepEqual((await json<Record<string, string>>('/api/file-scopes/componentes?profile=lago')).data, { 'chip.html': 'perfil', 'sello.html': 'general' });
  assert.deepEqual((await json<string[]>('/api/files/componentes?profile=squai')).data, ['sello.html']);
  assert.deepEqual((await json<string[]>('/api/files/componentes?profile=general')).data, ['sello.html']);
  // Solo HTML.
  assert.equal((await json('/api/files/componentes/chip.md?profile=lago', { content: 'x' })).status, 400);

  // Editar crea una versión; restaurar la anterior vuelve el código como una versión nueva.
  const path = '/api/files/componentes/chip.html?profile=lago';
  assert.equal((await json(path, { content: component('Chip de Lago', 'Nuevo') })).status, 200);
  const versions = (await json<{ id: number }[]>('/api/files/componentes/chip.html/versions?profile=lago')).data;
  assert.equal(versions.length, 2);
  const first = versions.at(-1)!.id;
  assert.equal((await json(`/api/files/componentes/chip.html/versions/${first}/restore?profile=lago`, {}, 'POST')).status, 200);
  assert.equal((await json<{ content: string }>(path)).data.content, component('Chip de Lago'));
  assert.equal((await json<unknown[]>('/api/files/componentes/chip.html/versions?profile=lago')).data.length, 3);

  // Retirarlo de Lago no toca el general.
  assert.equal((await json(path, undefined, 'DELETE')).status, 200);
  assert.deepEqual((await json<string[]>('/api/files/componentes?profile=lago')).data, ['sello.html']);
  assert.equal((await json<{ content: string }>('/api/files/componentes/sello.html?profile=general')).data.content, component('Sello común'));
});

type Answer = { copies: { channel: string; copy: string; first_comment: string }[]; revision: string };

/** Un productor falso que compone en su carpeta; la preproducción recibe la propuesta de siempre. */
function producerSetup() {
  const productor: { prompt: string; folder: string; chip: string | null }[] = [];
  // Un copy por la cuenta de Instagram de cada perfil: cada pieza toma el de su canal.
  const everyChannel = (copy: string) => env.ctx.store.listProfiles().flatMap(({ id }) => copies(copy, `${id}/instagram`));
  const env = setup(async (input) => {
    if (!input.writable) return { ...reelProposal, copies: everyChannel('Copy de la propuesta') };
    const folder = input.writable as string;
    const chip = join(folder, 'componentes', 'chip.html');
    productor.push({ prompt: input.prompt, folder, chip: existsSync(chip) ? readFileSync(chip, 'utf8') : null });
    writeFileSync(join(folder, 'index.html'), '<!doctype html><html><body><div data-composition-id="root"></div></body></html>');
    return { copies: everyChannel('Copy'), revision: 'Revisé.' } satisfies Answer;
  });
  applyWorkspaceUpdates(env.ctx, WORKSPACE_UPDATES.filter((update) => update.number === 144));
  return { ...env, productor };
}

test('el productor recibe los componentes del perfil como recursos locales y la pieza aprobada conserva los suyos', async t => {
  const env = producerSetup();
  const { ctx } = env;
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  const app = createApp(ctx);
  const drain = async () => { while (await ctx.queue.work()); };
  const cookie = await login(app);
  const put = (path: string, content: string) =>
    app.request(path, { method: 'PUT', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ content }) });
  const lagoCreated = await app.request('/api/profiles', { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Lago', type: 'empresa' }) });
  assert.equal(lagoCreated.status, 201);
  assert.equal((await put('/api/files/componentes/chip.html?profile=squai', component('Chip de Squai', 'Squai v1'))).status, 200);
  assert.equal((await put('/api/files/componentes/sello.html?profile=general', component('Sello común'))).status, 200);

  const item = lifecycle.create(ctx, { title: 'Una idea', format: 'motion', service: 'One', cta: 'Diagnóstico' });
  await drain();
  lifecycle.approve(ctx, item.id);
  // Cambiar el componente después de aprobar no cambia lo que recibe esa pieza.
  assert.equal((await put('/api/files/componentes/chip.html?profile=squai', component('Chip de Squai', 'Squai v2'))).status, 200);
  await drain();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision', ctx.store.getItem(item.id)?.error ?? '');

  const [first] = env.productor;
  assert.equal(first.chip, component('Chip de Squai', 'Squai v1'));
  assert.ok(existsSync(join(first.folder, 'componentes', 'sello.html')));
  assert.match(first.prompt, /componentes\/chip\.html/);
  assert.match(first.prompt, /componentes\/sello\.html/);

  // Una pieza nueva toma el componente actual; una de Lago no recibe los de Squai.
  const fresh = lifecycle.create(ctx, { title: 'Otra idea', format: 'motion', service: 'One', cta: 'Diagnóstico' });
  await drain();
  lifecycle.approve(ctx, fresh.id);
  await drain();
  assert.equal(env.productor[1].chip, component('Chip de Squai', 'Squai v2'));
  const lago = lifecycle.create(ctx, { title: 'De Lago', format: 'motion', profile_id: 'lago', cta: 'Diagnóstico' });
  await drain();
  assert.equal(ctx.store.getItem(lago.id)?.status, 'preproduccion', ctx.store.getItem(lago.id)?.error ?? '');
  lifecycle.approve(ctx, lago.id);
  await drain();
  assert.equal(env.productor[2].chip, null);
  assert.doesNotMatch(env.productor[2].prompt, /componentes\/chip\.html/);
  assert.match(env.productor[2].prompt, /componentes\/sello\.html/);
});

const SQUAI_COMPONENTS = ['burbuja.html', 'chip.html', 'cierre-one.html', 'entrada-por-palabras.html', 'forma-con-personaje.html', 'resaltado.html', 'tarjeta.html'];

test('la actualización 150 da a Squai sus componentes y la skill de marca, sin tocar otros perfiles, y se revierte', async t => {
  const env = producerSetup();
  const { ctx } = env;
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  const app = createApp(ctx);
  const cookie = await login(app);
  const json = async <T>(path: string) => (await (await app.request(path, { headers: { cookie } })).json()) as T;
  const lago = await app.request('/api/profiles', { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Lago', type: 'empresa' }) });
  assert.equal(lago.status, 201);
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 147));
  const brand = '/api/files/skills/marca-video?profile=general';
  const before = (await json<{ content: string }>(brand)).content;

  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 150));
  assert.deepEqual(await json<string[]>('/api/files/componentes?profile=squai'), SQUAI_COMPONENTS);
  assert.deepEqual(await json<string[]>('/api/files/componentes?profile=lago'), []);
  assert.deepEqual(await json<string[]>('/api/files/componentes?profile=general'), []);
  const chip = (await json<{ content: string }>('/api/files/componentes/chip.html?profile=squai')).content;
  assert.match(chip, /^<!--\n.+\n/);
  assert.match(chip, /data-composition-src="componentes\/chip\.html"/);
  assert.match(chip, /window\.__timelines\["chip"\]/);
  const cierre = (await json<{ content: string }>('/api/files/componentes/cierre-one.html?profile=squai')).content;
  const logo = readFileSync('src/server/initial/logo-squai.html', 'utf8');
  for (const [path] of logo.matchAll(/ d="[^"]+"/g)) assert.ok(cierre.includes(path), 'el cierre lleva el logo real de Squai');
  assert.doesNotMatch(cierre, />\s*squai\s*</i);
  assert.doesNotMatch(cierre, /\s(?:src|href)=/);
  const skill = (await json<{ content: string }>(brand)).content;
  assert.match(skill, /componentes\//);
  assert.match(skill, /## Componentes/);

  revertWorkspaceUpdate(ctx, 150);
  assert.deepEqual(await json<string[]>('/api/files/componentes?profile=squai'), []);
  assert.equal((await json<{ content: string }>(brand)).content, before);
});

test('la actualización 150 respeta un componente o una skill de marca que la persona ya cambió', async t => {
  const env = producerSetup();
  const { ctx } = env;
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  const app = createApp(ctx);
  const cookie = await login(app);
  const put = (path: string, content: string) =>
    app.request(path, { method: 'PUT', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ content }) });
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 147));
  assert.equal((await put('/api/files/componentes/chip.html?profile=squai', component('Mi chip'))).status, 200);
  assert.equal((await put('/api/files/skills/marca-video?profile=general', '# Marca\n\nPropia.\n')).status, 200);
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 150));
  const read = async (path: string) => ((await (await app.request(path, { headers: { cookie } })).json()) as { content: string }).content;
  assert.equal(await read('/api/files/componentes/chip.html?profile=squai'), component('Mi chip'));
  assert.equal(await read('/api/files/skills/marca-video?profile=general'), '# Marca\n\nPropia.\n');
  assert.match(await read('/api/files/componentes/tarjeta.html?profile=squai'), /Tarjeta/);
});

test('la vista previa aislada de un componente lleva GSAP y los recursos en línea y no pide nada a la red', async t => {
  const { ctx } = setup(async () => { throw new Error('sin agentes'); });
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  const app = createApp(ctx);
  const cookie = await login(app);
  const code = component('Chip con ícono').replace('<span class="chip">', '<img src="recursos/icons/bulb.svg" alt=""><span class="chip">');
  const response = await app.request('/api/componentes/preview', {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ content: code, profile: 'squai' }),
  });
  assert.equal(response.status, 200);
  const { html, duration } = (await response.json()) as { html: string; duration: number };
  assert.ok(duration > 0);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /<span class="chip">Hola<\/span>/);
  assert.match(html, /src="data:image\/svg\+xml;base64,/);
  assert.doesNotMatch(html, /recursos\/icons\/bulb\.svg/);
  assert.doesNotMatch(html, /<template>/);
  assert.match(html, /gsap/i);
  assert.doesNotMatch(html, /src="https?:/);
});
