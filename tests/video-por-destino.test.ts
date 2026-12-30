/**
 * Un video terminado que una red no admite (#231): el hilo dice por qué, la persona elige un tramo o una conversión, y solo
 * ese destino recibe la versión nueva. Con reloj, cola, proveedor, redes y ffmpeg simulados, salvo la última prueba.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { mediaTools } from '../src/server/engines.ts';
import type { Item } from '../src/server/domain.ts';
import { watch } from '../src/server/final-file-look.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { type Args, MP4, scene, sentTo, to, TOMORROW } from './archivo-terminado-escena.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { produceNew, setup } from './support.ts';

const FACTS = { seconds: 150, width: 1080, height: 1920, codec: 'h264', audio: 'aac', fps: 30, bitrate: 8_000_000 };
const story = to('instagram', null, { formato: 'story', copy_estado: 'ninguno', comentario_estado: 'ninguno' });

/** Un hilo con un video de 2 min 30 s. Cortarlo deja escrito qué se pidió, y ese archivo dura lo pedido. */
async function withVideo(facts: Partial<typeof FACTS> = {}, name = 'final.mp4') {
  const env = await scene();
  const { ctx } = env;
  const made: { from: number; seconds: number; maxBytes: number }[] = [];
  ctx.media.adaptVideo = async (_source, target, cut) => {
    made.push(cut);
    writeFileSync(target, JSON.stringify(cut));
  };
  ctx.media.videoFacts = async (path) => {
    const text = readFileSync(path, 'utf8');
    return text.startsWith('{') ? { ...FACTS, seconds: JSON.parse(text).seconds } : { ...FACTS, ...facts };
  };
  const file = await env.attach(name, name.endsWith('.mov') ? Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt   grabado con el teléfono')]) : MP4);
  const adapt = (pieza: string, more: Args) => env.say({ pieza, canales: ['instagram'], version: 'tramo', desde: 0, hasta: 0, ...more }, [], 'proponer_version_de_video');
  /** Confirma la última tarjeta de versión y deja que la cola la prepare. */
  const make = async () => {
    const card = (await env.open()).find(({ kind }) => kind === 'version-de-video');
    assert.ok(card, 'hay una tarjeta para confirmar la versión');
    await env.decide(card.id);
    await ctx.queue.work();
  };
  const publishing = async () => (await env.open()).find(({ kind }) => kind === 'publicar');
  return { ...env, file, made, adapt, make, publishing };
}

test('un video largo dice red, límite y duración; nada se corta hasta confirmar, y solo esa red recibe el tramo', async () => {
  const { say, file, made, adapt, make, publishing, decide, tick, stored, ctx, instagram, linkedin } = await withVideo();
  const { pieza, falta, propuesta } = await say({ adjunto: file, cuando: TOMORROW, destinos: [story, to('linkedin', 'LI')] }, [file]);
  assert.deepEqual([falta, propuesta], [['Squai en Instagram: Instagram recibe stories de 3 s a 1 min y este video dura 2 min 30 s. Se puede cortar: falta elegir qué tramo sale.'], null]);

  await adapt(pieza, { desde: 10, hasta: 70 });
  assert.deepEqual(made, [], 'proponer no corta');
  await make();
  // El tramo pedido llega justo al límite: se deja un margen para que el archivo no lo pase.
  assert.deepEqual(made.map(({ from, seconds }) => [from, seconds]), [[10, 59.9]]);

  const card = await publishing();
  const [ig, li] = card?.summary.output?.destinations ?? [];
  assert.deepEqual([ig.video?.from, ig.video?.to, li.video], [10, 69.9, undefined]);
  assert.match(stored(ig.video?.asset ?? '').toString(), /"from":10/);
  assert.deepEqual(card?.summary.output?.assets, ctx.store.getItem(pieza)?.assets, 'arriba va el original, que recibe LinkedIn');

  await decide(card!.id);
  await tick('2027-03-30', '16:00');
  assert.deepEqual([instagram.published.length, linkedin.published.length], [1, 1]);
  assert.deepEqual([sentTo(ctx, pieza, 'instagram'), stored(sentTo(ctx, pieza, 'linkedin'))], [ig.video?.asset, MP4]);
});

test('un video terminado no enseña una tarjeta de guion ni de propuesta', async () => {
  const { say, file, call, ctx } = await withVideo();
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('linkedin', 'LI')] }, [file]);
  const { body } = await call('GET', `profiles/squai/conversations/${ctx.store.getItem(pieza)?.conversation_id}`);
  assert.deepEqual(body.messages.flatMap(({ cards }: { cards: { type: string }[] }) => cards.map(({ type }) => type)), ['propuesta']);
});

