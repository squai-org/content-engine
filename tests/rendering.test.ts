import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildEdit, type Edit, normalizeGuion } from '../src/server/domain.ts';
import type { Files } from '../src/server/media.ts';
import { findHeadlessShell } from '../src/server/engines.ts';
import {
  buildCompositionHtml,
  type CompositionData,
  type CompositionJob,
  compositionData,
  CompositionErrors,
  gsapPath,
  localGsap,
  type RenderJob,
  type Verification,
  verifyComposition,
  withoutNetwork,
} from '../src/server/render.ts';
import { chromium } from 'playwright-core';
import { preview, render, renderSample, sampleTemplate, type Template } from '../src/server/rendering.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { templateMeta } from '../src/server/workspace.ts';
import { compositionViolations } from '../src/server/domain.ts';
import { compositionCharacterViolations, peepTags } from '../src/server/characters.ts';
import { assembleCharacters } from '../src/server/peeps.ts';
import { fixtureGuionRules, guiones, slide, transcript } from './support.ts';

/** El marco de squai y la skill del animador con que nace el workspace. */
const MARCO = INITIAL_FILES['bases/perfiles/squai/templates/reel-marco.html'];
const ANIMATOR_SKILL_PATH = join(import.meta.dirname, '..', 'src', 'server', 'initial', 'animador-reel.md');

function ports(verdicts: Verification[] = []) {
  const rendered: RenderJob[] = [];
  const composed: CompositionJob[] = [];
  return {
    rendered,
    composed,
    media: { frameRate: async () => '30/1' },
    renderer: async (jobs: RenderJob[]) => {
      rendered.push(...jobs);
    },
    compose: async (job: CompositionJob): Promise<Verification> => {
      composed.push(job);
      return verdicts.shift() ?? { frames: job.frames };
    },
    photos: async () => 'data:image/jpeg;base64,QUJD',
    workspace: { tokens: () => ':root{--tinta:#000}' },
  };
}

