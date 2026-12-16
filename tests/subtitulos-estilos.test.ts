import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { ENGINE_CAPABILITIES } from '../src/server/capacidades.ts';
import { catalog } from '../src/server/catalogo.ts';
import type { Context } from '../src/server/context.ts';
import {
  boxViolations,
  buildEdit,
  type Item,
  SISTEMA_DE_VIDEO,
  type SkillCategory,
  type SkillChoice,
  type SkillFormat,
  type SkillPreferences,
  videoZone,
  type Word,
} from '../src/server/domain.ts';
import { componentLibrary, graphicsData, graphicsRules } from '../src/server/graficos.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { buildCompositionHtml, type CompositionData, gsapPath, localGsap, withoutNetwork } from '../src/server/render.ts';
import { preview } from '../src/server/rendering.ts';
import { profileSelection, resolveSkills, selectionCaptions, selectionOf } from '../src/server/seleccion.ts';
import { readValues } from '../src/server/valores.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, copies, headlessShell, MP3, reelProposal, setup } from './support.ts';
import * as automations from '../src/server/automations.ts';

const shell = headlessShell();
const VIDEO = INITIAL_FILES['bases/perfiles/squai/templates/componentes.html'];
const PROFILE_VALUES = readValues(SISTEMA_DE_VIDEO, 'sistema-de-video.md', readFileSync('tests/fixtures/workspace/bases/sistema-de-video.md', 'utf8'));
const updates = (...numbers: number[]) => WORKSPACE_UPDATES.filter((update) => numbers.includes(update.number));

/** Palabras dichas una tras otra (0,3 s cada una, 0,05 s entre palabras); `pauses`, el silencio antes de la palabra N. */
function spoken(text: string, pauses: Record<number, number> = {}, from = 0): Word[] {
  let clock = from;
  return text.split(' ').map((word, index) => {
    clock += pauses[index] ?? 0.05;
    const start = Math.round(clock * 100) / 100;
    clock += 0.3;
    return { text: word, start, end: Math.round(clock * 100) / 100 };
  });
}

/** Las opciones de subtítulos que trae la actualización 140, leídas del catálogo como las ve el motor. */
function styleOptions() {
  const { ctx } = setup(async () => null);
  applyWorkspaceUpdates(ctx, updates(140));
  return catalog([ctx.workspace.catalog], ENGINE_CAPABILITIES);
}

/** La selección de una pieza con la función de subtítulos fijada en `mode`, sobre el sistema de video de prueba. */
function selected(mode: SkillPreferences['subtitulos'], format: SkillFormat = 'reel', options = styleOptions()) {
  const choices = resolveSkills({ format, options, levels: { piece: { subtitulos: mode }, networks: {}, profile: {} }, proposals: {} });
  return selectionOf(choices, PROFILE_VALUES);
}

const blockTexts = (edit: ReturnType<typeof buildEdit>['edit']) => edit.captions.map((caption) => caption.words.map((index) => edit.words[index].text).join(' '));

test('una sola transcripción da los dos estilos: mismas palabras y tiempos, y cada estilo corta con sus reglas en pausas y bordes de corte', () => {
  const options = styleOptions();
  const transcript = {
    duration: 12,
    // Una pausa de 0,6 s antes de «Y»: corta en los dos estilos. «Hola» queda casi entera fuera del corte.
    words: spoken('Hola hoy te cuento cómo los agentes de inteligencia artificial deciden solos sin que nadie los mire. Y eso cambia todo en tu equipo', { 18: 0.6 }),
  };
  const plan = { trim: { start: 0.3, end: 8 }, fixes: [], graphics: [] };
  const karaoke = buildEdit(transcript, plan, selectionCaptions(selected('fijo:subtitulos-karaoke', 'reel', options))).edit;
  const editorial = buildEdit(transcript, plan, selectionCaptions(selected('fijo:subtitulos-editorial', 'reel', options))).edit;

  // La transcripción manda: mismas palabras, con sus tiempos, y los mismos bordes del corte.
  assert.deepEqual(editorial.words, karaoke.words);
  assert.equal(karaoke.words[0].text, 'hoy', 'la palabra que casi quedó fuera del corte no sale en ningún estilo');
  assert.ok(karaoke.words.every((word) => word.end <= 7.7));
  assert.equal(karaoke.style, 'karaoke');
  assert.equal(editorial.style, 'editorial');

  // Cada estilo segmenta con los parámetros de su opción: bloques de karaoke breves, frases editoriales más largas.
  const short = blockTexts(karaoke);
  const long = blockTexts(editorial);
  assert.ok(short.every((block) => block.length <= 26), short.join(' | '));
  assert.ok(long.every((block) => block.length <= 34), long.join(' | '));
  assert.ok(long.some((block) => block.length > 26), long.join(' | '));
  assert.ok(long.length < short.length);
  for (const edit of [karaoke, editorial]) {
    // Todas las palabras, en orden, una vez; ningún bloque cruza la pausa ni el punto.
    assert.deepEqual(edit.captions.flatMap((caption) => caption.words), edit.words.map((_, index) => index));
    const after = edit.words.findIndex((word) => word.text === 'Y');
    assert.ok(edit.captions.some((caption) => caption.words[0] === after), 'la frase después de la pausa empieza su bloque');
  }
});

