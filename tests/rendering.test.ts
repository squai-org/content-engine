import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Files } from '../src/server/media.ts';
import type { RenderJob } from '../src/server/render.ts';
import { type Engines, preview, render, type Template } from '../src/server/rendering.ts';
import { templateMeta } from '../src/server/workspace.ts';
import { PHOTO, slide } from './support.ts';

function ports(): Engines & { rendered: RenderJob[] } {
  const rendered: RenderJob[] = [];
  return {
    rendered,
    renderer: async (jobs) => void rendered.push(...jobs),
    photos: async () => PHOTO,
    workspace: { tokens: () => ':root{--tinta:#000}', resources: { embed: (html) => html } },
  };
}

const files: Files = {
  video: 'p1/v2.mp4',
  images: (count) => Array.from({ length: count }, (_, index) => `p1/v2-${index + 1}.jpg`),
  frames: (count) => Array.from({ length: count }, (_, index) => `p1/v2-beat-${index + 1}.jpg`),
  path: (asset) => `/media/${asset}`,
  retake: () => files,
};

const html = (engine: string, formats: string) => [
  '<meta name="size" content="1080x1350">',
  `<meta name="formats" content="${formats}">`,
  `<meta name="engine" content="${engine}">`,
  '<style>{{tokens}}</style><p data-service="{{service}}">{{title}}</p></body>',
].join('\n');

const template = (content: string, name = 'prueba.html'): Template =>
  ({ name, ...(templateMeta(content) as NonNullable<ReturnType<typeof templateMeta>>), html: content });

const scenes = [slide, { ...slide, title: 'Dos' }, { ...slide, title: 'Tres' }];

test('una plantilla estática pinta una imagen por lámina', async () => {
  const engines = ports();
  const steps: string[] = [];
  const { assets } = await render(engines, template(html('nativo', 'carrusel')), { service: 'One', slides: scenes }, files, {
    onStep: (name, detail) => steps.push(`${name}: ${detail}`),
  });
  assert.deepEqual(assets, ['p1/v2-1.jpg', 'p1/v2-2.jpg', 'p1/v2-3.jpg']);
  assert.deepEqual(engines.rendered.map((job) => job.path), assets.map(files.path));
  assert.equal(engines.rendered[0].width, 1080);
  assert.match(engines.rendered[1].html, /<style>:root\{--tinta:#000\}<\/style><p data-service="One">Dos<\/p>/);
  assert.deepEqual(steps, ['Renderizando láminas: 3 · prueba.html']);
});

test('una plantilla de video del motor anterior no renderiza: dice con qué se compone ahora', async () => {
  const engines = ports();
  await assert.rejects(
    render(engines, template(html('hyperframes', 'reel'), 'componentes.html'), { service: 'One', slides: scenes }, files),
    /componentes\.html es del motor anterior.*skills del perfil/,
  );
  assert.equal(engines.rendered.length, 0);
});

test('la vista previa solo devuelve HTML; una plantilla de video se reconoce, sin láminas', () => {
  const engines = ports();
  assert.equal(preview(engines.workspace, '<p>{{title}}</p>', 'One'), null);
  const carousel = preview(engines.workspace, html('nativo', 'carrusel'), 'Learn');
  assert.equal(carousel?.slides.length, 6);
  assert.match(carousel?.slides[0] ?? '', /data-service="Learn">Un título con la <mark>frase clave<\/mark>/);
  assert.equal(preview(engines.workspace, html('nativo', 'post'), '')?.slides.length, 1);
  const reel = preview(engines.workspace, html('hyperframes', 'reel'), 'One');
  assert.equal(reel?.engine, 'hyperframes');
  assert.deepEqual(reel?.slides, []);
  assert.equal('html' in (reel ?? {}), false);
  assert.equal(engines.rendered.length, 0);
});
