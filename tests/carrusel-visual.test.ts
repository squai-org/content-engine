import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import {
  copySlide,
  DEFAULT_FIELDS,
  type FieldDef,
  type Item,
  type Layer,
  type Operation,
  slidesOf,
  starterSlide,
  type TemplateDocument,
  type VisualTemplateState,
} from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import type { PreviewPage } from '../src/server/visual-templates.ts';
import { activate, login, proposal, setup } from './support.ts';

const SLIDE = { kicker: 'Guía', title: 'Primera idea', body: 'Apoyo de la primera idea.', note: '', source: '' };

async function harness() {
  const answer = { current: { ...proposal, template: 'mi-carrusel.html' } as object };
  const world = setup(async () => structuredClone(answer.current));
  const app = createApp(world.ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const response = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as T };
  };
  const base = '/api/visual-templates/mi-carrusel';
  let state: VisualTemplateState;
  /** Aplica una intervención sobre la revisión actual; con `expect`, la respuesta de error. */
  const edit = async (operations: Operation[]) => {
    const response = await call<VisualTemplateState & { error: string }>('POST', `${base}/draft?profile=squai`, { revision: state.revision, operations });
    if (response.status === 200) state = response.body;
    return response;
  };
  const created = await call<VisualTemplateState>('POST', '/api/visual-templates?profile=squai', { name: 'mi-carrusel', format: 'carrusel' });
  assert.equal(created.status, 201);
  state = created.body;
  const preview = async (content: unknown, page?: string, document: TemplateDocument = state.document) =>
    call<{ pages: PreviewPage[]; error: string }>('POST', `${base}/preview?profile=squai`, { document, content, page });
  /** Produce un carrusel con `slides` y devuelve la pieza y el HTML de cada lámina renderizada. */
  const produce = async (slides: object[]) => {
    answer.current = { ...proposal, template: 'mi-carrusel.html', slides };
    const before = world.rendered.length;
    const piece = lifecycle.create(world.ctx, { title: 'Carrusel', format: 'carrusel' });
    await world.ctx.queue.work();
    return { item: world.ctx.store.getItem(piece.id) as Item, pages: world.rendered.slice(before).map((job) => job.html) };
  };
  activate(world.ctx);
  return { ...world, call, edit, preview, produce, current: () => state };
}

const FIELDS: FieldDef[] = [
  ...DEFAULT_FIELDS,
  { id: 'cta', name: 'Llamada a la acción', kind: 'cta', required: true },
  { id: 'foto', name: 'Foto', kind: 'imagen', required: false },
  { id: 'dato', name: 'Dato destacado', kind: 'texto', required: false },
];

const text = (id: string, field: string, y: number): Layer => ({
  id,
  type: 'text',
  name: id,
  geometry: { x: 96, y, width: 888, height: 120, rotation: 0 },
  content: { field },
  style: { color: '#111111', font: 'Arial', size: 48, weight: 700, align: 'left' },
});

