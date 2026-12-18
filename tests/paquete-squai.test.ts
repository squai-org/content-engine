import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { profileDir, videoZone } from '../src/server/domain.ts';
import { videoComposer } from '../src/server/engines.ts';
import { componentLibrary, graphicsBrief, graphicsData, graphicsRules, graphicsViolations } from '../src/server/graficos.ts';
import { buildCompositionHtml, compositionData, gsapPath, localGsap, withoutNetwork } from '../src/server/render.ts';
import { automaticMenu, catalogOptions, pieceSelection, resolvePiece } from '../src/server/seleccion.ts';
import { audioMix } from '../src/server/sounds.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { motionSinVideo } from '../src/server/workspace-updates/138-motion-sin-video.ts';
import { paqueteSquai } from '../src/server/workspace-updates/139-paquete-squai.ts';
import { headlessShell, setup } from './support.ts';

test('la actualización conserva personalizaciones, se aplica una vez y revierte archivos y preferencias de dos perfiles', () => {
  const { ctx } = setup(async () => ({}));
  const { store, workspace } = ctx;
  store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  workspace.createProfile('ana');
  const path = (id: string) => join(workspace.root, profileDir(id), 'templates/componentes.html');
  const read = (file: string) => readFileSync(file, 'utf8');
  const manifest = join(workspace.root, 'contexto/manifiesto.md');
  const squai = read(path('squai'));
  workspace.profile('ana').write('templates', 'componentes.html', workspace.profile('ana').videoRenderer().html, 'archivos');
  const custom = read(path('ana')) + '\n<!-- estilo propio -->';
  const before = read(manifest);
  writeFileSync(path('ana'), custom);
  const preferences = { formats: { reel: { musica: 'desactivado' } }, networks: { instagram: { reel: { sonido: 'desactivado' } } } } as const;
  store.setSkillPreferences('ana', preferences);
  applyWorkspaceUpdates(ctx, [paqueteSquai]);
  applyWorkspaceUpdates(ctx, [paqueteSquai]);
  const options = catalogOptions(ctx);
  assert.equal(options.length, 5);
  assert.ok(options.every(option => option.executable.length && !option.reasons.length));
  assert.deepEqual(automaticMenu(options, 'reel'), {});
  assert.equal(store.getSkillPreferences('squai').formats.motion?.graficos, 'fijo:squai-cierre');
  const ana = store.getSkillPreferences('ana');
  assert.equal(ana.formats.motion?.graficos, 'fijo:squai-graficos');
  assert.equal(ana.formats.reel?.musica, 'desactivado');
  assert.deepEqual(ana.networks, preferences.networks);
  assert.ok(read(path('ana')).endsWith('<!-- estilo propio -->'));
  assert.doesNotMatch(read(manifest), /animador-reel|graficos-sobre-video|diseno-sonoro/);
  const motion = store.createItem({ title: 'Un ejemplo', profile_id: 'ana', format: 'motion' });
  const graphic = () => resolvePiece(ctx, motion)?.find(choice => choice.category === 'graficos');
  assert.equal(graphic()?.problem, null);
  store.setSkillPreferences('ana', { formats: { motion: { graficos: 'fijo:squai-cierre' } }, networks: {} });
  assert.match(graphic()?.problem ?? '', /Falta el logo/);
  const profile = workspace.profile('ana');
  profile.remove('templates', 'componentes.html');
  const [logo] = profile.resources.save([{
    kind: 'logo', name: 'marca', mime: 'image/svg+xml',
    bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0L2 2"/></svg>'),
  }]);
  assert.equal(graphic()?.problem, null);
  assert.ok(profile.videoRenderer().html.includes('recurso:' + logo.id + '-v1'));
  assert.doesNotMatch(profile.videoRenderer(false).html, /recurso:/);
  profile.write('templates', 'componentes.html', custom, 'archivos');
  store.createProfile({ id: 'luz', name: 'Luz', type: 'persona' });
  workspace.createProfile('luz');
  const fresh = store.createItem({ title: 'Nuevo', profile_id: 'luz', format: 'motion' });
  assert.ok(resolvePiece(ctx, fresh)?.every(choice => !choice.option));
  revertWorkspaceUpdate(ctx, paqueteSquai.number);
  assert.deepEqual(store.getSkillPreferences('ana'), preferences);
  assert.deepEqual(store.getSkillPreferences('squai'), { formats: {}, networks: {} });
  assert.equal(read(path('ana')), custom);
  assert.equal(read(path('squai')), squai);
  assert.equal(read(manifest), before);
  assert.deepEqual(catalogOptions(ctx), []);
});

