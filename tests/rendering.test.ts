import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildEdit, normalizeGuion } from '../src/server/domain.ts';
import type { Files } from '../src/server/media.ts';
import type { CompositionJob, RenderJob } from '../src/server/render.ts';
import { preview, render, renderSample, sampleTemplate, type Template } from '../src/server/rendering.ts';
import { templateMeta } from '../src/server/workspace.ts';
import { guiones, slide, transcript } from './support.ts';

function ports() {
  const rendered: RenderJob[] = [];
  const composed: CompositionJob[] = [];
  return {
    rendered,
    composed,
    renderer: async (jobs: RenderJob[]) => {
      rendered.push(...jobs);
    },
    compose: async (job: CompositionJob) => {
      composed.push(job);
    },
    photos: async () => 'data:image/jpeg;base64,QUJD',
    workspace: { tokens: () => ':root{--tinta:#000}' },
  };
}

const files: Files = {
  video: 'p1/v2.mp4',
  images: (count) => Array.from({ length: count }, (_, index) => `p1/v2-${index + 1}.jpg`),
  path: (asset) => `/media/${asset}`,
};

function html(engine: string, formats: string, extra = ''): string {
  return [
    '<meta name="size" content="1080x1350">',
    `<meta name="formats" content="${formats}">`,
    `<meta name="engine" content="${engine}">`,
    extra,
    '<style>{{tokens}}</style><p data-service="{{service}}">{{title}}</p>',
    '<div data-duration="{{duration}}" data-media-start="{{media_start}}"></div>',
    '<script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>',
    '<script>const DATA = {{data}};</script></body>',
  ].join('\n');
}

function template(content: string, name = 'prueba.html'): Template {
  return { name, ...(templateMeta(content) as NonNullable<ReturnType<typeof templateMeta>>), html: content };
}

const scenes = [slide, { ...slide, title: 'Dos' }, { ...slide, title: 'Tres' }];
const beats = normalizeGuion(guiones.concepto).beats;

