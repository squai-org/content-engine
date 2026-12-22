import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as sounds from '../src/server/sounds.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import { revertWorkspaceUpdate, applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { copies, login, MP3, reelProposal, setup } from './support.ts';

/** Lo que escribiría el productor: una composición mínima que usa la música y un efecto preparados en su carpeta. */
const HTML = '<!doctype html><html><head></head><body><div data-composition-id="root"></div>' +
  '<audio src="audio/musica/tema.mp3"></audio><audio src="audio/efectos/whoosh.wav"></audio></body></html>';

type Answer = { copies: ReturnType<typeof copies>; revision: string };

/** Un perfil con la composición nativa instalada (actualización 144) y un productor falso que escribe en su carpeta. */
function nativeSetup(write: (input: ExecutorInput, turn: number) => Answer | Promise<Answer> = () => ({ copies: copies('Copy final del motion'), revision: 'Revisé texto y audio.' })) {
  const productor: ExecutorInput[] = [];
  const env = setup(async (input) => {
    if (!input.writable) return reelProposal;
    productor.push(input);
    return write(input, productor.length);
  });
  applyWorkspaceUpdates(env.ctx, WORKSPACE_UPDATES.filter((update) => update.number === 144));
  return { ...env, productor };
}

const writeComposition = (input: ExecutorInput, html = HTML) => writeFileSync(join(input.writable as string, 'index.html'), html);

async function approvedMotion(ctx: ReturnType<typeof setup>['ctx']): Promise<Item> {
  const item = lifecycle.create(ctx, { title: 'Una idea', format: 'motion', service: 'One', cta: 'Diagnóstico' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'preproduccion');
  // Sin música elegida: el productor la consigue.
  lifecycle.approve(ctx, item.id);
  await ctx.queue.work();
  return ctx.store.getItem(item.id) as Item;
}

test('motion sin voz con composición nativa: se aprueba sin música y llega a revisión con el MP4 de la carpeta del productor', async () => {
  const { ctx, productor, folderRenders } = nativeSetup((input) => {
    writeComposition(input);
    return { copies: copies('Copy final del motion'), revision: 'Revisé texto y audio.' };
  });
  await sounds.addMusic(ctx, 'Tema.mp3', new Response(MP3).body as ReadableStream);
  mkdirSync(join(ctx.workspace.root, 'sonidos', 'efectos'), { recursive: true });
  writeFileSync(join(ctx.workspace.root, 'sonidos', 'efectos', 'whoosh.wav'), 'RIFF');
  const item = await approvedMotion(ctx);

  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(item.iteration, 1);
  assert.equal(productor.length, 1);
  const folder = productor[0].writable as string;
  // El productor escribe solo en la carpeta de su pieza, dentro de los datos y fuera del workspace.
  assert.ok(!relative(resolve(ctx.config.dataDir), folder).startsWith('..'));
  assert.ok(folder.includes(item.id));
  assert.ok(relative(ctx.workspace.root, folder).startsWith('..'));
  // Componer no da red ni consola.
  for (const tool of ['WebSearch', 'WebFetch', 'Bash']) assert.ok(!productor[0].tools.includes(tool), tool);
  assert.ok(productor[0].tools.includes('Write'));
  // La música de Sonidos está en su carpeta como recurso local.
  assert.ok(productor[0].prompt.includes('audio/musica/'));
  assert.ok(existsSync(join(folder, 'audio', 'efectos', 'whoosh.wav')));
  // El render toma la carpeta del productor tal cual la entregó y deja el MP4 de la versión.
  assert.equal(folderRenders.length, 1);
  assert.equal(folderRenders[0].html, HTML);
  assert.equal(item.assets.length, 1);
  assert.match(item.assets[0], /\.mp4$/);
  assert.ok(existsSync(join(ctx.config.dataDir, 'media', item.assets[0])));
  // El copy por canal es el que entregó el productor.
  assert.equal(ctx.store.listPublications(item.id)[0].copy, 'Copy final del motion');
  // Sin plan de gráficos, marco ni animador.
  assert.equal(item.spec?.template ?? '', '');
});

test('la entrega en revisión se recupera desde la API: la carpeta autónoma con su HTML y el MP4', async () => {
  const { ctx } = nativeSetup((input) => {
    writeComposition(input);
    return { copies: copies('Copy'), revision: 'ok' };
  });
  const item = await approvedMotion(ctx);
  const app = createApp(ctx);
  const cookie = await login(app);
  const response = await app.request(`/api/items/${item.id}/composicion`, { headers: { cookie } });
  assert.equal(response.status, 200);
  const delivery = (await response.json()) as { iteration: number; files: string[]; video: string; review: string };
  assert.equal(delivery.iteration, 1);
  assert.ok(delivery.files.includes('index.html'));
  assert.equal(delivery.video, `/media/${item.assets[0]}`);
  assert.equal(delivery.review, 'ok');
  const file = await app.request(`/api/items/${item.id}/composicion/archivo?path=index.html`, { headers: { cookie } });
  assert.equal(await file.text(), HTML);
  const escape = await app.request(`/api/items/${item.id}/composicion/archivo?path=../../content.db`, { headers: { cookie } });
  assert.equal(escape.status, 404);
});

test('un fallo de render vuelve al productor con el diagnóstico y conserva su carpeta para corregirla', async () => {
  const prompts: string[] = [];
  const { ctx, failRender } = nativeSetup((input, turn) => {
    prompts.push(input.prompt);
    // La primera vez escribe; la segunda corrige sobre lo que ya estaba.
    if (turn === 1) writeComposition(input, HTML.replace('root', 'roto'));
    else {
      assert.match(readFileSync(join(input.writable as string, 'index.html'), 'utf8'), /roto/);
      writeComposition(input);
    }
    return { copies: copies('Copy'), revision: 'Corregido.' };
  });
  failRender((html) => (html.includes('roto') ? 'Error: composición sin raíz registrada' : null));
  const item = await approvedMotion(ctx);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /composición sin raíz registrada/);
});

