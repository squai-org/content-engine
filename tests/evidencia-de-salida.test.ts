/**
 * La evidencia de láminas y MP4 (#295), por la API que usan la web y la confirmación: qué midió el servidor de los archivos
 * que salen, qué vio y declaró quien los produjo y qué opinó otra mirada. Todo va atado a los bytes, no al nombre.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { FolderReviewer } from '../src/server/composicion.ts';
import type { Annotation, Item, ItemView, MediaReport, Output, ReviewCheck } from '../src/server/domain.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { mediaReport } from '../src/server/output-review.ts';
import { UnreadableMedia } from '../src/server/render.ts';
import { answerMcp } from '../src/server/revision.ts';
import { linkedinAccount, login, produceNew, proposal, setup } from './support.ts';

const CRITIC = '.claude/agents/critico.md';
const AT = '2026-08-01T15:00:00.000Z';
type Compose = (input: ExecutorInput & { writable: string }, turn: number) => object | void | Promise<object | void>;

/** Un productor que compone como diga `compose`, sin IA ni redes de verdad. `judge`: lo que anota la mirada nueva, encendida. */
async function scene(compose: Compose = () => {}, judge?: () => object) {
  let turns = 0;
  const env = setup(async (input) => {
    if (input.agent === 'critico') return judge?.() ?? { observaciones: [] };
    if (!input.writable) return structuredClone(proposal);
    return (await compose(input as ExecutorInput & { writable: string }, ++turns)) ?? {};
  }, {}, { composes: true });
  const { ctx } = env;
  env.clock.set('2026-07-10T15:00:00Z');
  env.instagram.connected = true;
  ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
  if (judge) writeFileSync(join(ctx.workspace.root, CRITIC), INITIAL_FILES[CRITIC].replace('enabled: false', 'enabled: true'));
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: unknown, status = 200): Promise<any> => {
    const response = await app.request(`/api/${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  };
  const make = async (format: 'carrusel' | 'motion' = 'carrusel'): Promise<string> => {
    const item = await produceNew(ctx, lifecycle.create(ctx, { title: 'Una idea', format, profile_id: 'squai' }).id);
    assert.equal(item.status, 'revision', item.error ?? '');
    return item.id;
  };
  const item = (id: string) => ctx.store.getItem(id) as Item;
  const output = (id: string): Promise<Output> => api('GET', `items/${id}/output`);
  /** Lo que consta de los archivos de cada destino, al día. Se lee aquí porque la vista solo lo trae con el `critico` encendido. */
  const reports = async (id: string) => {
    await output(id);
    return ctx.store.listPublications(id).map((publication) => mediaReport(ctx, item(id), publication) as MediaReport);
  };
  const report = async (id: string) => (await reports(id))[0];
  const correct = async (id: string, annotations: Annotation[]) => {
    lifecycle.edit(ctx, id, { status: 'ajustes', annotations });
    await ctx.queue.work();
    assert.equal(item(id).status, 'revision', item(id).error ?? '');
  };
  const files = (id: string) => item(id).assets.map((asset) => mediaFolder(ctx.config).path(asset));
  return { ...env, api, make, item, output, report, reports, correct, files, turns: () => turns };
}

const of = ({ checks }: MediaReport, aspect: ReviewCheck['aspect'], origin?: ReviewCheck['origin']) =>
  checks.find((check) => check.aspect === aspect && (!origin || check.origin === origin)) as ReviewCheck;

const page = (text: string) => `<!doctype html><html><body>${text}</body></html>`;
const plain = (text: string) => text.replace(/\[\[|\]\]/g, '');
const writeSlide = (dir: string, number: number, tag = '') => {
  const { kicker, title, body } = proposal.slides[number - 1];
  writeFileSync(join(dir, `lamina-${number}.html`), page(`${kicker} ${plain(title)} ${body} ${tag}`));
};
const writeAll = (dir: string, tag = '') => proposal.slides.forEach((_, index) => writeSlide(dir, index + 1, tag));

/** Mira sus láminas como lo hace Claude Code: con la herramienta `ver` que recibió. */
async function look(input: ExecutorInput, laminas?: number[]) {
  const server = input.servers?.find(({ name }) => name === 'laminas') as { url: string; headers: Record<string, string> };
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ver', arguments: laminas ? { laminas } : {} } });
  await (await fetch(server.url, { method: 'POST', headers: { ...server.headers, 'content-type': 'application/json' }, body })).json();
}

test('un carrusel dice qué midió la app, qué láminas entregadas vio el productor y qué declaró, por separado', async () => {
  const { make, report } = await scene(async (input) => {
    writeAll(input.writable);
    await look(input);
    return { revision: 'Subí el contraste de la segunda.' };
  });
  const shown = await report(await make());
  const file = of(shown, 'archivo');
  assert.deepEqual([file.origin, file.status], ['servidor', 'superada']);
  assert.match(file.evidence, /4 láminas de 1080 × 1350/);
  const seen = of(shown, 'imagen');
  assert.deepEqual([seen.origin, seen.status], ['productor', 'superada']);
  assert.match(seen.evidence, /las 4 láminas finales/);
  assert.match(of(shown, 'visual', 'productor').evidence, /«Subí el contraste de la segunda\.»/);
  assert.deepEqual([of(shown, 'visual', 'juicio').status, of(shown, 'audio')], ['sin-comprobar', undefined]);
});

test('una lámina omitida o cambiada después de mirarla no se da por vista', async () => {
  const { make, report } = await scene(async (input) => {
    writeAll(input.writable);
    await look(input, [1, 2]);
    writeSlide(input.writable, 2, 'otra frase');
    return { revision: 'Las vi todas.' };
  });
  const shown = await report(await make());
  const seen = of(shown, 'imagen');
  assert.equal(seen.status, 'sin-comprobar');
  assert.match(seen.evidence, /Vio la lámina 1 de 4\. No consta que viera las láminas 2, 3 y 4\./);
  assert.match(seen.evidence, /un borrador anterior, que no cuent/);
  // Lo que dijo se muestra como dicho, aunque lo que consta sea otra cosa.
  assert.equal(of(shown, 'visual', 'productor').origin, 'productor');
});

test('corregir una lámina retira solo lo que se vio de ella, y volver a los bytes de antes lo recupera', async () => {
  const { make, report, correct, ctx, item } = await scene(async (input, turn) => {
    if (turn > 1) return void writeSlide(input.writable, 2, 'corregida');
    writeAll(input.writable);
    await look(input);
    return { revision: 'Primera.' };
  });
  const id = await make();
  const first = await report(id);
  await correct(id, [{ target: 2, text: 'Otra frase' }]);
  const second = await report(id);
  assert.notEqual(second.fingerprint, first.fingerprint);
  assert.match(of(second, 'imagen').evidence, /Vio las láminas 1, 3 y 4 de 4\. No consta que viera la lámina 2\./);
  assert.doesNotMatch(JSON.stringify(second), /Primera\./);
  lifecycle.reproduceVersion(ctx, id, 1);
  await ctx.queue.work();
  assert.equal(item(id).iteration, 3, item(id).error ?? '');
  assert.deepEqual(await report(id), first);
});

test('el mismo nombre con otros bytes no hereda la evidencia, y lo que ya se miraba no se confirma', async () => {
  const { make, report, output, files, api, item } = await scene(async (input) => {
    writeAll(input.writable);
    await look(input);
  });
  const id = await make();
  const { seen } = await output(id);
  assert.equal(of(await report(id), 'imagen').status, 'superada');
  writeFileSync(files(id)[0], 'otros bytes');
  assert.match((await api('POST', `items/${id}/schedule`, { at: AT, seen }, 409)).error, /cambió/);
  const after = await report(id);
  assert.match(of(after, 'imagen').evidence, /No consta que viera la lámina 1\./);
  assert.equal(of(after, 'visual', 'productor'), undefined);
  assert.equal(item(id).status, 'revision');
});

test('un archivo dañado, ausente o de una medida que la red no recibe impide confirmar, y dice cuál', async () => {
  const { make, report, output, files, api, ctx } = await scene((input) => writeAll(input.writable));
  const id = await make();
  const { imageSize } = ctx.media;
  writeFileSync(files(id)[1], 'a medias');
  ctx.media.imageSize = async (path) => (path === files(id)[1] ? null : imageSize(path));
  const { blocked, seen } = await output(id);
  assert.equal(blocked, 'La lámina 2 no se puede abrir: pide un cambio para volver a hacerla.');
  assert.equal(of(await report(id), 'archivo').status, 'bloqueo');
  await api('POST', `items/${id}/schedule`, { at: AT, seen }, 409);
  await api('PATCH', `items/${id}`, { status: 'aprobada', scheduled_at: AT }, 409);
  rmSync(files(id)[1]);
  assert.match((await output(id)).blocked ?? '', /^La lámina 2 ya no está: pide un cambio/);
});

test('un archivo que se dio por dañado se vuelve a medir: si ahora se abre, deja de impedir la confirmación', async () => {
  const { make, report, output, ctx } = await scene((input) => writeAll(input.writable));
  const { imageSize } = ctx.media;
  ctx.media.imageSize = async () => null;
  const id = await make();
  assert.match((await output(id)).blocked ?? '', /no se puede abrir/);
  ctx.media.imageSize = imageSize;
  assert.equal((await output(id)).blocked, null);
  assert.equal(of(await report(id), 'archivo').status, 'superada');
});

test('un formato que solo rechaza una red se bloquea en su destino y el otro sigue como estaba', async () => {
  const { make, output, reports, ctx } = await scene((input) => writeAll(input.writable));
  ctx.media.imageSize = async () => ({ width: 1000, height: 3000 });
  const id = await make();
  lifecycle.activateChannel(ctx, id, 'squai', 'linkedin');
  const status = (await reports(id)).map((entry) => of(entry, 'archivo').status);
  assert.deepEqual(Object.fromEntries(ctx.store.listPublications(id).map(({ network }, index) => [network, status[index]])), { instagram: 'bloqueo', linkedin: 'superada' });
  // Un solo problema, el de la primera lámina, y de qué cuenta es.
  const { blocked } = await output(id);
  assert.match(blocked ?? '', /^Squai en Instagram: La lámina 1: /);
  assert.doesNotMatch(blocked ?? '', /LinkedIn|lámina 2/);
});

test('un video de la app que pasa el límite de una red avisa y no bloquea: lo decide su API', async () => {
  const { make, report, output, ctx } = await scene();
  const { videoFacts } = ctx.media;
  ctx.media.videoFacts = async (path) => ({ ...(await videoFacts(path)), seconds: 2 });
  const id = await make('motion');
  const file = of(await report(id), 'archivo');
  assert.equal(file.status, 'aviso');
  assert.match(file.evidence, /este video dura 2 s/);
  assert.equal((await output(id)).blocked, null);
});

test('sin la herramienta para medir, el archivo queda sin comprobar y no se da por dañado', async () => {
  const { make, report, output, ctx } = await scene((input) => writeAll(input.writable));
  ctx.media.imageSize = async () => { throw new Error('Falta el navegador.'); };
  const id = await make();
  assert.equal(of(await report(id), 'archivo').status, 'sin-comprobar');
  assert.equal((await output(id)).blocked, null);
});

test('la mirada nueva se separa de lo que vio el productor y vale solo para lo que miró', async () => {
  let notes = ['Lámina 2: el título se pierde.'];
  const { make, report, correct } = await scene((input, turn) => {
    if (turn === 1) return void writeAll(input.writable);
    if (turn === 3) writeSlide(input.writable, 1, 'nueva');
  }, () => ({ observaciones: notes }));
  const id = await make();
  // El productor entregó lo mismo después de leerla: la observación sigue siendo de estos archivos.
  const noted = of(await report(id), 'visual', 'juicio');
  assert.equal(noted.status, 'aviso');
  assert.match(noted.evidence, /el título se pierde.*4 láminas finales/);
  notes = [];
  await correct(id, [{ target: 1, text: 'Cambia' }]);
  assert.equal(of(await report(id), 'visual', 'juicio').status, 'superada');
});

type Reviewed = ExecutorInput & { writable: string };
/** La captura de `second` como la deja HyperFrames, por el servidor de revisión que recibió el productor. Devuelve su ruta. */
async function snapshot(input: Reviewed, second: number, bytes?: string): Promise<string> {
  const server = input.servers?.find(({ name }) => name === 'hyperframes') as { args: string[] };
  const { dir, looks } = JSON.parse(server.args[1]) as { dir: string; looks: string };
  const path = join(dir, '.capturas', `t-${second}.png`);
  const reviewer = {
    snapshot: async () => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, bytes ?? `png ${second} ${readFileSync(join(dir, 'index.html'), 'utf8')}`);
      return { ok: true, report: { ok: true, frames: [{ path, time: second }], contactSheets: [] } };
    },
  } as unknown as FolderReviewer;
  await answerMcp(reviewer, dir, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'snapshot', arguments: { at: [second] } } }, false, looks);
  return path;
}
/** El productor abre una imagen, como lo cuenta Claude Code. */
function read(input: ExecutorInput, path: string, { failed = false, helper }: { failed?: boolean; helper?: string } = {}) {
  const call = crypto.randomUUID();
  const by = helper ? { helper } : {};
  input.onEvent?.({ kind: 'tool', name: 'Read', body: JSON.stringify({ file_path: path }), call, ...by });
  input.onEvent?.({ kind: 'tool_result', name: failed ? 'error' : '', body: '', call, ...by });
}
const compose = (dir: string, text: string) => writeFileSync(join(dir, 'index.html'), page(text));

test('de un MP4 se dice qué instantes del borrador vio, que es una muestra y que el audio revisado es otra cosa', async () => {
  const { make, report } = await scene(async (input) => {
    compose(input.writable, 'Escena');
    for (const second of [1, 4.5]) read(input, await snapshot(input, second));
    // Hecha pero nunca abierta, abierta con error o abierta por un subagente: ninguna le llegó.
    await snapshot(input, 7);
    read(input, await snapshot(input, 8), { failed: true });
    read(input, await snapshot(input, 9), { helper: 'otro' });
    return { revision: 'Miré dos momentos.' };
  });
  const shown = await report(await make('motion'));
  assert.match(of(shown, 'archivo').evidence, /1080 × 1920, 20 s/);
  const seen = of(shown, 'imagen');
  assert.equal(seen.status, 'sin-comprobar');
  assert.match(seen.evidence, /los instantes 1 s; 4,5 s de un borrador igual\. No vio el video final/);
  assert.deepEqual([of(shown, 'audio').origin, of(shown, 'audio').status], ['productor', 'superada']);
});

test('una captura previa al último cambio no cuenta, y el audio revisado no suple la imagen', async () => {
  const { make, report } = await scene(async (input) => {
    compose(input.writable, 'Antes');
    read(input, await snapshot(input, 1));
    compose(input.writable, 'Después');
    return { revision: 'Todo bien.' };
  });
  const shown = await report(await make('motion'));
  assert.equal(of(shown, 'imagen').status, 'sin-comprobar');
  assert.match(of(shown, 'imagen').evidence, /No consta que viera el video final\. Vio una imagen de un borrador anterior/);
  assert.equal(of(shown, 'audio').status, 'superada');
});

test('dos instantes que se ven igual no se confunden: consta solo el que abrió, y de la composición que abrió', async () => {
  const { make, report } = await scene(async (input) => {
    compose(input.writable, 'Antes');
    read(input, await snapshot(input, 1, 'igual'));
    compose(input.writable, 'Después');
    // El cambio no se nota en estos instantes: la captura tiene los mismos bytes.
    await snapshot(input, 1, 'igual');
    read(input, await snapshot(input, 3, 'igual'));
    await snapshot(input, 6, 'igual');
    return { revision: 'Miré uno.' };
  });
  const { evidence } = of(await report(await make('motion')), 'imagen');
  assert.match(evidence, /Vio el instante 3 s de un borrador/);
  assert.match(evidence, /Vio una imagen de un borrador anterior/);
});

test('un MP4 sin pista de audio no se bloquea; uno que no se abre, sí', async () => {
  const { make, report, output, files, ctx } = await scene();
  const { videoFacts } = ctx.media;
  ctx.media.videoFacts = async (path) => ({ ...(await videoFacts(path)), audio: null });
  const id = await make('motion');
  assert.equal(of(await report(id), 'audio').status, 'no-aplica');
  assert.equal((await output(id)).blocked, null);
  ctx.media.videoFacts = async () => { throw new UnreadableMedia('moov atom not found'); };
  writeFileSync(files(id)[0], 'cortado');
  assert.match((await output(id)).blocked ?? '', /^El video no se puede abrir: pide un cambio para volver a hacerlo\.$/);
});

test('cambiar solo el copy conserva el MP4 y su evidencia, y limpiar los temporales no la rompe ni la inventa', async () => {
  const { make, report, correct, item, ctx } = await scene(async (input) => {
    compose(input.writable, 'Escena');
    read(input, await snapshot(input, 2));
    return { revision: 'Miré el centro.' };
  });
  const id = await make('motion');
  const [before, assets] = [await report(id), item(id).assets];
  assert.match(of(before, 'imagen').evidence, /el instante 2 s/);
  await correct(id, [{ target: 'squai/instagram', text: 'Más corto' }]);
  assert.deepEqual([item(id).assets, item(id).iteration], [assets, 2]);
  assert.deepEqual(await report(id), before);
  for (const folder of ['composiciones', 'cache']) rmSync(join(ctx.config.dataDir, folder), { recursive: true, force: true });
  assert.deepEqual(await report(id), before);
  assert.doesNotMatch(JSON.stringify(before), /\.capturas|composiciones|https?:/);
});

test('una revisión interrumpida no deja evidencia de una entrega, y el reintento solo cuenta lo que sí se vio', async () => {
  const { ctx, report, item, clock } = await scene(async (input, turn) => {
    if (turn > 1) return { revision: 'Al reintentar.' };
    writeAll(input.writable);
    await look(input, [3]);
    throw new Error('se cortó');
  });
  const { id } = await produceNew(ctx, lifecycle.create(ctx, { title: 'Una idea', format: 'carrusel', profile_id: 'squai' }).id);
  assert.equal(item(id).assets.length, 0);
  clock.advance(3_600_000);
  await ctx.queue.work();
  assert.equal(item(id).status, 'revision', item(id).error ?? '');
  assert.match(of(await report(id), 'imagen').evidence, /Vio la lámina 3 de 4/);
});

test('la vista trae la revisión solo con el agente critico encendido; un archivo dañado impide confirmar siempre', async () => {
  for (const judge of [undefined, () => ({ observaciones: [] })]) {
    const { make, report, output, files, api } = await scene((input) => writeAll(input.writable), judge);
    const id = await make();
    const view = (await api('GET', `items/${id}`)) as ItemView;
    assert.deepEqual(view.media_reports, judge && { 'squai/instagram': await report(id) });
    assert.doesNotMatch(JSON.stringify(await output(id)), /"aspect":"(archivo|imagen|visual)"/);
    rmSync(files(id)[0]);
    assert.match((await output(id)).blocked ?? '', /^La lámina 1 ya no está/);
  }
});