test('el motor sale de la plantilla, no del formato de la pieza', async () => {
  const native = ports();
  const steps: string[] = [];
  const onStep = (name: string, detail: string) => steps.push(`${name}: ${detail}`);
  const images = await render(native, template(html('nativo', 'reel')), { service: 'One', slides: scenes }, files, {
    onStep,
  });
  assert.deepEqual(images, ['p1/v2-1.jpg', 'p1/v2-2.jpg', 'p1/v2-3.jpg']);
  assert.equal(native.composed.length, 0);
  assert.deepEqual(native.rendered.map((job) => job.path), images.map(files.path));
  assert.equal(native.rendered[0].width, 1080);
  assert.match(native.rendered[1].html, /<style>:root\{--tinta:#000\}<\/style><p data-service="One">Dos<\/p>/);

  const animated = ports();
  const video = await render(animated, template(html('hyperframes', 'carrusel')), { service: 'One', beats }, files, {
    onStep,
  });
  assert.deepEqual(video, ['p1/v2.mp4']);
  assert.equal(animated.rendered.length, 0);
  const [job] = animated.composed;
  assert.equal(job.path, '/media/p1/v2.mp4');
  assert.equal(job.height, 1350);
  assert.equal(job.data.service, 'One');
  assert.deepEqual(job.data.scenes.map((scene) => scene.title), beats.map((beat) => beat.text));
  assert.deepEqual(job.data.scenes.map((scene) => scene.start), [0, 3, 7, 11, 16, 20, 24]);
  assert.equal(job.data.duration, 27);
  assert.deepEqual(steps, [
    'Renderizando láminas: 3 · prueba.html',
    'Renderizando video: 7 beats · 27 s · prueba.html',
  ]);

  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    render(animated, template(html('hyperframes', 'reel')), { service: '', beats }, files, {
      signal: aborted.signal,
    }),
  );
  assert.equal(animated.composed.length, 1);
});

test('un video grabado se compone sobre su material con la edición', async () => {
  const animated = ports();
  const steps: string[] = [];
  const built = buildEdit(
    { duration: 20, words: transcript },
    { trim: { start: 0.5, end: 15 }, fixes: [], emphasis: [], hook: 'Un [[hook]]', cta: 'Ya', moments: [] },
  );
  const assets = await render(
    animated,
    template(html('hyperframes', 'reel', '<meta name="footage" content="si">'), 'video.html'),
    { service: 'One', footage: { ...built, start: 0.5, path: '/media/p1/material.mp4' } },
    files,
    { onStep: (name, detail) => steps.push(`${name}: ${detail}`) },
  );
  assert.deepEqual(assets, ['p1/v2.mp4']);
  const [job] = animated.composed;
  assert.equal(job.footage, '/media/p1/material.mp4');
  assert.deepEqual(job.data.footage, { src: '', start: 0.5 });
  assert.deepEqual(job.data.scenes, []);
  assert.equal(job.data.duration, built.duration);
  assert.equal(job.data.edit?.hook, 'Un [[hook]]');
  assert.deepEqual(steps, [
    `Renderizando video: ${Math.round(built.duration)} s · ${built.edit.captions.length} subtítulos · 0 animaciones · video.html`,
  ]);
});

test('la vista previa decide el motor igual que la producción y solo devuelve HTML', () => {
  const engines = ports();
  assert.equal(preview(engines, '<p>{{title}}</p>', 'One'), null);

  const carousel = preview(engines, html('nativo', 'carrusel'), 'Learn');
  assert.equal(carousel?.slides.length, 6);
  assert.equal(carousel?.duration, undefined);
  assert.match(carousel?.slides[0] ?? '', /data-service="Learn">Un título con la <mark>frase clave<\/mark>/);
  assert.equal(preview(engines, html('nativo', 'post'), '')?.slides.length, 1);

  const reel = preview(engines, html('hyperframes', 'reel'), 'One');
  assert.equal(reel?.engine, 'hyperframes');
  assert.equal(reel?.slides.length, 1);
  assert.ok((reel?.duration ?? 0) > 10);
  assert.doesNotMatch(reel?.slides[0] ?? '', /cdn\.jsdelivr\.net/);
  assert.match(reel?.slides[0] ?? '', /addEventListener\("message"/);
  assert.equal('name' in (reel ?? {}), false);
  assert.equal('html' in (reel ?? {}), false);

  const footage = preview(engines, html('hyperframes', 'reel', '<meta name="footage" content="si">'), '');
  assert.equal(footage?.footage, true);
  assert.match(footage?.slides[0] ?? '', /"captions":\[/);
  assert.match(footage?.slides[0] ?? '', /data-media-start="0"/);

  assert.equal(engines.rendered.length + engines.composed.length, 0);
});

test('solo una plantilla de reel animada genera un video de muestra', async () => {
  assert.equal(sampleTemplate(html('nativo', 'reel')), null);
  assert.equal(sampleTemplate(html('hyperframes', 'carrusel')), null);
  assert.equal(sampleTemplate('<p></p>'), null);
  const reel = sampleTemplate(html('hyperframes', 'reel')) as Template;
  const animated = ports();
  assert.deepEqual(await renderSample(animated, reel, 'One', files), ['p1/v2.mp4']);
  assert.equal(animated.composed[0].data.scenes.length, 7);
  assert.equal(animated.composed[0].data.service, 'One');

  const recorded = sampleTemplate(html('hyperframes', 'reel', '<meta name="footage" content="si">')) as Template;
  await renderSample(animated, recorded, 'One', files);
  assert.ok(animated.composed[1].data.edit?.captions.length);
  assert.equal(animated.composed[1].footage, undefined);
});

test('una plantilla de video no anima láminas ni una de láminas anima un guion', async () => {
  const engines = ports();
  await assert.rejects(
    render(engines, template(html('hyperframes', 'reel')), { service: 'One', slides: scenes }, files),
    /anima un guion, no láminas/,
  );
  await assert.rejects(
    render(engines, template(html('nativo', 'reel')), { service: 'One', beats }, files),
    /pinta láminas/,
  );
  assert.equal(engines.composed.length + engines.rendered.length, 0);
});