test('un tramo que no cabe, imposible o de un destino ajeno se rechaza con el límite', async () => {
  const { say, file, adapt } = await withVideo();
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [story] }, [file]);
  assert.match((await adapt(pieza, { desde: 0, hasta: 90 })).error ?? '', /de 3 s a 1 min.*1 min 30 s/);
  assert.match((await adapt(pieza, { desde: 60, hasta: 20 })).error ?? '', /dura 2 min 30 s/);
  assert.match((await adapt(pieza, { desde: 100, hasta: 200 })).error ?? '', /dura 2 min 30 s/);
  assert.match((await adapt(pieza, { canales: ['linkedin'], hasta: 30 })).error ?? '', /no sale en/);
  assert.match((await adapt(pieza, { version: 'completo' })).error ?? '', /no cambia su duración/);
});

test('formato, códec o tamaño se convierten solo si la persona lo elige; lo demás sigue con el original', async () => {
  const { say, file, made, adapt, make, publishing, stored, ctx } = await withVideo({ seconds: 20, codec: 'prores', width: 3840, height: 2160 }, 'final.mov');
  const { pieza, falta } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'IG'), to('linkedin', 'LI')] }, [file]);
  assert.match(falta[0], /códec H\.264 o HEVC y este usa PRORES.*1920.*3840.*Se puede convertir/);
  assert.match(falta[1], /LinkedIn no recibe MOV: hace falta el video en MP4.*Se puede convertir/);
  await adapt(pieza, { canales: ['instagram', 'linkedin'], version: 'completo' });
  await make();
  assert.deepEqual(made.map(({ from, seconds }) => [from, seconds]), [[0, 20]]);
  const card = await publishing();
  // Los dos reciben la misma: la tarjeta la enseña una vez.
  const asset = card?.summary.output?.destinations[0].video?.asset ?? '';
  assert.deepEqual([card?.summary.output?.assets, card?.summary.output?.destinations.map(({ video }) => video?.from)], [[asset], [null, null]]);
  assert.match(stored(ctx.store.getItem(pieza)?.assets[0] ?? '').toString(), /ftypqt/);
});

test('un video demasiado corto no se arregla: se dice el motivo sin ofrecer un corte', async () => {
  const { say, file } = await withVideo({ seconds: 2 });
  const { falta } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'IG')] }, [file]);
  assert.match(falta[0], /recibe videos de 3 s a 15 min y este video dura 2 s\.$/);
});

test('elegir otro tramo de un destino confirmado retira solo su aprobación, y se puede volver al original', async () => {
  const { say, file, adapt, make, publishing, decide, ctx } = await withVideo();
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'IG'), to('linkedin', 'LI')] }, [file]);
  await decide((await publishing())!.id);
  await adapt(pieza, { hasta: 30 });
  const card = (await publishing());
  assert.equal(card, undefined);
  await make();
  const withdrawn = () => ctx.store.listPublications(pieza).map(({ network, withdrawn }) => [network, withdrawn]);
  assert.deepEqual([withdrawn(), ctx.store.getItem(pieza)?.status], [[['instagram', true], ['linkedin', false]], 'aprobada']);
  await decide((await publishing())!.id);
  assert.match(sentTo(ctx, pieza, 'instagram'), /-/);
  await adapt(pieza, { version: 'original' });
  await make();
  await decide((await publishing())!.id);
  assert.equal(sentTo(ctx, pieza, 'instagram'), sentTo(ctx, pieza, 'linkedin'));
});

