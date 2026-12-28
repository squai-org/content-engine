// Un carrusel se corrige por láminas: lo que la persona no nombró queda como estaba, y solo si pide rehacerlo cambian
// cuántas láminas son, su orden o su diseño (#220). El productor es de prueba; la cola, la carpeta y el hilo son los de verdad.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import type { Annotation, Card, ChannelKey, ConversationView, Item, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { activate, copies, login, setup, useTool } from './support.ts';

const COPY = 'Delegar empieza por decir qué esperas.';
const IDEAS = ['Portada', 'Primera idea', 'Segunda idea', 'Cierre'];
const slidesOf = (titles: string[]) => titles.map((title) => ({ kicker: '', title, body: '', note: '', source: '' }));
const file = (dir: string, number: number) => join(dir, `lamina-${number}.html`);
const page = (text: string, style = '') => `<!doctype html><html><head><link rel="stylesheet" href="comun.css"><style>${style}</style></head><body>${text}</body></html>`;
const compose = (dir: string, titles: string[], style = '') => titles.forEach((title, index) => writeFileSync(file(dir, index + 1), page(title, style)));

type Turn = { input: ExecutorInput; dir: string; turn: number };
type Producer = (turn: Turn) => object | void;

/** Un productor que entrega un carrusel de cuatro láminas con un estilo común; `correct` es lo que hace al corregir. */
function world(correct: Producer = () => {}, ideas = IDEAS) {
  const composing: ExecutorInput[] = [];
  const env = setup(async (input) => {
    const channels = [...(/Canales activos: ([^\n]+)/.exec(input.prompt)?.[1] ?? '').matchAll(/[\w-]+\/\w+/g)].map(([channel]) => channel);
    const written = { copies: channels.flatMap((channel) => copies(COPY, channel)), rules: [], slides: slidesOf(ideas), script: '' };
    if (!input.writable) return written;
    composing.push(input);
    input.onSession?.('sesion');
    const turn = composing.length;
    if (turn === 1) {
      writeFileSync(join(input.writable, 'comun.css'), 'body{color:navy}');
      compose(input.writable, ideas);
      return { revision: 'Lista.' };
    }
    return { ...written, revision: 'Lista.', cambia: 'todo', learning: '', learning_scope: 'formato', ...correct({ input, dir: input.writable, turn }) };
  }, {}, { composes: true });
  const { ctx } = env;
  const get = (id: string) => ctx.store.getItem(id) as Item;
  const work = async () => { while (await ctx.queue.work()); };
  return {
    ...env, composing, get, work,
    async make(channels?: ChannelKey[], seed: Partial<Item> = {}): Promise<Item> {
      const { id } = lifecycle.create(ctx, { title: 'Delegar', format: 'carrusel', ...seed }, channels);
      if (!ctx.store.latestJob(id)) lifecycle.requestRun(ctx, 'produce', id);
      await work();
      if (get(id).status === 'preproduccion') {
        lifecycle.approve(ctx, id);
        await work();
      }
      assert.equal(get(id).status, 'revision', get(id).error ?? '');
      return get(id);
    },
    async correct(id: string, ...annotations: Annotation[]): Promise<Item> {
      lifecycle.edit(ctx, id, { status: 'ajustes', annotations });
      await work();
      return get(id);
    },
    /** Un archivo de la composición de una versión, o null si no lo tiene. */
    delivered(id: string, name: string, iteration = get(id).iteration): string | null {
      const path = compositionFolder(ctx.config).deliveredFile(id, iteration, name);
      return path && readFileSync(path, 'utf8');
    },
    copyOf: (id: string, network = 'instagram') => ctx.store.listPublications(id).find((publication) => publication.network === network)?.copy,
    notices: (id: string) => ctx.store.listEvents(id).filter(({ kind }) => kind === 'aviso').map(({ detail }) => detail),
  };
}
const titles = ({ spec }: Item) => spec?.slides.map(({ title }) => title);