test('un carrusel nace con portada, desarrollo y cierre, y declara sus campos con los obligatorios que faltan', async () => {
  const { edit, current, preview } = await harness();
  const slides = slidesOf(current().document);
  assert.deepEqual(slides.map((slide) => slide.kind), ['portada', 'desarrollo', 'cierre']);
  const [portada, , cierre] = slides;

  assert.equal((await edit([{ op: 'fields', fields: FIELDS }])).status, 200);
  await edit([
    { op: 'create', parent: cierre.id, layer: text('llamado', 'cta', 1100) },
    { op: 'create', parent: portada.id, layer: { id: 'foto-portada', type: 'image', name: 'Foto', field: 'foto', fit: 'cover', geometry: { x: 0, y: 0, width: 1080, height: 300, rotation: 0 } } },
    { op: 'create', parent: portada.id, layer: text('destacado', 'dato', 900) },
  ]);

  // Un campo en uso no se puede quitar, ni uno de imagen ir en una capa de texto, ni usar un nombre de la producción.
  const used = await edit([{ op: 'fields', fields: FIELDS.filter((field) => field.id !== 'cta') }]);
  assert.equal(used.status, 400);
  assert.equal(used.body.error, 'Documento inválido: el campo «Llamada a la acción» lo usan las capas llamado: cámbialas antes de quitarlo.');
  assert.match((await edit([{ op: 'create', parent: cierre.id, layer: text('mal', 'foto', 10) }])).body.error, /es de imagen/);
  assert.match((await edit([{ op: 'fields', fields: [...FIELDS, { id: 'tokens', name: 'X', kind: 'texto', required: false }] }])).body.error, /reservado/);

  // Sin datos, cada lámina dice qué obligatorio le falta: el CTA solo donde se muestra.
  const empty = await preview('vacio');
  assert.equal(empty.status, 200);
  assert.deepEqual(
    empty.body.pages.map(({ label, missing }) => ({ label, missing })),
    [
      { label: 'Lámina 1 · Portada', missing: ['Título'] },
      { label: 'Lámina 2 · Desarrollo', missing: ['Título'] },
      { label: 'Lámina 3 · Cierre', missing: ['Título', 'Llamada a la acción'] },
    ],
  );
  // Los marcadores nunca quedan a la vista: un campo vacío sale vacío.
  for (const page of empty.body.pages) assert.doesNotMatch(page.html, /\{\{/);

  // La muestra completa los obligatorios; la imagen vacía no se dibuja rota.
  const sample = await preview('muestra');
  assert.deepEqual(sample.body.pages.map((page) => page.missing), [[], [], []]);
  assert.match(sample.body.pages[2].html, /data-capa="llamado">Escribe AGENTE por mensaje</);
  assert.match(sample.body.pages[0].html, /<img src="" alt="">/);
  assert.match(sample.body.pages[0].html, /img\[src=""\] \{ visibility: hidden; \}/);
});

test('duplicar, reordenar y borrar láminas conserva su diseño, sus campos y su muestra', async () => {
  const { edit, current, preview } = await harness();
  const [, desarrollo] = slidesOf(current().document);
  await edit([{ op: 'sample', slide: desarrollo.id, values: { title: 'Idea propia del desarrollo', body: 'Su apoyo' } }]);

  const copy = copySlide(current().document, desarrollo);
  assert.notEqual(copy.id, desarrollo.id);
  assert.ok(copy.layers.every((layer, index) => layer.id !== desarrollo.layers[index].id));
  await edit([{ op: 'slide-create', slide: { ...copy, name: 'Desarrollo 2' }, index: 2, sample: { title: 'Idea de la copia' } }]);
  // Una lámina de tipo propio, con su nombre.
  const custom = starterSlide(current().document, 'testimonio', 'Testimonio');
  await edit([{ op: 'slide-create', slide: custom }]);
  await edit([{ op: 'slide-move', slide: copy.id, index: 0 }]);

  const titles = async () => (await preview('muestra')).body.pages.map((page) => [page.label, /Idea[^<]*/.exec(page.html)?.[0] ?? '']);
  assert.deepEqual(await titles(), [
    ['Lámina 1 · Desarrollo 2', 'Idea de la copia'],
    ['Lámina 2 · Portada', ''],
    ['Lámina 3 · Desarrollo', 'Idea propia del desarrollo'],
    ['Lámina 4 · Cierre', ''],
    ['Lámina 5 · Testimonio', ''],
  ]);

  // Borrar una lámina se lleva su muestra, y la última no se puede borrar.
  await edit([{ op: 'slide-delete', slide: desarrollo.id }]);
  assert.equal(current().document.samples?.[desarrollo.id], undefined);
  assert.equal(current().document.samples?.[copy.id]?.title, 'Idea de la copia');
  for (const slide of slidesOf(current().document).slice(1)) await edit([{ op: 'slide-delete', slide: slide.id }]);
  const last = await edit([{ op: 'slide-delete', slide: copy.id }]);
  assert.equal(last.body.error, 'Documento inválido: la plantilla necesita al menos una lámina.');
});

test('editar un maestro cambia sus instancias y conserva los ajustes locales; un ciclo se rechaza', async () => {
  const { edit, current, preview } = await harness();
  const [portada, desarrollo] = slidesOf(current().document);
  const sello: Operation = {
    op: 'component-create',
    component: {
      id: 'sello',
      name: 'Sello',
      width: 400,
      height: 120,
      layers: [
        { id: 'fondo-sello', type: 'shape', name: 'Fondo', shape: 'rect', fill: '#000000', radius: 12, geometry: { x: 0, y: 0, width: 400, height: 120, rotation: 0 } },
        { id: 'texto-sello', type: 'text', name: 'Texto', content: { text: 'Nuevo' }, style: { color: '#ffffff', font: 'Arial', size: 40, weight: 700, align: 'center' }, geometry: { x: 0, y: 30, width: 400, height: 60, rotation: 0 } },
      ],
    },
  };
  const instance = (id: string): Layer => ({ id, type: 'instance', name: 'Sello', component: 'sello', geometry: { x: 600, y: 60, width: 1, height: 1, rotation: 0 } });
  await edit([sello, { op: 'create', parent: portada.id, layer: instance('sello-a') }, { op: 'create', parent: desarrollo.id, layer: instance('sello-b') }]);
  // La instancia toma el tamaño del maestro.
  assert.deepEqual(current().document.formats[0].variants[0].slides[0].layers.at(-1)?.geometry, { x: 600, y: 60, width: 400, height: 120, rotation: 0 });

  await edit([{ op: 'override', layer: 'sello-b', target: 'texto-sello', changes: { content: { text: 'Gratis' }, style: { color: '#ffcc00' } } }]);
  await edit([
    { op: 'update', layer: 'fondo-sello', changes: { fill: '#3355ff' } },
    { op: 'update', layer: 'texto-sello', changes: { style: { size: 52 } } },
  ]);
  const [a, b] = (await preview('muestra')).body.pages;
  for (const page of [a, b]) assert.match(page.html, /background: #3355ff/);
  assert.match(a.html, /data-capa="sello-a:texto-sello">Nuevo</);
  assert.match(a.html, /\[data-capa="sello-a:texto-sello"\] \{[^}]*color: #ffffff;[^}]*font-size: 52px/);
  assert.match(b.html, /data-capa="sello-b:texto-sello">Gratis</);
  assert.match(b.html, /\[data-capa="sello-b:texto-sello"\] \{[^}]*color: #ffcc00;[^}]*font-size: 52px/);

  // Volver a vincular quita el ajuste: la instancia sigue de nuevo al maestro.
  await edit([{ op: 'override', layer: 'sello-b', target: 'texto-sello', changes: null }]);
  assert.match((await preview('muestra', desarrollo.id)).body.pages[0].html, /data-capa="sello-b:texto-sello">Nuevo</);

  // Un maestro que se contiene a sí mismo, directamente o a través de otro, no se guarda.
  const marco: Operation = { op: 'component-create', component: { id: 'marco', name: 'Marco', width: 500, height: 200, layers: [instance('sello-en-marco')] } };
  const cycle = await edit([marco, { op: 'create', parent: 'sello', layer: { ...instance('marco-en-sello'), component: 'marco' } as Layer }]);
  assert.equal(cycle.status, 400);
  assert.equal(cycle.body.error, 'Documento inválido: el componente «Sello» no puede contenerse a sí mismo: Sello → Marco → Sello.');
  const self = await edit([{ op: 'create', parent: 'sello', layer: instance('sello-en-sello') }]);
  assert.equal(self.body.error, 'Documento inválido: el componente «Sello» no puede contenerse a sí mismo: Sello → Sello.');
  // Un maestro con instancias no se borra a escondidas.
  assert.match((await edit([{ op: 'component-delete', component: 'sello' }])).body.error, /tiene instancias: sello-a/);
});

test('la vista previa con una pieza existente no la modifica y prueba textos cortos, extensos y vacíos sin recortarlos', async () => {
  const { call, edit, current, preview, produce, ctx } = await harness();
  await edit([{ op: 'fields', fields: FIELDS }]);
  await edit([{ op: 'create', parent: slidesOf(current().document)[2].id, layer: text('llamado', 'cta', 1100) }]);
  assert.equal((await call('POST', '/api/visual-templates/mi-carrusel/publish?profile=squai', { revision: current().revision })).status, 200);

  const slides = [SLIDE, { ...SLIDE, title: 'Segunda idea' }, { ...SLIDE, title: 'Tercera idea' }, { ...SLIDE, title: 'Cierre con [[acción]]', fields: { cta: 'Escribe GUIA' } }];
  const produced = await produce(slides);
  assert.equal(produced.item.spec?.template, 'mi-carrusel.html');
  assert.equal(produced.pages.length, 4);
  const before = structuredClone(ctx.store.getItem(produced.item.id));

  // La pieza en el diseño: cada lámina en el diseño de su lugar, igual que al producir.
  const withPiece = await preview({ item: produced.item.id });
  assert.equal(withPiece.status, 200);
  assert.deepEqual(withPiece.body.pages.map((page) => page.label), ['Lámina 1 · Portada', 'Lámina 2 · Desarrollo', 'Lámina 3 · Desarrollo', 'Lámina 4 · Cierre']);
  assert.deepEqual(withPiece.body.pages.map((page) => page.html), produced.pages);
  // El productor completa el CTA propio del cierre: no falta nada y la lámina no muestra el marcador.
  assert.deepEqual(withPiece.body.pages[3].missing, []);
  assert.match(produced.pages[3], /data-capa="llamado">Escribe GUIA</);
  assert.doesNotMatch(produced.pages[3], /\{\{cta\}\}/);
  assert.deepEqual(ctx.store.getItem(produced.item.id), before);

  // Textos extensos: llegan enteros a la página, que es la que mide el editor.
  const long = await preview('extenso');
  assert.ok(long.body.pages.every((page) => page.html.includes('termina con una conclusión que también se extiende más de la cuenta')));
  assert.match((await preview('corto')).body.pages[0].html, /data-capa="titulo">Breve</);

  // Una pieza de otro perfil o sin láminas no se usa.
  assert.equal((await preview({ item: 'no-existe' })).status, 404);
  assert.equal((await preview('otro')).status, 400);
});
