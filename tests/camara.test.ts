import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import { type ExecutorInput, productionRequest } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { edit as editAutomation } from '../src/server/automations.ts';
import { CAMERA_OFF, cameraViolations, faceProblems, framingAt, framingFilter } from '../src/server/camara.ts';
import type { Context } from '../src/server/context.ts';
import type { Face, FrameInstant, Item, TimedCameraMove, VideoZone } from '../src/server/domain.ts';
import { videoComposer } from '../src/server/engines.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { buildCompositionHtml, type CompositionJob } from '../src/server/render.ts';
import { automaticMenu, catalogOptions, resolvePiece } from '../src/server/seleccion.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { zoomDeCamara } from '../src/server/workspace-updates/141-zoom-de-camara.ts';
import { activate, copies, headlessShell, login, produceNew, setup, transcript } from './support.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const zone: VideoZone = {
  safe: { left: 65, right: 1015, top: 250, bottom: 1580 },
  captions: { top: 1420, bottom: 1500 },
  buttons: { left: 900, top: 1100 },
  ctaY: null,
  bounce: 1,
  float: 0,
};
/** Una cara arriba del cuadro, con ojos, nariz, boca y orejas en el orden de BlazeFace. */
const face: Face = {
  box: { x: 390, y: 280, w: 300, h: 330 },
  points: [{ x: 480, y: 380 }, { x: 600, y: 380 }, { x: 540, y: 450 }, { x: 540, y: 520 }, { x: 400, y: 420 }, { x: 680, y: 420 }],
};
const move = (extra: Partial<TimedCameraMove> = {}): TimedCameraMove =>
  ({ from: 2, to: 6, focus: { x: 540, y: 445 }, scale: 1.4, transition: 'suave', ramp: 0.5, ...extra });

test('el encuadre: suave entra y sale sin saltos, puntual salta y fuera de los acercamientos queda el original', () => {
  const smooth = [move()];
  assert.deepEqual(framingAt(smooth, 1.9), { scale: 1, x: 540, y: 960 });
  assert.equal(framingAt(smooth, 2).scale, 1);
  const entering = [2.1, 2.25, 2.4].map((t) => framingAt(smooth, t).scale);
  assert.ok(entering.every((scale, i) => scale > 1 && scale < 1.4 && (i === 0 || scale > entering[i - 1])), String(entering));
  assert.equal(framingAt(smooth, 4).scale, 1.4);
  assert.deepEqual([framingAt(smooth, 4).x, framingAt(smooth, 4).y], [540, 445]);
  assert.ok(framingAt(smooth, 5.8).scale < 1.4);
  assert.equal(framingAt(smooth, 6).scale, 1);
  const punch = [move({ transition: 'puntual', scale: 1.3 })];
  assert.equal(framingAt(punch, 2).scale, 1.3);
  assert.equal(framingAt(punch, 5.99).scale, 1.3);
  assert.equal(framingAt(punch, 6).scale, 1);
  // Un acercamiento suave más corto que dos entradas llega a su escala justo en la mitad.
  assert.equal(framingAt([move({ from: 2, to: 2.6 })], 2.3).scale, 1.4);
  // FFmpeg recorta lo mismo que escala la página: el foco queda en su lugar.
  assert.equal(framingFilter({ scale: 2, x: 540, y: 960 }), 'crop=540.000:960.000:270.000:480.000,scale=1080:1920');
});

test('el plan valida tiempos, escala, foco y transición; sin cámara no admite acercamientos', () => {
  const rules = { maxScale: 1.3, ramp: 0.4 };
  const ok = { from: 2, to: 4, focus: 'rostro', scale: 1.2, transition: 'suave' };
  assert.deepEqual(cameraViolations([ok, { ...ok, from: 6, to: 8, focus: { x: 540, y: 700 }, transition: 'puntual' }], rules, 15), []);
  assert.deepEqual(cameraViolations([], null, 15), []);
  assert.deepEqual(cameraViolations([ok], null, 15), [CAMERA_OFF]);
  assert.deepEqual(cameraViolations([
    { ...ok, to: 15 },
    { ...ok, from: 5, to: 4 },
    { ...ok, scale: 1.5 },
    { ...ok, scale: 1 },
    { ...ok, focus: { x: 1200, y: 10 } },
    { ...ok, transition: 'rapida' },
  ], rules, 15), [
    'El acercamiento 1 va de una palabra a otra posterior de la transcripción (0 a 14).',
    'El acercamiento 2 va de una palabra a otra posterior de la transcripción (0 a 14).',
    'El acercamiento 3 tiene escala mayor que 1 y hasta 1.3.',
    'El acercamiento 4 tiene escala mayor que 1 y hasta 1.3.',
    'El foco del acercamiento 5 es «rostro» o un punto {x, y} del lienzo 1080×1920.',
    'La transición del acercamiento 6 es suave o puntual.',
  ]);
  assert.deepEqual(cameraViolations([ok, { ...ok, from: 4, to: 6 }], rules, 15), [
    'Los acercamientos 1 y 2 se superponen: uno termina antes de que empiece el otro.',
  ]);
});

