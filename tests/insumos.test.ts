import assert from 'node:assert/strict';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Executor } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import type { Context } from '../src/server/context.ts';
import { type Item, type ItemView, resourceKey } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { activate, login, proposal, setup } from './support.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const ORIGINAL = '#7c8cff';

/** Un mundo con el productor de prueba que cuenta cada llamada a Claude y sin aprobación automática de la preproducción. */
function world(env: Record<string, string> = {}) {
  const calls: string[] = [];
  const executor: Executor = async (input) => {
    calls.push(input.agent);
    return structuredClone(proposal);
  };
  const harness = setup(executor, env);
  activate(harness.ctx);
  harness.ctx.store.updateHook('aprobar-preproduccion', { enabled: false });
  const tokens = () => harness.ctx.workspace.profile('squai').read('templates', 'tokens.css') ?? '';
  const brand = (color: string) =>
    harness.ctx.workspace.profile('squai').write('templates', 'tokens.css', tokens().replace(/--acento: [^;]+;/, `--acento: ${color};`), 'archivos');
  return { ...harness, calls, tokens, brand };
}

/** Una pieza en preproducción, escrita por el productor y lista para que la persona la apruebe. */
async function preproduced(ctx: Context): Promise<Item> {
  // La automatización de fábrica la preproduce al crearla.
  const item = lifecycle.create(ctx, { title: 'Insumos', format: 'carrusel' });
  await ctx.queue.work();
  const ready = ctx.store.getItem(item.id) as Item;
  assert.equal(ready.status, 'preproduccion');
  return ready;
}

/** Lo que se pintó en la última producción: el HTML de cada lámina. */
const pages = (rendered: { html: string }[], count = proposal.slides.length) => rendered.slice(-count).map((job) => job.html);
const avisos = (ctx: Context, id: string) => ctx.store.listEvents(id).filter((event) => event.kind === 'aviso').map((event) => event.detail);

