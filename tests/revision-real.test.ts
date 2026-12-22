import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/server/config.ts';
import { folderRenderer, folderReviewer } from '../src/server/engines.ts';
import { reviewServer } from '../src/server/revision.ts';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const tools = (() => {
  try {
    execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const real = { skip: tools && process.env.SKIP_REAL_RENDER !== '1' ? false : 'sin FFmpeg local o SKIP_REAL_RENDER=1', timeout: 1_500_000 };
const gsap = createRequire(import.meta.url).resolve('gsap/dist/gsap.min.js');

function config() {
  const dataDir = mkdtempSync(join(tmpdir(), 'ce-revision-'));
  return loadConfig({ DATA_DIR: dataDir, WORKSPACE_DIR: join(dataDir, 'ws'), ADMIN_PASSWORD: 'x', SESSION_SECRET: 'y'.repeat(32), FFMPEG_PATH: ffmpeg, PUBLIC_URL: 'https://ce.test' });
}

/** Una imagen (PNG o un cuadro del MP4 en `at`) reducida a `width`×`height`, como bytes RGB. */
function pixels(file: string, width: number, height: number, at?: number): Buffer {
  return execFileSync(ffmpeg, [
    '-loglevel', 'error', ...(at === undefined ? [] : ['-ss', String(at)]), '-i', file,
    '-frames:v', '1', '-vf', `scale=${width}:${height}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ]);
}

/** La diferencia media por canal (0-255) entre dos imágenes del mismo tamaño. */
function difference(a: Buffer, b: Buffer): number {
  assert.equal(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/** La composición del productor: dos escenas con un corte y una cortinilla en 2 s, música y un golpe en el corte. */
function composition(dir: string, port: number, title: string, remote = false) {
  writeFileSync(join(dir, 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:#101010}
.scene{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;font-family:sans-serif}
#a{background:#101010}#b{background:#10a040;clip-path:inset(0 100% 0 0)}
#titulo{font-weight:bold;${title}}
#listo{font:bold 160px sans-serif}
</style></head><body>
<div id="root" data-composition-id="root" data-start="0" data-duration="4" data-width="1080" data-height="1920">
  <div id="a" class="scene clip" data-start="0" data-duration="2" data-track-index="0"><div id="titulo">Diagnóstico gratuito</div></div>
  <div id="b" class="scene clip" data-start="2" data-duration="2" data-track-index="1"><div id="listo">Listo</div></div>
  ${remote ? `<img src="http://127.0.0.1:${port}/fuera.png" alt="" style="display:none">` : ''}
  <audio src="audio/musica/tema.wav" data-start="0" data-duration="4" data-volume="0.2"></audio>
  <audio src="audio/efectos/golpe.wav" data-start="2" data-duration="0.4" data-volume="1"></audio>
</div>
<script src="gsap.min.js"></script>
<script>
const tl = gsap.timeline({ paused: true });
tl.from('#titulo', { y: 80, opacity: 0, duration: 0.4 }, 0);
tl.to('#b', { clipPath: 'inset(0 0% 0 0)', duration: 0.5, ease: 'none' }, 2);
window.__timelines = window.__timelines || {}; window.__timelines.root = tl;
</script></body></html>`);
}

function folder(port: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'ce-pieza-'));
  mkdirSync(join(dir, 'audio', 'musica'), { recursive: true });
  mkdirSync(join(dir, 'audio', 'efectos'), { recursive: true });
  copyFileSync(gsap, join(dir, 'gsap.min.js'));
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-ar', '48000', '-ac', '2', join(dir, 'audio', 'musica', 'tema.wav')]);
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=0.4:a=0.9', '-ar', '48000', '-ac', '2', join(dir, 'audio', 'efectos', 'golpe.wav')]);
  // El título no cabe: 260 px sin salto de línea en un cuadro de 1080.
  composition(dir, port, 'font-size:260px;white-space:nowrap', true);
  return dir;
}

type Finding = { code: string; selector?: string };
const layoutFindings = (report: unknown): Finding[] => ((report as { layout?: { findings?: Finding[] } }).layout?.findings ?? []);

test('HyperFrames real: el productor ve el texto recortado y la cortinilla, corrige, y sus capturas coinciden con el MP4 en escritorio y en móvil', real, async () => {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(request.url ?? '');
    response.end('x');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as { port: number }).port;
  try {
    const cfg = config();
    const reviewer = folderReviewer(cfg);
    const dir = folder(port);

    // Con un recurso de red en la entrada no corre nada: el productor recibe el motivo y lo quita.
    const refused = await reviewer.check(dir);
    assert.equal(refused.ok, false);
    assert.match(String((refused.report as { error?: string }).error), /no tiene red/);
    composition(dir, port, 'font-size:260px;white-space:nowrap');

    // lint y check devuelven resultados estructurados; check encuentra el título recortado.
    const lint = await reviewer.lint(dir);
    assert.ok(Array.isArray((lint.report as { findings?: unknown[] }).findings), JSON.stringify(lint.report).slice(0, 400));
    const before = await reviewer.check(dir, { transitions: true });
    assert.equal(before.ok, false);
    const cropped = layoutFindings(before.report).filter((finding) => finding.code === 'text_box_overflow');
    assert.ok(cropped.some((finding) => finding.selector?.includes('titulo')), JSON.stringify(layoutFindings(before.report)).slice(0, 800));

    // snapshot en modo revisión: escenas, la tira del corte y el tamaño móvil, en la carpeta de la pieza.
    const review = await reviewer.snapshot(dir);
    const sheets = ((review.report as { contactSheets?: string[] }).contactSheets ?? []).map((sheet) => sheet.replace(/\\/g, '/'));
    for (const name of ['review-beats.jpg', 'review-phone.jpg']) assert.ok(sheets.some((sheet) => sheet.endsWith(name)), sheets.join(','));
    assert.ok(sheets.some((sheet) => /review-seam-\d+\.jpg$/.test(sheet)), `sin tira del corte: ${sheets.join(',')}`);
    for (const sheet of sheets) {
      assert.ok(sheet.startsWith(join(dir, '.capturas').replace(/\\/g, '/')), sheet);
      assert.ok(existsSync(sheet), sheet);
    }

    // El productor corrige el título y vuelve a mirar lo que cambió.
    composition(dir, port, 'font-size:120px;max-width:960px;text-align:center');
    const after = await reviewer.check(dir, { transitions: true });
    assert.deepEqual(layoutFindings(after.report).filter((finding) => finding.code === 'text_box_overflow'), []);
    const moments = [1, 2.25, 3.5];
    const shots = await reviewer.snapshot(dir, { at: moments });
    const frames = (shots.report as { frames: { path: string; time: number }[] }).frames;
    assert.equal(frames.length, moments.length, JSON.stringify(shots.report).slice(0, 400));

    // El render y las capturas son la misma película: escritorio (1080 reducido) y ancho de móvil (360).
    const output = join(mkdtempSync(join(tmpdir(), 'ce-mp4-')), 'v1.mp4');
    await folderRenderer(cfg)({ dir, output });
    for (const { path, time } of frames) {
      const desktop = difference(pixels(path, 108, 192), pixels(output, 108, 192, time));
      const phone = difference(pixels(path, 360, 640), pixels(output, 360, 640, time));
      assert.ok(desktop < 12, `t=${time} escritorio difiere ${desktop}`);
      assert.ok(phone < 14, `t=${time} móvil difiere ${phone}`);
    }
    // La cortinilla está en marcha a 2.25 s: mitad oscura, mitad verde.
    const mid = pixels(output, 2, 1, 2.25);
    assert.ok(mid[1] > 100 && mid[4] < 60, `cortinilla ${[...mid]}`);

    // El audio se verifica sobre un render: hay música y el golpe sobresale en el corte.
    const audio = await reviewer.audio(dir);
    assert.ok(audio.ok, JSON.stringify(audio.report).slice(0, 400));
    const items = (audio.report as { items: { loudness: { lufsIntegrated: number }; onsets: { events: { t: number }[] }; envelope?: unknown }[] }).items;
    assert.ok(items[0].loudness.lufsIntegrated > -40, JSON.stringify(items[0].loudness));
    assert.ok(items[0].onsets.events.some((event) => Math.abs(event.t - 2) < 0.15), JSON.stringify(items[0].onsets.events));
    assert.equal(items[0].envelope, undefined);

    // El navegador de la revisión no salió de la carpeta.
    assert.deepEqual(hits, []);
  } finally {
    server.close();
  }
});

test('HyperFrames real: el servidor MCP de revisión responde lint sobre su carpeta por stdio', real, async () => {
  const dir = folder(9);
  composition(dir, 9, 'font-size:120px');
  const { command, args } = reviewServer(config(), dir);
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines: string[] = [];
  let pending = '';
  const replied = new Promise<void>((done) => {
    child.stdout.on('data', (chunk: Buffer) => {
      pending += chunk.toString();
      const parts = pending.split('\n');
      pending = parts.pop() ?? '';
      lines.push(...parts.filter(Boolean));
      if (lines.length >= 2) done();
    });
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })}\n`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'lint', arguments: {} } })}\n`);
  await replied;
  child.kill();
  const lint = JSON.parse(lines.find((line) => line.includes('"id":2')) as string);
  const report = JSON.parse(lint.result.content[0].text);
  assert.ok(Array.isArray(report.findings));
  // Las rutas del informe son las de la carpeta de la pieza, no las de la copia aislada.
  assert.ok(!lint.result.content[0].text.includes('cache'), lint.result.content[0].text.slice(0, 300));
});
