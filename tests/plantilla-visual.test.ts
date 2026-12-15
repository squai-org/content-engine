import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { createStore } from '../src/server/db.ts';
import type { Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import type { Preview } from '../src/server/rendering.ts';
import { starterDocument } from '../src/server/template-document.ts';
import type { VisualTemplateState } from '../src/server/visual-templates.ts';
import { activate, login, proposal, setup } from './support.ts';

/** La primera lámina de muestra de la vista previa: la producción recibe los mismos datos. */
const SAMPLE = {
  kicker: 'Guía',
  title: 'Un título con la [[frase clave]] resaltada',
  body: 'Línea de apoyo que explica la idea.',
  note: '(anotación breve y humana)',
  source: 'Fuente del dato, 2026',
};

async function harness() {
  const answer = { current: { ...proposal, template: 'mi-post.html', slides: [SAMPLE] } as object };
  const world = setup(async () => structuredClone(answer.current));
  const app = createApp(world.ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const response = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as T };
  };
  const get = async (name = 'mi-post', profile = 'squai') =>
    (await call<VisualTemplateState>('GET', `/api/visual-templates/${name}?profile=${profile}`)).body;
  /** Produce un post nuevo y devuelve la pieza y el HTML de su lámina renderizada. */
  const produce = async (template = 'mi-post.html') => {
    answer.current = { ...proposal, template, slides: [SAMPLE] };
    const piece = lifecycle.create(world.ctx, { title: 'Post', format: 'post' });
    await world.ctx.queue.work();
    const item = world.ctx.store.getItem(piece.id) as Item;
    return { item, html: world.rendered.at(-1)?.html ?? '' };
  };
  activate(world.ctx);
  return { ...world, call, get, produce };
}

const recolor = (revision: number, color: string) => ({
  revision,
  operations: [{ op: 'update', layer: 'titulo', changes: { style: { color } } }],
});