test('corregir una lámina no toca las demás, ni sus textos, ni el estilo que comparten, ni el copy de ningún canal', async () => {
  const { make, correct, delivered, copyOf, composing } = world(({ dir }) => {
    writeFileSync(join(dir, 'comun.css'), 'body{color:red}');
    compose(dir, ['Otra portada', 'Reescrita', 'Reescrita', 'Reescrito'], 'body{background:gold}');
    return { slides: slidesOf(['Otra portada', 'Reescrita', 'Reescrita', 'Reescrito']), copies: [...copies('Otro copy.', 'squai/instagram'), ...copies('Otro copy.', 'squai/linkedin')] };
  });
  const { id } = await make([{ profile_id: 'squai', network: 'instagram' }, { profile_id: 'squai', network: 'linkedin' }]);
  const item = await correct(id, { target: 1, text: 'Otra portada' });
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.deepEqual(titles(item), ['Otra portada', ...IDEAS.slice(1)]);
  assert.match(delivered(id, 'lamina-1.html') ?? '', /gold.*Otra portada/s);
  for (const name of ['lamina-2.html', 'lamina-3.html', 'lamina-4.html', 'comun.css']) assert.equal(delivered(id, name), delivered(id, name, 1), name);
  assert.deepEqual([copyOf(id), copyOf(id, 'linkedin')], [COPY, COPY]);
  assert.match(composing[1].prompt, /Solo cambia la lámina 1/);
});

test('si al corregir una lámina se cambió algo que usan las demás, vuelve a como estaba y quien compone mira otra vez la suya', async () => {
  const { make, correct, delivered, composing } = world(({ dir, turn }) => {
    if (turn > 2) return {};
    writeFileSync(join(dir, 'comun.css'), 'body{color:red}');
    writeFileSync(file(dir, 2), page('Primera idea', 'h1{}'));
  });
  const { id } = await make();
  await correct(id, { target: 2, text: 'Más aire' });
  assert.equal(composing.length, 3);
  assert.match(composing[2].prompt, /comun\.css[^\n]*como estaba/);
  assert.equal(delivered(id, 'comun.css'), 'body{color:navy}');
  assert.match(delivered(id, 'lamina-2.html') ?? '', /h1\{\}/);
});

test('corregir la primera lámina no cambia la medida del carrusel', async () => {
  const { make, correct, composing, rendered } = world(({ dir, turn }) => {
    if (turn === 2) writeFileSync(file(dir, 1), page('Portada').replace('<head>', '<head><meta name="size" content="1080x1080">'));
    if (turn === 3) writeFileSync(file(dir, 1), page('Portada', 'h1{}'));
  });
  const { id } = await make();
  const item = await correct(id, { target: 1, text: 'Más aire' });
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.match(composing[2].prompt, /1080×1350/);
  assert.deepEqual([rendered.at(-1)?.width, rendered.at(-1)?.height], [1080, 1350]);
});

const SHORT = ['Portada nueva', 'Cierre', 'Una sola idea'];
const restructured = (titles: string[], style = 'body{display:grid}'): Producer => ({ dir }) => {
  compose(dir, titles, style);
  return { cambia: 'estructura', slides: slidesOf(titles), copies: copies('Otro copy.', 'squai/instagram') };
};

test('rehacer el carrusel cambia cuántas láminas son, su orden y su diseño, conserva el copy y se puede volver', async () => {
  const { ctx, make, correct, delivered, copyOf, get, work } = world(restructured(SHORT));
  const { id } = await make();
  const item = await correct(id, { target: 'general', text: 'Reorganiza todo el carrusel en tres láminas' });
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.deepEqual([titles(item), item.assets.length], [SHORT, 3]);
  assert.equal(delivered(id, 'lamina-4.html'), null, 'la que sobra no se queda en la carpeta');
  assert.equal(copyOf(id), COPY);
  lifecycle.reproduceVersion(ctx, id, 1);
  await work();
  assert.deepEqual([titles(get(id)), get(id).assets.length], [IDEAS, 4]);
  for (const number of [1, 2, 3, 4]) assert.equal(delivered(id, `lamina-${number}.html`), delivered(id, `lamina-${number}.html`, 1));
});

test('si lo que cambió fue cuántas láminas son, se guardan los textos de esas láminas aunque se diga solo «composición»', async () => {
  const { make, correct } = world(({ dir }) => {
    compose(dir, SHORT);
    return { cambia: 'composicion', slides: slidesOf(SHORT) };
  });
  const { id } = await make();
  assert.deepEqual(titles(await correct(id, { target: 'general', text: 'Otra estructura' })), SHORT);
});

const many = (count: number) => Array.from({ length: count }, (_, index) => `Idea ${index + 1}`);

test('al corregir manda la cantidad que pide la persona, hasta lo que acepta la red', async () => {
  const { make, correct, composing } = world(({ dir, turn }) => {
    const titles = many(turn === 2 ? 11 : 10);
    compose(dir, titles);
    return { cambia: 'estructura', slides: slidesOf(titles) };
  });
  const { id } = await make();
  const item = await correct(id, { target: 'general', text: 'Hazlo lo más largo que se pueda' });
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(item.assets.length, 10, 'su sistema de diseño dice hasta 8');
  assert.match(composing[2].prompt, /Instagram[^\n]*10 láminas/);
});