test('desactivar los subtítulos quita los bloques y la franja pero deja las palabras para la mezcla; el editorial reserva su propia franja', () => {
  const options = styleOptions();
  const transcript = { duration: 6, words: spoken('uno dos tres cuatro cinco seis') };
  const plan = { trim: { start: 0, end: 6 }, fixes: [], graphics: [] };
  const off = selected('desactivado', 'story', options);
  assert.equal(off.captions, null);
  const { edit } = buildEdit(transcript, plan, selectionCaptions(off));
  assert.deepEqual(edit, { words: transcript.words, captions: [] });

  // La franja es la de la opción elegida: un gráfico que con su rebote y su flote llega a y 1410 cabe sobre el
  // karaoke (1420) pero toca la banda editorial (1400); sin subtítulos ese espacio queda libre.
  const box = new Map([['grafico-1', { x: 200, y: 1290, w: 600, h: 100 }]]);
  const element = [{ element: 'grafico-1', kind: 'tag', text: 'IA', from: 0, to: 2, min: { w: 10, h: 10 } }];
  const problems = (mode: SkillPreferences['subtitulos']) => {
    const selection = selected(mode, 'reel', options);
    return boxViolations(element, box, videoZone(selection.values, { subtitulos: Boolean(selection.captions), graficos: true }));
  };
  assert.deepEqual(problems('fijo:subtitulos-karaoke'), []);
  assert.deepEqual(problems('fijo:subtitulos-editorial'), ['El rectángulo de `grafico-1` toca la franja de subtítulos (y 1400–1500).']);
  const inside = new Map([['grafico-1', { x: 200, y: 1400, w: 600, h: 100 }]]);
  assert.deepEqual(boxViolations(element, inside, videoZone(off.values, { subtitulos: false, graficos: true })), []);
});

test('en motion los subtítulos piden la voz en off: sin ella la opción explica por qué; con ella se resuelve', () => {
  const options = styleOptions();
  const missing = (option: { resources: string[] }) => option.resources.includes('voz') ? ['una voz con tiempos por palabra (la del video grabado o la voz en off del motion)'] : [];
  const motion = (mode: SkillPreferences['subtitulos'], voice: boolean) =>
    resolveSkills({
      format: 'motion',
      options,
      levels: { piece: mode ? { subtitulos: mode } : {}, networks: {}, profile: {} },
      proposals: { subtitulos: { option: 'subtitulos-editorial', reason: 'La pieza explica con calma.' } },
      missing: voice ? () => [] : missing,
    }).find((choice) => choice.category === 'subtitulos') as SkillChoice;
  assert.deepEqual(options.find((option) => option.id === 'subtitulos-karaoke')?.executable, ['reel', 'story', 'motion']);
  assert.ok(options.every((option) => option.resources.includes('voz')), 'el adaptador de subtítulos pide la voz aunque la entrada no la declare');

  const fixedWithout = motion('fijo:subtitulos-karaoke', false);
  assert.equal(fixedWithout.problem, 'Falta una voz con tiempos por palabra (la del video grabado o la voz en off del motion) para subtitulos-karaoke. Agrégalo o elige otra opción.');
  const autoWithout = motion(undefined, false);
  assert.equal(autoWithout.option, null);
  assert.match(autoWithout.reason, /Falta una voz con tiempos por palabra .* para subtitulos-editorial\. La función queda fuera\./);
  const autoWith = motion(undefined, true);
  assert.equal(autoWith.option, 'subtitulos-editorial');
  assert.deepEqual(autoWith.capabilities, ['subtitulos-editorial']);
});

