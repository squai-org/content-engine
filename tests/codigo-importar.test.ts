import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import {
  applyOperations,
  type BlockNode,
  compileDocument,
  findLayer,
  type HtmlLayer,
  type Item,
  type Layer,
  type ScanElement,
  type SvgLayer,
  type TemplateDocument,
  type TemplateScan,
  type TextLayer,
  type VisualTemplateState,
} from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { activate, login, proposal, setup } from './support.ts';

const SAMPLE = { kicker: 'Guía', title: 'Un título con la [[frase clave]] resaltada', body: 'Línea de apoyo.', note: '', source: '' };

async function harness() {
  const answer = { current: { ...proposal, template: 'mi-post.html', slides: [SAMPLE] } as object };
  const world = setup(async () => structuredClone(answer.current));
  const app = createApp(world.ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const response = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as T };
  };
  const produce = async (template: string, format: 'post' | 'carrusel' = 'post') => {
    answer.current = { ...proposal, template, slides: format === 'post' ? [SAMPLE] : [SAMPLE, SAMPLE, SAMPLE, SAMPLE] };
    const piece = lifecycle.create(world.ctx, { title: 'Pieza', format });
    await world.ctx.queue.work();
    return { item: world.ctx.store.getItem(piece.id) as Item, html: world.rendered.at(-1)?.html ?? '' };
  };
  activate(world.ctx);
  return { ...world, call, produce };
}

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotation: 0 });

/** Un bloque HTML con CSS propio, una imagen en línea y un SVG adentro. */
const BLOCK: HtmlLayer = {
  id: 'cita',
  type: 'html',
  name: 'Cita',
  geometry: box(100, 900, 600, 300),
  css: '.cita { color: var(--acento); font-size: 40px; } .cita li::marker { color: #ff3366; }',
  html: [
    {
      tag: 'div',
      attributes: { class: 'cita' },
      children: [
        { tag: 'p', attributes: {}, children: ['Hola ', { tag: 'strong', attributes: {}, children: ['mundo'] }, ' {{title}}'] },
        { tag: 'ul', attributes: {}, children: [{ tag: 'li', attributes: { style: 'padding-left: 4px' }, children: ['uno'] }] },
        { tag: 'img', attributes: { src: 'data:image/png;base64,iVBORw0KGgo=', alt: '' } },
        { tag: 'svg', attributes: { viewBox: '0 0 10 10' }, children: [{ tag: 'circle', attributes: { cx: '5', cy: '5', r: '5', fill: '#00ff00' } }] },
      ],
    },
  ],
};

const SVG: SvgLayer = {
  id: 'marca',
  type: 'svg',
  name: 'Marca',
  geometry: box(40, 40, 120, 120),
  svg: { tag: 'svg', attributes: { viewBox: '0 0 10 10' }, children: [{ tag: 'rect', attributes: { width: '10', height: '10', fill: 'url(#g)' } }] },
};