/** Un workspace con el paquete Squai y «sobrio», una opción de gráficos de estética distinta. */
function withPackages() {
  const { ctx } = setup(async () => ({}));
  applyWorkspaceUpdates(ctx, [motionSinVideo, paqueteSquai]);
  const profile = ctx.workspace.profile('squai');
  profile.remove('templates', 'componentes.html');
  profile.remove('templates', 'video-hyperframes.html');
  const template = profile.videoRenderer().html;
  const library = componentLibrary(template);
  const dir = join(ctx.workspace.root, 'catalogo', 'sobrio');
  mkdirSync(dir);
  writeFileSync(join(dir, 'ejemplo.png'), readFileSync(join(dir, '../squai-graficos/ejemplo.png')));
  writeFileSync(join(dir, 'SKILL.md'), `---
name: sobrio
version: 1
categoria: graficos
description: Sin movimiento decorativo
formatos: motion
capacidades: graficos-de-biblioteca
origen: propia
licencia: interna
ejemplo: ejemplo.png
parametros.graficos.acento.principal.one: #015543
parametros.graficos.ritmo_segundos: 5 a 7
parametros.graficos.cta.obligatorio: no
parametros.graficos.cta.centrado: no
parametros.graficos.personajes.restringir: no
parametros.ubicacion.rebote: 1
parametros.ubicacion.flote: 0
---

Mantén cada concepto en pantalla.`);
  return { ctx, profile, template, library };
}

test('rebote, flote y mínimo de gráficos obedecen al paquete: sin mínimo, una pieza sin gráficos vale', () => {
  const { ctx, profile, library } = withPackages();
  const item = ctx.store.createItem({ title: 'Una idea', format: 'motion', service: 'One' });
  const context = { catalog: profile.videoCatalog(), words: 10, said: 'una idea' };
  const planned = (graficos: 'fijo:squai-cierre' | 'fijo:sobrio') => {
    const selection = pieceSelection(ctx, { ...item, skill_overrides: { graficos } });
    const zone = videoZone(selection.values, { graficos: true, subtitulos: false });
    const rules = graphicsRules(selection.values, 'One', zone);
    const data = graphicsData(library, rules, zone, [], profile.videoAsset);
    return { rules, data, prompt: graphicsBrief(library, rules, profile.videoCatalog(), true) };
  };
  const brand = planned('fijo:squai-cierre');
  assert.deepEqual([brand.data.bounce, brand.data.float], [1.21, 10]);
  assert.match(brand.prompt, /Al menos un gráfico/);
  assert.deepEqual(graphicsViolations([], library, brand.rules, context), ['El plan debe incluir al menos un gráfico.']);
  const plain = planned('fijo:sobrio');
  assert.deepEqual([plain.data.bounce, plain.data.float], [1, 0]);
  assert.match(plain.prompt, /rebote ×1 y su flote ±0 px/);
  assert.match(plain.prompt, /Los gráficos son opcionales/);
  assert.deepEqual(graphicsViolations([], library, plain.rules, context), []);
});

