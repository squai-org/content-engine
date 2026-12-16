import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyOperations,
  compileDocument,
  copyLayer,
  findLayer,
  freshLayerId,
  type Geometry,
  type Layer,
  mainSlide,
  type Operation,
  parseDocument,
  type SvgNode,
  starterDocument,
  type TemplateDocument,
} from '../src/server/domain.ts';

const box = (x: number, y: number, width: number, height: number, rotation = 0): Geometry => ({ x, y, width, height, rotation });
const shape = (id: string, geometry: Geometry): Layer => ({ id, type: 'shape', name: id, geometry, shape: 'rect', fill: '#ff0000', radius: 0 });
const LOGO: SvgNode = {
  tag: 'svg',
  attributes: { viewBox: '0 0 10 10' },
  children: [
    { tag: 'circle', attributes: { cx: '5', cy: '5', r: '4', fill: 'url(#tono)' } },
    { tag: 'text', attributes: { x: '1', y: '9' }, children: ['A&B {{title}}'] },
  ],
};

const edit = (document: TemplateDocument, ...operations: Operation[]) => applyOperations(document, operations);
const layers = (document: TemplateDocument) => mainSlide(document).layers;
const geometryOf = (document: TemplateDocument, id: string) => findLayer(document, id)?.layer.geometry;
const ids = (list: Layer[]): unknown[] => list.map((layer) => ('children' in layer ? [layer.id, ids(layer.children)] : layer.id));

/** El centro de una capa en la lámina, recorriendo sus padres: lo que el ojo ve, sea cual sea su jerarquía. */
function center(document: TemplateDocument, id: string): { x: number; y: number } {
  const place = findLayer(document, id);
  assert.ok(place);
  let point = { x: place.layer.geometry.x + place.layer.geometry.width / 2, y: place.layer.geometry.y + place.layer.geometry.height / 2 };
  for (const parent of place.ancestors.toReversed()) {
    const { x, y, width, height, rotation } = parent.geometry;
    const angle = (rotation * Math.PI) / 180;
    const [dx, dy] = [point.x - width / 2, point.y - height / 2];
    point = { x: x + width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle), y: y + height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle) };
  }
  return point;
}

