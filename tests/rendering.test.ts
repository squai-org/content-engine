import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildEdit, normalizeGuion } from '../src/server/domain.ts';
import type { Files } from '../src/server/media.ts';
import { findHeadlessShell } from '../src/server/engines.ts';
import { buildCompositionHtml, type CompositionJob, compositionData, gsapPath, localGsap, type RenderJob } from '../src/server/render.ts';
import { chromium } from 'playwright-core';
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
const reel = { beats, composition: '<section class="beat"></section>', cta_word: 'AGENTE' };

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
  const video = await render(animated, template(html('hyperframes', 'carrusel')), { service: 'One', ...reel }, files, {
    onStep,
  });
  assert.deepEqual(video, ['p1/v2.mp4']);
  assert.equal(animated.rendered.length, 0);
  const [job] = animated.composed;
  assert.equal(job.path, '/media/p1/v2.mp4');
  assert.equal(job.height, 1350);
  assert.equal(job.data.service, 'One');
  assert.deepEqual(job.data.beats.map((beat) => beat.text), beats.map((beat) => beat.text));
  assert.deepEqual(job.data.beats.map((beat) => beat.start), [0, 3, 7, 11, 16, 20, 24]);
  assert.equal(job.data.duration, 27);
  assert.equal(job.data.cta_word, 'AGENTE');
  assert.equal(job.composition, reel.composition);
  assert.deepEqual(steps, [
    'Renderizando láminas: 3 · prueba.html',
    'Renderizando video: 7 beats · 27 s · prueba.html',
  ]);

  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    render(animated, template(html('hyperframes', 'reel')), { service: '', ...reel }, files, {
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
  assert.deepEqual(job.data.beats, []);
  assert.equal(job.composition, undefined);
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
  assert.equal(animated.composed[0].data.beats.length, 7);
  assert.ok(animated.composed[0].composition);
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
    render(engines, template(html('nativo', 'reel')), { service: 'One', ...reel }, files),
    /pinta láminas/,
  );
  assert.equal(engines.composed.length + engines.rendered.length, 0);
});