test('mientras se prepara no se confirma; si falla o se cancela, se avisa y todo queda como estaba', async () => {
  const { say, file, adapt, open, proposals, decide, publishing, call, ctx } = await withVideo();
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [story] }, [file]);
  const start = async (hasta: number) => {
    await adapt(pieza, { hasta });
    await decide((await open()).find(({ kind }) => kind === 'version-de-video')!.id);
  };
  await start(30);
  assert.match((await say({ pieza })).falta.join(), /Se está preparando su video/);
  assert.match((await adapt(pieza, { hasta: 40 })).error ?? '', /Ya se está preparando/);
  assert.equal((await proposals()).find(({ kind }) => kind === 'version-de-video')?.work?.busy, true);
  ctx.media.adaptVideo = async () => { throw new Error('disco lleno'); };
  await ctx.queue.work();
  const [failed] = ctx.store.listJobs().filter(({ action }) => action === 'video');
  assert.deepEqual([failed.status, ctx.store.getItem(pieza)?.status, await publishing()], ['failed', 'revision', undefined], 'no se reintenta solo ni deja la pieza en error');
  assert.match((await proposals()).find(({ kind }) => kind === 'version-de-video')?.work?.notices.join() ?? '', /No se pudo preparar el video/);
  assert.match((await say({ pieza })).falta.join(), /Se puede cortar/);

  await start(20);
  const running = ctx.store.listJobs().find(({ status }) => status === 'queued');
  await call('POST', `jobs/${running?.id}/cancel`);
  assert.equal(ctx.store.getItem(pieza)?.final_file?.making, undefined);
});

test('reintentar un destino que falló no saca el video anterior al que se eligió', async () => {
  const { say, file, adapt, make, publishing, proposals, decide, call, tick, instagram, ctx } = await withVideo({ seconds: 80 });
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'IG')] }, [file]);
  await decide((await publishing())!.id);
  instagram.failure = 'Instagram no respondió.';
  await tick('2027-03-30', '16:00');
  assert.equal(ctx.store.getItem(pieza)?.status, 'error');
  await adapt(pieza, { hasta: 30 });
  await make();
  const refused = await call('POST', `items/${pieza}/publications/squai/instagram/retry`);
  assert.deepEqual([refused.status, /Confírmalo en su tarjeta/.test(refused.body.error)], [409, true]);
  // La hora ya pasó: el hilo lo dice y, con otra, sale el tramo elegido.
  assert.match((await proposals()).find(({ kind }) => kind === 'version-de-video')?.work?.notices.join() ?? '', /todavía falta algo/);
  instagram.failure = null;
  await say({ pieza, cuando: '2027-03-30 18:00' });
  const card = await publishing();
  await decide(card!.id);
  await tick('2027-03-30', '18:00');
  assert.deepEqual([instagram.published.length, sentTo(ctx, pieza, 'instagram')], [1, card?.summary.output?.destinations[0].video?.asset]);
});

test('confirmar un corte mientras la pieza se publica no lo prepara', async () => {
  const { say, file, adapt, open, decide, publishing, ctx } = await withVideo();
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'IG'), to('linkedin', 'LI')] }, [file]);
  await decide((await publishing())!.id);
  await adapt(pieza, { canales: ['linkedin'], hasta: 30 });
  const card = (await open()).find(({ kind }) => kind === 'version-de-video')!;
  ctx.store.setStatus(pieza, 'publicando', null);
  await decide(card.id).catch(() => null);
  assert.deepEqual([ctx.store.listJobs().filter(({ action }) => action === 'video').length, ctx.store.getItem(pieza)?.final_file?.making], [0, undefined]);
});