/** Un mundo con los estilos de subtítulos del catálogo, la biblioteca de sonidos y un productor que responde todo. */
function world(transcribe?: () => Promise<Word[]>) {
  const transcribed: string[] = [];
  const result = setup(
    async (input: ExecutorInput) => {
      const properties = (input.schema as { properties?: Record<string, { properties?: Record<string, { properties?: { option?: { enum?: string[] } } }> }> }).properties ?? {};
      if ('skills' in properties) {
        // El productor elige la primera opción de cada función, con su motivo.
        return { skills: Object.fromEntries(Object.entries(properties.skills.properties ?? {}).map(([category, schema]) =>
          [category, { option: schema.properties?.option?.enum?.[0], reason: `Elegida para ${category}.` }])) };
      }
      if ('boxes' in properties && !('learning' in properties)) return { seen: true, boxes: [{ element: 'grafico-1', x: 160, y: 300, w: 760, h: 240 }], problems: '' };
      if ('graphics' in properties) {
        const none = (properties.graphics as { maxItems?: number }).maxItems === 0;
        return { copies: copies('Copy del plan.'), rules: [], cta_word: '', template: 'componentes.html', script: '', trim: { start: 0.5, end: 15 }, fixes: [],
          graphics: none ? [] : [{ kind: 'chip', text: 'Un agente [[decide]] solo', from: 0, to: 2, x: 540, y: 500 }], learning: '' };
      }
      return structuredClone(reelProposal);
    },
    {},
    transcribe ? { transcribe: async (path) => (transcribed.push(path), transcribe()) } : {},
  );
  applyWorkspaceUpdates(result.ctx, updates(120, 122, 140));
  activate(result.ctx);
  automations.edit(result.ctx, 'aprobar-boceto', { enabled: true });
  return { ...result, transcribed };
}

/** Una pieza de video grabado a mano, preproducida, aprobada, con su video subido y producida hasta revisión. */
async function produced(ctx: Context, seed: { title: string; format: 'reel' | 'story' }) {
  const item = lifecycle.create(ctx, { ...seed, service: 'One', ...(seed.format === 'story' ? { story_material: 'video' } : {}) });
  lifecycle.requestRun(ctx, 'produce', item.id);
  await ctx.queue.work();
  lifecycle.approve(ctx, item.id);
  const media = mediaFolder(ctx.config);
  await lifecycle.replaceFootage(ctx, item.id, () => media.saveFootage(item.id, '.mov', new Blob(['video']).stream() as ReadableStream));
  // El boceto se aprueba solo y encola el render final.
  while (await ctx.queue.work());
  const done = ctx.store.getItem(item.id) as Item;
  assert.equal(done.status, 'revision', done.error ?? ctx.store.listItemJobs(item.id).map((job) => job.error).join(' '));
  return done;
}

test('reel y story con preferencias distintas: el reel sale editorial en el boceto y en el video; la story, sin texto ni franja pero con sus palabras', async () => {
  const { ctx, sheets, compositions } = world();
  ctx.store.setSkillPreferences('squai', { formats: { reel: { subtitulos: 'fijo:subtitulos-editorial' }, story: { subtitulos: 'desactivado' } }, networks: {} });
  const reel = await produced(ctx, { title: 'Reel editorial', format: 'reel' });
  const story = await produced(ctx, { title: 'Story sin subtítulos', format: 'story' });

  const jobs = (id: string) => [...sheets, ...compositions].filter((job) => job.path.includes(id));
  const [reelSheet, reelVideo] = [sheets.find((job) => job.path.includes(reel.id)), compositions.find((job) => job.path.includes(reel.id))];
  assert.ok(reelSheet && reelVideo);
  for (const job of [reelSheet, reelVideo]) {
    assert.equal(job.data.edit?.style, 'editorial');
    assert.ok(job.data.edit?.captions.length);
    assert.deepEqual(job.data.plan?.captions, { top: 1400, bottom: 1500 }, 'el boceto y el video reservan la franja de la opción');
  }
  assert.deepEqual(reelSheet.data.edit, reelVideo.data.edit, 'el boceto muestra los mismos bloques que el video');

  assert.ok(jobs(story.id).length);
  for (const job of jobs(story.id)) {
    assert.deepEqual(job.data.edit?.captions, []);
    assert.equal(job.data.edit?.style, undefined);
    assert.ok(job.data.edit?.words.length, 'las palabras siguen para bajar la música bajo la voz');
    assert.equal(job.data.plan?.captions, null, 'sin subtítulos no se reserva la franja');
  }
  assert.ok(compositions.find((job) => job.path.includes(story.id))?.footage, 'la story conserva el audio de su video');
});