test('el encuadre resultante protege la cara: zona segura, botones y subtítulos', () => {
  // Hacia la cara, la cara crece en su lugar.
  assert.deepEqual(faceProblems([face], { scale: 1.3, x: 540, y: 445 }, zone), []);
  // Hacia abajo, la cara sube y los ojos salen por arriba.
  assert.deepEqual(faceProblems([face], { scale: 1.3, x: 540, y: 1900 }, zone), [
    'el acercamiento saca la cara de la zona segura, los botones o los subtítulos',
  ]);
  // Una boca que baja a la franja de subtítulos también cuenta.
  const low: Face = { ...face, points: face.points.map((point) => ({ ...point, y: point.y + 840 })) };
  assert.deepEqual(faceProblems([low], { scale: 1.3, x: 540, y: 0 }, zone).length, 1);
  // Lo que ya estaba fuera de la zona segura no es culpa del acercamiento.
  const outside: Face = { ...face, points: face.points.map((point) => ({ ...point, y: point.y - 300 })) };
  assert.deepEqual(faceProblems([outside], { scale: 1.3, x: 540, y: 1900 }, zone), []);
});

test('la actualización 141 trae la opción de cámara para reel y story, no para motion, y se revierte', () => {
  const { ctx } = setup(async () => ({}));
  applyWorkspaceUpdates(ctx, [zoomDeCamara]);
  const [option] = catalogOptions(ctx);
  assert.equal(option.id, 'zoom-al-rostro');
  assert.deepEqual(option.executable, ['reel', 'story']);
  assert.deepEqual(option.reasons, []);
  assert.deepEqual(option.parameters, { 'camara.escala_maxima': '1,3', 'camara.rampa_segundos': '0,4' });
  assert.deepEqual(automaticMenu([option], 'reel').camara?.map((entry) => entry.id), ['zoom-al-rostro']);
  assert.equal(automaticMenu([option], 'motion').camara, undefined);
  // En motion, fijarla dice por qué antes de aprobar.
  ctx.store.setSkillPreferences('squai', { formats: { motion: { camara: 'fijo:zoom-al-rostro' } }, networks: {} });
  const motion = ctx.store.createItem({ title: 'Un motion', format: 'motion', service: 'One' });
  const camera = resolvePiece(ctx, motion)?.find((choice) => choice.category === 'camara');
  assert.match(camera?.problem ?? '', /zoom-al-rostro no se ejecuta en motion/);
  revertWorkspaceUpdate(ctx, zoomDeCamara.number);
  assert.deepEqual(catalogOptions(ctx), []);
});

const keys = (input: ExecutorInput) => (input.schema as { properties?: object; required?: string[] });
const placing = (input: ExecutorInput) => 'boxes' in (keys(input).properties ?? {}) && !('learning' in (keys(input).properties ?? {}));
const editing = (input: ExecutorInput) => 'graphics' in (keys(input).properties ?? {});

/** El plan del productor: un gráfico durante el primer acercamiento, al rostro, y uno hacia abajo que saca la cara. */
const plan = {
  copies: copies('Copy del plan.'),
  rules: [],
  cta_word: '',
  template: 'componentes.html',
  script: '',
  trim: { start: 0.5, end: 15 },
  fixes: [],
  graphics: [{ kind: 'chip', text: 'Un agente [[decide]] solo', from: 5, to: 8, x: 540, y: 1000 }],
  camera: [
    { from: 5, to: 8, focus: 'rostro', scale: 1.3, transition: 'suave' },
    { from: 10, to: 11, focus: { x: 540, y: 1900 }, scale: 1.3, transition: 'puntual' },
  ],
};