test('si el corte de un destino confirmado falla, se ofrece confirmar otra vez lo que había', async () => {
  const { say, file, adapt, make, publishing, decide, ctx } = await withVideo();
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'IG'), to('linkedin', 'LI')] }, [file]);
  await decide((await publishing())!.id);
  ctx.media.adaptVideo = async () => { throw new Error('disco lleno'); };
  await adapt(pieza, { hasta: 30 });
  await make();
  const card = await publishing();
  assert.ok(card, 'Instagram vuelve a tener su tarjeta');
  await decide(card.id);
  assert.deepEqual(ctx.store.listPublications(pieza).map(({ withdrawn }) => withdrawn), [false, false]);
});

test('cambiar el archivo o quitar el destino detiene el corte en marcha y deja pedir otro', async () => {
  const { say, attach, file, adapt, make, open, decide, ctx } = await withVideo();
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [story, to('linkedin', 'LI')] }, [file]);
  const start = async () => {
    await adapt(pieza, { hasta: 30 });
    await decide((await open()).find(({ kind }) => kind === 'version-de-video')!.id);
  };
  const jobs = () => ctx.store.listJobs().filter(({ action }) => action === 'video').map(({ status }) => status).sort();
  await start();
  await say({ pieza, quitar: ['instagram'] });
  await say({ pieza, destinos: [story] });
  assert.deepEqual([jobs(), ctx.store.getItem(pieza)?.final_file?.making], [['cancelled'], undefined]);
  await start();
  const other = await attach('otro.mp4', Buffer.concat([MP4, MP4]));
  await say({ pieza, adjunto: other }, [other]);
  assert.deepEqual(jobs(), ['cancelled', 'cancelled']);
  await adapt(pieza, { hasta: 20 });
  await make();
  const first = ctx.store.getItem(pieza)?.final_file?.versions?.['squai/instagram'].asset ?? '';
  await adapt(pieza, { hasta: 25 });
  await make();
  assert.equal(existsSync(join(ctx.config.dataDir, 'media', first)), false, 'el tramo que se cambió no se acumula');
});

test('un límite que se pasa por centésimas, o la tasa de datos, se explica sin contradecirse', async () => {
  const over = await withVideo({ seconds: 60.02 });
  assert.match((await over.say({ adjunto: over.file, cuando: TOMORROW, destinos: [story] }, [over.file])).falta[0], /dura un poco más de 1 min. Se puede cortar/);
  const heavy = await withVideo({ seconds: 15, bitrate: 50_000_000 });
  assert.match((await heavy.say({ adjunto: heavy.file, cuando: TOMORROW, destinos: [to('instagram', 'IG')] }, [heavy.file])).falta[0], /hasta 25 Mbps y este video tiene 50 Mbps. Se puede convertir/);
});

test('otro archivo, o quitar el destino, descarta la versión que tenía', async () => {
  const { say, attach, file, adapt, make, ctx } = await withVideo();
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [story, to('linkedin', 'LI')] }, [file]);
  const versions = () => Object.keys(ctx.store.getItem(pieza)?.final_file?.versions ?? {});
  await adapt(pieza, { hasta: 30 });
  await make();
  assert.deepEqual(versions(), ['squai/instagram']);
  await say({ pieza, quitar: ['instagram'] });
  assert.deepEqual(versions(), []);
  await say({ pieza, destinos: [story] });
  await adapt(pieza, { hasta: 30 });
  await make();
  const other = await attach('otro.mp4', Buffer.concat([MP4, MP4]));
  assert.match((await say({ pieza, adjunto: other }, [other])).falta.join(), /Se puede cortar/);
  assert.deepEqual(versions(), []);
});

test('el agente mira el video en los segundos que elige y lee lo que se dice con su minuto', async () => {
  const { say, file, ctx } = await withVideo();
  const seen: number[] = [];
  ctx.media.still = async (_video, at, target) => { seen.push(at); writeFileSync(target, 'jpg'); };
  ctx.media.transcribe = async () => [{ text: 'Hola', start: 1, end: 2 }, { text: 'equipo', start: 2, end: 3 }, { text: 'Precio', start: 65, end: 66 }];
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [story] }, [file]);
  const look = (args: Args) => say({ pieza, ...args }, [], 'mirar_video') as unknown as Promise<{ duracion?: number; voz?: string; error?: string }>;
  const heard = await look({ segundos: [], voz: true });
  assert.deepEqual([heard.duracion, heard.voz], [150, '0:01 Hola equipo\n1:05 Precio']);
  assert.match((await look({ segundos: [500], voz: false })).error ?? '', /no tiene 500/);
  const shown = await watch(ctx, ctx.store.getItem(pieza) as Item, [5, 60], false);
  assert.deepEqual([seen, 'content' in shown && shown.content.map(({ type }) => type)], [[5, 60], ['text', 'image', 'text', 'image']]);
});