test('motion con voz: los subtítulos editoriales siguen los tiempos de la voz y reservan su franja', async () => {
  const reading = spoken('Un agente decide solo qué hacer. Mira elige actúa y revisa sin que nadie lo mire', {}, 1);
  const { ctx, compositions, transcribed } = world(async () => reading);
  ctx.store.setSkillPreferences('squai', { formats: { motion: { subtitulos: 'fijo:subtitulos-editorial' } }, networks: {} });
  const motion = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One', voiceover: true });
  lifecycle.requestRun(ctx, 'produce', motion.id);
  await ctx.queue.work();
  const subtitles = (lifecycle.view(ctx, ctx.store.getItem(motion.id) as Item).skills ?? []).find((choice) => choice.category === 'subtitulos');
  assert.equal(subtitles?.option, 'subtitulos-editorial');
  assert.equal(subtitles?.problem, null);
  lifecycle.approve(ctx, motion.id);
  const media = mediaFolder(ctx.config);
  await lifecycle.replaceVoice(ctx, motion.id, () => media.saveVoice(motion.id, '.mp3', new Response(MP3).body as ReadableStream));
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(motion.id)?.status, 'revision', ctx.store.getItem(motion.id)?.error ?? '');

  assert.equal(transcribed.length, 1);
  const [job] = compositions;
  assert.equal(job.data.edit?.style, 'editorial');
  assert.deepEqual(job.data.edit?.words, reading);
  // Cada bloque empieza cuando la voz dice su primera palabra.
  const edit = job.data.edit as NonNullable<CompositionData['edit']>;
  assert.ok(edit.captions.length > 1);
  assert.equal(edit.captions[0].start, 1.05);
  assert.ok(edit.captions.every((caption) => caption.start === reading[caption.words[0]].start && caption.end <= job.data.duration));
  assert.deepEqual(job.data.plan?.captions, { top: 1400, bottom: 1500 });

  // Sin voz, la misma preferencia frena la aprobación con el motivo.
  const silent = lifecycle.create(ctx, { title: 'Sin voz', format: 'motion', service: 'One' });
  // Sin material que esperar, la automatización ya la manda a preproducir.
  if (!ctx.store.latestJob(silent.id)) lifecycle.requestRun(ctx, 'produce', silent.id);
  await ctx.queue.work();
  const blocked = (lifecycle.view(ctx, ctx.store.getItem(silent.id) as Item).skills ?? []).find((choice) => choice.category === 'subtitulos');
  assert.match(blocked?.problem ?? '', /Falta una voz con tiempos por palabra/);
  assert.throws(() => lifecycle.approve(ctx, silent.id), /Subtítulos: Falta una voz con tiempos por palabra/);
});

