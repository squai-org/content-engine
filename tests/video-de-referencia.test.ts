/**
 * Resumir un video adjunto y analizar su producción. Con cola, proveedor y ffmpeg simulados, salvo las pruebas de las
 * medidas, que usan videos controlados.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { mediaTools } from '../src/server/engines.ts';
import { threadVideo } from '../src/server/video-analysis.ts';
import { videosDeReferencia } from '../src/server/workspace-updates/277-videos-de-referencia.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { parseManifest } from '../src/server/workspace.ts';
import { type Card, MP4, PNG, scene } from './archivo-terminado-escena.ts';
import { setup } from './support.ts';

const MOV = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt   grabado con el teléfono')]);
const RESUMEN = 'encargar_resumen_de_video';
const FICHA = 'encargar_ficha_de_produccion';
type Assignment = Extract<Card, { type: 'encargo' }>;

async function analysis() {
  const env = await scene();
  const { ctx, say, cards, writes } = env;
  applyWorkspaceUpdates(ctx, [videosDeReferencia]);
  writes.answer = () => ({ aclaracion: '', informe: '## Tema\n\nUn saludo al equipo.' });
  const heard: string[] = [];
  ctx.media.transcribe = async (path) => {
    heard.push(path);
    return [{ text: 'Hola', start: 1, end: 2 }, { text: 'equipo', start: 12, end: 13 }];
  };
  ctx.media.cuts = async () => [2, 4.5];
  const ask = (name: string, adjunto: string, sent: string[] = [adjunto]) =>
    say({ adjunto, encargo: 'Quiero saber qué trae' }, sent, name) as unknown as Promise<{ encargo?: string; error?: string }>;
  const assignments = async () => (await cards()).filter((card): card is Assignment => card.type === 'encargo');
  return { ...env, ask, assignments, heard };
}

test('el explorador resume un MOV con lo que mide y transcribe el servidor, en la cola y sin web', async () => {
  const { ask, assignments, attach, work, drafts, say, heard } = await analysis();
  const clip = await attach('IMG_0001.MOV', MOV);
  await ask(RESUMEN, clip);
  assert.deepEqual((await assignments()).map(({ kind, status }) => [kind, status]), [['resumen-de-video', 'pendiente']]);
  assert.equal(heard.length, 0, 'el turno del chat no espera la transcripción');
  // El chat sigue respondiendo con el análisis todavía en cola.
  await say(null);

  await work();
  const [done] = await assignments();
  assert.deepEqual([done.status, done.note, done.piece], ['hecho', '## Tema\n\nUn saludo al equipo.', null]);
  const [{ agent, prompt, noTools, web, servers }] = drafts;
  assert.match(prompt, /idioma «es»/);
  assert.deepEqual([agent, noTools, web ?? false, servers?.map(({ name }) => name).sort()], ['explorador', true, false, ['contenido', 'referencias']]);
  assert.match(prompt, /<skill nombre="resumen-de-video">/);
  assert.match(prompt, /0:01 Hola\n0:12 equipo/);
  assert.match(prompt, /En segundos: 2, 4\.5\./);
  assert.match(prompt, /Duración: 20 s \(0:20\)\. Imagen: 1080×1920, 30 cuadros por segundo/);
});

test('el productor hace la ficha de producción con la marca del perfil, sin volver a transcribir', async () => {
  const { ask, assignments, attach, work, drafts, heard, ctx } = await analysis();
  const clip = await attach('spot.mp4', MP4);
  await ask(RESUMEN, clip);
  await work();
  await ask(FICHA, clip, []);
  await work();
  assert.deepEqual((await assignments()).map(({ kind, status }) => [kind, status]), [['resumen-de-video', 'hecho'], ['ficha-de-produccion', 'hecho']]);
  assert.equal(drafts[1].agent, 'productor');
  assert.match(drafts[1].prompt, /<skill nombre="referencia-de-produccion">/);
  assert.equal(heard.length, 1);
  const manifest = parseManifest(ctx.workspace.files(null).read('manifiesto', 'manifiesto.md')!);
  assert.deepEqual(manifest.productor['ficha-de-produccion'], ['referencia-de-produccion', 'DESIGN.md']);
});

test('solo analiza videos enviados en ese hilo y de ese perfil', async () => {
  const { ask, assignments, attach, ctx, thread } = await analysis();
  const unsent = await attach('otro.mov', MOV);
  assert.match((await ask(RESUMEN, unsent, [])).error ?? '', /no se envió en este hilo/);
  const photo = await attach('foto.png', PNG);
  assert.match((await ask(FICHA, photo)).error ?? '', /no es un video/);
  const clip = await attach('clip.mov', MOV);
  await ask(RESUMEN, clip);
  assert.throws(() => threadVideo(ctx, 'ana', thread(), clip), /No existe ese adjunto/);
  assert.equal((await assignments()).length, 1);
});

test('un video sin sonido no se transcribe, para no inventar voz', async () => {
  const { ask, attach, work, drafts, heard, ctx } = await analysis();
  ctx.media.listen = async () => 'Nivel RMS del audio del MP4 por tramos de 0.5 s:\n0.0 s: silencio\n0.5 s: -71 dB';
  await ask(RESUMEN, await attach('mudo.mp4', MP4));
  await work();
  assert.equal(heard.length, 0);
  assert.match(drafts[0].prompt, /no tiene sonido que transcribir/);
});

test('un archivo dañado, o sin la skill, deja el encargo fallido con el motivo', async () => {
  const { ask, assignments, attach, work, drafts, ctx } = await analysis();
  const facts = ctx.media.videoFacts;
  ctx.media.videoFacts = async () => { throw new Error('moov atom not found'); };
  await ask(RESUMEN, await attach('roto.mp4', MP4));
  await work();
  ctx.media.videoFacts = facts;
  revertWorkspaceUpdate(ctx, 277);
  await ask(FICHA, await attach('bien.mp4', MP4));
  await work();
  const [broken, missing] = await assignments();
  assert.deepEqual([broken.status, missing.status, drafts.length], ['fallido', 'fallido', 0]);
  assert.match(broken.error ?? '', /puede estar dañado/);
  assert.match(missing.error ?? '', /Falta la skill «referencia-de-produccion»/);
});

test('la actualización 277 instala las dos skills una vez, conserva lo propio y se puede revertir', () => {
  const { ctx } = setup(async () => null);
  const general = ctx.workspace.files(null);
  const skill = (name: string) => general.read('skills', name);
  general.write('skills', 'resumen-de-video', '---\nname: resumen-de-video\ndescription: La mía.\n---\n\nA mi manera.\n', 'archivos');
  const coordinator = general.read('agents', 'coordinador.md');
  const manifest = general.read('manifiesto', 'manifiesto.md')!;

  applyWorkspaceUpdates(ctx, [videosDeReferencia]);
  applyWorkspaceUpdates(ctx, [videosDeReferencia]);
  assert.match(skill('resumen-de-video')!, /A mi manera/);
  assert.match(skill('referencia-de-produccion')!, /Adaptado del método de/);
  assert.equal(general.read('agents', 'coordinador.md')!.split('## Videos de referencia').length, 2);
  const installed = parseManifest(general.read('manifiesto', 'manifiesto.md')!);
  assert.deepEqual(installed.explorador['resumen-de-video'], ['resumen-de-video']);
  // Lo que el productor ya recibía sigue ahí.
  assert.deepEqual(installed.productor.todos, parseManifest(manifest).productor.todos);

  revertWorkspaceUpdate(ctx, 277);
  assert.deepEqual([skill('referencia-de-produccion'), general.read('agents', 'coordinador.md'), general.read('manifiesto', 'manifiesto.md')], [null, coordinator, manifest]);
  assert.match(skill('resumen-de-video')!, /A mi manera/);
  // Al reiniciar, lo revertido no se vuelve a instalar.
  applyWorkspaceUpdates(ctx, [videosDeReferencia]);
  assert.equal(skill('referencia-de-produccion'), null);
});

test('las medidas de videos controlados: cortes conocidos, sin voz, largo y dañado', { timeout: 120_000 }, async (t) => {
  const { ctx } = setup(async () => null);
  const folder = mkdtempSync(join(tmpdir(), 'medidas-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  const [cut, mute, long, broken] = ['cortes.mp4', 'mudo.mp4', 'largo.mp4', 'roto.mp4'].map((name) => join(folder, name));
  const color = (name: string, seconds: number) => ['-f', 'lavfi', '-i', `color=c=${name}:s=320x180:r=25:d=${seconds}`];
  // Tres planos con cortes en 2 s y 4 s, con tono solo en los primeros 3 s.
  ffmpeg(...color('red', 2), ...color('blue', 2), ...color('white', 2), '-f', 'lavfi', '-i', 'sine=duration=3', '-filter_complex', '[0][1][2]concat=n=3:v=1[v];[3]apad=whole_dur=6[a]',
    '-map', '[v]', '-map', '[a]', '-pix_fmt', 'yuv420p', '-c:a', 'aac', cut);
  ffmpeg(...color('red', 3), '-pix_fmt', 'yuv420p', mute);
  // Diez minutos con un solo corte en la mitad.
  ffmpeg('-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=2:d=300', '-f', 'lavfi', '-i', 'color=c=white:s=160x90:r=2:d=300', '-f', 'lavfi', '-i', 'sine=duration=600',
    '-filter_complex', '[0][1]concat=n=2:v=1[v]', '-map', '[v]', '-map', '2:a', '-pix_fmt', 'yuv420p', '-c:a', 'aac', long);
  writeFileSync(broken, MP4);
  const media = mediaTools(ctx.config);

  assert.deepEqual(await media.cuts(cut), [2, 4]);
  const levels = await media.listen(cut);
  assert.match(levels, /\n1\.0 s: -\d+ dB/);
  assert.match(levels, /\n5\.0 s: (silencio|-([5-9]\d|\d{3}) dB)/);
  assert.deepEqual([await media.cuts(mute), await media.listen(mute), (await media.videoFacts(mute)).audio], [[], 'El MP4 no tiene pista de audio: está en silencio.', null]);
  assert.deepEqual(await media.cuts(long), [300]);
  // Por tramos de 3 s, diez minutos caben en unas 200 líneas en lugar de 1200.
  const windows = (await media.listen(long, undefined, 3)).split('\n').length - 1;
  assert.ok(windows >= 200 && windows <= 202, `${windows} tramos`);
  await assert.rejects(media.videoFacts(broken));
  await assert.rejects(media.cuts(broken));
});
