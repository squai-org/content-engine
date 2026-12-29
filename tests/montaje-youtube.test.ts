import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { folderRenderer } from '../src/server/engines.ts';
import { sweepCache } from '../src/server/pipeline.ts';
import { createContext } from '../src/server/wiring.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { edit } from '../src/server/automations.ts';
import { DAY_MS } from '../src/server/domain.ts';
import { purgeYoutube, workOf, outputOf, withStorage } from '../src/server/youtube-storage.ts';
import { renderRate } from '../src/server/video-output.ts';
import { batches, validateMix } from '../src/server/youtube-render.ts';
import { headlessShell, login, proposal, setup, useTool, VIDEO_UPDATES } from './support.ts';

async function scene(t: TestContext, long = false) {
  let answer: unknown;
  let ids: string[] = [];
  let guionArchivo: string | undefined;
  const producer: string[] = [];
  const made = setup(async (input) => {
    if (input.agent === 'productor') {
      producer.push(input.prompt);
      if (long) {
        if (input.writable) {
          writeFileSync(join(input.writable, 'index.html'), '<video muted src="grabacion/video.mp4"></video>');
          return { revision: 'Revisado', audio: null };
        }
        return { recursos: [], fondo: '#030405', pregunta: '', guion: 'Curso', decisiones: 'Diez tomas',
          ancho: 128, alto: 72, anchoPrevia: 64, altoPrevia: 36, fps: 25,
          cortes: Array.from({ length: 10 }, (_, i) => ({ video: i + 1, inicio: 0, duracion: 6.2, apoyo: null,
            audios: [{ archivo: i + 1, inicio: 0, ganancia: 1 }] })),
        };
      }
      if (input.writable) {
        assert.ok(readFileSync(join(input.writable, 'apoyos', '2.mp4')).length > 0);
        writeFileSync(join(input.writable, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"></head>
          <body style="margin:0"><div data-composition-id="root" data-start="0" data-width="320" data-height="180" data-duration="2">
          <video id="video" class="clip" src="grabacion/video.mp4" data-start="0" data-duration="2" data-track-index="0" muted playsinline></video>
          <b id="marca" style="position:absolute;top:0">Prueba</b></div>
          <script src="gsap.min.js"></script><script>window.__timelines={root:gsap.timeline({paused:true}).to('#marca',{x:25,duration:2})}</script></body></html>`);
        return { revision: 'Capítulo de prueba', audio: { lufs: -16, pico: -2 } };
      }
      return {
        recursos: [], fondo: '#030405', pregunta: '', guion: 'Demostración completa', decisiones: 'Se conserva la frase completa de cámara.',
        ancho: 320, alto: 180, anchoPrevia: 160, altoPrevia: 90, fps: 25,
        cortes: [
          { video: 1, inicio: 0, duracion: 1, apoyo: null, audios: [{ archivo: 1, inicio: 0, ganancia: 1 }] },
          { video: 2, inicio: 0.5, duracion: 1, apoyo: { video: 1, inicio: 1 }, audios: [{ archivo: 1, inicio: 1, ganancia: 1 }] },
        ],
      };
    }
    answer = await useTool(input, 'editar_youtube', { archivos: ids, guionArchivo, encargo: 'Editar este tutorial' });
    return { respuesta: 'Recibido', piezas: [] };
  }, {}, { updates: [...VIDEO_UPDATES, 268] });
  const { ctx } = made;
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  const app = createApp(ctx);
  const cookie = await login(app);
  const request = (path: string, method = 'GET', body?: BodyInit, range?: string) =>
    app.request('/api/profiles/' + path, { method, headers: { cookie, ...(range && { range }) }, body });
  const upload = async (data: Buffer, name = 'toma.mp4') => {
    const id = randomUUID();
    const response = await request('squai/attachments/' + id + '?name=' + encodeURIComponent(name), 'PUT', new Uint8Array(data));
    assert.equal(response.status, 201);
    return id;
  };
  const start = async (files: string[], use = 'publicar', selected = files, script?: string, refs: object[] = []) => {
    ids = selected;
    guionArchivo = script;
    const attachments = files.map(id => ({ id, use }));
    if (script) attachments.push({ id: script, use: 'referencia' });
    const res = await request('squai/conversations', 'POST', JSON.stringify({
      key: randomUUID(), text: 'Editar para YouTube', attachments, refs,
    }));
    assert.equal(res.status, 201);
    const { id } = await res.json();
    await ctx.queue.work('chat');
    return { id, answer };
  };
  return { ...made, request, upload, start, producer };
}

test('solo admite material para publicar del hilo, nunca una referencia ni un adjunto de otro hilo', async t => {
  const { ctx, start, upload } = await scene(t);
  const clip = Buffer.from('0000ftypisom0000');
  const ref = await upload(clip);
  assert.match(JSON.stringify((await start([ref], 'referencia')).answer), /publicar/);
  const other = await upload(clip);
  assert.match(JSON.stringify((await start([other], 'publicar', [ref])).answer), /hilo/);
  assert.equal(await ctx.queue.work(), false);
});

test('un adjunto habitual, un reel y una referencia a YouTube no activan el editor ni sus instrucciones', async t => {
  const { ctx, request } = await scene(t);
  const result = await request('squai/attachments/' + randomUUID() + '?name=reel.mp4', 'PUT', new Uint8Array(Buffer.from('0000ftypisom0000')));
  const file = await result.json();
  assert.doesNotMatch(file.notice, /YouTube/i);
  assert.doesNotMatch(ctx.workspace.files(null).read('agents', 'coordinador.md') ?? '', /editar_youtube/);
  const observed: string[] = [];
  ctx.executor = async input => {
    const tool = await useTool(input, 'editar_youtube', {});
    observed.push([input.prompt.includes('editar_youtube'), !tool.error.includes('No existe la herramienta')].join('/'));
    return { respuesta: 'Listo', piezas: [] };
  };
  let conversation = '';
  for (const text of ['Haz un reel con esta grabación', 'Un carrusel inspirado en YouTube', 'Calendario editorial para YouTube', 'Editar para YouTube']) {
    const res = await request('squai/conversations', 'POST', JSON.stringify({
      key: randomUUID(), text, attachments: observed.length ? [] : [{ id: file.id, use: 'publicar' }],
    }));
    assert.equal(res.status, 201);
    conversation = (await res.json()).id;
    await ctx.queue.work('chat');
  }
  for (const text of ['Une las tomas', 'Ahora haz un reel', 'Ajusta el corte', 'Edita mi tutorial de programación para YouTube', 'Haz una historia', 'Ajusta el corte']) {
    await request('squai/conversations/' + conversation + '/messages', 'POST', JSON.stringify({ key: randomUUID(), text, attachments: [] }));
    await ctx.queue.work('chat');
  }
  const off = 'false/false', on = 'true/true';
  assert.deepEqual(observed, [off, off, off, on, on, off, off, on, off, off]);
});

const media = ['ffmpeg', 'ffprobe'].every(cmd => spawnSync(cmd, ['-version']).status === 0);
function recorded(path: string, color: string, seconds = 3, audio = seconds) {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':size=320x180:rate=25',
    '-f', 'lavfi', '-t', String(audio), '-i', 'sine=440', '-t', String(seconds), '-c:v', 'libx264', '-c:a', 'aac', path]);
  return readFileSync(path);
}

test('el motor recibe tasas exactas y rechaza un pico inválido antes de guardar la mezcla', () => {
  assert.equal(renderRate(29.97), '30000/1001');
  assert.equal(renderRate(23.976), '24000/1001');
  assert.equal(renderRate(25), '25');
  assert.throws(() => validateMix({ lufs: -16, pico: 1 }), /niveles/);
});

test('dividir un plano largo conserva la duración y los tiempos relativos de los micrófonos', () => {
  const cuts = batches({
    ancho: 320, alto: 180, anchoPrevia: 160, altoPrevia: 90, fps: 25,
    fondo: '#030405', recursos: [], guion: 'Uno', decisiones: '',
    cortes: [{ video: 1, inicio: 12, duracion: 121, apoyo: null, audios: [{ archivo: 2, inicio: 14, ganancia: 1 }] }],
  });
  assert.equal(cuts.length, 3);
  assert.equal(cuts.reduce((total, c) => total + c.duracion, 0), 121);
  assert.ok(cuts.every(c => c.duracion <= 60 && c.audios[0].inicio - c.inicio === 2));
});

test('un carrusel que llega durante una transcripción pasa primero y el montaje conserva lo hecho', { skip: !media }, async t => {
  const { ctx, start, upload, producer } = await scene(t);
  edit(ctx, 'aprobar-preproduccion', { enabled: false });
  const clip = recorded(join(ctx.config.dataDir, 'compartido.mp4'), 'blue');
  const { id } = await start([await upload(clip), await upload(clip)]);
  let notify!: () => void;
  let release!: () => void;
  const started = new Promise<void>(resolve => { notify = resolve; });
  const resume = new Promise<void>(resolve => { release = resolve; });
  const transcribe = ctx.media.transcribe;
  let calls = 0;
  ctx.media.transcribe = async (...args) => {
    calls++;
    notify();
    await resume;
    return transcribe(...args);
  };
  const first = ctx.queue.work();
  await Promise.race([started, first.then(() => assert.fail('El montaje no empezó a transcribir.'))]);
  const piece = lifecycle.create(ctx, { title: 'Otro encargo', format: 'carrusel' });
  assert.equal(await ctx.queue.work(), false);
  release();
  await first;
  assert.equal(calls, 1);
  assert.equal(producer.length, 0);
  const initial = ctx.executor;
  ctx.executor = async () => structuredClone(proposal);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(piece.id)?.spec?.slides[0].title, proposal.slides[0].title);
  assert.equal(ctx.store.coordination.assignments(id)[0].status, 'pendiente');
  ctx.executor = initial;
  await ctx.queue.work();
  assert.equal(calls, 2);
  assert.equal(producer.length, 1);
  assert.equal(ctx.store.coordination.assignments(id)[0].status, 'hecho');
});

test('la cuota detiene solo el montaje y la limpieza respeta trabajos pendientes, entregas y otras piezas', async t => {
  const { ctx, start, upload, producer } = await scene(t);
  const { id } = await start([await upload(Buffer.from('0000ftypisom0000'))]);
  const [task] = ctx.store.coordination.assignments(id);
  const old = new Date(ctx.now().getTime() - 4 * DAY_MS);
  const abandoned = randomUUID();
  const other = join(ctx.config.dataDir, 'composiciones', randomUUID());
  for (const dir of [workOf(ctx, task.id), workOf(ctx, abandoned), other]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'parte'), 'pendiente');
    utimesSync(dir, old, old);
  }
  writeFileSync(outputOf(ctx, abandoned), 'entrega');
  purgeYoutube(ctx);
  assert.ok(!existsSync(workOf(ctx, abandoned)));
  assert.ok(existsSync(workOf(ctx, task.id)));
  assert.ok(existsSync(other));
  assert.equal(readFileSync(outputOf(ctx, abandoned), 'utf8'), 'entrega');
  ctx.config.youtubeTempBytes = 1;
  await ctx.queue.work();
  assert.match(ctx.store.coordination.assignments(id)[0].error ?? '', /límite de temporales/);
  assert.equal(producer.length, 0);
  assert.equal(ctx.store.getJob(task.job_id)?.status, 'failed');
  ctx.config.youtubeTempBytes = 30;
  const next = randomUUID();
  await assert.rejects(withStorage({ ctx, profile: task.profile_id, job: ctx.store.getJob(task.job_id)! }, next, async () => {
    writeFileSync(join(workOf(ctx, next), 'extra'), Buffer.alloc(31));
  }), /límite de temporales/);
  assert.ok(!existsSync(workOf(ctx, next)));
  assert.ok(existsSync(workOf(ctx, task.id)));
});

test('el final de la imagen no autoriza alargar un micrófono más corto', { skip: !media }, async t => {
  const { ctx, start, upload } = await scene(t);
  const clip = recorded(join(ctx.config.dataDir, 'corto.mp4'), 'red', 3, 0.5);
  const { id } = await start([await upload(clip), await upload(clip)]);
  await ctx.queue.work();
  assert.deepEqual(ctx.store.coordination.proposals(id), []);
  assert.match(ctx.store.coordination.assignments(id)[0].error ?? '', /fuera de la grabación/);
});

test('la mención de Biblioteca conserva la versión citada sin tratarla como toma y se valida al confirmar', { skip: !media }, async t => {
  const { ctx, start, upload, request } = await scene(t);
  const library = ctx.workspace.profile('squai').resources;
  const save = (color: string, id?: string) => library.save([{
    kind: 'imagen', name: 'guia.svg', mime: 'image/svg+xml',
    bytes: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/></svg>`),
  }], id)[0];
  const ref = save('navy');
  const clip = recorded(join(ctx.config.dataDir, 'fuente.mp4'), 'blue');
  const files = [await upload(clip), await upload(clip)];
  const { id } = await start(files, 'publicar', files, undefined, [{ kind: 'recurso', id: ref.id, version: ref.version, name: '@guia.svg' }]);
  save('gold', ref.id);
  const initial = ctx.executor;
  ctx.executor = async input => {
    const result = await initial(input);
    const list = JSON.parse(readFileSync(join(input.dirs![0], 'biblioteca.json'), 'utf8')) as { key: string }[];
    const key = ref.id + '-v' + ref.version;
    assert.deepEqual(list.filter(entry => entry.key.startsWith(ref.id)).map(entry => entry.key), [key]);
    return { ...result as object, recursos: [key] };
  };
  await ctx.queue.work();
  const proposal = ctx.store.coordination.proposals(id)[0];
  assert.ok(proposal, JSON.stringify(ctx.store.coordination.assignments(id)));
  assert.match(proposal.summary.detail, /guia.svg/);
  library.retire(ref.id);
  await request('squai/proposals/' + proposal.id + '/confirm', 'POST');
  assert.match(ctx.store.coordination.proposals(id)[0].error ?? '', /ya no está disponible/);
  assert.equal(await ctx.queue.work(), false);
});

test('una corrección deja sin efecto el guion anterior y una duda no autoriza el montaje', { skip: !media }, async t => {
  const { ctx, request, upload, start } = await scene(t);
  const clip = await upload(recorded(join(ctx.config.dataDir, 'host.mp4'), 'red'));
  const screen = await upload(recorded(join(ctx.config.dataDir, 'screen.mp4'), 'blue'));
  const script = await upload(Buffer.from('El precio es quince.'), 'guion.md');
  const files = [clip, screen];
  const { id } = await start(files, 'publicar', files, script);
  await ctx.queue.work();
  const proposed = ctx.store.coordination.proposals(id)[0];
  assert.ok(proposed, JSON.stringify(ctx.store.getJob(ctx.store.coordination.assignments(id)[0].job_id)));
  const initial = ctx.executor;
  files.reverse();
  ctx.executor = async input => {
    if (input.agent !== 'productor') return initial(input);
    assert.equal(readFileSync(join(input.dirs![0], 'guion.txt'), 'utf8'), 'El precio es quince.');
    const servers = input.servers?.filter(server => server.name === 'originales');
    const frame = await useTool({ ...input, servers }, 'fotograma', { archivo: 2, segundo: 0.4 });
    assert.ok(readFileSync(frame.path).length);
    const invalid = await useTool({ ...input, servers }, 'fotograma', { archivo: 2, segundo: 40 });
    assert.match(invalid.error, /instante/);
    const prior = JSON.parse(readFileSync(join(input.dirs![0], 'anterior.json'), 'utf8'));
    assert.deepEqual(prior.pistas, [{ anterior: 1, actual: 2 }, { anterior: 2, actual: 1 }]);
    return { pregunta: '¿Dijiste quince o cincuenta?' };
  };
  await request('squai/conversations/' + id + '/messages', 'POST', JSON.stringify({
    key: randomUUID(), text: 'Corrige la segunda frase', attachments: [],
  }));
  await ctx.queue.work('chat');
  assert.equal((await request('squai/proposals/' + proposed.id + '/confirm', 'POST')).status, 409);
  await ctx.queue.work();
  const result = await (await request('squai/conversations/' + id)).json();
  assert.match(JSON.stringify(result), /quince o cincuenta/);
  assert.equal(await ctx.queue.work(), false);
});

test('el productor propone desde transcripciones locales y no une antes de aprobar', { skip: !media }, async t => {
  const { ctx, start, upload, producer, request, published } = await scene(t);
  const files = [];
  for (const color of ['red', 'blue']) files.push(await upload(recorded(join(ctx.config.dataDir, color + '.mp4'), color)));
  const { id, answer } = await start(files);
  assert.ok((answer as { encargo: string }).encargo, JSON.stringify(answer));
  assert.equal(await ctx.queue.work('encargo'), false);
  assert.equal(await ctx.queue.work(), true);
  const proposals = () => ctx.store.coordination.proposals(id);
  const script = proposals()[0];
  assert.ok(script, JSON.stringify(ctx.store.coordination.assignments(id)));
  assert.match(script.summary.detail, /Demostración completa/);
  assert.match(producer[0], /Sabes/);
  assert.equal(await ctx.queue.work(), false);
  assert.equal((await request('ana/proposals/' + script.id + '/confirm', 'POST')).status, 404);
  const confirm = (key: string) => request('squai/proposals/' + key + '/confirm', 'POST');
  await confirm(script.id);
  await confirm(script.id);
  assert.equal(await ctx.queue.work(), true);
  assert.equal(await ctx.queue.work(), false);
  const jobs = () => ctx.store.coordination.assignments(id);
  const preview = jobs()[1];
  assert.equal(preview.status, 'hecho', JSON.stringify(ctx.store.getJob(preview.job_id)));
  assert.equal(proposals()[1].status, 'propuesta');
  assert.equal(producer.length, 1);
  const url = '/assignments/' + preview.id + '/video';
  assert.equal((await request('ana' + url)).status, 404);
  const range = await request('squai' + url, 'GET', undefined, 'bytes=0-7');
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 8);
  const data = Buffer.from(await (await request('squai' + url)).arrayBuffer());
  const sample = (time: number) => execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-ss', String(time), '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { input: data });
  assert.ok(sample(0.4)[0] > 200);
  assert.ok(sample(1.4)[2] > 200);
  const audio = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-map', '0:a', '-f', 's16le', '-'], { input: data });
  assert.ok(audio.length > 360000 && audio.some(sample => sample !== 0));
  if (process.env.SKIP_REAL_RENDER === '1') return;
  ctx.renderFolder = folderRenderer({ ...ctx.config, headlessShellPath: headlessShell() });
  await confirm(proposals()[1].id);
  assert.equal(await ctx.queue.work(), true);
  const final = jobs()[2];
  assert.equal(final.status, 'hecho', JSON.stringify(ctx.store.getJob(final.job_id)));
  const rendered = await request('squai/assignments/' + final.id + '/video');
  assert.equal(rendered.status, 200);
  assert.equal(producer.length, 2);
  assert.equal(published.length, 0);
});

