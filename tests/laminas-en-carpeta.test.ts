// Post, carrusel y story de foto se componen como los videos: el productor escribe en la carpeta de la pieza, mira cómo
// queda, corrige y entrega. El servidor solo comprueba lo técnico.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import type { Context } from '../src/server/context.ts';
import type { Annotation, Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { copies, proposal, setup, slide } from './support.ts';

const page = (text: string) => `<!doctype html><html><body>${text}</body></html>`;
const plain = (text: string) => text.replace(/\[\[|\]\]/g, '');

type Compose = (input: ExecutorInput & { writable: string }, turn: number) => object | void | Promise<object | void>;

/** Un productor que propone el carrusel de siempre y compone como diga `compose`; sin decir nada, una página por lámina. */
function world(compose: Compose = () => {}) {
  const composing: ExecutorInput[] = [];
  const env = setup(async (input) => {
    if (!input.writable) return structuredClone(proposal);
    composing.push(input);
    input.onSession?.('sesion');
    return (await compose(input as ExecutorInput & { writable: string }, composing.length)) ?? {};
  }, {}, { composes: true });
  return { ...env, composing };
}

async function make(ctx: Context, input: Parameters<typeof lifecycle.create>[1] = { title: 'Una idea', format: 'carrusel' }): Promise<Item> {
  const { id } = lifecycle.create(ctx, input);
  await ctx.queue.work();
  if (ctx.store.getItem(id)?.status === 'preproduccion') {
    lifecycle.approve(ctx, id);
    await ctx.queue.work();
  }
  return ctx.store.getItem(id) as Item;
}

async function correct(ctx: Context, id: string, annotations: Annotation[]): Promise<Item> {
  lifecycle.edit(ctx, id, { status: 'ajustes', annotations });
  await ctx.queue.work();
  return ctx.store.getItem(id) as Item;
}

const write = (dir: string, number: number, text: string) => writeFileSync(join(dir, `lamina-${number}.html`), page(text));
/** Las cuatro láminas aprobadas, con su texto. */
const writeAll = (dir: string, tag = '') => proposal.slides.forEach(({ kicker, title, body }, index) => write(dir, index + 1, `${kicker} ${plain(title)} ${body} ${tag}`));

/** Usa una herramienta de las láminas como lo hace Claude Code: por el servidor que recibió. */
async function use(input: ExecutorInput, name: string, args: object) {
  const server = input.servers?.find((candidate) => candidate.name === 'laminas') as { url: string; headers: Record<string, string> };
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  const response = await fetch(server.url, { method: 'POST', headers: { ...server.headers, 'content-type': 'application/json' }, body });
  return ((await response.json()) as { result: { content: { type: string; text?: string }[] } }).result.content;
}

const look = (input: ExecutorInput, laminas?: number[]) => use(input, 'ver', laminas ? { laminas } : {});

test('un carrusel aprobado se compone en su carpeta: el productor escribe, mira y entrega el texto aprobado', async () => {
  const seen: { type: string; text?: string }[][] = [];
  const { ctx, composing, rendered } = world(async (input) => {
    writeAll(input.writable);
    seen.push(await look(input), await look(input, [2]));
    return { revision: 'Subí el contraste de la segunda.' };
  });
  const item = await make(ctx);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(composing.length, 1);

  const [{ writable, tools, schema, prompt, profile }] = composing;
  assert.equal(writable, join(ctx.config.dataDir, 'composiciones', item.id, 'trabajo'));
  assert.deepEqual([tools, profile], [['Read', 'Glob', 'Grep', 'Skill', 'Write', 'Edit'], 'squai'], 'componer no tiene red');
  assert.deepEqual(Object.keys((schema as { properties: object }).properties), ['revision', 'no_se_pudo'], 'solo responde lo que la app guarda');
  assert.match(prompt, /Qué delegar/);
  assert.deepEqual(seen[0].map(({ type }) => type), ['text', ...Array.from({ length: 4 }, () => ['text', 'image']).flat()]);
  assert.equal(seen[1].filter(({ type }) => type === 'image').length, 1);

  assert.equal(item.assets.length, 4);
  assert.deepEqual(item.spec?.slides.map(({ title }) => title), proposal.slides.map(({ title }) => title));
  const final = rendered.slice(-4);
  assert.deepEqual(final.map(({ path }) => path), item.assets.map((asset) => mediaFolder(ctx.config).path(asset)));
  assert.deepEqual([final[0].width, final[0].height], [1080, 1350]);
  const delivery = compositionFolder(ctx.config).delivery(item.id, 1);
  assert.equal(delivery?.review, 'Subí el contraste de la segunda.');
  assert.ok(delivery?.files.includes('lamina-4.html'));
  assert.ok(!delivery?.files.some((file) => file.startsWith('.capturas')), 'lo que miró no se entrega');
});

test('la carpeta trae la marca, las fuentes locales y las plantillas como referencia, sin nada que pida red', async () => {
  const { ctx, composing } = world();
  await make(ctx);
  const dir = composing[0].writable as string;
  assert.deepEqual(readdirSync(join(dir, 'plantillas')).sort(), ctx.workspace.profile('squai').templatesFor({ format: 'carrusel' }).map(({ name }) => name).sort());
  assert.match(readFileSync(join(dir, 'marca/tokens.css'), 'utf8'), /--/);
  for (const name of readdirSync(join(dir, 'plantillas'))) assert.doesNotMatch(readFileSync(join(dir, 'plantillas', name), 'utf8'), /fonts\.googleapis|\{\{tokens\}\}/);
  assert.match(composing[0].prompt, /plantillas\/editorial\.html/);
});

test('lo que impide dibujar una lámina vuelve al productor, que sigue en la misma carpeta', async () => {
  const { ctx, composing, failSlides } = world((input, turn) => {
    if (turn === 1) return void write(input.writable, 1, 'Solo una');
    writeAll(input.writable, turn === 2 ? 'SIN-RED' : '');
  });
  failSlides((html) => (html.includes('SIN-RED') ? 'pide fuente.test, y no hay red' : null));
  const item = await make(ctx);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(composing.length, 3);
  assert.match(composing[1].prompt, /lamina-2\.html/);
  assert.match(composing[2].prompt, /pide fuente\.test/);
  assert.doesNotMatch(composing[2].prompt, /<base nombre="voz-y-tono\.md">/, 'en la misma sesión solo recibe lo nuevo');
});

test('si no lo logra, queda en error con el motivo, conserva el trabajo y al reintentar lo retoma', async () => {
  let fixed = false;
  const { ctx, composing, failSlides } = world((input) => writeAll(input.writable));
  failSlides(() => (fixed ? null : 'no carga foto/fondo.jpg'));
  const { id, status, error } = await make(ctx);
  assert.equal(status, 'error');
  assert.match(error ?? '', /no carga foto\/fondo\.jpg/);
  assert.equal(composing.length, 3);
  assert.ok(existsSync(join(composing[0].writable as string, 'lamina-1.html')));
  fixed = true;
  lifecycle.requestRun(ctx, 'produce', id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(id)?.status, 'revision');
  assert.match(composing[3].prompt, /no carga foto\/fondo\.jpg/);
  assert.equal(composing[3].session?.resume, 'sesion');
});

test('si una lámina no muestra el texto aprobado se le avisa al productor; si insiste, la persona lo ve en el historial', async () => {
  const { ctx, composing } = world((input) => {
    writeAll(input.writable);
    write(input.writable, 2, 'Otra cosa');
  });
  const item = await make(ctx);
  assert.equal(item.status, 'revision', 'no lo bloquea: lo decide quien revisa');
  assert.match(composing[1].prompt, /La lámina 2 no muestra el texto «Qué delegar»/);
  assert.ok(ctx.store.listEvents(item.id).some(({ kind, detail }) => kind === 'aviso' && /Qué delegar/.test(detail)));
});

test('una corrección va al mismo productor: cambia lo anotado, propone el aprendizaje y guarda otra versión', async () => {
  const { ctx, composing } = world((input, turn) => {
    if (turn === 1) return writeAll(input.writable);
    write(input.writable, 2, 'Portada nueva');
    const slides = proposal.slides.map((entry, index) => (index === 1 ? { ...entry, title: 'Portada nueva' } : entry));
    return { slides, copies: copies('Copy que nadie pidió'), cta_word: proposal.cta_word, rules: [], revision: 'Cambié la segunda.', learning: 'Títulos cortos', learning_scope: 'formato' };
  });
  const first = await make(ctx);
  const copy = ctx.store.listPublications(first.id)[0].copy;
  const item = await correct(ctx, first.id, [{ target: 2, text: 'Más corta' }]);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(item.iteration, 2);
  assert.deepEqual(new Set(composing.map(({ agent }) => agent)), new Set(['productor']));
  assert.match(composing[1].prompt, /Más corta/);
  assert.deepEqual(Object.keys((composing[1].schema as { properties: { slides: { items: { properties: object } } } }).properties.slides.items.properties), ['kicker', 'title', 'body', 'note', 'source']);
  assert.equal(item.spec?.slides[1].title, 'Portada nueva');
  assert.equal(ctx.store.listPublications(item.id)[0].copy, copy, 'el copy no tenía anotación');
  assert.ok(ctx.store.listLearnings().some(({ text }) => text === 'Títulos cortos'));
  const folder = compositionFolder(ctx.config);
  assert.match(readFileSync(folder.deliveredFile(item.id, 1, 'lamina-2.html') as string, 'utf8'), /Qué delegar/, 'la versión anterior queda intacta');
  assert.match(readFileSync(folder.deliveredFile(item.id, 2, 'lamina-2.html') as string, 'utf8'), /Portada nueva/);
});

test('una corrección que solo toca el copy no vuelve a componer', async () => {
  const { ctx, composing } = world();
  const first = await make(ctx);
  const item = await correct(ctx, first.id, [{ target: 'copy', text: 'Más corto' }]);
  assert.deepEqual([item.status, item.iteration, item.assets], ['revision', 2, first.assets]);
  assert.equal(composing.length, 1);
  assert.ok(compositionFolder(ctx.config).delivery(item.id, 2), 'la versión nueva conserva su composición');
});

test('regenerar una lámina deja las demás como estaban, aunque el productor las haya tocado', async () => {
  const { ctx } = world((input, turn) => {
    if (turn === 1) return writeAll(input.writable);
    for (const number of [1, 2, 3, 4]) write(input.writable, number, `Tocada ${number}`);
    return { slides: proposal.slides.map((entry) => ({ ...entry, title: 'Otra' })), copies: proposal.copies, cta_word: proposal.cta_word, rules: [], revision: 'ok' };
  });
  const first = await make(ctx);
  lifecycle.regenerate(ctx, first.id, 3);
  await ctx.queue.work();
  const item = ctx.store.getItem(first.id) as Item;
  assert.equal(item.iteration, 2, item.error ?? '');
  assert.deepEqual(item.spec?.slides.map(({ title }) => title), ['La IA no piensa por ti', 'Qué delegar', 'Otra', 'Qué hace Squai']);
  const read = (file: string) => readFileSync(compositionFolder(ctx.config).deliveredFile(item.id, 2, file) as string, 'utf8');
  assert.match(read('lamina-3.html'), /Tocada 3/);
  for (const other of [1, 2, 4]) assert.doesNotMatch(read(`lamina-${other}.html`), /Tocada/);
});

test('volver a una versión dibuja su carpeta tal como se entregó, sin Claude', async () => {
  const { ctx, composing, rendered } = world((input, turn) => {
    writeAll(input.writable, `TOMA-${turn}`);
    return turn === 1 ? undefined : { slides: proposal.slides, copies: proposal.copies, cta_word: proposal.cta_word, rules: [], revision: 'ok', learning: '', learning_scope: 'formato' };
  });
  const { id } = await make(ctx);
  await correct(ctx, id, [{ target: 'general', text: 'Otra' }]);
  const before = composing.length;
  lifecycle.reproduceVersion(ctx, id, 1);
  await ctx.queue.work();
  const item = ctx.store.getItem(id) as Item;
  assert.deepEqual([item.status, item.iteration, composing.length], ['revision', 3, before]);
  assert.match(rendered.at(-1)?.html ?? '', /TOMA-1/);
});

test('una pieza de antes, hecha con plantilla, se corrige a partir de sus láminas', async () => {
  const { ctx, composing } = world((input, turn) => {
    if (turn === 1) return writeAll(input.writable);
    assert.match(readFileSync(join(input.writable, 'lamina-2.html'), 'utf8'), /Qué delegar/);
    return { slides: proposal.slides, copies: proposal.copies, cta_word: proposal.cta_word, rules: [], revision: 'ok', learning: '', learning_scope: 'formato' };
  });
  const { id } = await make(ctx);
  // Antes no había carpeta: la versión guardaba su plantilla y la app la dibujaba.
  compositionFolder(ctx.config).remove(id);
  ctx.store.sessions.forgetPiece(id);
  ctx.store.updateItem(id, { spec: { ...proposal, template: 'editorial.html' } });
  const item = await correct(ctx, id, [{ target: 'general', text: 'Más aire' }]);
  assert.equal(item.iteration, 2, item.error ?? '');
  assert.equal(composing.length, 2);
});

test('una pieza de antes, aprobada con su foto de Pexels, se compone con esa foto', async () => {
  const asked: string[] = [];
  const url = 'https://images.pexels.com/photos/1/a.jpeg';
  const composing: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    if (input.writable) composing.push(input);
    return input.writable ? {} : structuredClone(proposal);
  }, {}, { composes: true, photos: async (asked_) => { asked.push(asked_); return 'data:image/jpeg;base64,QUJD'; } });
  const { id } = ctx.store.createItem({ title: 'Con foto', format: 'post' });
  // Así la dejaba la preproducción cuando la propuesta elegía la foto.
  ctx.store.updateItem(id, { spec: { ...proposal, template: 'post-foto-squai.html', slides: [{ ...slide, title: 'La IA [[no piensa]] por ti', photo: url, align: 'left', position: 'center' }] } });
  ctx.store.setStatus(id, 'preproduccion', null);
  lifecycle.approve(ctx, id);
  while (await ctx.queue.work());
  const item = ctx.store.getItem(id) as Item;
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.deepEqual(asked, [url]);
  assert.equal(readFileSync(join(composing[0].writable as string, 'foto/lamina-1.jpg'), 'utf8'), 'ABC');
  assert.match(composing[0].prompt, /foto\/lamina-1\.jpg/);
});