test('si el render sigue fallando, la pieza queda en error con el diagnóstico y reintentar parte del trabajo guardado', async () => {
  let broken = true;
  const prompts: string[] = [];
  const { ctx, failRender } = nativeSetup((input) => {
    prompts.push(input.prompt);
    if (!existsSync(join(input.writable as string, 'index.html'))) writeComposition(input);
    return { copies: copies('Copy'), revision: 'ok' };
  });
  failRender(() => (broken ? 'Error: falta el timeline' : null));
  const item = await approvedMotion(ctx);
  assert.equal(item.status, 'error');
  assert.match(item.error ?? '', /falta el timeline/);
  broken = false;
  const before = prompts.length;
  lifecycle.requestRun(ctx, 'produce', item.id);
  await ctx.queue.work();
  const retried = ctx.store.getItem(item.id) as Item;
  assert.equal(retried.status, 'revision', retried.error ?? '');
  // El reintento le cuenta al productor el último diagnóstico y encuentra su carpeta intacta.
  assert.match(prompts[before], /falta el timeline/);
});

test('una entrega con recursos remotos no se renderiza: el productor recibe el motivo', async () => {
  const prompts: string[] = [];
  const { ctx, folderRenders } = nativeSetup((input, turn) => {
    prompts.push(input.prompt);
    writeComposition(input, turn === 1 ? HTML.replace('audio/musica/tema.mp3', 'https://cdn.example.com/tema.mp3') : HTML);
    return { copies: copies('Copy'), revision: 'ok' };
  });
  const item = await approvedMotion(ctx);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(folderRenders.length, 1);
  assert.match(prompts[1], /cdn\.example\.com/);
});

test('cada pieza tiene su propia carpeta: el productor de una no recibe la de otra', async () => {
  const { ctx, productor } = nativeSetup((input) => {
    writeComposition(input);
    return { copies: copies('Copy'), revision: 'ok' };
  });
  const first = await approvedMotion(ctx);
  const second = await approvedMotion(ctx);
  assert.notEqual(productor[0].writable, productor[1].writable);
  assert.ok(!productor[1].prompt.includes(first.id));
  assert.ok(productor[1].writable?.includes(second.id));
});