/** Un carrusel cuadrado con el título de la marca, un SVG y un bloque HTML. */
function carousel(): TemplateDocument {
  return {
    schema: 1,
    formats: [
      {
        format: 'carrusel',
        width: 1080,
        height: 1080,
        variants: [
          {
            id: 'base',
            slides: [
              {
                id: 'lamina-1',
                background: { brand: 'fondo' },
                layers: [
                  {
                    id: 'titulo',
                    type: 'text',
                    name: 'Título',
                    geometry: box(96, 300, 888, 300),
                    content: { field: 'title' },
                    style: { color: { brand: 'texto' }, font: { brand: 'fuente' }, size: 88, weight: 700, align: 'left' },
                  },
                  SVG,
                  BLOCK,
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

const blockMarkup = (html: string) => /<div class="capa" data-capa="cita">([\s\S]*?)<\/template><\/div>/.exec(html)?.[1];

test('un bloque HTML compila aislado en su raíz de sombra y la página no carga nada de la red ni ejecuta scripts', () => {
  const html = compileDocument(applyOperations(carousel(), [{ op: 'update', layer: 'cita', changes: { name: 'Cita' } }]));
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' https:\/\/fonts.googleapis.com; font-src data: https:\/\/fonts.gstatic.com; img-src data:;/);
  assert.match(html, /<div class="capa" data-capa="cita"><template shadowrootmode="open"><style>\.cita \{ color: var\(--acento\);/);
  // Las llaves del bloque son texto: el productor no lo llena como un campo.
  assert.match(blockMarkup(html) ?? '', /<p>Hola <strong>mundo<\/strong> &#123;&#123;title&#125;&#125;<\/p>/);
  assert.match(blockMarkup(html) ?? '', /<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#00ff00"><\/circle><\/svg>/);
  assert.match(html, /\[data-capa="cita"\] \{left: 100px; top: 900px; width: 600px; height: 300px; contain: layout paint; \}/);
  assert.match(html, /<meta name="size" content="1080x1080">\n<meta name="formats" content="carrusel">/);
});

test('el bloque rechaza lo que ejecuta, carga de afuera o escapa de su etiqueta, y dice qué bloque y qué falló', () => {
  const invalid = (changes: Partial<HtmlLayer>) => {
    try {
      applyOperations(carousel(), [{ op: 'update', layer: 'cita', changes }]);
    } catch (error) {
      return (error as Error).message;
    }
    return 'aceptado';
  };
  const node = (tag: string, attributes: Record<string, string> = {}) => ({ html: [{ tag, attributes }] as HtmlLayer['html'] });
  assert.equal(invalid(node('script')), 'Documento inválido: la capa cita: el bloque: la etiqueta «script» no se admite en un bloque HTML.');
  assert.equal(invalid(node('iframe')), 'Documento inválido: la capa cita: el bloque: la etiqueta «iframe» no se admite en un bloque HTML.');
  assert.equal(invalid(node('div', { onclick: 'x()' })), 'Documento inválido: la capa cita: el bloque: el atributo «onclick» no se admite en un bloque HTML.');
  assert.equal(
    invalid(node('img', { src: 'https://tracker.example/pixel.png' })),
    'Documento inválido: la capa cita: el bloque: src solo admite una imagen en línea (data:image) o un recurso del perfil.',
  );
  assert.equal(
    invalid(node('div', { style: 'background: url(https://tracker.example/a.png)' })),
    'Documento inválido: la capa cita: el bloque: el estilo de div: url() solo admite una imagen o fuente en línea (data:) o un recurso del perfil.',
  );
  assert.equal(invalid({ css: '@import "https://x.example/a.css";' }), 'Documento inválido: la capa cita: el CSS del bloque: «@import» no se admite; un bloque no carga nada de la red.');
  assert.equal(invalid({ css: 'p { color: red } </style><script>alert(1)</script>' }), 'Documento inválido: la capa cita: el CSS del bloque no admite «<» ni barras invertidas.');
  assert.equal(invalid({ css: 'p { background: u\\72l(https://x.example) }' }), 'Documento inválido: la capa cita: el CSS del bloque no admite «<» ni barras invertidas.');
  assert.equal(invalid({ css: 'p::after { content: "{{title}}" }' }), 'Documento inválido: la capa cita: el CSS del bloque no lleva campos de la lámina.');
  assert.equal(invalid({ css: 'p { background: url(recurso:0a1b-v2) }' }), 'aceptado');
});

test('mover, girar o redimensionar un bloque no cambia su contenido', () => {
  const document = carousel();
  const moved = applyOperations(document, [{ op: 'update', layer: 'cita', changes: { geometry: { x: 10, y: 20, width: 900, height: 120, rotation: 30 } } }]);
  const before = findLayer(document, 'cita')?.layer as HtmlLayer;
  const after = findLayer(moved, 'cita')?.layer as HtmlLayer;
  assert.deepEqual([after.html, after.css], [before.html, before.css]);
  assert.equal(blockMarkup(compileDocument(moved)), blockMarkup(compileDocument(document)));
  assert.match(compileDocument(moved), /\[data-capa="cita"\] \{left: 10px; top: 20px; width: 900px; height: 120px; transform: rotate\(30deg\); contain: layout paint; \}/);
});

test('el código del documento va y vuelve sin perder CSS, SVG, bloque, formato ni medidas, y un error conserva la última revisión válida', async () => {
  const { call, produce, ctx } = await harness();
  await call('POST', '/api/visual-templates?profile=squai', { name: 'mi-carrusel' });
  // La pestaña Código envía el documento entero que escribió la persona.
  const written = JSON.parse(JSON.stringify(carousel(), null, 2));
  const saved = await call<VisualTemplateState>('POST', '/api/visual-templates/mi-carrusel/draft?profile=squai', { revision: 1, operations: [{ op: 'replace', document: written }] });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.document, carousel());
  assert.deepEqual(JSON.parse(JSON.stringify(saved.body.document)), carousel());
  assert.match(saved.body.html, /<meta name="size" content="1080x1080">/);

  const broken = structuredClone(carousel());
  (broken.formats[0].variants[0].slides[0].layers[2] as HtmlLayer).html = [{ tag: 'div', attributes: { onmouseover: 'steal()' } }];
  const rejected = await call<{ error: string }>('POST', '/api/visual-templates/mi-carrusel/draft?profile=squai', { revision: 2, operations: [{ op: 'replace', document: broken }] });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.body.error, 'Documento inválido: la capa cita: el bloque: el atributo «onmouseover» no se admite en un bloque HTML.');
  const kept = await call<VisualTemplateState>('GET', '/api/visual-templates/mi-carrusel?profile=squai');
  assert.equal(kept.body.revision, 2);
  assert.deepEqual(kept.body.document, carousel());

  // Publicado, el productor lo usa para carruseles y cada lámina lleva el bloque aislado y la política de red.
  await call('POST', '/api/visual-templates/mi-carrusel/publish?profile=squai', { revision: 2 });
  assert.ok(ctx.workspace.profile('squai').templatesFor({ format: 'carrusel' }).some((info) => info.name === 'mi-carrusel.html'));
  const { item, html } = await produce('mi-carrusel.html', 'carrusel');
  assert.equal(item.spec?.template, 'mi-carrusel.html');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /<template shadowrootmode="open"><style>\.cita/);
  assert.match(html, /&#123;&#123;title&#125;&#125;/);
});

// ---- Importación ----

const el = (tag: string, attributes: Record<string, string>, at: ScanElement['box'], style: ScanElement['style'], children: ScanElement['children'] = [], field?: string): ScanElement => ({
  tag,
  attributes,
  box: at,
  style,
  children,
  ...(field && { field }),
});
const TOKENS: TemplateScan['tokens'] = [
  { name: 'fondo', color: 'rgb(11, 11, 15)' },
  { name: 'acento', color: 'rgb(124, 140, 255)' },
  { name: 'fuente', font: '"Inter", "Helvetica Neue", Arial, sans-serif' },
];
const TEXT = { color: 'rgb(11, 11, 15)', 'font-family': '"Inter", "Helvetica Neue", Arial, sans-serif', 'font-weight': '800', 'text-align': 'start' };

/** Lo que lee el navegador de `afirmacion.html`: tres campos en una columna sobre el color de acento. */
const AFIRMACION: TemplateScan = {
  tokens: TOKENS,
  body: el('body', {}, { x: 0, y: 0, width: 1080, height: 1350 }, { 'background-color': 'rgb(124, 140, 255)' }, [
    '\n',
    el('div', { class: 'kicker' }, { x: 110, y: 110, width: 860, height: 34 }, { ...TEXT, 'font-size': '28px', 'font-weight': '600', 'letter-spacing': '2.24px', 'text-transform': 'uppercase' }, ['Guía'], 'kicker'),
    el('h1', {}, { x: 110, y: 500, width: 860, height: 216 }, { ...TEXT, 'font-size': '104px', 'line-height': '108.16px' }, ['Un título'], 'title'),
    el('p', {}, { x: 110, y: 1100, width: 760, height: 140 }, { ...TEXT, 'font-size': '36px', 'font-weight': '400' }, ['Línea'], 'body'),
  ]),
};

const ARROW = el('svg', { id: 'arrow', width: '150', height: '59.5', viewBox: '0 0 194.964 77.373', 'aria-hidden': 'true' }, { x: 750, y: 1200, width: 150, height: 59.5 }, {}, [
  el('path', { d: 'M90.539 53.211 C74.087 51.089 Z', fill: '#0A0C1A' }, { x: 750, y: 1200, width: 150, height: 59 }, {}),
]);

/** Lo que lee el navegador de `carrusel-squai.html` sin sus scripts: los SVG de fondo quedan vacíos. */
const CARRUSEL: TemplateScan = {
  tokens: TOKENS,
  body: el('body', { class: '{{position}}', 'data-service': '{{service}}', 'data-index': '{{index}}', 'data-total': '{{total}}' }, { x: 0, y: 0, width: 1080, height: 1350 }, { 'background-color': 'rgb(68, 212, 200)' }, [
    el('svg', { id: 'background', width: '1080', height: '1350', viewBox: '0 0 1080 1350' }, { x: 0, y: 0, width: 1080, height: 1350 }, {}),
    el('svg', { id: 'stepper', width: '1080', height: '260', viewBox: '0 0 1080 260' }, { x: 0, y: 0, width: 1080, height: 260 }, { 'z-index': '3' }),
    el('div', { class: 'handle' }, { x: 180, y: 204, width: 230, height: 50 }, { ...TEXT, 'font-family': '"Familjen Grotesk", "Arial Narrow", sans-serif', 'font-size': '50px', 'z-index': '3' }, ['@heysquai']),
    el('div', { class: 'mid' }, { x: 180, y: 285, width: 720, height: 905 }, { 'z-index': '2' }, [
      el('div', { class: 'col' }, { x: 180, y: 500, width: 720, height: 400 }, {}, [
        el('h1', { class: 't' }, { x: 180, y: 500, width: 720, height: 300 }, { ...TEXT, 'font-size': '124px', 'text-align': 'center' }, ['Un título'], 'title'),
        el('p', { class: 'sup' }, { x: 180, y: 836, width: 720, height: 54 }, { ...TEXT, 'font-size': '40px', 'text-align': 'center' }, ['Línea'], 'body'),
        el('p', { class: 'annot' }, { x: 180, y: 926, width: 720, height: 54 }, { ...TEXT, 'font-size': '42px', 'text-align': 'center' }, ['(nota)'], 'note'),
      ]),
    ]),
    el('div', { class: 'bottom' }, { x: 180, y: 1180, width: 720, height: 90 }, { 'z-index': '3', display: 'flex' }, [
      el('div', { class: 'src' }, { x: 180, y: 1200, width: 500, height: 34 }, { ...TEXT, 'font-size': '26px' }, ['Fuente'], 'source'),
      ARROW,
      el('div', { class: 'url' }, null, { display: 'none' }, ['squai.io']),
    ]),
    el('div', { class: 'cta' }, { x: 180, y: 60, width: 720, height: 100 }, { 'background-image': 'linear-gradient(red, blue)', 'border-top-left-radius': '24px' }, [
      'Desliza ',
      el('b', {}, { x: 300, y: 60, width: 80, height: 40 }, { 'font-weight': '700' }, ['ahora']),
    ]),
  ]),
};

test('importar un post crea una copia sin publicar con sus campos como capas nativas y el original intacto', async () => {
  const { call, ctx } = await harness();
  const files = ctx.workspace.profile('squai');
  const original = files.read('templates', 'afirmacion.html') as string;
  const versions = files.versions('templates', 'afirmacion.html').length;

  const imported = await call<VisualTemplateState>('POST', '/api/visual-templates/import?profile=squai', { name: 'afirmacion-visual', template: 'afirmacion.html', scan: AFIRMACION });
  assert.equal(imported.status, 201);
  const { document, origin, active } = imported.body;
  assert.equal(active, null);
  assert.deepEqual([document.formats[0].format, document.formats[0].width, document.formats[0].height], ['post', 1080, 1350]);
  assert.deepEqual(document.formats[0].variants[0].slides[0].background, { brand: 'acento' });
  const layers = document.formats[0].variants[0].slides[0].layers as TextLayer[];
  assert.deepEqual(layers.map((layer) => [layer.type, layer.content, layer.geometry]), [
    ['text', { field: 'kicker' }, box(110, 110, 860, 34)],
    ['text', { field: 'title' }, box(110, 500, 860, 216)],
    ['text', { field: 'body' }, box(110, 1100, 760, 140)],
  ]);
  assert.deepEqual(layers[1].style, { color: { brand: 'fondo' }, font: { brand: 'fuente' }, size: 104, weight: 800, align: 'left' });

  assert.equal(origin?.template, 'afirmacion.html');
  assert.equal(origin?.html, original);
  assert.deepEqual(origin?.report.native.map((entry) => [entry.layer, entry.detail]), [
    ['kicker', 'No conserva: interletrado, mayúsculas o minúsculas forzadas.'],
    ['title', 'No conserva: interlineado.'],
    ['body', undefined],
  ]);
  assert.deepEqual(origin?.report.opaque, []);
  assert.deepEqual(origin?.report.attention, ['El resaltado de [[frases]] usa el estilo de la copia (color de acento), no el del original.']);

  // El original sigue disponible y sin cambios; la copia no llega al productor hasta publicarla.
  assert.equal(files.read('templates', 'afirmacion.html'), original);
  assert.equal(files.versions('templates', 'afirmacion.html').length, versions);
  assert.equal(files.read('templates', 'afirmacion-visual.html'), null);
  const reopened = await call<VisualTemplateState>('GET', '/api/visual-templates/afirmacion-visual?profile=squai');
  assert.deepEqual(reopened.body.origin, origin);

  // El nombre de la copia no puede pisar otra plantilla, ni el original ser la salida de una plantilla visual.
  assert.equal((await call('POST', '/api/visual-templates/import?profile=squai', { name: 'afirmacion', template: 'afirmacion.html', scan: AFIRMACION })).status, 409);
  assert.equal((await call('POST', '/api/visual-templates/import?profile=squai', { name: 'otra', template: 'no-existe.html', scan: AFIRMACION })).status, 404);
});

test('importar un carrusel informa capas nativas, bloques opacos y lo que requiere intervención antes de activar', async () => {
  const { call, ctx } = await harness();
  const imported = await call<VisualTemplateState>('POST', '/api/visual-templates/import?profile=squai', { name: 'carrusel-visual', template: 'carrusel-squai.html', scan: CARRUSEL });
  assert.equal(imported.status, 201);
  const { document, origin } = imported.body;
  assert.equal(document.formats[0].format, 'carrusel');
  const layers = document.formats[0].variants[0].slides[0].layers;
  // En orden de pintado: lo de z-index mayor queda arriba.
  assert.deepEqual(layers.map((layer: Layer) => [layer.id, layer.type]), [
    ['bloque-cta', 'html'],
    ['title', 'text'],
    ['body', 'text'],
    ['note', 'text'],
    ['handle', 'text'],
    ['source', 'text'],
    ['arrow', 'svg'],
  ]);
  const handle = layers.find((layer) => layer.id === 'handle') as TextLayer;
  assert.deepEqual([handle.content, handle.style.font], [{ text: '@heysquai' }, "'Familjen Grotesk', 'Arial Narrow', sans-serif"]);
  const arrow = layers.find((layer) => layer.id === 'arrow') as SvgLayer;
  assert.deepEqual(arrow.svg.attributes, { id: 'arrow', width: '150', height: '59.5', viewBox: '0 0 194.964 77.373' });
  const cta = (layers.find((layer) => layer.id === 'bloque-cta') as HtmlLayer).html[0] as BlockNode;
  assert.match(String(cta.attributes.style), /background-image: linear-gradient\(red, blue\)/);
  assert.deepEqual(cta.children?.[0], 'Desliza ');

  const report = origin?.report;
  assert.deepEqual(report?.native.map((entry) => entry.layer), ['handle', 'title', 'body', 'note', 'source', 'arrow']);
  assert.deepEqual(report?.opaque.map((entry) => [entry.layer, entry.detail]), [['bloque-cta', 'texto con formato mixto']]);
  assert.deepEqual(report?.attention, [
    'La lámina cambia con {{position}}, {{service}}, {{index}}, {{total}} (por servicio o posición en el carrusel): la copia usa un solo diseño para todas.',
    '«url» (squai.io) no se ve en la lámina de muestra y no se copió: en el original aparece según la lámina o el contenido.',
    'El script del original no se copia: lo que dibujaba o ajustaba al contenido no está en la copia.',
    '2 SVG vacíos del original los dibujaba un script: no están en la copia.',
    'La hoja externa fonts.googleapis.com no se copia: carga sus fuentes como recursos del perfil o usa las de la marca.',
    'El resaltado de [[frases]] usa el estilo de la copia (color de acento), no el del original.',
    '{{position}}, {{service}}, {{index}}, {{total}} no tiene equivalente en la plantilla visual.',
  ]);
  assert.equal(ctx.workspace.profile('squai').read('templates', 'carrusel-squai.html')?.includes('{{position}}'), true);
});

test('importar rechaza lo que no es post ni carrusel y una lectura mal formada', async () => {
  const { call } = await harness();
  const video = await call<{ error: string }>('POST', '/api/visual-templates/import?profile=squai', { name: 'video-visual', template: 'video-hyperframes.html', scan: AFIRMACION });
  assert.equal(video.status, 400);
  assert.match(video.body.error, /^Solo se importan plantillas de post o carrusel/);
  const broken = await call<{ error: string }>('POST', '/api/visual-templates/import?profile=squai', { name: 'roto', template: 'afirmacion.html', scan: { body: 'x' } });
  assert.equal(broken.status, 400);
  assert.match(broken.body.error, /^La lectura del original es inválida/);
});