test('el límite es el de cada red: un documento de LinkedIn admite más', async () => {
  const { make, correct } = world(restructured(many(12)));
  const { id } = await make([{ profile_id: 'squai', network: 'linkedin' }]);
  const item = await correct(id, { target: 'general', text: 'Doce láminas' });
  assert.deepEqual([item.status, item.assets.length], ['revision', 12], item.error ?? '');
});

test('un carrusel más corto que lo usual de la marca se sigue corrigiendo por láminas', async () => {
  const { make, correct } = world((turn) => {
    if (turn.turn === 2) return restructured(['Portada', 'Cierre'])(turn);
    writeFileSync(file(turn.dir, 2), page('Otro cierre'));
    return { cambia: 'texto', slides: slidesOf(['Portada', 'Otro cierre']) };
  });
  const { id } = await make();
  await correct(id, { target: 'general', text: 'Déjalo en dos' });
  const item = await correct(id, { target: 2, text: 'Otro cierre' });
  assert.deepEqual([item.status, titles(item)], ['revision', ['Portada', 'Otro cierre']], item.error ?? '');
});

test('quitar una lámina citada se confirma para todo el carrusel y queda dicho que son menos', async () => {
  const left = IDEAS.filter((_, index) => index !== 2);
  const { make, ask, confirm, work, api, notices } = await thread(restructured(left, ''));
  const { id } = await make();
  const card = await ask('proponer_ajuste', { pieza: id, indicacion: 'Quita la tercera', laminas: [] }, [{ kind: 'pieza', id, slide: 3 }]);
  assert.equal(card.summary.title, 'Ajustar todo el carrusel «Delegar»');
  await confirm(card);
  await work();
  const item = (await api('GET', `items/${id}`)).body as ItemView;
  assert.deepEqual(titles(item), left, item.error ?? '');
  assert.deepEqual(notices(id), ['El carrusel pasó de 4 a 3 láminas.']);
});

test('una anotación a mano sobre una lámina todavía deja quitarla', async () => {
  const left = IDEAS.filter((_, index) => index !== 2);
  const { make, correct, notices } = world(restructured(left, ''));
  const { id } = await make();
  const item = await correct(id, { target: 3, text: 'Quítala' });
  assert.deepEqual(titles(item), left, item.error ?? '');
  assert.deepEqual(notices(id), ['El carrusel pasó de 4 a 3 láminas.']);
});

test('anotar la única lámina de un post corrige la pieza entera, también lo que sus archivos comparten', async () => {
  const { make, correct, delivered } = world(({ dir }) => {
    writeFileSync(join(dir, 'comun.css'), 'body{color:gold}');
    compose(dir, ['Portada']);
    return { cambia: 'composicion', slides: slidesOf(['Portada']) };
  }, ['Portada']);
  const { id } = await make(undefined, { format: 'post' });
  const item = await correct(id, { target: 1, text: 'Letra dorada' });
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(delivered(id, 'comun.css'), 'body{color:gold}');
});