const shell = headlessShell();
test('el prompt y los fotogramas obedecen al paquete y el motion sin gráficos conserva el guion', { skip: !shell }, async () => {
  const { ctx, profile, template, library } = withPackages();
  const item = ctx.store.createItem({ title: 'Una idea', format: 'motion', service: 'One' });
  const browser = await chromium.launch({ executablePath: shell });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1080, height: 1920 } });
    page.setDefaultTimeout(8000);
    const render = async (mode: 'fijo:squai-cierre' | 'fijo:sobrio' | 'desactivado') => {
      const piece = { ...item, skill_overrides: { graficos: mode, musica: 'desactivado', sonido: 'desactivado' } as const };
      const selection = pieceSelection(ctx, piece);
      const mix = audioMix(ctx, piece, [{ from: 0, sfx: 'ausente' }], selection);
      assert.equal(mix.music, null);
      assert.equal(mix.bed, null);
      assert.deepEqual(mix.effects, []);
      const zone = videoZone(selection.values, { graficos: selection.on('graficos'), subtitulos: selection.on('subtitulos') });
      assert.equal(zone.captions, null);
      const rules = selection.on('graficos') ? graphicsRules(selection.values, 'One', zone) : null;
      const prompt = graphicsBrief(library, rules, profile.videoCatalog(), true);
      const data = compositionData('One', [{ role: 'gancho', text: 'Una idea', visual: '', characters: [], cta: '', seconds: 4 }], '');
      const plan = graphicsData(library, rules, zone, [
        { kind: 'chip', text: 'Una idea', x: 540, y: 960, from: 0, to: 4, size: 70, rot: 0, variant: 'solid' },
      ], profile.videoAsset);
      const html = buildCompositionHtml(template, '', { ...data, plan });
      await page.goto('about:blank');
      await page.setContent(localGsap(withoutNetwork(html), `<script>${readFileSync(gsapPath(), 'utf8')}</script>`));
      await page.evaluate(() => {
        const player: Window & { __timelines?: { main: { seek(t: number): void } } } = window;
        if (!player.__timelines) throw new Error('La biblioteca no registró el reloj del motion.');
        player.__timelines.main.seek(1.25);
      });
      assert.match(await page.locator('#graphics').innerText(), /Una idea/);
      return { prompt, frame: await page.screenshot(), rules };
    };
    const brand = await render('fijo:squai-cierre');
    assert.match(brand.prompt, /El cierre lleva el logo/);
    assert.equal(brand.rules?.minimum, 1);
    const plain = await render('fijo:sobrio');
    assert.doesNotMatch(plain.prompt, /El cierre lleva el logo|Centra el CTA|Franja de subtítulos/);
    assert.match(plain.prompt, /#015543/);
    assert.match(plain.prompt, /cada 5 a 7 s/);
    assert.equal(plain.rules?.ctaSeconds, null);
    assert.deepEqual(plain.rules?.excluded, []);
    assert.notDeepEqual(brand.frame, plain.frame);
    const off = await render('desactivado');
    assert.match(off.prompt, /sin gráficos/);
    assert.notDeepEqual(off.frame, plain.frame);
  } finally {
    await browser.close();
  }
});

test('sin música ni efectos la mezcla real conserva la voz del material y el MP4 pasa la validación', async t => {
  if (spawnSync('ffmpeg', ['-version']).error) return t.skip('Se necesita FFmpeg');
  const { ctx } = setup(async () => ({}));
  applyWorkspaceUpdates(ctx, [paqueteSquai]);
  const item = ctx.store.createItem({ title: 'Una idea', format: 'reel', service: 'One' });
  const piece = { ...item, skill_overrides: { musica: 'desactivado', sonido: 'desactivado' } as const };
  const selection = pieceSelection(ctx, piece);
  // Un plan con un efecto que la biblioteca no tiene: con los efectos apagados no se busca.
  const mix = audioMix(ctx, piece, [{ from: 0.5, sfx: 'ausente' }], selection);
  assert.deepEqual([mix.music, mix.bed, mix.effects], [null, null, []]);
  const footage = join(ctx.config.dataDir, 'material.mp4');
  const path = join(ctx.config.dataDir, 'salida.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=1080x1920:r=25:d=3', '-f', 'lavfi', '-i', 'sine=440:d=3',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', footage]);
  const data = compositionData('One', [{ role: 'gancho', text: 'Una idea', visual: '', characters: [], cta: '', seconds: 3 }], '');
  await videoComposer(ctx.config)({
    picture: footage, footage, mix, fps: '25', template: '', tokens: '', width: 1080, height: 1920, path, frames: [],
    data: { ...data, duration: 3, edit: { words: [{ text: 'voz', start: 0, end: 1.1 }], captions: [] } },
  });
  const report = spawnSync('ffmpeg', ['-i', path, '-vn', '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.split('Summary:').pop()!;
  assert.ok(Math.abs(Number(/I:\s+(-?[\d.]+) LUFS/.exec(report)?.[1]) - mix.lufs) <= 1, report);
  // La voz (440 Hz) sigue ahí: su energía domina la de cualquier otra frecuencia.
  const samples = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', path, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
  const energy = (hz: number) => {
    let cos = 0, sin = 0;
    for (let i = 0; i < 9600; i++) {
      const sample = samples.readFloatLE((48000 + i) * 4);
      cos += sample * Math.cos(2 * Math.PI * hz * i / 48000);
      sin += sample * Math.sin(2 * Math.PI * hz * i / 48000);
    }
    return Math.hypot(cos, sin);
  };
  assert.ok(energy(440) > 20 * energy(700), `440 Hz: ${energy(440)}, 700 Hz: ${energy(700)}`);
});