const files: Files = {
  video: 'p1/v2.mp4',
  images: (count) => Array.from({ length: count }, (_, index) => `p1/v2-${index + 1}.jpg`),
  frames: (count) => Array.from({ length: count }, (_, index) => `p1/v2-beat-${index + 1}.jpg`),
  path: (asset) => `/media/${asset}`,
  retake: () => files,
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
const beats = normalizeGuion(guiones.concepto, fixtureGuionRules()).beats;
const reel = { beats, composition: '<section class="beat"></section>', cta_word: 'AGENTE' };

test('el motor sale de la plantilla, no del formato de la pieza', async () => {
  const native = ports();
  const steps: string[] = [];
  const onStep = (name: string, detail: string) => steps.push(`${name}: ${detail}`);
  const { assets: images, frames: none } = await render(native, template(html('nativo', 'reel')), { service: 'One', slides: scenes }, files, {
    onStep,
  });
  assert.deepEqual(images, ['p1/v2-1.jpg', 'p1/v2-2.jpg', 'p1/v2-3.jpg']);
  assert.deepEqual(none, []);
  assert.equal(native.composed.length, 0);
  assert.deepEqual(native.rendered.map((job) => job.path), images.map(files.path));
  assert.equal(native.rendered[0].width, 1080);
  assert.match(native.rendered[1].html, /<style>:root\{--tinta:#000\}<\/style><p data-service="One">Dos<\/p>/);

  const animated = ports();
  const video = await render(animated, template(html('hyperframes', 'carrusel')), { service: 'One', ...reel }, files, {
    onStep,
  });
  // Un frame clave por beat, junto al video.
  const frames = beats.map((_, index) => `/media/p1/v2-beat-${index + 1}.jpg`);
  assert.deepEqual(video, { assets: ['p1/v2.mp4'], frames });
  assert.equal(animated.rendered.length, 0);
  const [job] = animated.composed;
  assert.equal(job.path, '/media/p1/v2.mp4');
  assert.deepEqual(job.frames, frames);
  assert.equal(job.height, 1350);
  assert.equal(job.data.service, 'One');
  assert.deepEqual(job.data.beats.map((beat) => beat.text), beats.map((beat) => beat.text));
  assert.deepEqual(job.data.beats.map((beat) => beat.start), [0, 5.3, 10.3, 15.3, 21.3, 26.3, 31.3]);
  assert.equal(job.data.duration, 39);
  assert.equal(job.data.cta_word, 'AGENTE');
  assert.equal(job.composition, reel.composition);
  assert.deepEqual(steps, [
    'Renderizando láminas: 3 · prueba.html',
    'Renderizando video: 7 beats · 39 s · prueba.html',
  ]);

  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    render(animated, template(html('hyperframes', 'reel')), { service: '', ...reel }, files, {
      signal: aborted.signal,
    }),
  );
  assert.equal(animated.composed.length, 1);

  // Los errores técnicos del render salen tal cual, sin assets.
  const broken = ports([{ errors: ['Error de JavaScript en la página: boom', 'El timeline dura 3 s; el guion dura 27 s.'] }]);
  await assert.rejects(
    render(broken, template(html('hyperframes', 'reel')), { service: 'One', ...reel }, files),
    (error) => error instanceof CompositionErrors && error.errors.length === 2 && /boom/.test(error.errors[0]),
  );
});

test('la salida estándar conserva los fps del material entre 23 y 60, incluidas fracciones', async () => {
  const video = template(html('hyperframes', 'reel', '<meta name="footage" content="si">'));
  const built = buildEdit(
    { duration: 20, words: transcript },
    { trim: { start: 0, end: 15 }, fixes: [], emphasis: [], hook: '', cta: '', moments: [] },
  );
  for (const [source, fps] of [
    ['23/1', '23/1'], ['30000/1001', '30000/1001'], ['25/1', '25/1'], ['60/1', '60/1'],
    ['22/1', '30'], ['120/1', '30'], ['0/0', '30'],
  ]) {
    const engines = { ...ports(), media: { frameRate: async () => source } };
    await render(engines, video, { service: '', footage: { ...built, start: 0, path: 'material.mp4' } }, files);
    assert.deepEqual(engines.composed.map((job) => job.fps), [fps]);
  }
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
  assert.deepEqual(assets, { assets: ['p1/v2.mp4'], frames: [] });
  const [job] = animated.composed;
  assert.equal(job.frames.length, 0);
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
    const marco = MARCO;
    // Como en el render: los personajes declarados llegan ensamblados.
    const composition = assembleCharacters(readFileSync(join(import.meta.dirname, '..', 'src', 'server', 'reel-sample.html'), 'utf8'));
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
      assert.equal(await page.evaluate(() => (window as unknown as { __timelines: Record<string, { duration(): number }> }).__timelines.main.duration()), 39);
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
    const marco = MARCO;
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

/** Abre el marco con `composition` sobre el guion concepto, sin red y con la política del render; `at` mueve el timeline y lee la página. */
async function openMarco(composition: string, data = compositionData('One', beats, 'AGENTE')) {
  const marco = MARCO;
  const html = localGsap(
    withoutNetwork(buildCompositionHtml(marco, '', data, composition)),
    `<script>${readFileSync(gsapPath(), 'utf8')}</script>`,
  );
  const browser = await chromium.launch({ executablePath: shell });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route(/^https?:/, (route) => route.abort());
  await page.setContent(html);
  const at = async <T>(time: number, read: () => T): Promise<T> => {
    await page.evaluate((seconds) => {
      (window as unknown as { __timelines: Record<string, { seek(t: number): void }> }).__timelines.main.seek(seconds);
    }, time);
    return page.evaluate(read);
  };
  return { browser, page, errors, at };
}

test('el fondo pasa a oscuro en la tensión y vuelve a claro, con una transición continua', { skip: shell ? false : 'no hay headless shell de playwright' }, async () => {
  // Concepto: gancho 0-5,3, tensión 5,3-10,3, definición 10,3-15,3.
  const { browser, errors, at } = await openMarco('');
  try {
    const tone = () => {
      const style = getComputedStyle(document.getElementById('root') as Element);
      return { background: style.backgroundColor, color: style.color };
    };
    const light = { background: 'rgb(244, 246, 255)', color: 'rgb(10, 12, 26)' };
    const dark = { background: 'rgb(10, 12, 26)', color: 'rgb(244, 246, 255)' };
    assert.deepEqual(await at(0, tone), light);
    assert.deepEqual(await at(5.2, tone), light);
    const entering = await at(5.6, tone);
    assert.notDeepEqual(entering, light);
    assert.notDeepEqual(entering, dark);
    assert.deepEqual(await at(7.3, tone), dark);
    const leaving = await at(10.6, tone);
    assert.notDeepEqual(leaving, light);
    assert.notDeepEqual(leaving, dark);
    assert.deepEqual(await at(12.3, tone), light);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('los helpers de movimiento del marco animan sobre el timeline', { skip: shell ? false : 'no hay headless shell de playwright' }, async () => {
  const composition = `
<h1 id="t" style="position:absolute;left:90px;top:300px;width:600px;font:700 80px/1.1 sans-serif"></h1>
<span id="w" style="position:absolute;left:90px;top:700px;font-size:60px"></span>
<div id="a" style="position:absolute;left:100px;top:100px;width:200px;height:200px;border-radius:31%;background:var(--main)"></div>
<div id="b" style="position:absolute;left:500px;top:900px;width:400px;height:120px;border-radius:24px;background:var(--main3)"></div>
<div id="o" style="position:absolute;inset:0;background:var(--hl);visibility:hidden"></div>
<div id="cam" style="position:absolute;inset:0;pointer-events:none"><div id="target" style="position:absolute;left:700px;top:1300px;width:100px;height:100px"></div></div>
<span id="n" style="position:absolute;left:90px;top:1500px"></span>
<svg style="position:absolute;left:0;top:1600px" width="400" height="20"><path id="p" d="M0 10 L300 10" stroke="black"/></svg>
<script>
MARCO.write(document.getElementById("t"), "uno dos [[tres]] cuatro cinco seis");
MARCO.reveal("#t", 1);
MARCO.swap("#w", ["uno", "dos", "tres"], 1, { every: 1 });
MARCO.morph("#a", "#b", 4);
MARCO.circle("#o", 6, { origin: "#target" });
MARCO.push("#cam", "#target", 8, { scale: 2 });
MARCO.count("#n", 40, 10, { duration: 1 });
MARCO.draw("#p", 12, { duration: 1 });
</script>`;
  const { browser, errors, at } = await openMarco(composition);
  try {
    // Revelación con máscara por línea: cada palabra sube desde su máscara, la primera línea antes que la última.
    const shown = () =>
      [...document.querySelectorAll('#t .mask')].map((mask) => {
        const box = mask.getBoundingClientRect();
        const word = (mask.firstElementChild as Element).getBoundingClientRect();
        return Math.max(0, Math.min(box.bottom, word.bottom) - Math.max(box.top, word.top)) / word.height;
      });
    assert.equal(await at(0, () => document.getElementById('t')?.textContent), 'uno dos tres cuatro cinco seis');
    assert.equal(await at(0, () => document.querySelectorAll('#t .mark').length), 1);
    assert.ok((await at(0.5, shown)).every((part) => part < 0.05));
    const rising = await at(1.3, shown);
    assert.ok(rising[0] > rising[rising.length - 1] + 0.1, `la primera línea va delante: ${rising}`);
    assert.ok((await at(3, shown)).every((part) => part > 0.95));

    // Palabra que cambia: una a la vez, en su máscara.
    const word = () =>
      [...document.querySelectorAll('#w > *')]
        .filter((part) => {
          const box = (document.getElementById('w') as Element).getBoundingClientRect();
          const rect = part.getBoundingClientRect();
          return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
        })
        .map((part) => part.textContent);
    assert.deepEqual(await at(0.5, word), ['uno']);
    assert.deepEqual(await at(1.6, word), ['dos']);
    assert.deepEqual(await at(2.6, word), ['tres']);

    // Transformación de forma: la forma viaja y se convierte en la otra.
    const morph = () => ({
      a: getComputedStyle(document.getElementById('a') as Element).opacity,
      b: getComputedStyle(document.getElementById('b') as Element).opacity,
      middle: document.elementFromPoint(450, 580)?.id ?? '',
    });
    assert.deepEqual(await at(3.9, morph), { a: '1', b: '0', middle: 'stage' });
    const travelling = await at(4.4, morph);
    assert.equal(travelling.a, '0');
    assert.equal(travelling.b, '0');
    assert.ok(!['a', 'b', 'cam', 'stage'].includes(travelling.middle), `algo viaja por el medio: ${travelling.middle}`);
    assert.deepEqual(await at(5, morph), { a: '0', b: '1', middle: 'stage' });

    // Apertura con círculo desde un elemento.
    const opening = () => {
      const style = getComputedStyle(document.getElementById('o') as Element);
      return { visibility: style.visibility, clip: style.clipPath };
    };
    assert.equal((await at(5.9, opening)).visibility, 'hidden');
    const open = await at(7, opening);
    assert.equal(open.visibility, 'visible');
    assert.match(open.clip, /^circle\(150% at 750px 1350px\)$/);

    // Empuje de cámara: el destino crece sin moverse de su lugar.
    const target = () => {
      const box = (document.getElementById('target') as Element).getBoundingClientRect();
      return [Math.round(box.width), Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)];
    };
    assert.deepEqual(await at(7.9, target), [100, 750, 1350]);
    assert.deepEqual(await at(9.5, target), [200, 750, 1350]);

    // Contador y dibujo de línea.
    const count = () => document.getElementById('n')?.textContent;
    assert.equal(await at(9.9, count), '0');
    const counting = Number(await at(10.5, count));
    assert.ok(counting > 0 && counting < 40, `${counting}`);
    assert.equal(await at(11.2, count), '40');
    const drawn = () => Math.round(Number.parseFloat(getComputedStyle(document.getElementById('p') as Element).strokeDashoffset));
    assert.equal(await at(11.9, drawn), 300);
    assert.equal(await at(13.1, drawn), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test(
  'el reel de ejemplo usa los helpers del marco y la skill del animador los describe con el ejemplo dorado',
  { skip: shell ? false : 'no hay headless shell de playwright' },
  async () => {
    const sample = readFileSync(join(import.meta.dirname, '..', 'src', 'server', 'reel-sample.html'), 'utf8');
    const workspace = join(import.meta.dirname, 'fixtures', 'workspace');
    const skill = readFileSync(ANIMATOR_SKILL_PATH, 'utf8');
    // Los personajes del guion de muestra (Sofi en el gancho, la tensión y el remate) están en el ejemplo,
    // con entrada, inclinación de cabeza y cambio de cara, y existen en el catálogo.
    assert.deepEqual([...compositionViolations(sample), ...compositionCharacterViolations(sample)], []);
    const sofi = peepTags(sample).filter((tag) => tag.attributes.character === 'sofi');
    assert.deepEqual(sofi.map((tag) => tag.attributes.id), ['sofi-gancho', 'sofi-tension', 'sofi-remate']);
    const faces = sofi.flatMap((tag) => tag.attributes.faces.split(' '));
    for (const face of ['sorpresa', 'preocupacion', 'alegria']) assert.ok(faces.includes(face), `Sofi trae la cara ${face}`);
    for (const move of ['enter', 'tilt', 'face']) assert.ok(sample.includes(`MARCO.peep.${move}(`), `el ejemplo usa MARCO.peep.${move}`);
    const { browser, errors, at } = await openMarco(assembleCharacters(sample));
    try {
      const marco = await at(0, () => Object.keys((window as unknown as { MARCO: object }).MARCO));
      const helpers = ['reveal', 'swap', 'morph', 'circle', 'push', 'count', 'draw'];
      assert.deepEqual(marco, ['timeline', 'beats', 'duration', 'service', 'write', 'peep', ...helpers]);
      for (const name of marco) assert.ok(skill.includes(`MARCO.${name}`), `la skill describe MARCO.${name}`);
      for (const name of helpers) assert.ok(sample.includes(`MARCO.${name}(`), `el ejemplo usa MARCO.${name}`);
      // El ejemplo dorado de la skill es el mismo reel de ejemplo que se ve en Plantillas.
      const golden = /```html\r?\n([\s\S]+?)```/.exec(skill)?.[1] ?? '';
      assert.equal(golden.replace(/\r\n/g, '\n').trim(), sample.replace(/\r\n/g, '\n').trim());
      // El sistema de video dice los colores del marco y ya no trae las reglas viejas.
      const system = readFileSync(join(workspace, 'bases', 'sistema-de-video.md'), 'utf8');
      const services = /const SERVICES = \{([\s\S]+?)\};/.exec(MARCO)?.[1] ?? '';
      for (const color of services.match(/#[0-9a-f]{6}/gi) ?? []) assert.ok(system.includes(color), `sistema-de-video trae ${color}`);
      assert.doesNotMatch(system, /palabra por palabra|40 s|Texto siempre Midnight|nada se mueve/i);
      // Tensión en oscuro dentro del ejemplo: el texto del beat se lee claro sobre fondo oscuro.
      const tension = await at(8, () => {
        const say = document.querySelector('#stage [data-beat="1"] .say') as Element;
        return [getComputedStyle(document.getElementById('root') as Element).backgroundColor, getComputedStyle(say).color];
      });
      assert.deepEqual(tension, ['rgb(10, 12, 26)', 'rgb(244, 246, 255)']);
      // En la tensión Sofi ya cambió de la sorpresa a la preocupación.
      const face = await at(8, () =>
        [...document.querySelectorAll('#sofi-tension .peep-face')]
          .filter((part) => getComputedStyle(part).visibility !== 'hidden')
          .map((part) => (part as SVGElement).dataset.face),
      );
      assert.deepEqual(face, ['preocupacion']);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);

/** Una composición mínima: el texto de cada beat entra en su corte y sale al terminar. */
const MINIMAL_COMPOSITION = `<div id="beats"></div>
<script>
MARCO.beats.slice(0, -1).forEach((beat, index) => {
  const title = MARCO.write(document.createElement("h1"), beat.text);
  title.dataset.beat = index;
  title.style.cssText = "position:absolute;inset:0;display:grid;place-items:center;padding:90px;font-size:96px;visibility:hidden";
  document.getElementById("beats").append(title);
  MARCO.timeline.set(title, { visibility: "visible" }, beat.start).set(title, { visibility: "hidden" }, beat.start + beat.seconds);
});
</script>`;

function marcoPage(composition: string): string {
  const marco = MARCO;
  const data = compositionData('One', beats, 'AGENTE');
  return localGsap(withoutNetwork(buildCompositionHtml(marco, '', data, composition)), `<script>${readFileSync(gsapPath(), 'utf8')}</script>`);
}

test(
  'smoke: el marco con una composición mínima registra el timeline con la duración del guion y deja un frame por beat',
  { skip: shell ? false : 'no hay headless shell de playwright' },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'frames-'));
    try {
      const data = compositionData('One', beats, 'AGENTE');
      const frames = beats.map((_, index) => join(dir, `v1-beat-${index + 1}.jpg`));
      const job = { data, width: 1080, height: 1920, frames };
      assert.deepEqual(await verifyComposition(shell, marcoPage(MINIMAL_COMPOSITION), job), { frames });
      const written = frames.map((frame) => readFileSync(frame));
      assert.ok(written.every((bytes) => bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))));
      // Cada beat se ve distinto: el gancho no es el cierre.
      assert.notDeepEqual(written[0], written[written.length - 1]);

      // Los errores técnicos salen tal cual, sin frames.
      const broken = await verifyComposition(shell, marcoPage('<script>boom();</script>'), job);
      assert.ok('errors' in broken && broken.errors.some((error) => /Error de JavaScript en la página: .*boom/.test(error)));
      const longer = await verifyComposition(shell, marcoPage('<script>MARCO.timeline.set({}, {}, 40);</script>'), job);
      assert.deepEqual(longer, { errors: ['El timeline dura 40 s; el guion dura 39 s.'] });
      const unregistered = await verifyComposition(shell, marcoPage('<script>delete window.__timelines.main;</script>'), job);
      assert.deepEqual(unregistered, { errors: ['El timeline main no está registrado en window.__timelines.'] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test(
  'en el render del marco, cualquier petición a un host distinto de las fuentes falla y la composición sigue corriendo',
  { skip: shell ? false : 'no hay headless shell de playwright' },
  async () => {
    const marco = MARCO;
    const composition = `<script>
      addEventListener('securitypolicyviolation', (event) => (window.blocked ||= []).push(event.blockedURI));
      fetch('https://api.example.com/datos').catch(() => {});
      new Image().src = 'https://tracker.example.com/pixel.gif';
      MARCO.timeline.set({}, {}, 0);
    </script><img src="https://images.example.com/a.png">`;
    const html = localGsap(
      withoutNetwork(buildCompositionHtml(marco, '', compositionData('One', beats, 'AGENTE'), composition)),
      `<script>${readFileSync(gsapPath(), 'utf8')}</script>`,
    );
    const browser = await chromium.launch({ executablePath: shell });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route(/^https?:/, (route) => route.abort());
      await page.setContent(html);
      await page.waitForTimeout(300);
      const blocked = await page.evaluate(() => (window as unknown as { blocked?: string[] }).blocked ?? []);
      assert.deepEqual(errors, []);
      assert.deepEqual(blocked.sort(), ['https://api.example.com/datos', 'https://images.example.com/a.png', 'https://tracker.example.com/pixel.gif']);
      assert.equal(await page.evaluate(() => typeof (window as unknown as { __timelines?: unknown }).__timelines), 'object');
    } finally {
      await browser.close();
    }
  },
);

/** Un servidor local que cuenta las peticiones que le llegan: lo que la página logró mandar fuera. */
async function listener() {
  const { createServer } = await import('node:http');
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(`${request.method} ${request.url}`);
    response.end('ok');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  return { hits, url: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(done)) };
}

test(
  'la política del marco no deja que la composición envíe un formulario fuera',
  { skip: shell ? false : 'no hay headless shell de playwright' },
  async () => {
    const outside = await listener();
    const marco = MARCO;
    const composition = `<form id="f" method="post" action="${outside.url}/robado"><input name="x" value="1"></form>`;
    const html = localGsap(
      withoutNetwork(buildCompositionHtml(marco, '', compositionData('One', beats, 'AGENTE'), composition)),
      `<script>${readFileSync(gsapPath(), 'utf8')}</script>`,
    );
    const browser = await chromium.launch({ executablePath: shell });
    try {
      const page = await browser.newPage();
      await page.setContent(html);
      await page.evaluate(() => (document.getElementById('f') as HTMLFormElement).submit());
      await page.waitForTimeout(500);
      assert.deepEqual(outside.hits, []);
    } finally {
      await browser.close();
      await outside.close();
    }
  },
);

test(
  'al verificar la composición el navegador no llega a la red aunque la página no traiga su política',
  { skip: shell ? false : 'no hay headless shell de playwright' },
  async () => {
    const outside = await listener();
    const dir = mkdtempSync(join(tmpdir(), 'frames-'));
    try {
      const marco = MARCO;
      const composition = `<img src="${outside.url}/pixel.gif"><script>fetch('${outside.url}/datos').catch(() => {});</script>`;
      const data = compositionData('One', beats, 'AGENTE');
      // Sin withoutNetwork: la verificación no depende solo de la política de la página.
      const html = localGsap(buildCompositionHtml(marco, '', data, composition), `<script>${readFileSync(gsapPath(), 'utf8')}</script>`);
      const frames = beats.map((_, index) => join(dir, `v1-beat-${index + 1}.jpg`));
      await verifyComposition(shell, html, { data, width: 1080, height: 1920, frames });
      assert.deepEqual(outside.hits, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await outside.close();
    }
  },
);

test('la escena de cierre no corta un resaltado largo: todo su texto queda dentro del lienzo', { skip: shell ? false : 'no hay headless shell de playwright' }, async () => {
  // El caso real: el nombre del curso resaltado no cabe en una línea a 104 px.
  const closing = { ...beats[beats.length - 1], text: 'Practícalo en [[Fundamentos de IA Generativa]]', cta: 'Escribe IA por mensaje para inscribirte' };
  const data = compositionData('Learn', [...beats.slice(0, -1), closing], 'IA');
  const { browser, errors, at } = await openMarco('', data);
  try {
    const overflow = () =>
      [...document.querySelectorAll('#closing *')]
        .filter((element) => {
          const box = element.getBoundingClientRect();
          return box.width > 0 && (box.left < 0 || box.right > 1080);
        })
        .map((element) => `${element.id || element.className || element.tagName} ${Math.round(element.getBoundingClientRect().left)}–${Math.round(element.getBoundingClientRect().right)}`);
    assert.deepEqual(await at(data.duration, overflow), []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

/** La copia de prueba de la plantilla del reel con video grabado. */
const VIDEO_PATH = join(import.meta.dirname, 'fixtures', 'workspace', 'templates', 'video-hyperframes.html');

/** Abre la plantilla del reel grabado sin video ni red con la edición `edit`; `at` mueve el timeline y lee la página. */
async function openVideo(edit: Partial<Edit>) {
  const full: Edit = { hook: '', cta: '', words: [], captions: [], moments: [], ...edit };
  const data: CompositionData = { service: 'Grow', duration: 20, beats: [], footage: { src: '', start: 0 }, edit: full };
  const html = localGsap(withoutNetwork(buildCompositionHtml(readFileSync(VIDEO_PATH, 'utf8'), '', data)), `<script>${readFileSync(gsapPath(), 'utf8')}</script>`);
  const browser = await chromium.launch({ executablePath: shell });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route(/^https?:/, (route) => route.abort());
  await page.setContent(html);
  const at = async <T>(time: number, read: () => T): Promise<T> => {
    await page.evaluate((seconds) => {
      (window as unknown as { __timelines: Record<string, { seek(t: number): void }> }).__timelines.main.seek(seconds);
    }, time);
    return page.evaluate(read);
  };
  return { browser, errors, at };
}

/** Lo visible a esa altura del timeline: la caja de cada elemento y la de su texto, sin la animación, y la fuente del texto. */
function placed() {
  const visible = [...document.querySelectorAll<HTMLElement>('#hook, .moment')].filter((element) => getComputedStyle(element).visibility === 'visible');
  return visible.map((element) => {
    const text = (element.querySelector('.fit') as HTMLElement | null) ?? element;
    const animated = element.style.transform;
    element.style.transform = 'none';
    const box = element.getBoundingClientRect();
    const inner = text.getBoundingClientRect();
    element.style.transform = animated;
    return {
      kind: element.id || [...element.classList].filter((name) => name !== 'moment').join(' '),
      box: [box.left, box.top, box.width, box.height].map(Math.round),
      inner: [inner.left, inner.top, inner.right, inner.bottom].map(Math.round),
      font: Number.parseFloat(getComputedStyle(text).fontSize),
    };
  });
}

test('el reel grabado no tiene barra de progreso y sin rectángulos deja cada elemento donde estaba', { skip: shell ? false : 'no hay headless shell de playwright' }, async () => {
  const { browser, errors, at } = await openVideo({
    hook: 'Un agente decide [[solo]]',
    moments: [
      { start: 4, seconds: 2, kind: 'keyword', text: 'Herramienta' },
      { start: 7, seconds: 2, kind: 'keyword', text: 'Contexto' },
      { start: 10, seconds: 2, kind: 'note', text: 'ojo con esto' },
    ],
  });
  try {
    assert.equal(await at(0, () => document.querySelector('#progress')?.outerHTML ?? null), null);
    const where = async (time: number) => (await at(time, placed)).map(({ kind, box }) => ({ kind, x: box[0], y: box[1], right: box[0] + box[2] }));
    const [hook] = await where(1.5);
    assert.deepEqual([hook.kind, hook.x, hook.y, hook.right], ['hook', 90, 300, 990]);
    const [first] = await where(5);
    assert.deepEqual([first.kind, first.x, first.y], ['keyword', 90, 620]);
    const [second] = await where(8);
    assert.deepEqual([second.kind, second.y, second.right], ['keyword right', 620, 990]);
    const [note] = await where(11);
    assert.deepEqual([note.kind, note.y, note.right], ['note', 700, 990]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('con rectángulo, el título, la etiqueta y la nota se dibujan dentro de él y la fuente baja hasta que cabe', { skip: shell ? false : 'no hay headless shell de playwright' }, async () => {
  const { browser, errors, at } = await openVideo({
    hook: 'Un agente decide [[solo]] qué herramienta usar',
    hook_box: { x: 140, y: 820, w: 800, h: 300 },
    moments: [
      { start: 4, seconds: 2, kind: 'keyword', text: 'Herramienta', box: { x: 600, y: 400, w: 380, h: 140 } },
      { start: 7, seconds: 2, kind: 'note', text: 'ojo con esto', box: { x: 100, y: 500, w: 400, h: 200 } },
    ],
  });
  try {
    const inside = ({ box, inner }: ReturnType<typeof placed>[number]) =>
      inner[0] >= box[0] && inner[1] >= box[1] && inner[2] <= box[0] + box[2] && inner[3] <= box[1] + box[3];
    const [hook] = await at(1.5, placed);
    assert.deepEqual(hook.box, [140, 820, 800, 300]);
    assert.equal(inside(hook), true, `título dentro: ${hook.inner}`);
    assert.ok(hook.font < 112 && hook.font >= 64, `título reducido: ${hook.font}`);
    const [keyword] = await at(5, placed);
    assert.deepEqual(keyword.box, [600, 400, 380, 140]);
    assert.equal(inside(keyword), true, `etiqueta dentro: ${keyword.inner}`);
    assert.ok(keyword.font < 84 && keyword.font >= 48, `etiqueta reducida: ${keyword.font}`);
    const [note] = await at(8, placed);
    assert.deepEqual(note.box, [100, 500, 400, 200]);
    assert.equal(inside(note), true, `nota dentro: ${note.inner}`);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('si el texto no cabe en el rectángulo ni con la fuente mínima, la fuente queda en el mínimo de cada tipo', { skip: shell ? false : 'no hay headless shell de playwright' }, async () => {
  const long = 'Un texto demasiado largo para un rectángulo tan pequeño como este';
  const small = { w: 300, h: 110 };
  const { browser, errors, at } = await openVideo({
    hook: long,
    hook_box: { x: 140, y: 400, w: 700, h: 200 },
    moments: [
      { start: 4, seconds: 2, kind: 'keyword', text: long, box: { x: 100, y: 400, ...small } },
      { start: 7, seconds: 2, kind: 'note', text: long, box: { x: 100, y: 400, ...small } },
    ],
  });
  try {
    assert.deepEqual([(await at(1.5, placed))[0].font, (await at(5, placed))[0].font, (await at(8, placed))[0].font], [64, 48, 40]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