/** El hilo de Squai: la persona pide, el coordinador usa una herramienta y la tarjeta se confirma aparte. */
async function thread(correct?: Producer) {
  const env = world(correct);
  const { ctx } = env;
  activate(ctx);
  const produce = ctx.executor;
  let turn: [string, Record<string, unknown>];
  const prompts: string[] = [];
  const answers: string[] = [];
  ctx.executor = async (input) => {
    if (input.agent !== 'coordinador') return produce(input);
    prompts.push(input.prompt);
    answers.push(JSON.stringify(await useTool(input, ...turn).catch((error: Error) => ({ error: error.message }))));
    return { respuesta: 'Listo.', piezas: [] };
  };
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(`/api/${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return {
    ...env, app, cookie, api, prompts, answers,
    /** La tarjeta que deja el pedido, o null si la herramienta lo rechazó. */
    async ask(tool: string, args: Record<string, unknown>, refs: unknown[] = []) {
      turn = [tool, args];
      const { status, body } = await api('POST', 'profiles/squai/conversations', { text: 'Un cambio', key: crypto.randomUUID(), refs });
      assert.equal(status, 201, JSON.stringify(body));
      await ctx.queue.work('chat');
      const { messages } = (await api('GET', `profiles/squai/conversations/${(body as ConversationView).id}`)).body as ConversationView;
      return (messages.flatMap(({ cards }) => cards).at(-1) as Extract<Card, { type: 'propuesta' }>) ?? null;
    },
    confirm: (card: { id: string }) => api('POST', `profiles/squai/proposals/${card.id}/confirm`),
  };
}

test('antes de producir, la tarjeta no promete lo que todavía no puede cumplir', async () => {
  const { ask, ctx, get } = await thread();
  const { id } = lifecycle.create(ctx, { title: 'Delegar', format: 'carrusel' });
  ctx.store.updateItem(id, { spec: { ...get(id).spec, slides: slidesOf(IDEAS) } as Item['spec'] });
  ctx.store.setStatus(id, 'idea', null);
  const card = await ask('proponer_ajuste', { pieza: id, indicacion: 'Portada más corta', laminas: [1] });
  assert.equal(get(id).status, 'idea');
  assert.match(card.summary.detail, /Queda como indicación para la lámina 1 al producirla/);
  assert.doesNotMatch(card.summary.detail, /siguen igual\. La marca y las demás piezas, también/);
});

test('desde el hilo, «cambia solo la portada» dice qué no se toca y corrige esa lámina', async () => {
  const { make, ask, confirm, get, work, delivered } = await thread(({ dir }) => compose(dir, IDEAS, 'body{background:gold}'));
  const { id } = await make();
  const card = await ask('proponer_ajuste', { pieza: id, indicacion: 'Fondo dorado', laminas: [1] });
  assert.equal(card.summary.title, 'Ajustar la lámina 1 de «Delegar»');
  assert.match(card.summary.detail, /Las demás láminas y el copy siguen igual/);
  await confirm(card);
  assert.deepEqual(get(id).annotations, [{ target: 1, text: 'Fondo dorado', scoped: true }]);
  await work();
  assert.match(delivered(id, 'lamina-1.html') ?? '', /gold/);
  assert.equal(delivered(id, 'lamina-2.html'), delivered(id, 'lamina-2.html', 1));
});

test('el productor no puede ampliar a todo el carrusel un cambio confirmado solo para la portada', async () => {
  const { make, ask, confirm, work, api } = await thread(restructured(SHORT));
  const { id } = await make();
  const card = await ask('proponer_ajuste', { pieza: id, indicacion: 'Otra portada', laminas: [1] });
  assert.equal((await confirm(card)).status, 200);
  await work();
  const item = (await api('GET', `items/${id}`)).body as ItemView;
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.deepEqual(titles(item), ['Portada nueva', ...IDEAS.slice(1)]);
  assert.equal(item.assets.length, 4);
  assert.equal(item.publications?.[0].copy, COPY);
});

test('desde el hilo, «reorganiza todo el carrusel» avisa de que puede cambiar cuántas láminas son y su orden', async () => {
  const { make, ask, confirm, get, work } = await thread(restructured(SHORT));
  const { id } = await make();
  const card = await ask('proponer_ajuste', { pieza: id, indicacion: 'Reorganiza todo el carrusel', laminas: [] });
  assert.equal(card.summary.title, 'Ajustar todo el carrusel «Delegar»');
  assert.match(card.summary.detail, /cuántas láminas son y su orden/);
  await confirm(card);
  await work();
  assert.deepEqual(titles(get(id)), SHORT);
});

test('un ajuste local no arrastra una anotación pendiente de otro destino', async () => {
  const { make, api, ask, answers } = await thread();
  const { id } = await make();
  const annotations = [{ target: 'copy', text: 'Quiero otro copy' }];
  assert.equal((await api('PATCH', `items/${id}`, { annotations })).status, 200);
  assert.equal(await ask('proponer_ajuste', { pieza: id, indicacion: 'Otra portada', laminas: [1] }), null);
  assert.match(answers.at(-1) ?? '', /anotaciones pendientes/);
  assert.deepEqual(((await api('GET', `items/${id}`)).body as ItemView).annotations, annotations);
});

test('una lámina que la pieza no tiene no se propone', async () => {
  const { make, ask, answers } = await thread();
  const { id } = await make();
  for (const laminas of [[5], [0], [1.5], 'dos']) {
    assert.equal(await ask('proponer_ajuste', { pieza: id, indicacion: 'Más aire', laminas }), null);
    assert.match(answers.at(-1) ?? '', /tiene 4 láminas/);
  }
});

test('la persona cita la lámina que mira y el coordinador sabe cuál es; una que no existe se rechaza', async () => {
  const { make, ask, api, prompts } = await thread();
  const { id } = await make();
  await ask('proponer_ajuste', { pieza: id, indicacion: 'Más aire', laminas: [3] }, [{ kind: 'pieza', id, slide: 3 }]);
  assert.match(prompts[0], /"lamina_citada":3/);
  const [{ id: open }] = (await api('GET', 'profiles/squai/conversations')).body as { id: string }[];
  const { messages } = (await api('GET', `profiles/squai/conversations/${open}`)).body as ConversationView;
  assert.equal(messages[0].refs[0].slide, 3);
  for (const slide of [0, 5, 'uno']) {
    const { status } = await api('POST', 'profiles/squai/conversations', { text: 'x', key: crypto.randomUUID(), refs: [{ kind: 'pieza', id, slide }] });
    assert.equal(status, 400, String(slide));
  }
});

test('cada versión que se ve distinta guarda sus láminas para compararlas; un cambio de copy no suma otra', async () => {
  const { ctx, make, correct, api, get } = await thread(({ dir, turn }) => {
    if (turn === 3) throw new Error('Sin cupo');
    compose(dir, IDEAS, 'body{background:gold}');
  });
  const { id } = await make();
  await correct(id, { target: 'copy', text: 'Más corto' });
  await correct(id, { target: 2, text: 'Fondo dorado' });
  const looks = async () => ((await api('GET', `items/${id}`)).body as ItemView).looks ?? [];
  const seen = async () => (await looks()).map(({ iteration, usable, assets }) => [iteration, usable, assets.map((asset) => /gold/.test(readFileSync(mediaFolder(ctx.config).path(asset), 'utf8')))]);
  const both = [[2, true, [false, false, false, false]], [3, true, [false, true, false, false]]];
  assert.deepEqual(await seen(), both);
  lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 3, text: 'Falla' }] });
  await ctx.queue.work();
  assert.equal(get(id).iteration, 3);
  assert.deepEqual(await seen(), both, 'un intento que falla no se lleva las anteriores');
});

/** Un JPG mínimo con una marca para reconocerlo dentro del documento. */
const jpg = (tag: string) => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0, tag.length + 2]), Buffer.from(tag),
  Buffer.from([0xff, 0xc0, 0, 17, 8, 5, 70, 4, 56, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]),
]);

test('el documento que recibirá LinkedIn se abre desde la pieza, con las láminas de ahora en su orden', async () => {
  const { ctx, make, app, cookie, api } = await thread();
  const { id, assets } = await make([{ profile_id: 'squai', network: 'linkedin' }]);
  assets.forEach((asset, index) => writeFileSync(mediaFolder(ctx.config).path(asset), jpg(`pagina-${index + 1}`)));
  const response = await app.request(`/api/items/${id}/documento.pdf`, { headers: { cookie } });
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  const pdf = Buffer.from(await response.arrayBuffer()).toString('latin1');
  assert.match(pdf, /^%PDF-/);
  assert.deepEqual(pdf.match(/pagina-\d/g), ['pagina-1', 'pagina-2', 'pagina-3', 'pagina-4']);
  assert.equal((await app.request(`/api/items/${id}/documento.pdf`)).status, 401);
  const post = lifecycle.create(ctx, { title: 'Un post', format: 'post' });
  assert.equal((await api('GET', `items/${post.id}/documento.pdf`)).status, 404);
});

test('un carrusel con más láminas de las que admite una red no se programa ahí, y se dice por qué', async () => {
  const { ctx, make, correct, api } = await thread(restructured(many(12)));
  ctx.store.saveChannel('squai', 'linkedin', ctx.store.getChannel('squai', 'instagram')!);
  const { id } = await make([{ profile_id: 'squai', network: 'linkedin' }]);
  await correct(id, { target: 'general', text: 'Doce láminas' });
  const blocked = async () => ((await api('GET', `items/${id}/output`)).body as { blocked: string | null }).blocked;
  assert.equal(await blocked(), null);
  lifecycle.activateChannel(ctx, id, 'squai', 'instagram');
  lifecycle.editPublication(ctx, id, 'squai', 'instagram', { copy: COPY });
  assert.equal(await blocked(), 'Instagram admite hasta 10 láminas y el carrusel tiene 12.');
});

test('la actualización 220 enseña al coordinador a distinguir una lámina de todo el carrusel, una sola vez, y se puede deshacer', () => {
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 220);
  const { ctx } = setup(async () => null, {}, { updates: [201, 219] });
  const read = () => readFileSync(join(ctx.workspace.root, '.claude/agents/coordinador.md'), 'utf8');
  const before = read();
  applyWorkspaceUpdates(ctx, update);
  const after = read();
  assert.ok(after.startsWith(before.trimEnd()), 'lo que ya decía sigue igual');
  for (const word of ['`laminas`', '`lamina_citada`', '`corregir_texto`']) assert.ok(after.includes(word), word);
  applyWorkspaceUpdates(ctx, update);
  assert.equal(read(), after);
  revertWorkspaceUpdate(ctx, 220);
  assert.equal(read(), before);
});
