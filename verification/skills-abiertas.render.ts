/** node --test verification/skills-abiertas.render.ts. EJEMPLOS=1 publica las copias pequeñas del catálogo. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cameraRules, timedCamera } from '../src/server/camara.ts';
import { buildEdit, type EditPlan, type SkillPreferences, videoZone } from '../src/server/domain.ts';
import { mediaTools, videoComposer } from '../src/server/engines.ts';
import { componentLibrary, graphicsData, graphicsRules, timedGraphics } from '../src/server/graficos.ts';
import { approve } from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { motionPlan } from '../src/server/motion.ts';
import { compositionData } from '../src/server/render.ts';
import { type Content, videoJob } from '../src/server/rendering.ts';
import { catalogOptions, pieceSelection, selectionCaptions } from '../src/server/seleccion.ts';
import { audioMix } from '../src/server/sounds.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { bibliotecaDeSonidos } from '../src/server/workspace-updates/122-biblioteca-de-sonidos.ts';
import { skillsAbiertas } from '../src/server/workspace-updates/142-skills-abiertas.ts';
import { headlessShell, setup } from '../tests/support.ts';

const out = process.env.SALIDA ?? mkdtempSync(join(tmpdir(), 'abiertas-'));
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { windowsHide: true });
const transcript = {
  duration: 4,
  words: ['Mira', 'la', 'luna.', 'Ahora,', 'más', 'cerca.'].map((text, i) => ({
    text, start: [0.13, 0.33, 0.44, 1.65, 2.45, 2.65][i], end: [0.33, 0.44, 0.77, 2.03, 2.65, 3.05][i],
  })),
};
const beats = ['Luz de día', 'Luz de noche'].map(text => ({ role: 'ejemplo', text, seconds: 2, visual: '', cta: '', characters: [] }));

// El material de prueba y el arpegio se crean sin descargar recursos.
function material(footage: string, music: string) {
  const moon = 'lt(hypot(X-540,Y-820),250)';
  const sky = (top: number, delta: number, light: number) =>
    `if(${moon},${light},if(gt(Y,1200+90*sin(X/180)),${top},${top}+${delta}*Y/H))`;
  ffmpeg('-f', 'lavfi', '-i', `nullsrc=s=1080x1920:r=30,format=gbrp,geq=r='${sky(15, 178, 255)}':g='${sky(29, 95, 229)}':b='${sky(60, 100, 171)}',trim=end_frame=1,loop=loop=-1:size=1:start=0`,
    '-i', 'verification/luna.flac', '-t', '4', '-af', 'apad', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', footage);
  ffmpeg('-f', 'lavfi', '-i', "aevalsrc='0.24*sin(2*PI*t*if(lt(mod(t,1),0.5),330,if(lt(t,2),440,494)))*exp(-3*mod(t,0.5))+0.1*sin(2*PI*165*t)':s=48000:d=4", music);
}

const samples = {
  'enfasis-editorial': ['subtitulos'],
  'corte-con-zoom': ['subtitulos', 'camara', 'graficos', 'sonido', 'musica'],
  'musica-entre-frases': ['subtitulos', 'musica'],
  'rotulo-de-dato': ['graficos'],
  'acento-sonoro': ['graficos', 'sonido'],
  'comparacion-vertical': ['graficos', 'composicion'],
  'tipografia-por-palabras': ['animaciones'],
  'barrido-bicolor': ['graficos', 'composicion', 'animaciones', 'transiciones', 'musica', 'sonido'],
};

function checkSamples(source: (name: string) => string) {
  function sample(name: string) {
    const file = source(name);
    const pixels = ffmpeg('-i', file, '-vf', 'fps=10,scale=108:192', '-pix_fmt', 'gray', '-f', 'rawvideo', '-');
    const pcm = ffmpeg('-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-');
    const audio = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
    assert.equal(pixels.length, 40 * 108 * 192);
    return {
      rows(tenth: number, y: number, height = 1) {
        const offset = (tenth * 192 + y) * 108;
        return pixels.subarray(offset, offset + height * 108);
      },
      level(tenth: number) {
        const window = audio.subarray(tenth * 800, (tenth + 1) * 800);
        return Math.sqrt(window.reduce((sum, x) => sum + x * x, 0) / window.length);
      },
    };
  }
  const reel = sample('corte-con-zoom');
  const diameter = (at: number) => reel.rows(at, 82).filter(light => light > 200).length;
  assert.ok(diameter(24) >= diameter(4) * 1.07 && diameter(35) === diameter(4));
  for (const at of [4, 24]) assert.ok(Math.max(...reel.rows(at, 137, 14)) > 150);
  assert.ok(Math.max(...reel.rows(35, 137, 14)) < 50);
  assert.ok(reel.level(12) > 300 && sample('enfasis-editorial').level(12) < 20, 'música en la pausa de la voz');

  const motion = sample('barrido-bicolor');
  const contrast = (at: number) => Math.abs(motion.rows(at, 18)[54] - motion.rows(at, 142)[54]);
  assert.ok(contrast(10) > 5 && contrast(20) < 4 && contrast(30) > 5, 'el barrido cubre ambos paneles');
  assert.ok(Math.min(...motion.rows(10, 59, 8)) < 160, 'rótulo en el panel superior');
  for (const at of [4, 24]) assert.ok(motion.level(at) > 2 * motion.level(at - 2), 'timbre al entrar la medida');
  assert.ok(motion.level(20) > 200 && sample('acento-sonoro').level(20) < 20, 'la base sigue en el corte');
  const title = sample('tipografia-por-palabras');
  const ink = (at: number) => title.rows(at, 84, 14).filter(pixel => pixel < 190).length;
  assert.ok(ink(6) > ink(1) * 1.4 && ink(1) > 0, 'el título aparece por palabras');
}

test('la selección aprobada produce las muestras de reel y motion con imagen y mezcla locales', { timeout: 900_000 }, async () => {
  const { ctx } = setup(async () => assert.fail('Claude'), { HEADLESS_SHELL_PATH: headlessShell() ?? '' });
  applyWorkspaceUpdates(ctx, [bibliotecaDeSonidos, skillsAbiertas]);
  const options = catalogOptions(ctx);
  assert.deepEqual(options.flatMap(o => o.reasons), []);
  assert.deepEqual(options.map(o => o.id).sort(), Object.keys(samples).sort());
  ctx.store.createProfile({ id: 'luna', name: 'Luna', type: 'persona' });
  ctx.workspace.createProfile('luna');
  const profile = ctx.workspace.profile('luna');
  // El perfil de muestra usa sus propios acentos y reserva espacio para títulos de varias palabras.
  const system = profile.read('bases', 'sistema-de-video.md')!
    .replace(/^graficos.acento.principal.defecto: .*/m, 'graficos.acento.principal.defecto: #56DCC6')
    .replace(/^graficos.acento.secundario: .*/m, 'graficos.acento.secundario: #FFC67A');
  profile.write('bases', 'sistema-de-video.md', system, 'archivos');
  const meta = profile.pickTemplate('', { format: 'reel', footage: true });
  profile.write('templates', meta.name, profile.read('templates', meta.name)!.replace('[200, 90]', '[700, 160]'), 'plantilla');
  const template = { ...meta, html: profile.read('templates', meta.name)! };
  const library = componentLibrary(template.html);
  const media = mediaFolder(ctx.config);
  const footage = join(out, 'luna.mp4');
  mkdirSync(out, { recursive: true });
  mkdirSync(media.root, { recursive: true });
  material(footage, media.path('pulso.wav'));
  const track = ctx.store.addMusic('pulso.wav', 'Pulso');
  const compose = videoComposer(ctx.config);
  for (const [name, categories] of Object.entries(samples)) {
    const format = categories.includes('subtitulos') ? 'reel' : 'motion';
    const piece = ctx.store.createItem({ title: name, format, profile_id: 'luna' });
    const modes: SkillPreferences = Object.fromEntries(options.map(o => [o.category, categories.includes(o.category) ? 'fijo:' + o.id : 'desactivado']));
    ctx.store.setStatus(piece.id, 'preproduccion', null);
    ctx.store.updateItem(piece.id, {
      music_id: categories.includes('musica') ? track.id : null, skill_overrides: modes,
      spec: { template: meta.name, slides: [], script: 'Mira la luna. Ahora, más cerca.', ...(format === 'motion' && { guion: { beats, variant: 'libre' } }) },
    });
    const item = approve(ctx, piece.id);
    assert.ok(item.spec?.skills?.some(choice => choice.option === name));
    const selection = pieceSelection(ctx, item);
    const { values, on } = selection;
    const zone = videoZone(values, { subtitulos: on('subtitulos'), graficos: on('graficos') });
    const rules = on('graficos') ? graphicsRules(values, '', zone) : null;
    const sound = on('sonido');
    const chip = { kind: 'chip', x: 510, size: 68 };
    const cue = sound ? { sfx: 'ding' } : {};
    let content: Content;
    const read = (path: string) => readFileSync('assets/video/' + path);
    if (format === 'reel') {
      const plan: EditPlan = {
        trim: { start: 0, end: 4 }, fixes: [],
        graphics: rules ? [{ ...chip, text: '× 1,10', y: 390, from: 3, to: 5, ...cue }] : [],
        camera: on('camara') ? [{ from: 3, to: 5, scale: cameraRules(values).maxScale, focus: { x: 540, y: 820 }, transition: 'puntual' }] : [],
      };
      const elements = timedGraphics(transcript, plan, library);
      content = {
        service: '', mix: audioMix(ctx, item, elements, selection),
        footage: {
          ...buildEdit(transcript, plan, selectionCaptions(selection)), start: 0, path: footage,
          graphics: graphicsData(library, rules, zone, elements, read),
          camera: on('camara') ? timedCamera(transcript, plan, cameraRules(values)) : [],
        },
      };
    } else {
      const composition = JSON.stringify(rules ? beats.flatMap(({ text }, i) => [
        { ...chip, text, y: 630, from: i * 2, to: i * 2 + 2 },
        { ...chip, text: i ? '0,2 lux' : '10 000 lux', y: 1200, from: i * 2 + 0.35, to: i * 2 + 2, accent: 'secundario', ...cue },
      ]) : []);
      const { problems, elements } = motionPlan(composition, compositionData('', beats, ''), {
        library, rules, zone, catalog: profile.videoCatalog(), sound, effects: ['ding'], characters: { height: null, window: 0, recent: [] },
      });
      assert.deepEqual(problems, []);
      content = {
        service: '', beats, composition, cta_word: '', motion: selection.motion,
        graphics: graphicsData(library, rules, zone, elements, read), mix: audioMix(ctx, item, elements, selection),
      };
    }
    const job = await videoJob({ ...ctx, workspace: profile, media: mediaTools(ctx.config) }, template, content, media.version(item.id, 1));
    job.path = join(out, name + '.mp4');
    console.log(name, job.path);
    const result = await compose(job);
    assert.ok(!('errors' in result), JSON.stringify(result));
    if (process.env.EJEMPLOS === '1') {
      const file = fileURLToPath(new URL(`../src/server/workspace-updates/assets/142-${name}.mp4`, import.meta.url));
      ffmpeg('-i', job.path, '-vf', 'scale=360:640', '-c:v', 'libx264', '-crf', '20', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', file);
    }
  }
  checkSamples(name => join(out, name + '.mp4'));
});

test('los MP4 publicados conservan subtítulos, zoom, paneles, corte, música y acentos audibles', () => {
  checkSamples(name => 'src/server/workspace-updates/assets/142-' + name + '.mp4');
});