const near = (actual: { x: number; y: number }, expected: { x: number; y: number }) => {
  assert.ok(Math.abs(actual.x - expected.x) < 0.05 && Math.abs(actual.y - expected.y) < 0.05, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
};

/** Una lámina con texto, imagen, forma, contenedor con una forma dentro y SVG. */
function everyKind(): TemplateDocument {
  return edit(
    starterDocument(),
    {
      op: 'create',
      parent: 'lamina-1',
      layer: { id: 'foto', type: 'image', name: 'Foto', geometry: box(0, 0, 540, 600), resource: 'recurso:3f2a-9c1e-v2', fit: 'contain' },
    },
    { op: 'create', parent: 'lamina-1', layer: shape('franja', box(0, 1200, 1080, 150)) },
    {
      op: 'create',
      parent: 'lamina-1',
      layer: { id: 'tarjeta', type: 'container', name: 'Tarjeta', geometry: box(600, 100, 400, 300), fill: { brand: 'acento' }, radius: 24, children: [] },
    },
    { op: 'create', parent: 'tarjeta', layer: { ...shape('punto', box(20, 20, 40, 40)), shape: 'ellipse' } as Layer },
    { op: 'create', parent: 'lamina-1', index: 0, layer: { id: 'logo', type: 'svg', name: 'Logo', geometry: box(40, 40, 120, 120), svg: LOGO } },
  );
}

test('un documento del esquema 1 con solo capas de texto se lee y compila igual que antes', () => {
  const stored = JSON.parse(JSON.stringify(starterDocument())) as unknown;
  assert.deepEqual(parseDocument(stored), starterDocument());
  const html = compileDocument(starterDocument());
  assert.doesNotMatch(html, /> img|> svg/);
  assert.match(
    html,
    /\[data-capa="titulo"\] \{left: 96px; top: 480px; width: 888px; height: 390px; color: var\(--texto\); font-family: var\(--fuente\); font-size: 88px; font-weight: 700; text-align: left; \}/,
  );
  assert.match(html, /<body>\n<div class="capa" data-capa="titulo">\{\{title\}\}<\/div>\n<\/body>/);
});

test('crea texto, imagen, forma, contenedor y SVG, y los compila anidados en su orden de pintado', () => {
  const document = everyKind();
  assert.deepEqual(ids(layers(document)), ['logo', 'titulo', 'foto', 'franja', ['tarjeta', ['punto']]]);
  const html = compileDocument(document);
  assert.match(html, /<div class="capa" data-capa="foto"><img src="recurso:3f2a-9c1e-v2" alt=""><\/div>/);
  assert.match(html, /\[data-capa="foto"\] > img \{ object-fit: contain; \}/);
  assert.match(html, /<div class="capa" data-capa="tarjeta"><div class="capa" data-capa="punto"><\/div><\/div>/);
  assert.match(html, /\[data-capa="tarjeta"\] \{.* background: var\(--acento\); border-radius: 24px; overflow: hidden; \}/);
  assert.match(html, /\[data-capa="punto"\] \{left: 20px; top: 20px; .* border-radius: 50%; \}/);
  // El SVG sale como marcado estático, con el texto escapado y sin llaves que el productor lea como un campo.
  assert.match(
    html,
    /<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="url\(#tono\)"><\/circle><text x="1" y="9">A&amp;B &#123;&#123;title&#125;&#125;<\/text><\/svg>/,
  );
  assert.match(html, /\.capa > svg \{ display: block; width: 100%; height: 100%; \}/);
});

test('el SVG, el recurso y los ids no dejan pasar HTML, scripts, estilos ni enlaces', () => {
  const svg = (node: SvgNode) => () => edit(starterDocument(), { op: 'create', parent: 'lamina-1', layer: { id: 'x', type: 'svg', name: 'X', geometry: box(0, 0, 10, 10), svg: node } });
  const reason = (attempt: () => unknown) => assert.throws(attempt, /^InputError: Documento inválido: |Documento inválido: /);
  reason(svg({ tag: 'svg', attributes: {}, children: [{ tag: 'script' as 'g', attributes: {} }] }));
  reason(svg({ tag: 'svg', attributes: { onload: 'alert(1)' } as Record<string, string> }));
  reason(svg({ tag: 'svg', attributes: {}, children: [{ tag: 'path', attributes: { style: 'fill:red' } }] }));
  reason(svg({ tag: 'svg', attributes: {}, children: [{ tag: 'path', attributes: { href: 'https://example.com/x.svg' } }] }));
  reason(svg({ tag: 'svg', attributes: {}, children: [{ tag: 'path', attributes: { fill: 'url(https://example.com/x)' } }] }));
  reason(svg({ tag: 'svg', attributes: {}, children: [{ tag: 'path', attributes: {}, children: ['</svg><script>alert(1)</script>'] }] }));
  reason(svg({ tag: 'g', attributes: {} }));
  reason(() =>
    edit(starterDocument(), {
      op: 'create',
      parent: 'lamina-1',
      layer: { id: 'x', type: 'image', name: 'X', geometry: box(0, 0, 10, 10), resource: 'recurso:1-v1" onerror="alert(1)', fit: 'cover' },
    }),
  );
  reason(() => edit(starterDocument(), { op: 'create', parent: 'lamina-1', layer: { ...shape('x', box(0, 0, 1, 1)), fill: 'red; } body { display: none' } as Layer }));
  reason(() => edit(starterDocument(), { op: 'create', parent: 'lamina-1', layer: shape('a"b', box(0, 0, 1, 1)) }));
  // El texto de un SVG con marcado queda escapado: es texto, no HTML.
  const escaped = compileDocument(svg({ tag: 'svg', attributes: {}, children: [{ tag: 'text', attributes: {}, children: ['</svg><script>alert(1)</script>'] }] })());
  assert.match(escaped, /&lt;\/svg&gt;&lt;script&gt;/);
  assert.doesNotMatch(escaped, /<script>/);
});

test('cada tipo de capa admite solo sus propiedades, y bloquear u ocultar se guarda solo cuando vale true', () => {
  const document = everyKind();
  assert.throws(() => edit(document, { op: 'update', layer: 'titulo', changes: { fill: '#000000' } }), /la capa titulo \(text\) no tiene fill/);
  assert.throws(() => edit(document, { op: 'update', layer: 'franja', changes: { style: { size: 3 } } }), /la capa franja \(shape\) no tiene style/);
  const locked = edit(document, { op: 'update', layer: 'franja', changes: { locked: true, hidden: true } });
  assert.deepEqual(findLayer(locked, 'franja')?.layer, { ...findLayer(document, 'franja')?.layer, locked: true, hidden: true });
  // Una capa oculta no sale en el HTML; bloqueada sigue saliendo.
  assert.doesNotMatch(compileDocument(locked), /franja/);
  const unlocked = edit(locked, { op: 'update', layer: 'franja', changes: { locked: false, hidden: false } });
  assert.deepEqual(unlocked, document);
  assert.throws(() => edit(document, { op: 'update', layer: 'franja', changes: { locked: 'sí' as unknown as boolean } }), /locked debe ser true o false/);
});

test('agrupar y desagrupar, también un grupo girado, deja cada capa donde se veía', () => {
  const start = edit(starterDocument(), { op: 'create', parent: 'lamina-1', layer: shape('a', box(100, 100, 100, 50, 30)) }, {
    op: 'create',
    parent: 'lamina-1',
    layer: shape('b', box(400, 300, 80, 80)),
  });
  const seen = { a: center(start, 'a'), b: center(start, 'b') };
  const grouped = edit(start, { op: 'group', layers: ['b', 'a'], id: 'grupo', name: 'Grupo' });
  assert.deepEqual(ids(layers(grouped)), ['titulo', ['grupo', ['a', 'b']]]);
  // La caja del grupo encierra a sus hijas, incluidas las esquinas de la girada.
  const group = geometryOf(grouped, 'grupo');
  assert.ok(group);
  assert.deepEqual(group, { x: 94.2, y: 78.35, width: 385.8, height: 301.65, rotation: 0 });
  near(center(grouped, 'a'), seen.a);
  near(center(grouped, 'b'), seen.b);

  // Mover y girar el grupo es una sola operación sobre el grupo: sus hijas no cambian.
  const turned = edit(grouped, { op: 'update', layer: 'grupo', changes: { geometry: { x: 200, rotation: 90 } } });
  assert.deepEqual(geometryOf(turned, 'a'), geometryOf(grouped, 'a'));
  const shown = { a: center(turned, 'a'), b: center(turned, 'b') };
  const ungrouped = edit(turned, { op: 'ungroup', layer: 'grupo' });
  assert.deepEqual(ids(layers(ungrouped)), ['titulo', 'a', 'b']);
  near(center(ungrouped, 'a'), shown.a);
  near(center(ungrouped, 'b'), shown.b);
  assert.equal(geometryOf(ungrouped, 'a')?.rotation, 120);
  assert.equal(geometryOf(ungrouped, 'b')?.rotation, 90);
});

test('un grupo anidado se mueve con su padre, redimensionar un grupo escala sus hijas y sin hijas desaparece', () => {
  const start = edit(
    starterDocument(),
    { op: 'create', parent: 'lamina-1', layer: shape('a', box(0, 0, 100, 100)) },
    { op: 'create', parent: 'lamina-1', layer: shape('b', box(100, 100, 100, 100)) },
    { op: 'create', parent: 'lamina-1', layer: shape('c', box(300, 0, 100, 100)) },
    { op: 'group', layers: ['a', 'b'], id: 'interno', name: 'Interno' },
    { op: 'group', layers: ['interno', 'c'], id: 'externo', name: 'Externo' },
  );
  assert.deepEqual(ids(layers(start)), ['titulo', ['externo', [['interno', ['a', 'b']], 'c']]]);
  assert.match(compileDocument(start), /data-capa="externo"><div class="capa" data-capa="interno"><div class="capa" data-capa="a">/);

  const resized = edit(start, { op: 'update', layer: 'externo', changes: { geometry: { width: 800, height: 400 } } });
  assert.deepEqual(geometryOf(resized, 'interno'), box(0, 0, 400, 400));
  assert.deepEqual(geometryOf(resized, 'b'), box(200, 200, 200, 200));
  assert.deepEqual(geometryOf(resized, 'c'), box(600, 0, 200, 200));

  // Mover una hija dentro del grupo ajusta la caja del grupo sin mover a las demás en la lámina.
  const before = center(start, 'c');
  const moved = edit(start, { op: 'update', layer: 'a', changes: { geometry: { x: -50 } } });
  assert.deepEqual(geometryOf(moved, 'externo'), box(-50, 0, 450, 200));
  near(center(moved, 'c'), before);

  const emptied = edit(start, { op: 'delete', layer: 'a' }, { op: 'delete', layer: 'b' });
  assert.deepEqual(ids(layers(emptied)), ['titulo', ['externo', ['c']]]);
});

test('ordenar cambia el orden de pintado y llevar a un contenedor girado conserva el lugar en la lámina', () => {
  const document = edit(everyKind(), { op: 'update', layer: 'tarjeta', changes: { geometry: { rotation: 45 } } });
  const reordered = edit(document, { op: 'move', layer: 'logo', parent: 'lamina-1', index: 4 });
  assert.deepEqual(ids(layers(reordered)), ['titulo', 'foto', 'franja', ['tarjeta', ['punto']], 'logo']);

  const seen = center(document, 'franja');
  const inside = edit(document, { op: 'move', layer: 'franja', parent: 'tarjeta', index: 0 });
  assert.deepEqual(ids(layers(inside)), ['logo', 'titulo', 'foto', ['tarjeta', ['franja', 'punto']]]);
  near(center(inside, 'franja'), seen);
  assert.equal(geometryOf(inside, 'franja')?.rotation, -45);
  const out = edit(inside, { op: 'move', layer: 'franja', parent: 'lamina-1', index: 1 });
  near(center(out, 'franja'), seen);
  assert.equal(geometryOf(out, 'franja')?.rotation, 0);

  assert.throws(() => edit(document, { op: 'move', layer: 'tarjeta', parent: 'tarjeta', index: 0 }), /no puede quedar dentro de sí misma/);
  assert.throws(() => edit(document, { op: 'move', layer: 'logo', parent: 'titulo', index: 0 }), /la capa titulo no contiene capas/);
  assert.throws(() => edit(document, { op: 'group', layers: ['punto', 'logo'], id: 'g', name: 'G' }), /mismo padre/);
});

test('duplicar copia la capa y sus hijas con ids nuevos', () => {
  const document = everyKind();
  const copy = copyLayer(document, findLayer(document, 'tarjeta')!.layer);
  assert.deepEqual(ids([copy]), [['tarjeta-2', ['punto-2']]]);
  const duplicated = edit(document, { op: 'create', parent: 'lamina-1', index: 5, layer: copy });
  assert.deepEqual(ids(layers(duplicated)), ['logo', 'titulo', 'foto', 'franja', ['tarjeta', ['punto']], ['tarjeta-2', ['punto-2']]]);
  assert.equal(freshLayerId(duplicated, 'tarjeta-2'), 'tarjeta-3');
  assert.equal(freshLayerId(duplicated, 'Texto nuevo'), 'texto-nuevo');
  assert.throws(() => edit(document, { op: 'create', parent: 'lamina-1', layer: findLayer(document, 'tarjeta')!.layer }), /está repetido/);
});