test('si quien compone necesita una foto, otro encargo la busca en la web y a la carpeta solo llega la foto', async () => {
  const PEXELS = 'https://images.pexels.com/photos/7/b.jpeg';
  const answers = ['https://otro-sitio.test/foto.jpg', PEXELS];
  const searches: ExecutorInput[] = [];
  const seen: string[] = [];
  const { ctx, composing } = (() => {
    const composing: ExecutorInput[] = [];
    const env = setup(async (input) => {
      if (!input.writable && 'photo' in (input.schema as { properties: object }).properties) {
        searches.push(input);
        return { photo: answers[searches.length - 1] };
      }
      if (!input.writable) return structuredClone(proposal);
      composing.push(input);
      for (const que of ['una mesa vacía', 'una mesa vacía con luz de ventana']) seen.push(JSON.stringify(await use(input, 'buscar_foto', { que })));
      return {};
    }, {}, { composes: true, photos: async (url) => `data:image/jpeg;base64,${Buffer.from(url).toString('base64')}` });
    return { ...env, composing };
  })();
  const item = await make(ctx);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.deepEqual(searches.map(({ tools, writable, session }) => [tools, writable, session]), Array(2).fill([['WebSearch', 'WebFetch'], undefined, undefined]), 'la búsqueda no escribe en la carpeta ni sigue la conversación de quien compone');
  assert.match(searches[1].prompt, /una mesa vacía con luz de ventana/);
  assert.match(seen[0], /No apareció/, 'solo entran fotos de Pexels');
  assert.match(seen[1], /foto\/busqueda-1\.jpg/);
  const dir = composing[0].writable as string;
  assert.equal(readFileSync(join(dir, 'foto/busqueda-1.jpg'), 'utf8'), PEXELS);
  assert.match(readFileSync(join(dir, 'foto/fuentes.txt'), 'utf8'), new RegExp(PEXELS), 'queda de dónde salió');
});