test('una plantilla visual guarda su borrador por perfil y el productor sigue con la versión activa hasta publicar', async () => {
  const { call, get, produce, ctx } = await harness();
  profiles.create(ctx, { name: 'Ana', type: 'persona' });

  const created = await call<VisualTemplateState>('POST', '/api/visual-templates?profile=squai', { name: 'mi-post' });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.document, starterDocument());
  assert.equal(created.body.revision, 1);
  assert.equal(created.body.active, null);
  assert.equal((await call('POST', '/api/visual-templates?profile=ana', { name: 'mi-post' })).status, 201);
  // El nombre de una plantilla HTML del perfil está tomado.
  assert.equal((await call('POST', '/api/visual-templates?profile=squai', { name: 'editorial' })).status, 409);

  const edited = await call<VisualTemplateState>('POST', '/api/visual-templates/mi-post/draft?profile=squai', recolor(1, '#ff0000'));
  assert.equal(edited.status, 200);
  assert.equal(edited.body.revision, 2);
  // Recargar trae el borrador del perfil, no el de otro perfil con el mismo nombre.
  const reloaded = await get();
  assert.deepEqual(reloaded.document.formats[0].variants[0].slides[0].layers[0].style.color, '#ff0000');
  assert.equal(reloaded.published, false);
  assert.deepEqual((await get('mi-post', 'ana')).document, starterDocument());

  // Sin publicar, el productor no la ve: produce con otra plantilla de post.
  assert.ok(!ctx.workspace.profile('squai').templatesFor({ format: 'post' }).some((info) => info.name === 'mi-post.html'));
  const before = await produce();
  assert.notEqual(before.item.spec?.template, 'mi-post.html');

  const published = await call<VisualTemplateState>('POST', '/api/visual-templates/mi-post/publish?profile=squai', { revision: 2 });
  assert.equal(published.status, 200);
  assert.equal(published.body.active, 1);
  assert.equal(published.body.published, true);
  assert.equal((await call('POST', '/api/visual-templates/mi-post/publish?profile=squai', { revision: 2 })).status, 400);
  const first = await produce();
  assert.equal(first.item.spec?.template, 'mi-post.html');
  assert.match(first.html, /color: #ff0000/);

  // Un borrador nuevo no cambia lo que produce el productor hasta «Publicar versión».
  await call('POST', '/api/visual-templates/mi-post/draft?profile=squai', recolor(2, '#00ff00'));
  assert.match((await produce()).html, /color: #ff0000/);
  await call('POST', '/api/visual-templates/mi-post/publish?profile=squai', { revision: 3 });
  assert.match((await produce()).html, /color: #00ff00/);
  assert.equal(ctx.workspace.profile('ana').read('templates', 'mi-post.html'), null);
});

test('el borrador sobrevive a reiniciar el servidor', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-plantilla-')), 'content.db');
  const store = createStore(path);
  store.createVisualTemplate('squai', 'mi-post', starterDocument());
  const document = starterDocument();
  document.formats[0].variants[0].slides[0].layers[0].name = 'Titular';
  assert.equal(store.saveVisualDraft('squai', 'mi-post', 1, document), 2);
  store.close();
  const reopened = createStore(path);
  const draft = reopened.getVisualTemplate('squai', 'mi-post');
  assert.equal(draft?.revision, 2);
  assert.deepEqual(draft?.document, document);
  reopened.close();
});

test('restaurar crea otra versión sin tocar las anteriores ni las piezas producidas', async () => {
  const { call, get, produce, ctx } = await harness();
  await call('POST', '/api/visual-templates?profile=squai', { name: 'mi-post' });
  await call('POST', '/api/visual-templates/mi-post/draft?profile=squai', recolor(1, '#111111'));
  await call('POST', '/api/visual-templates/mi-post/publish?profile=squai', { revision: 2 });
  await call('POST', '/api/visual-templates/mi-post/draft?profile=squai', recolor(2, '#222222'));
  await call('POST', '/api/visual-templates/mi-post/publish?profile=squai', { revision: 3 });
  const produced = await produce();
  assert.match(produced.html, /color: #222222/);
  const v1 = ctx.store.getVisualVersion('squai', 'mi-post', 1);
  const v2 = ctx.store.getVisualVersion('squai', 'mi-post', 2);

  const restored = await call<VisualTemplateState>('POST', '/api/visual-templates/mi-post/restore?profile=squai', { revision: 3, version: 1 });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.active, 3);
  assert.deepEqual(
    restored.body.versions.map(({ number, restored_from }) => ({ number, restored_from })),
    [{ number: 3, restored_from: 1 }, { number: 2, restored_from: null }, { number: 1, restored_from: null }],
  );
  assert.deepEqual(restored.body.document, v1);
  assert.equal(restored.body.revision, 4);
  assert.equal(restored.body.published, true);
  assert.deepEqual(ctx.store.getVisualVersion('squai', 'mi-post', 1), v1);
  assert.deepEqual(ctx.store.getVisualVersion('squai', 'mi-post', 2), v2);
  // La pieza producida con la versión 2 queda como estaba; la próxima usa la restaurada.
  assert.deepEqual(ctx.store.getItem(produced.item.id), produced.item);
  assert.match((await produce()).html, /color: #111111/);
  // El HTML de cada versión queda en el historial del archivo del productor.
  const versions = ctx.workspace.profile('squai').versions('templates', 'mi-post.html');
  assert.deepEqual(versions.map((version) => version.origin), ['plantilla', 'plantilla', 'plantilla']);
  assert.equal((await get()).revision, 4);
});

test('rechaza escribir sobre una revisión desactualizada y los documentos inválidos, con su motivo', async () => {
  const { call, get } = await harness();
  await call('POST', '/api/visual-templates?profile=squai', { name: 'mi-post' });
  await call('POST', '/api/visual-templates/mi-post/draft?profile=squai', recolor(1, '#123456'));

  const stale = await call<{ error: string }>('POST', '/api/visual-templates/mi-post/draft?profile=squai', recolor(1, '#654321'));
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /revisión 2/);
  assert.equal((await call('POST', '/api/visual-templates/mi-post/publish?profile=squai', { revision: 1 })).status, 409);
  assert.equal((await call('POST', '/api/visual-templates/mi-post/restore?profile=squai', { revision: 1, version: 1 })).status, 409);

  const invalid = async (operations: unknown) => {
    const response = await call<{ error: string }>('POST', '/api/visual-templates/mi-post/draft?profile=squai', { revision: 2, operations });
    assert.equal(response.status, 400);
    return response.body.error;
  };
  assert.equal(
    await invalid([{ op: 'update', layer: 'titulo', changes: { geometry: { width: 0 } } }]),
    'Documento inválido: la capa titulo: el ancho debe ser un número entre 1 y 20000.',
  );
  assert.equal(
    await invalid([{ op: 'update', layer: 'titulo', changes: { style: { color: 'red; } body { display: none' } } }]),
    'Documento inválido: la capa titulo: el estilo: el color debe ser un color #rrggbb o de la marca.',
  );
  assert.equal(await invalid([{ op: 'update', layer: 'otra', changes: {} }]), 'Documento inválido: no existe la capa otra.');
  const duplicated = starterDocument();
  const slide = duplicated.formats[0].variants[0].slides[0];
  slide.layers.push({ ...slide.layers[0] });
  assert.equal(await invalid([{ op: 'replace', document: duplicated }]), 'Documento inválido: Una capa: el id «titulo» está repetido.');
  assert.equal(await invalid([{ op: 'replace', document: { ...starterDocument(), schema: 2 } }]), 'Documento inválido: la versión de esquema debe ser 1.');
  // Nada de eso tocó el borrador.
  const draft = await get();
  assert.equal(draft.revision, 2);
  assert.equal(draft.document.formats[0].variants[0].slides[0].layers[0].style.color, '#123456');
});

test('la vista previa y la producción dan el mismo diseño, y las plantillas HTML siguen abriendo y produciendo', async () => {
  const { call, get, produce } = await harness();
  await call('POST', '/api/visual-templates?profile=squai', { name: 'mi-post' });
  await call('POST', '/api/visual-templates/mi-post/draft?profile=squai', {
    revision: 1,
    operations: [
      { op: 'update', layer: 'titulo', changes: { geometry: { x: 120, rotation: -4 }, style: { size: 72, align: 'center' } } },
    ],
  });
  await call('POST', '/api/visual-templates/mi-post/publish?profile=squai', { revision: 2 });
  const { html } = await get();
  const preview = await call<Preview>('POST', '/api/templates/preview', { content: html, service: '', profile: 'squai' });
  assert.equal(preview.status, 200);
  assert.deepEqual([preview.body.width, preview.body.height, preview.body.formats], [1080, 1350, ['post']]);
  const produced = await produce();
  assert.equal(produced.html, preview.body.slides[0]);
  assert.match(produced.html, /data-capa="titulo">Un título con la <mark>frase clave<\/mark> resaltada</);
  assert.match(produced.html, /left: 120px; .* transform: rotate\(-4deg\); color: var\(--texto\)/);

  // La plantilla HTML de siempre: se abre y se produce igual que antes.
  const editorial = await call<{ content: string }>('GET', '/api/files/templates/editorial.html?profile=squai');
  assert.equal(editorial.status, 200);
  const legacy = await produce('editorial.html');
  assert.equal(legacy.item.spec?.template, 'editorial.html');
  assert.equal(legacy.item.status, 'revision');
  assert.match(legacy.html, /<mark>frase clave<\/mark>/);
  assert.doesNotMatch(legacy.html, /data-capa=/);
});