/** Un reel grabado con la cámara en `mode`; el motor ve la cara de arriba en cada fotograma del video original. */
async function cameraReel(mode: 'fijo:zoom-al-rostro' | 'desactivado') {
  const edits: ExecutorInput[] = [];
  const looked: FrameInstant[][] = [];
  const env = setup(async (input) => {
    if (placing(input)) return { seen: true, boxes: [{ element: 'grafico-1', x: 160, y: 980, w: 760, h: 240 }], problems: '' };
    if (!editing(input)) return {};
    edits.push(input);
    return 'camera' in (keys(input).properties ?? {}) ? structuredClone(plan) : { ...structuredClone(plan), camera: undefined };
  }, {}, {
    frames: async (_video, instants, folder) => {
      looked.push(instants);
      return instants.map((instant, index) => ({ ...instant, path: join(folder, `${index + 1}.jpg`), faces: instant.framing ? [] : [face] }));
    },
  });
  const { ctx } = env;
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => [120, 141].includes(update.number)));
  activate(ctx);
  const dir = join(ctx.workspace.root, 'catalogo', 'cifras');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: cifras\ndescription: Cifras.\nversion: 1.0.0\ncategoria: graficos\nformatos: reel, story\n' +
    'capacidades: graficos-de-biblioteca\norigen: propia\nlicencia: MIT\nejemplo: ejemplo.png\n---\n\nMuestra la idea con un chip.\n');
  writeFileSync(join(dir, 'ejemplo.png'), PNG);
  ctx.store.setSkillPreferences('squai', { formats: { reel: { graficos: 'fijo:cifras', camara: mode } }, networks: {} });
  editAutomation(ctx, 'aprobar-boceto', { enabled: true });
  const item = lifecycle.create(ctx, { title: 'Agentes', format: 'reel', service: 'One' });
  const media = mediaFolder(ctx.config);
  await lifecycle.replaceFootage(ctx, item.id, () => media.saveFootage(item.id, '.mov', new Blob(['video']).stream() as ReadableStream));
  const done = await produceNew(ctx, item.id);
  await ctx.queue.work();
  return { ...env, item: ctx.store.getItem(done.id) as Item, edits, looked };
}