/** El headless shell de playwright, donde lo busca el servidor o, en Windows, en su carpeta local. */
function headlessShell(): string | undefined {
  const found = findHeadlessShell([process.env.PLAYWRIGHT_BROWSERS_PATH ?? '', join(homedir(), '.cache', 'ms-playwright')].filter(Boolean));
  const local = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (found || !process.env.LOCALAPPDATA || !existsSync(local)) return found;
  return readdirSync(local)
    .filter((name) => name.startsWith('chromium_headless_shell-'))
    .map((build) => join(local, build, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'))
    .find((path) => existsSync(path));
}
const shell = headlessShell();

test(
  'el marco entrega el timeline con la duración del guion, cada beat entra en su corte y el cierre queda al final',
  { skip: shell ? false : 'no hay headless shell de playwright' },
  async () => {
    const marco = readFileSync(join(import.meta.dirname, 'fixtures', 'workspace', 'templates', 'reel-marco.html'), 'utf8');
    const composition = readFileSync(join(import.meta.dirname, '..', 'src', 'server', 'reel-sample.html'), 'utf8');
    const data = compositionData('One', beats, 'AGENTE');
    const html = localGsap(buildCompositionHtml(marco, '', data, composition), `<script>${readFileSync(gsapPath(), 'utf8')}</script>`);
    const browser = await chromium.launch({ executablePath: shell });
    try {
      const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      // Sin red: las fuentes caen a las de respaldo, el timeline no depende de ellas.
      await page.route(/^https?:/, (route) => route.abort());
      await page.setContent(html);
      const at = (time: number) =>
        page.evaluate((seconds) => {
          const timeline = (window as unknown as { __timelines: Record<string, { seek(t: number): void }> }).__timelines.main;
          timeline.seek(seconds);
          const visible = (element: Element | null) => !!element && getComputedStyle(element).visibility === 'visible';
          return {
            beats: [...document.querySelectorAll('#stage [data-beat]')].map(visible),
            closing: visible(document.getElementById('closing')),
          };
        }, time);
      assert.deepEqual(errors, []);
      assert.equal(await page.evaluate(() => (window as unknown as { __timelines: Record<string, { duration(): number }> }).__timelines.main.duration()), 27);
      const shown = beats.slice(0, -1);
      for (const [index, beat] of shown.entries()) {
        const state = await at(data.beats[index].start + beat.seconds / 2);
        assert.equal(state.beats[index], true, `beat ${index + 1} en su corte`);
        assert.equal(state.beats.slice(index + 1).some(Boolean), false, `nada después del beat ${index + 1}`);
        assert.equal(state.closing, false);
      }
      const closing = data.beats[data.beats.length - 1];
      assert.equal((await at(closing.start + 1)).closing, true);
      assert.equal((await at(data.duration)).closing, true);
      assert.deepEqual(
        await page.evaluate(() => ['closing-text', 'closing-cta', 'closing-word'].map((id) => document.getElementById(id)?.textContent)),
        [closing.text.replace(/\[\[|\]\]/g, ''), closing.cta, 'AGENTE'],
      );
      assert.match(await page.textContent('#closing') ?? '', /squai\.io.*@heysquai/);
      assert.equal(await page.locator('#closing svg[aria-label="Squai"]').count(), 1);
    } finally {
      await browser.close();
    }
  },
);

test(
  'un reel con un personaje que entra, inclina la cabeza y cambia de cara y de pose renderiza en el marco',
  { skip: shell ? false : 'no hay headless shell de playwright' },
  async () => {
    const marco = readFileSync(join(import.meta.dirname, 'fixtures', 'workspace', 'templates', 'reel-marco.html'), 'utf8');
    const composition = [
      '<peep id="sofi" character="sofi" poses="pie-senala-1 pie-brazos-cruzados-1" faces="sorpresa preocupacion alegria"',
      ' style="position:absolute;left:240px;top:260px;width:600px;height:1600px"></peep>',
      '<script>',
      'const { peep, beats } = MARCO;',
      'peep.enter("#sofi", 0, "bounce");',
      'peep.face("#sofi", "preocupacion", beats[1].start);',
      'peep.pose("#sofi", "pie-brazos-cruzados-1", beats[1].start, { fade: 0.3 });',
      'peep.tilt("#sofi", 12, beats[2].start);',
      'peep.face("#sofi", "alegria", beats[3].start);',
      'peep.pose("#sofi", "pie-senala-1", beats[3].start);',
      '</script>',
    ].join('');
    const engines = ports();
    await render(engines, template(marco), { service: 'Grow', beats, composition, cta_word: 'AGENTE' }, files);
    const [job] = engines.composed;
    const html = localGsap(buildCompositionHtml(marco, '', job.data, job.composition), `<script>${readFileSync(gsapPath(), 'utf8')}</script>`);
    const browser = await chromium.launch({ executablePath: shell });
    try {
      const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route(/^https?:/, (route) => route.abort());
      await page.setContent(html);
      assert.deepEqual(errors, []);
      const at = (time: number) =>
        page.evaluate((seconds) => {
          const scope = window as unknown as { __timelines: Record<string, { seek(t: number): void }>; gsap: { getProperty(el: Element, key: string): number } };
          scope.__timelines.main.seek(seconds);
          const shown = (selector: string, key: string) =>
            [...document.querySelectorAll<HTMLElement | SVGElement>(selector)]
              .filter((element) => getComputedStyle(element).visibility === 'visible' && Number(getComputedStyle(element).opacity) > 0.5)
              .map((element) => element.dataset[key]);
          const sofi = document.getElementById('sofi')!;
          const box = sofi.getBoundingClientRect();
          return {
            faces: shown('#sofi .peep-face', 'face'),
            poses: shown('#sofi .peep-pose', 'pose'),
            tilt: Math.round(scope.gsap.getProperty(sofi.querySelector('.peep-head')!, 'rotation')),
            opacity: Number(getComputedStyle(sofi).opacity),
            painted: box.width > 0 && box.height > 0,
          };
        }, time);
      const middle = (index: number) => job.data.beats[index].start + job.data.beats[index].seconds / 2;
      assert.deepEqual(await at(middle(0)), { faces: ['sorpresa'], poses: ['pie-senala-1'], tilt: 0, opacity: 1, painted: true });
      assert.deepEqual(await at(middle(1)), { faces: ['preocupacion'], poses: ['pie-brazos-cruzados-1'], tilt: 0, opacity: 1, painted: true });
      assert.deepEqual(await at(middle(2)), { faces: ['preocupacion'], poses: ['pie-brazos-cruzados-1'], tilt: 8, opacity: 1, painted: true });
      assert.deepEqual(await at(middle(3)), { faces: ['alegria'], poses: ['pie-senala-1'], tilt: 8, opacity: 1, painted: true });
      // Volver atrás en el timeline deja al personaje como estaba: el render puede buscar cualquier frame.
      assert.equal((await at(0)).opacity, 0);
      assert.deepEqual(await at(middle(0)), { faces: ['sorpresa'], poses: ['pie-senala-1'], tilt: 0, opacity: 1, painted: true });
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