test('sin la actualización 144 el motion sigue el camino anterior; revertirla lo devuelve', async () => {
  const { ctx, productor } = nativeSetup();
  revertWorkspaceUpdate(ctx, 144);
  const item = lifecycle.create(ctx, { title: 'Una idea', format: 'motion', service: 'One', cta: 'Diagnóstico' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'preproduccion');
  assert.throws(() => lifecycle.approve(ctx, item.id), /música/);
  assert.equal(productor.length, 0);
});

test('un ajuste lo hace el mismo productor sobre su carpeta y deja otra versión en revisión', async () => {
  const { ctx, productor } = nativeSetup((input) => {
    writeComposition(input);
    return { copies: copies('Copy'), revision: 'ok' };
  });
  const item = await approvedMotion(ctx);
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'general', text: 'Más lento el cierre' }] });
  lifecycle.requestRun(ctx, 'revise', item.id);
  await ctx.queue.work();
  const revised = ctx.store.getItem(item.id) as Item;
  assert.equal(revised.status, 'revision', revised.error ?? '');
  assert.equal(revised.iteration, 2);
  assert.equal(productor.length, 2);
  assert.equal(productor[1].agent, productor[0].agent);
  assert.equal(productor[1].writable, productor[0].writable);
  assert.match(productor[1].prompt, /Más lento el cierre/);
});

test('el productor revisa su carpeta con las operaciones de HyperFrames de esa carpeta y su revisión queda en la entrega, sin las capturas', async () => {
  const { ctx, productor, folderRenders } = nativeSetup((input) => {
    writeComposition(input);
    // Lo que dejan las operaciones de revisión en la carpeta: capturas y un borrador para medir el audio.
    mkdirSync(join(input.writable as string, '.capturas', 'revision'), { recursive: true });
    writeFileSync(join(input.writable as string, '.capturas', 'revision', 'review-phone.jpg'), 'jpg');
    writeFileSync(join(input.writable as string, '.capturas', 'borrador.mp4'), 'mp4');
    return { copies: copies('Copy'), revision: 't=1.2s · título · se cortaba → 96px · revisado de nuevo en móvil' };
  });
  const item = await approvedMotion(ctx);
  assert.equal(item.status, 'revision', item.error ?? '');
  const [input] = productor;
  // Un solo productor y ningún otro agente: el servidor no mira la estética, solo le da las herramientas.
  assert.equal(productor.length, 1);
  assert.equal(input.servers?.length, 1);
  const [server] = input.servers!;
  assert.equal(server.name, 'hyperframes');
  assert.equal(JSON.parse(server.args.at(-1) as string).dir, input.writable);
  assert.match(input.prompt, /`hyperframes` \(lint, check, snapshot, audio\)/);
  // La skill instalada le dice qué mirar: escenas, cortes, móvil, instantes extra y audio del render.
  const skill = readFileSync(join(ctx.workspace.root, '.claude', 'skills', 'composicion-hyperframes', 'SKILL.md'), 'utf8');
  for (const part of ['review-beats.jpg', 'review-seam-NN.jpg', 'review-phone.jpg', '`at`', 'Legibilidad', 'Encuadre', 'Sincronización', 'vuelve a pasar', '`audio`']) assert.ok(skill.includes(part), part);
  // Ni el render ni la entrega llevan las capturas; la revisión del productor sí queda.
  assert.equal(folderRenders.length, 1);
  const delivery = compositionFolder(ctx.config).delivery(item.id, 1)!;
  assert.ok(!delivery.files.some((file) => file.startsWith('.capturas')), delivery.files.join(','));
  assert.match(delivery.review, /se cortaba/);
});

test('un render averiado se reanuda desde la API: la persona reintenta y el productor corrige con el diagnóstico', async () => {
  let broken = true;
  const prompts: string[] = [];
  const { ctx, failRender } = nativeSetup((input) => {
    prompts.push(input.prompt);
    writeComposition(input, broken ? HTML.replace('root', 'roto') : HTML);
    return { copies: copies('Copy'), revision: 'ok' };
  });
  failRender((html) => (html.includes('roto') ? 'Error: HyperFrames no encontró el timeline root' : null));
  const item = await approvedMotion(ctx);
  assert.equal(item.status, 'error');
  const app = createApp(ctx);
  const cookie = await login(app);
  broken = false;
  const before = prompts.length;
  const response = await app.request(`/api/items/${item.id}/run`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'produce' }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  await ctx.queue.work();
  const resumed = ctx.store.getItem(item.id) as Item;
  assert.equal(resumed.status, 'revision', resumed.error ?? '');
  assert.match(prompts[before], /no encontró el timeline root/);
  const delivery = await app.request(`/api/items/${item.id}/composicion`, { headers: { cookie } });
  assert.equal(delivery.status, 200);
});