test('la actualización 140 trae karaoke y editorial al catálogo, la biblioteca que los dibuja y deja el motion de los perfiles existentes como estaba; se revierte', () => {
  const { ctx } = setup(async () => null);
  const at = (path: string) => readFileSync(`${ctx.workspace.root}/${path}`, 'utf8');
  const template = 'bases/perfiles/squai/templates/componentes.html';
  const before = { template: at(template), preferences: ctx.store.getSkillPreferences('squai') };
  ctx.store.setSkillPreferences('squai', { formats: { reel: { subtitulos: 'fijo:subtitulos-karaoke' } }, networks: {} });
  applyWorkspaceUpdates(ctx, updates(140));
  const options = catalog([ctx.workspace.catalog], ENGINE_CAPABILITIES);
  assert.deepEqual(options.map((option) => [option.id, option.executable, option.reasons]), [
    ['subtitulos-editorial', ['reel', 'story', 'motion'], []],
    ['subtitulos-karaoke', ['reel', 'story', 'motion'], []],
  ]);
  assert.equal(options.find((option) => option.id === 'subtitulos-editorial')?.parameters['subtitulos.franja'], '1400 a 1500');
  // La biblioteca dibuja el estilo que llega con la edición; la plantilla inicial de un perfil nuevo ya viene así.
  assert.match(at(template), /const EDITORIAL = EDIT\.style === "editorial";/);
  assert.match(INITIAL_FILES['bases/perfiles/nuevo/templates/componentes.html'] ?? VIDEO, /const EDITORIAL = EDIT\.style === "editorial";/);
  // La preferencia del reel se conserva; el motion, que no tenía subtítulos, sigue sin ellos hasta que la persona los active.
  assert.deepEqual(ctx.store.getSkillPreferences('squai').formats, { reel: { subtitulos: 'fijo:subtitulos-karaoke' }, motion: { subtitulos: 'desactivado' } });
  revertWorkspaceUpdate(ctx, 140);
  assert.equal(at(template), before.template);
  assert.deepEqual(ctx.store.getSkillPreferences('squai').formats, { reel: { subtitulos: 'fijo:subtitulos-karaoke' } });
  assert.deepEqual(catalog([ctx.workspace.catalog], ENGINE_CAPABILITIES), []);
});

test('la vista previa de la plantilla dibuja el estilo que fija el perfil para el reel', () => {
  const { ctx } = setup(async () => null);
  applyWorkspaceUpdates(ctx, updates(140));
  ctx.store.setSkillPreferences('squai', { formats: { reel: { subtitulos: 'fijo:subtitulos-editorial' } }, networks: {} });
  const profile = ctx.workspace.profile('squai');
  const engines = (format: SkillFormat) => ({
    ...ctx,
    videoSelection: () => profileSelection(ctx, 'squai', format),
    workspace: { tokens: () => '', values: profile.values.bind(profile), videoAsset: profile.videoAsset.bind(profile), resources: { embed: (html: string) => html } },
  });
  const data = (page: string) => JSON.parse(/const DATA = (\{.*?\});\r?\n/s.exec(page)?.[1] ?? '{}') as CompositionData;
  const shown = data(preview(engines('reel'), VIDEO, 'One')?.slides[0] ?? '');
  assert.equal(shown.edit?.style, 'editorial');
  assert.deepEqual(shown.plan?.captions, { top: 1400, bottom: 1500 });
  ctx.store.setSkillPreferences('squai', { formats: { reel: { subtitulos: 'desactivado' } }, networks: {} });
  const none = data(preview(engines('reel'), VIDEO, 'One')?.slides[0] ?? '');
  assert.deepEqual(none.edit?.captions, []);
  assert.equal(none.plan?.captions, null);
});

/** Lo que se ve en un instante: el texto y la caja de cada subtítulo visible y las cajas de los gráficos visibles. */
function onScreen() {
  const visible = (element: Element) => getComputedStyle(element).visibility === 'visible' && Number(getComputedStyle(element).opacity) > 0.5;
  const rect = (element: Element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { left, top, right, bottom };
  };
  return {
    captions: [...document.querySelectorAll('.caption')].filter(visible).map((box) => {
      const line = box.querySelector('.line') as HTMLElement;
      return {
        // El karaoke pinta una palabra por span, separadas por el hueco del flex; el editorial, la frase como texto.
        text: line.querySelector('.word') ? [...line.querySelectorAll('.word')].map((word) => word.textContent).join(' ') : line.textContent ?? '',
        rect: rect(line),
        // Encendida: la palabra que dejó el color del texto, en camino al acento o ya en él.
        lit: [...line.querySelectorAll('.word')].filter((word) => getComputedStyle(word).color !== getComputedStyle(line).color).map((word) => word.textContent),
        background: getComputedStyle(line).backgroundColor,
        color: getComputedStyle(line).color,
      };
    }),
    graphics: [...document.querySelectorAll('.el')].filter(visible).map((el) => rect(el.querySelector('.pop') ?? el)),
  };
}