test('con la cámara fija el plan pide acercamientos; ubicación, boceto y render usan el mismo encuadre y se omite el que saca la cara', async () => {
  const { ctx, item, edits, looked, sheets, compositions } = await cameraReel('fijo:zoom-al-rostro');
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.match(edits[0].prompt, /Zoom de cámara: en `camera`/);
  assert.match(edits[0].prompt, /`scale`: más de 1 y hasta 1\.3\./);
  assert.ok(keys(edits[0]).required?.includes('camera'));

  // El motor mira el video original donde cada acercamiento llega a su escala; el foco «rostro» es el centro de la cara.
  const checked = looked.find((instants) => instants.some((instant) => instant.element.startsWith('camara-')))!;
  assert.deepEqual(checked.map(({ element }) => element), ['camara-1', 'camara-1', 'camara-2', 'camara-2']);
  assert.ok(checked.every((instant) => !instant.framing));
  const kept = { from: 5, to: 8, focus: { x: 540, y: 445 }, scale: 1.3, transition: 'suave' };
  assert.deepEqual(item.spec?.edit?.camera, [kept]);
  const events = ctx.store.listEvents(item.id);
  assert.ok(events.some((event) => event.kind === 'aviso' && /Acercamientos omitidos: acercamiento 2 \(el acercamiento saca la cara/.test(event.detail)));
  assert.ok(events.some((event) => event.kind === 'camara' && /1\.3× suave hacia \(540, 445\), palabras 5–8/.test(event.detail)));

  // Los fotogramas de ubicación del gráfico llevan el encuadre que tendrá el render en ese instante.
  const timed = [{ ...kept, from: 5.5, to: 9.3, ramp: 0.4 }];
  const placement = looked.find((instants) => instants.some((instant) => instant.element === 'grafico-1'))!;
  assert.deepEqual(placement.map((instant) => instant.framing), placement.map((instant) => framingAt(timed as TimedCameraMove[], instant.at - 0.5)));
  assert.equal(placement[1].framing?.scale, 1.3);

  // Boceto y render reciben los mismos acercamientos y su página trae la cámara.
  for (const job of [sheets[0], compositions.at(-1)!] as CompositionJob[]) {
    assert.deepEqual(job.data.camera, timed);
    assert.match(buildCompositionHtml(job.template, job.tokens, job.data), /const framingAt = function framingAt/);
  }
});

test('con la cámara desactivada el plan no pide acercamientos y el video conserva su encuadre', async () => {
  const { ctx, item, edits, looked, sheets, compositions } = await cameraReel('desactivado');
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.doesNotMatch(edits[0].prompt, /Zoom de cámara/);
  assert.ok(!('camera' in (keys(edits[0]).properties ?? {})));
  assert.ok(looked.flat().every((instant) => !instant.framing && !instant.element.startsWith('camara-')));
  assert.deepEqual(item.spec?.edit?.camera, []);
  for (const job of [sheets[0], compositions.at(-1)!]) {
    assert.equal(job.data.camera, undefined);
    assert.doesNotMatch(buildCompositionHtml(job.template, job.tokens, job.data), /framingAt/);
  }
  // Un productor que igual trae acercamientos no pasa las reglas.
  const words = { duration: 20, words: transcript };
  const { check } = productionRequest(ctx, 'productor', item, words);
  assert.ok(check(plan).includes(CAMERA_OFF));
});

test('la vista previa de la plantilla se acerca como el render si el perfil lleva cámara', async () => {
  const { ctx } = setup(async () => ({}));
  applyWorkspaceUpdates(ctx, [zoomDeCamara]);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const content = readFileSync('tests/fixtures/workspace/templates/componentes.html', 'utf8');
  const page = async () => {
    const response = await app.request('/api/templates/preview', { method: 'POST', headers, body: JSON.stringify({ profile: 'squai', content, service: 'One' }) });
    return ((await response.json()) as { slides: string[] }).slides[0];
  };
  ctx.store.setSkillPreferences('squai', { formats: { reel: { camara: 'fijo:zoom-al-rostro' } }, networks: {} });
  const zoomed = await page();
  assert.match(zoomed, /const framingAt = function framingAt/);
  assert.match(zoomed, /"scale":1\.3,"transition":"suave","ramp":0\.4/);
  ctx.store.setSkillPreferences('squai', { formats: { reel: { camara: 'desactivado' } }, networks: {} });
  assert.doesNotMatch(await page(), /framingAt/);
});

/** Una imagen fija con detalle como material de 4 s, con un pitido de 0,3 s que empieza a los 2 s: mide encuadre y sincronía. */
function material(dir: string) {
  const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);
  const still = join(dir, 'cuadro.png');
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=1:d=1', '-frames:v', '1', still);
  const footage = join(dir, 'material.mp4');
  ffmpeg('-loop', '1', '-i', still, '-f', 'lavfi', '-i', 'sine=f=880:d=4,volume=enable=\'not(between(t,2,2.3))\':volume=0',
    '-t', '4', '-r', '25', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', footage);
  return { still, footage };
}

/** El PSNR entre dos imágenes: más alto, más parecidas. */
function psnr(a: string, b: string): number {
  const output = spawnSync('ffmpeg', ['-i', a, '-i', b, '-lavfi', 'psnr', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return Number(/average:([\d.]+|inf)/.exec(output)?.[1].replace('inf', '99'));
}

test('render real: los fotogramas siguen el encuadre del plan y el corte conserva duración y sincronía del audio', { timeout: 300_000 }, async (t) => {
  const shell = headlessShell();
  if (!shell || spawnSync('ffmpeg', ['-version']).error) return t.skip('Se necesita FFmpeg y el headless shell');
  const dir = mkdtempSync(join(tmpdir(), 'camara-'));
  const { still, footage } = material(dir);
  const camera: TimedCameraMove[] = [move({ from: 0.6, to: 2.4, focus: { x: 300, y: 600 }, scale: 1.4 }), move({ from: 2.8, to: 3.6, focus: { x: 540, y: 960 }, scale: 1.3, transition: 'puntual' })];
  const template = readFileSync('tests/fixtures/workspace/templates/componentes.html', 'utf8');
  const tokens = readFileSync('tests/fixtures/workspace/templates/tokens.css', 'utf8');
  const path = join(dir, 'reel.mp4');
  const job: CompositionJob = {
    fps: '25', template, tokens, width: 1080, height: 1920, path, frames: [], footage,
    data: { service: 'One', duration: 4, beats: [], footage: { src: '', start: 0 }, edit: { words: [], captions: [] }, camera },
  };
  const compose = videoComposer({ ffmpegPath: 'ffmpeg', dataDir: dir, headlessShellPath: shell } as Context['config']);
  assert.deepEqual(await compose(job), { frames: [] });

  // Inicio, entrada, plano, salida, puntual y final: cada fotograma se parece al recorte esperado más que al original.
  const frame = (file: string, at: number) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', join(dir, `${at}.png`)]);
  for (const at of [0.3, 0.85, 1.5, 2.2, 3.2, 3.8]) {
    frame(path, at);
    const framing = framingAt(camera, at);
    const expected = join(dir, `esperado-${at}.png`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', still, '-vf', framingFilter(framing), expected]);
    const own = psnr(join(dir, `${at}.png`), expected);
    if (framing.scale === 1) assert.ok(own > 20, `${at} s: ${own} dB del original`);
    else assert.ok(own > psnr(join(dir, `${at}.png`), still) + 5, `${at} s: ${own} dB del encuadre esperado`);
  }

  // La duración y el audio del material no cambian: el pitido sigue a los 2 s.
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path], { encoding: 'utf8' }));
  assert.ok(Math.abs(seconds - 4) <= 0.05, `${seconds} s`);
  const samples = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', path, '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', '-'], { maxBuffer: 1 << 24 });
  const loud = (i: number) => Math.abs(samples.readFloatLE(i * 4)) > 0.05;
  const onset = Array.from({ length: samples.length / 4 }, (_, i) => i).find(loud)! / 8000;
  assert.ok(Math.abs(onset - 2) <= 0.03, `el pitido empieza a los ${onset} s`);
});

test('boceto real: la escena se dibuja sobre el fotograma con el mismo encuadre', { timeout: 120_000 }, async (t) => {
  const shell = headlessShell();
  if (!shell || spawnSync('ffmpeg', ['-version']).error) return t.skip('Se necesita FFmpeg y el headless shell');
  const dir = mkdtempSync(join(tmpdir(), 'camara-'));
  const { still, footage } = material(dir);
  const camera = [move({ from: 1, to: 3, focus: { x: 300, y: 600 }, scale: 1.4 })];
  // La escena es el segundo 2: en pleno acercamiento.
  const scene = join(dir, 'escena.jpg');
  const result = await videoComposer({ ffmpegPath: 'ffmpeg', dataDir: dir, headlessShellPath: shell } as Context['config'])({
    fps: '25',
    template: readFileSync('tests/fixtures/workspace/templates/componentes.html', 'utf8'),
    tokens: readFileSync('tests/fixtures/workspace/templates/tokens.css', 'utf8'),
    width: 1080, height: 1920, path: join(dir, 'boceto.mp4'), frames: [scene], footage,
    scenes: [{ number: 1, at: 2, asset: 'escena.jpg' }],
    data: {
      service: 'One', duration: 4, beats: [], footage: { src: '', start: 0 }, edit: { words: [], captions: [] }, camera,
      plan: { elements: [], assets: {}, accents: {}, sticker: { factor: 1 }, safe: zone.safe } as unknown as CompositionJob['data']['plan'],
    },
  });
  assert.ok('frames' in result, JSON.stringify(result));
  const expected = join(dir, 'esperado.png');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', still, '-vf', framingFilter(framingAt(camera, 2)), expected]);
  // Se compara dentro de la zona segura: el borde lleva la guía del boceto.
  const inner = (file: string) => {
    const crop = join(dir, `centro-${file.split(/[\\/]/).pop()}.png`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-vf', 'crop=800:1200:140:360', crop]);
    return crop;
  };
  const own = psnr(inner(scene), inner(expected));
  const original = psnr(inner(scene), inner(still));
  assert.ok(own > original + 5, `${own} dB del encuadre, ${original} dB del original; ${dir}`);
});
