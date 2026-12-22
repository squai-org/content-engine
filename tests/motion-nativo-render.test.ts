import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { compositionFolder, RenderFailure } from '../src/server/composicion.ts';
import { loadConfig } from '../src/server/config.ts';
import { folderRenderer, mediaTools } from '../src/server/engines.ts';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const tools = (() => {
  try {
    execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' });
    execFileSync(ffmpeg.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1'), ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const real = { skip: tools && process.env.SKIP_REAL_RENDER !== '1' ? false : 'sin FFmpeg local o SKIP_REAL_RENDER=1', timeout: 600_000 };
const ffprobe = ffmpeg.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1');
const gsap = createRequire(import.meta.url).resolve('gsap/dist/gsap.min.js');

function config() {
  const dataDir = mkdtempSync(join(tmpdir(), 'ce-render-'));
  return loadConfig({ DATA_DIR: dataDir, WORKSPACE_DIR: join(dataDir, 'ws'), ADMIN_PASSWORD: 'x', SESSION_SECRET: 'y'.repeat(32), FFMPEG_PATH: ffmpeg, PUBLIC_URL: 'https://ce.test' });
}

/** El color medio del cuadro en `at` segundos, como [r, g, b]. */
function colorAt(video: string, at: number): number[] {
  const raw = execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', String(at), '-i', video, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [...raw.subarray(0, 3)];
}

/** El volumen medio y máximo (dB) del audio entre `from` y `to`, según volumedetect. */
function volume(video: string, from: number, to: number): { mean: number; max: number } {
  const { stderr } = spawnSync(ffmpeg, ['-hide_banner', '-ss', String(from), '-to', String(to), '-i', video, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return {
    mean: Number(/mean_volume: (-?[\d.]+) dB/.exec(stderr)?.[1] ?? -Infinity),
    max: Number(/max_volume: (-?[\d.]+) dB/.exec(stderr)?.[1] ?? -Infinity),
  };
}

/**
 * La carpeta de una pieza como la dejaría el productor: dos escenas con texto, una transición de color a los 2 s,
 * música de fondo y un efecto en la transición. Además intenta pedir recursos a un servidor local ajeno a la carpeta:
 * el render no debe alcanzarlo.
 */
function folder(port: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'ce-pieza-'));
  mkdirSync(join(dir, 'audio', 'musica'), { recursive: true });
  mkdirSync(join(dir, 'audio', 'efectos'), { recursive: true });
  copyFileSync(gsap, join(dir, 'gsap.min.js'));
  // Música de 4 s y un golpe corto, generados en local.
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-ar', '48000', '-ac', '2', join(dir, 'audio', 'musica', 'tema.wav')]);
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=0.4:a=0.9', '-ar', '48000', '-ac', '2', join(dir, 'audio', 'efectos', 'whoosh.wav')]);
  writeFileSync(join(dir, 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;width:1080px;height:1920px;overflow:hidden}
.scene{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:bold 140px sans-serif;color:#fff}
#a{background:#101010}#b{background:#10a040;clip-path:inset(0 100% 0 0)}
</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="4" data-width="1080" data-height="1920">
  <div id="a" class="scene clip" data-start="0" data-duration="4">Hola</div>
  <div id="b" class="scene clip" data-start="0" data-duration="4">Listo</div>
  <img src="http://127.0.0.1:${port}/fuera.png" alt="">
  <audio src="audio/musica/tema.wav" data-start="0" data-duration="4" data-volume="0.15"></audio>
  <audio src="audio/efectos/whoosh.wav" data-start="2" data-duration="0.4" data-volume="1"></audio>
</div>
<script src="gsap.min.js"></script>
<script>
try { const x = new XMLHttpRequest(); x.open('GET', 'http://127.0.0.1:${port}/xhr', false); x.send(); } catch (e) {}
const tl = gsap.timeline({ paused: true });
tl.from('#a', { y: 120, opacity: 0, duration: 0.5 }, 0);
tl.to('#b', { clipPath: 'inset(0 0% 0 0)', duration: 0.5, ease: 'none' }, 2);
window.__timelines = window.__timelines || {}; window.__timelines.root = tl;
</script></body></html>`);
  return dir;
}

test('HyperFrames y FFmpeg reales renderizan sin red la carpeta del productor con texto, transición, música y efecto', real, async () => {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(request.url ?? '');
    response.end('x');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as { port: number }).port;
  try {
    const dir = folder(port);
    const before = readFileSync(join(dir, 'index.html'), 'utf8');
    const output = join(mkdtempSync(join(tmpdir(), 'ce-mp4-')), 'v1.mp4');
    const progress: number[] = [];
    await folderRenderer(config())({ dir, output, onProgress: (percent) => progress.push(percent) });

    // La cola ve avance hasta el final.
    assert.ok(progress.length > 1);
    assert.equal(progress.at(-1), 100);
    // La carpeta del productor no cambia: el render trabaja sobre una copia.
    assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), before);
    // Ni la imagen ni la petición del script salieron de la carpeta.
    assert.deepEqual(hits, []);

    const probe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', output], { encoding: 'utf8' }));
    const video = probe.streams.find((stream: { codec_type: string }) => stream.codec_type === 'video');
    const audio = probe.streams.find((stream: { codec_type: string }) => stream.codec_type === 'audio');
    assert.equal(video.width, 1080);
    assert.equal(video.height, 1920);
    assert.ok(audio, 'el MP4 conserva el audio de la composición');
    assert.ok(Math.abs(Number(probe.format.duration) - 4) < 0.3, probe.format.duration);

    // La transición ocurrió: oscuro con el texto al principio, verde al final.
    const [r1, g1] = colorAt(output, 1);
    const [r2, g2] = colorAt(output, 3.5);
    assert.ok(g1 < 80 && r1 < 80, `inicio ${r1},${g1}`);
    assert.ok(g2 > 100 && g2 > r2 * 2, `final ${r2},${g2}`);

    // Suena la música en toda la pieza y el efecto destaca en la transición, sin otra mezcla encima.
    const music = volume(output, 0.5, 1.5);
    const effect = volume(output, 2, 2.4);
    assert.ok(music.mean > -45, `música ${music.mean} dB`);
    assert.ok(effect.max > music.max + 3, `efecto ${effect.max} dB frente a música ${music.max} dB`);
  } finally {
    server.close();
  }
});

test('si la carpeta de destino desaparece durante el render, el MP4 se guarda igual', real, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ce-pieza-'));
  copyFileSync(gsap, join(dir, 'gsap.min.js'));
  writeFileSync(join(dir, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="1" data-width="1080" data-height="1920"><div id="a" class="clip" data-start="0" data-duration="1">Hola</div></div>
<script src="gsap.min.js"></script>
<script>const tl = gsap.timeline({ paused: true }); tl.from('#a', { opacity: 0, duration: 0.5 }, 0);
window.__timelines = window.__timelines || {}; window.__timelines.root = tl;</script></body></html>`);
  const output = join(mkdtempSync(join(tmpdir(), 'ce-mp4-')), 'v1.mp4');
  // Una limpieza de carpetas vacías borra el destino mientras HyperFrames captura.
  await folderRenderer(config())({ dir, output, onProgress: (percent) => { if (percent < 100) rmSync(dirname(output), { recursive: true, force: true }); } });
  assert.ok(existsSync(output));
});

test('una composición que HyperFrames no puede renderizar devuelve un diagnóstico para el productor', real, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ce-pieza-'));
  // Sin raíz con duración ni timeline: HyperFrames la rechaza y explica por qué.
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head></head><body><p>sin raíz</p></body></html>');
  const output = join(mkdtempSync(join(tmpdir(), 'ce-mp4-')), 'v1.mp4');
  await assert.rejects(folderRenderer(config())({ dir, output }), (error) => error instanceof RenderFailure && /duration/i.test(error.message));
  assert.ok(!existsSync(output));
});

test('la música y el efecto elegidos, preparados en la carpeta, suenan en el MP4 real y el productor recibe su medición', real, async () => {
  const cfg = config();
  const sources = mkdtempSync(join(tmpdir(), 'ce-sonidos-'));
  // Lo que se habría importado a Sonidos: una pista de 3 s y un golpe corto.
  const music = join(sources, 'importado.wav');
  const hit = join(sources, 'golpe.wav');
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=3', '-ar', '48000', '-ac', '2', music]);
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=0.3:a=0.9', '-ar', '48000', '-ac', '2', hit]);
  const folder = compositionFolder(cfg);
  const dir = folder.work('pieza');
  const staged = folder.stage('pieza', { gsap, music: [{ title: 'Pulso suave', file: music }], effects: [{ title: 'Golpe', file: hit }], resources: { root: sources, files: [] }, components: [] });
  const track = staged.find((resource) => resource.kind === 'musica')?.path;
  const effect = staged.find((resource) => resource.kind === 'efecto')?.path;
  assert.equal(track, 'audio/musica/pulso-suave.wav');
  assert.equal(effect, 'audio/efectos/golpe.wav');
  writeFileSync(join(dir, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:1080px;height:1920px;background:#202020}</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="3" data-width="1080" data-height="1920">
  <div class="clip" data-start="0" data-duration="3" style="font:bold 120px sans-serif;color:#fff">Sonido</div>
  <audio src="${track}" data-start="0" data-duration="3" data-volume="0.2"></audio>
  <audio src="${effect}" data-start="1.5" data-duration="0.3" data-volume="1"></audio>
</div>
<script src="gsap.min.js"></script>
<script>window.__timelines = { root: gsap.timeline({ paused: true }).to({}, { duration: 3 }) };</script></body></html>`);
  const output = join(mkdtempSync(join(tmpdir(), 'ce-mp4-')), 'v1.mp4');
  await folderRenderer(cfg)({ dir, output });

  const measured = await mediaTools(cfg).listen(output);
  const levels = [...measured.matchAll(/([\d.]+) s: (-?\d+) dB/g)].map((match) => ({ at: Number(match[1]), db: Number(match[2]) }));
  assert.ok(levels.length >= 5, measured);
  // La música suena de principio a fin y el golpe destaca en su instante.
  for (const { at, db } of levels.filter((level) => level.at < 2.5)) assert.ok(db > -45, `${at} s: ${db} dB`);
  const music1 = levels.find((level) => level.at === 0.5)!.db;
  const atHit = levels.find((level) => level.at === 1.5)!.db;
  assert.ok(atHit > music1 + 3, measured);
});

test('con voz en off, la mezcla que escribe el productor se oye: música baja bajo la voz, sube sin ella y el efecto destaca', real, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ce-pieza-'));
  for (const sub of ['musica', 'efectos', 'voz']) mkdirSync(join(dir, 'audio', sub), { recursive: true });
  copyFileSync(gsap, join(dir, 'gsap.min.js'));
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', '-ar', '48000', '-ac', '2', join(dir, 'audio', 'musica', 'tema.wav')]);
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=0.4:a=0.9', '-ar', '48000', '-ac', '2', join(dir, 'audio', 'efectos', 'whoosh.wav')]);
  // La "voz" de 2 s (un tono distinto) cubre del segundo 1 al 3 del motion.
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=2', '-ar', '48000', '-ac', '2', join(dir, 'audio', 'voz', 'voz.wav')]);
  writeFileSync(join(dir, 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;width:1080px;height:1920px;overflow:hidden}.scene{position:absolute;inset:0;background:#101010;color:#fff;font:bold 140px sans-serif;display:flex;align-items:center;justify-content:center}</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="6" data-width="1080" data-height="1920">
  <div id="a" class="scene clip" data-start="0" data-duration="6">Voz</div>
  <audio src="audio/musica/tema.wav" data-start="0" data-duration="1" data-volume="0.6"></audio>
  <audio src="audio/musica/tema.wav" data-start="1" data-duration="2" data-volume="0.05"></audio>
  <audio src="audio/musica/tema.wav" data-start="3" data-duration="3" data-volume="0.6"></audio>
  <audio src="audio/voz/voz.wav" data-start="1" data-duration="2" data-volume="1"></audio>
  <audio src="audio/efectos/whoosh.wav" data-start="4.5" data-duration="0.4" data-volume="1"></audio>
</div>
<script src="gsap.min.js"></script>
<script>const tl = gsap.timeline({ paused: true }); tl.from('#a', { opacity: 0, duration: 0.5 }, 0);
window.__timelines = window.__timelines || {}; window.__timelines.root = tl;</script></body></html>`);
  const output = join(mkdtempSync(join(tmpdir(), 'ce-mp4-')), 'v1.mp4');
  await folderRenderer(config())({ dir, output });

  const probe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', output], { encoding: 'utf8' }));
  assert.ok(Math.abs(Number(probe.format.duration) - 6) < 0.3, probe.format.duration);
  // Sin narración (0,2-0,9 s y 3,3-4,3 s) suena la música; con ella (1,2-2,8 s) predomina la voz sobre la música baja.
  const before = volume(output, 0.2, 0.9);
  const spoken = volume(output, 1.2, 2.8);
  const after = volume(output, 3.3, 4.3);
  const effect = volume(output, 4.5, 4.9);
  assert.ok(before.mean > -45 && after.mean > -45, `música sin voz ${before.mean} / ${after.mean} dB`);
  assert.ok(spoken.mean > before.mean + 3, `voz ${spoken.mean} dB frente a música ${before.mean} dB`);
  assert.ok(effect.max > after.max + 3, `efecto ${effect.max} dB frente a música ${after.max} dB`);
});

test('una story de video compuesta sobre la grabación sale vertical, con la voz de la grabación, el subtítulo y la música', real, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ce-story-'));
  mkdirSync(join(dir, 'grabacion'), { recursive: true });
  mkdirSync(join(dir, 'audio', 'musica'), { recursive: true });
  copyFileSync(gsap, join(dir, 'gsap.min.js'));
  // La grabación: 6 s en azul con un tono como voz, como la dejaría la persona.
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2040c0:s=1080x1920:d=6:r=30', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'grabacion', 'video.mp4')]);
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-ar', '48000', '-ac', '2', join(dir, 'audio', 'musica', 'tema.wav')]);
  // Un corte: del segundo 1 al 5 de la grabación, con su voz, subtítulo arriba y música baja.
  writeFileSync(join(dir, 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:#000}
video{position:absolute;inset:0;width:1080px;height:1920px;object-fit:cover}
.subtitulo{position:absolute;left:0;right:0;top:300px;text-align:center;font:bold 120px sans-serif;color:#fff}
</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="4" data-width="1080" data-height="1920">
  <video id="a" class="clip" src="grabacion/video.mp4" data-start="0" data-media-start="1" data-duration="4" data-has-audio="true"></video>
  <p id="sub" class="subtitulo clip" data-start="0" data-duration="4">Hola</p>
  <audio src="audio/musica/tema.wav" data-start="0" data-duration="4" data-volume="0.1"></audio>
</div>
<script src="gsap.min.js"></script>
<script>
const tl = gsap.timeline({ paused: true });
tl.from('#sub', { opacity: 0, duration: 0.3 }, 0);
window.__timelines = window.__timelines || {}; window.__timelines.root = tl;
</script></body></html>`);
  const output = join(mkdtempSync(join(tmpdir(), 'ce-mp4-')), 'v1.mp4');
  await folderRenderer(config())({ dir, output, onProgress: () => {} });

  const probe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', output], { encoding: 'utf8' })) as { streams: { codec_type: string; width?: number; height?: number }[]; format: { duration: string } };
  const stream = probe.streams.find((entry) => entry.codec_type === 'video');
  assert.equal(stream?.width, 1080);
  assert.equal(stream?.height, 1920);
  assert.ok(probe.streams.some((entry) => entry.codec_type === 'audio'), 'el MP4 conserva el audio');
  assert.ok(Math.abs(Number(probe.format.duration) - 4) < 0.3, probe.format.duration);
  // Se ve la grabación (azul) bajo el subtítulo, y se oye su voz por encima de la música.
  const [r, g, b] = colorAt(output, 2);
  assert.ok(b > 120 && b > r * 2 && b > g, `grabación ${r},${g},${b}`);
  const [, , top] = execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', '2', '-i', output, '-frames:v', '1', '-vf', 'crop=1080:120:0:310,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.ok(top > b - 5, `el subtítulo aclara la franja (${top} frente a ${b})`);
  const voice = volume(output, 1, 3);
  assert.ok(voice.mean > -30, `voz de la grabación ${voice.mean} dB`);
});