test('en el navegador: karaoke y editorial al inicio, en el cambio de bloque y al final, en su franja y sin chocar con los gráficos', { skip: shell ? false : 'no hay headless shell de playwright' }, async () => {
  const options = styleOptions();
  const transcript = { duration: 9, words: spoken('Así se ve un video con subtítulos. Cada palabra llega cuando se dice, sin chocar con los gráficos de arriba.', {}, 0.5) };
  const browser = await chromium.launch({ executablePath: shell });
  try {
    for (const style of ['karaoke', 'editorial'] as const) {
      const selection = selected(`fijo:subtitulos-${style}`, 'reel', options);
      const { duration, edit } = buildEdit(transcript, { trim: { start: 0, end: 9 }, fixes: [], graphics: [] }, selectionCaptions(selection));
      const zone = videoZone(selection.values, { subtitulos: true, graficos: true });
      const band = zone.captions as { top: number; bottom: number };
      // Un tag pegado a la franja, de principio a fin: el caso de colisión.
      const tag = { kind: 'tag', text: 'Gráfico arriba', x: 540, y: band.top - 120, from: 0, to: duration, box: { x: 240, y: band.top - 190, w: 600, h: 180 } };
      const plan = graphicsData(componentLibrary(VIDEO), graphicsRules(selection.values, 'Grow', zone), zone, [tag], () => null);
      const data: CompositionData = { service: 'Grow', duration, beats: [], footage: { src: '', start: 0 }, edit, plan };
      const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route(/^https?:/, (route) => route.abort());
      await page.setContent(localGsap(withoutNetwork(buildCompositionHtml(VIDEO, '', data)), `<script>${readFileSync(gsapPath(), 'utf8')}</script>`));
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const at = async (seconds: number) => {
        await page.evaluate((time) => {
          (window as unknown as { __timelines: Record<string, { seek(t: number): void }> }).__timelines.main.seek(time);
        }, seconds);
        return page.evaluate(onScreen);
      };
      const texts = blockTexts(edit);
      const [first, second] = edit.captions;
      const last = edit.captions[edit.captions.length - 1];
      const moments = [
        { name: 'inicio', time: first.start + 0.45, block: 0 },
        { name: 'antes del cambio', time: second.start - 0.1, block: 0 },
        { name: 'después del cambio', time: second.start + 0.45, block: 1 },
        { name: 'final', time: last.end - 0.15, block: edit.captions.length - 1 },
      ];
      for (const { name, time, block } of moments) {
        const seen = await at(time);
        const label = `${style}, ${name} (${time.toFixed(2)} s)`;
        assert.deepEqual(seen.captions.map((caption) => caption.text), [texts[block]], label);
        const [{ rect, lit, background, color }] = seen.captions;
        assert.ok(rect.bottom <= band.bottom + 1 && rect.top >= band.top - 1, `${label}: ${JSON.stringify(rect)} dentro de ${JSON.stringify(band)}`);
        assert.ok(rect.left >= zone.safe.left - 1 && rect.right <= zone.safe.right + 1, `${label}: entre los márgenes`);
        assert.equal(seen.graphics.length, 1, `${label}: el gráfico sigue en pantalla`);
        for (const graphic of seen.graphics) {
          const overlap = rect.left < graphic.right && rect.right > graphic.left && rect.top < graphic.bottom && rect.bottom > graphic.top;
          assert.ok(!overlap, `${label}: el subtítulo ${JSON.stringify(rect)} choca con ${JSON.stringify(graphic)}`);
        }
        if (style === 'karaoke') {
          // Se enciende la palabra que suena en ese instante.
          const words = edit.captions[block].words.map((index) => edit.words[index]);
          const saying = words.filter((word) => word.start - 0.03 <= time).at(-1);
          assert.deepEqual(lit, [saying?.text], label);
        } else {
          assert.deepEqual(lit, [], `${label}: el editorial no enciende palabras`);
          assert.notEqual(background, 'rgba(0, 0, 0, 0)', `${label}: la banda tiene fondo`);
          assert.notEqual(color, background);
        }
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