test('diez tomas por partes recuperan el tramo interrumpido sin volver a pedir composición', { skip: !media }, async t => {
  const { ctx, start, upload, request, producer, published } = await scene(t, true);
  const clip = recorded(join(ctx.config.dataDir, 'toma.mp4'), 'green', 7);
  const ids = [];
  let transcriptions = 0;
  const transcribe = ctx.media.transcribe;
  ctx.media.transcribe = async (...args) => { transcriptions++; return transcribe(...args); };
  for (let i = 0; i < 10; i++) ids.push(await upload(clip));
  const { id } = await start(ids);
  const jobs = () => ctx.store.coordination.assignments(id);
  const confirm = async () => {
    const proposal = ctx.store.coordination.proposals(id).at(-1);
    assert.ok(proposal, JSON.stringify(jobs()));
    await request('squai/proposals/' + proposal.id + '/confirm', 'POST');
  };
  await ctx.queue.work();
  await confirm();
  await ctx.queue.work();
  assert.equal(jobs()[1].status, 'pendiente');
  sweepCache(ctx.config.dataDir);
  const stale = new Date(ctx.now().getTime() - 4 * DAY_MS);
  for (const task of jobs()) utimesSync(workOf(ctx, task.id), stale, stale);
  purgeYoutube(ctx);
  assert.ok(existsSync(join(workOf(ctx, jobs()[1].id), 'cortes', '0.mkv')));
  for (let i = 0; i < 5 && jobs()[1]?.status === 'pendiente'; i++) await ctx.queue.work();
  assert.equal(jobs()[1]?.status, 'hecho', JSON.stringify(jobs()));
  assert.ok(!existsSync(workOf(ctx, jobs()[1].id)));
  assert.ok(existsSync(outputOf(ctx, jobs()[1].id)));
  await confirm();
  const spans: number[] = [];
  ctx.renderFolder = async ({ output, span }) => {
    assert.ok(span);
    spans.push(span.start);
    if (spans.length === 2) throw new Error('Corte simulado');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=green:size=128x72:rate=25',
      '-t', String(span.end - span.start), '-c:v', 'libx264', '-threads', '1', output]);
  };
  let retried = false;
  for (let i = 0; i < 10 && await ctx.queue.work(); i++) {
    const task = jobs()[2];
    if (task.status === 'fallido' && spans.length === 2 && !retried) {
      retried = true;
      sweepCache(ctx.config.dataDir);
      ctx.queue = createContext(ctx).queue;
      await request('squai/assignments/' + task.id + '/retry', 'POST');
    }
  }
  const final = jobs()[2];
  assert.equal(final.status, 'hecho', JSON.stringify(ctx.store.getJob(final.job_id)));
  assert.deepEqual(spans.slice(0, 3), [0, 60, 60]);
  assert.equal(transcriptions, 10);
  assert.ok(!existsSync(workOf(ctx, jobs()[0].id)));
  assert.ok(existsSync(outputOf(ctx, final.id)));
  assert.ok(!existsSync(join(ctx.config.dataDir, 'montajes', 'trabajo', final.id)));
  assert.equal(producer.length, 2);
  assert.equal(published.length, 0);
});