test('aprobada la preproducción, cambiar marca y plantilla no altera la producción pendiente; la versión guarda su plan con los insumos', async () => {
  const { ctx, rendered, brand } = world();
  const item = await preproduced(ctx);
  lifecycle.approve(ctx, item.id);
  // Entre la aprobación y la producción la persona cambia la marca y la plantilla del perfil.
  brand('#ff0000');
  const profile = ctx.workspace.profile('squai');
  profile.write('templates', 'editorial.html', (profile.read('templates', 'editorial.html') ?? '').replace('</body>', '<p>NUEVO</p></body>'), 'archivos');
  await ctx.queue.work();

  const produced = ctx.store.getItem(item.id) as Item;
  assert.equal(produced.status, 'revision', produced.error ?? '');
  for (const html of pages(rendered)) {
    assert.ok(html.includes(ORIGINAL), 'la lámina usa la marca aprobada');
    assert.ok(!html.includes('#ff0000') && !html.includes('NUEVO'), 'la lámina no usa lo cambiado después de aprobar');
  }
  const offered = compositionFolder(ctx.config).deliveredFile(item.id, 1, 'plantillas/editorial.html') as string;
  assert.doesNotMatch(readFileSync(offered, 'utf8'), /NUEVO|#ff0000/);
  const app = createApp(ctx);
  const view = (await (await app.request(`/api/items/${item.id}`, { headers: { cookie: await login(app) } })).json()) as ItemView;
  assert.deepEqual(view.versions.map((version) => version.iteration), [1]);
  assert.equal(view.perfil_actual, false);
  const [stored] = ctx.store.listItemVersions(item.id);
  assert.deepEqual(stored.spec.slides, produced.spec?.slides, 'la versión guarda el plan final');
  assert.equal(stored.insumos, produced.insumos);
});

test('reproducir una versión anterior tras cambiar marca y skill da el mismo render, sin Claude ni selección nueva', async () => {
  const { ctx, rendered, calls, brand } = world();
  const item = await preproduced(ctx);
  lifecycle.approve(ctx, item.id);
  await ctx.queue.work();
  const first = pages(rendered);

  brand('#00ff00');
  const approved = ctx.store.getItem(item.id) as Item;
  // Cambia una skill que lee el productor.
  ctx.workspace.profile('squai').write('skills', 'regla-nueva', '---\nname: regla-nueva\n---\n\nRegla nueva que no existía al aprobar.\n', 'archivos');
  const before = calls.length;
  const app = createApp(ctx);
  const response = await app.request(`/api/items/${item.id}/versions/1/reproduce`, { method: 'POST', headers: { cookie: await login(app) } });
  assert.equal(response.status, 200);
  await ctx.queue.work();

  const reproduced = ctx.store.getItem(item.id) as Item;
  assert.equal(reproduced.status, 'revision', reproduced.error ?? '');
  assert.equal(reproduced.iteration, 2);
  assert.equal(calls.length, before, 'reproducir no llama a Claude');
  assert.deepEqual(pages(rendered), first, 'el mismo plan con los mismos insumos pinta lo mismo');
  assert.equal(reproduced.insumos, approved.insumos);
  assert.ok(ctx.store.listEvents(item.id).some((event) => event.kind === 'reproducida' && /desde la versión 1/.test(event.detail)));
  assert.equal((await app.request(`/api/items/${item.id}/versions/9/reproduce`, { method: 'POST', headers: { cookie: await login(app) } })).status, 404, 'una versión que no existe');
});

test('revisar conserva los insumos aprobados aunque la marca cambie', async () => {
  const { ctx, rendered, brand } = world();
  const item = await preproduced(ctx);
  lifecycle.approve(ctx, item.id);
  await ctx.queue.work();
  brand('#123456');
  lifecycle.edit(ctx, item.id, { status: 'ajustes', annotations: [{ target: 1, text: 'Más corto.' }] });
  await ctx.queue.work();
  const revised = ctx.store.getItem(item.id) as Item;
  assert.equal(revised.status, 'revision', revised.error ?? '');
  assert.equal(revised.iteration, 2);
  for (const html of pages(rendered)) assert.ok(html.includes(ORIGINAL) && !html.includes('#123456'));
});

test('un recurso que falta en los insumos se avisa por su nombre y no se sustituye por su última versión', async () => {
  const { ctx, rendered, tokens } = world();
  const library = ctx.workspace.profile('squai').resources;
  const [logo] = library.save([{ kind: 'logo', name: 'logo', mime: 'image/png', bytes: PNG }]);
  const key = resourceKey(logo);
  ctx.workspace.profile('squai').write('templates', 'tokens.css', tokens().replace(':root {', `:root {\n  --logo: url(recurso:${key});`), 'archivos');
  const item = await preproduced(ctx);
  lifecycle.approve(ctx, item.id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');

  // La persona sustituye el logo (versión 2) y el contenido aprobado del logo desaparece del almacén.
  library.save([{ kind: 'logo', name: 'logo', mime: 'image/png', bytes: Buffer.concat([PNG, Buffer.from('v2')]) }], logo.id);
  const store = join(ctx.config.dataDir, 'insumos', item.id, 'contenido');
  const png = readdirSync(store).find((name) => readFileSync(join(store, name)).equals(PNG));
  assert.ok(png, 'el almacén guardó los bytes del logo aprobado');
  rmSync(join(store, png));
  const count = rendered.length;
  lifecycle.edit(ctx, item.id, { status: 'ajustes', annotations: [{ target: 1, text: 'Más corto.' }] });
  await ctx.queue.work();

  assert.ok(avisos(ctx, item.id).some((text) => text.includes(`recurso:${key}`) && /No se sustituyen/.test(text)));
  const v2 = Buffer.concat([PNG, Buffer.from('v2')]).toString('base64');
  assert.ok(rendered.slice(count).every((job) => !job.html.includes(v2)), 'nunca se pinta la versión nueva del recurso');
});

test('una pieza aprobada antes de conservar insumos produce con el perfil actual y lo dice', async () => {
  const { ctx, rendered, brand } = world();
  const item = await preproduced(ctx);
  lifecycle.approve(ctx, item.id);
  // Como quedó una pieza de antes de la migración: aprobada, sin insumos.
  ctx.store.updateItem(item.id, { insumos: null });
  brand('#abcdef');
  await ctx.queue.work();
  const produced = ctx.store.getItem(item.id) as Item;
  assert.equal(produced.status, 'revision', produced.error ?? '');
  for (const html of pages(rendered)) assert.ok(html.includes('#abcdef'));
  assert.equal(lifecycle.view(ctx, produced).perfil_actual, true);
  assert.deepEqual(lifecycle.view(ctx, produced).versions, [], 'sin insumos, su versión no se ofrece para reproducir');
});

test('la rotación del historial y una restauración del workspace no cambian lo que se reproduce', async () => {
  const { ctx, rendered, brand } = world({ VERSIONES_POR_ARCHIVO: '1' });
  const item = await preproduced(ctx);
  lifecycle.approve(ctx, item.id);
  await ctx.queue.work();
  const first = pages(rendered);
  // Varias ediciones con un historial de una sola versión: la aprobada ya no está en él.
  for (const color of ['#111111', '#222222', '#333333']) brand(color);
  const profile = ctx.workspace.profile('squai');
  assert.equal(profile.versions('templates', 'tokens.css').length, 1);
  // Restaurar la única versión que queda tampoco devuelve la aprobada.
  profile.write('templates', 'tokens.css', profile.version('templates', 'tokens.css', profile.versions('templates', 'tokens.css')[0].id)!.content, 'restauracion');

  lifecycle.reproduceVersion(ctx, item.id, 1);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  assert.deepEqual(pages(rendered), first);
});

test('los insumos de una pieza no resuelven recursos de otro perfil', async () => {
  const { ctx, tokens, clock } = world();
  profiles.create(ctx, { name: 'Otro', type: 'persona', copyFrom: 'squai' });
  const [ajeno] = ctx.workspace.profile('otro').resources.save([{ kind: 'logo', name: 'ajeno', mime: 'image/png', bytes: PNG }]);
  const key = resourceKey(ajeno);
  // La marca de squai nombra por error un recurso de otro perfil.
  ctx.workspace.profile('squai').write('templates', 'tokens.css', tokens().replace(':root {', `:root {\n  --ajeno: url(recurso:${key});`), 'archivos');
  const item = await preproduced(ctx);
  lifecycle.approve(ctx, item.id);
  assert.ok(avisos(ctx, item.id).some((text) => text.includes(`recurso:${key}`)), 'al aprobar se avisa el recurso que el perfil no tiene');
  // Ningún reintento lo resuelve con la versión de otro perfil.
  for (let attempt = 0; attempt < 3; attempt++) {
    await ctx.queue.work();
    clock.advance(60 * 60 * 1000);
  }
  const failed = ctx.store.getItem(item.id) as Item;
  assert.equal(failed.status, 'error', 'no se produce con un recurso ajeno');
  assert.match(failed.error ?? '', new RegExp(`recurso:${key}`));
});