test('el agente mira también el video que compuso la app, que no guarda su duración', async () => {
  const { ctx } = setup(async () => ({}), {}, { composes: true });
  const item = await produceNew(ctx, lifecycle.create(ctx, { title: 'Un motion', format: 'motion' }).id);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(item.final_file, null);
  const seen: number[] = [];
  ctx.media.still = async (_video, at, target) => { seen.push(at); writeFileSync(target, 'jpg'); };
  const shown = await watch(ctx, item, [3, 14], false);
  assert.deepEqual([seen, 'content' in shown && shown.content.map(({ type }) => type)], [[3, 14], ['text', 'image', 'text', 'image']]);
});

test('la actualización 272 enseña al coordinador a ofrecer cortes, una vez y sin tocar lo demás', () => {
  const { ctx } = setup(async () => null, {}, { updates: [201, 231] });
  const path = join(ctx.workspace.root, '.claude/agents/coordinador.md');
  const before = readFileSync(path, 'utf8');
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 272);
  applyWorkspaceUpdates(ctx, update);
  applyWorkspaceUpdates(ctx, update);
  const after = readFileSync(path, 'utf8');
  assert.ok(after.startsWith(before.trimEnd()));
  assert.equal(after.split('proponer_version_de_video').length > 1 && after.split('## Un video que una red no recibe').length, 2);
});

test('el corte real sale en H.264 y AAC, sin pasar de 1920 de ancho, con la proporción y el tramo pedidos', { timeout: 120_000 }, async (t) => {
  const { ctx } = setup(async () => null);
  const folder = mkdtempSync(join(tmpdir(), 'corte-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = join(folder, 'original.mov');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=2560x1440:rate=25:duration=6', '-f', 'lavfi', '-i', 'sine=duration=6', '-c:v', 'mpeg4', '-c:a', 'pcm_s16le', '-shortest', source]);
  const media = mediaTools(ctx.config);
  const { seconds, bitrate, ...facts } = await media.videoFacts(source);
  assert.ok(bitrate > 0);
  assert.deepEqual([Math.round(seconds), facts], [6, { width: 2560, height: 1440, codec: 'mpeg4', audio: 'pcm_s16le', fps: 25 }]);
  const target = join(folder, 'corte.mp4');
  await media.adaptVideo(source, target, { from: 1, seconds: 3, maxBytes: 1024 * 1024 });
  const { seconds: cut, bitrate: rate, ...made } = await media.videoFacts(target);
  assert.deepEqual(made, { width: 1920, height: 1080, codec: 'h264', audio: 'aac', fps: 25 });
  assert.ok(Math.abs(cut - 3) < 0.1, `dura ${cut} s`);
  assert.ok(readFileSync(target).length < 1024 * 1024);
  assert.ok(rate < 25_000_000);
  await assert.rejects(media.videoFacts(join(folder, 'no-existe.mp4')));

  // HDR de teléfono: sale en 8 bits con los colores convertidos, no solo reetiquetados.
  const hdr = join(folder, 'hdr.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=120:duration=4', '-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv', '-c:v', 'libx265', '-x265-params', 'log-level=error', hdr]);
  await media.adaptVideo(hdr, target, { from: 0, seconds: 3, maxBytes: 1024 * 1024 });
  const shown = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt,color_transfer,avg_frame_rate', '-of', 'json', target], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(shown).streams, [{ pix_fmt: 'yuv420p', color_transfer: 'bt709', avg_frame_rate: '60/1' }]);
});
