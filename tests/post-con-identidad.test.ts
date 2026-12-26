// Un post nace de la identidad de su perfil: el productor escribe los textos, compone en la carpeta de la pieza y corrige
// ahí. Una plantilla es un punto de partida, nunca un requisito, y lo que se cambia en una pieza se queda en ella.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import type { Context } from '../src/server/context.ts';
import { type Annotation, type Card, type ConversationView, type Item, type ItemView, resourceKey } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import * as profiles from '../src/server/profiles.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { activate, copies, login, setup, useTool } from './support.ts';

const TEXTS = { kicker: '', title: 'Delegar no es soltar', body: 'Pide el resultado, no los pasos.' };
const COPY = 'Delegar empieza por decir qué esperas.';
/** Lo que responde el productor cuando escribe: los textos de la lámina y el copy de cada cuenta. */
const written = (channel: string, slide: object = TEXTS) => ({ copies: copies(COPY, channel), cta_word: '', rules: [], slides: [slide], script: '' });
const page = (text: string, style = '') => `<!doctype html><html><head><style>${style}</style></head><body>${text}</body></html>`;
const textOf = ({ kicker, title, body }: typeof TEXTS) => [kicker, title, body].filter(Boolean).join(' ');

type Turn = { input: ExecutorInput; dir: string; turn: number };

/** Un productor que escribe siempre los mismos textos y compone lo que diga `compose`. */
function world(compose: (turn: Turn) => object | void = ({ dir }) => writeFileSync(join(dir, 'lamina-1.html'), page(textOf(TEXTS))), slide?: object) {
  const writing: ExecutorInput[] = [];
  const composing: ExecutorInput[] = [];
  const env = setup(async (input) => {
    const channel = /Canales activos: ([\w-]+\/\w+)/.exec(input.prompt)?.[1] ?? 'squai/instagram';
    if (!input.writable) {
      writing.push(input);
      return written(channel, slide);
    }
    composing.push(input);
    input.onSession?.('sesion');
    const answer = compose({ input, dir: input.writable, turn: composing.length });
    return 'slides' in (input.schema as { properties: object }).properties ? { ...written(channel, slide), revision: 'Lista.', ...answer } : (answer ?? {});
  }, {}, { composes: true });
  const { ctx } = env;
  const get = (id: string) => ctx.store.getItem(id) as Item;
  const work = async () => { while (await ctx.queue.work()); };
  return {
    ...env, writing, composing, get, work,
    async make(input: Partial<Item> = {}): Promise<Item> {
      const { id } = lifecycle.create(ctx, { title: 'Delegar', format: 'post', ...input });
      if (!ctx.store.latestJob(id)) lifecycle.requestRun(ctx, 'produce', id);
      await work();
      if (get(id).status === 'preproduccion') {
        lifecycle.approve(ctx, id);
        await work();
      }
      return get(id);
    },
    async correct(id: string, ...annotations: Annotation[]): Promise<Item> {
      lifecycle.edit(ctx, id, { status: 'ajustes', annotations });
      await work();
      return get(id);
    },
    delivered: (id: string, file: string, iteration = get(id).iteration) => readFileSync(compositionFolder(ctx.config).deliveredFile(id, iteration, file) as string, 'utf8'),
  };
}

/** Un perfil con su marca escrita y sin una sola plantilla. */
function withoutTemplates(ctx: Context): string {
  const { id } = profiles.create(ctx, { name: 'Acme', type: 'empresa' });
  const files = ctx.workspace.profile(id);
  files.write('bases', 'sistema-de-diseno.md', `${files.read('bases', 'sistema-de-diseno.md')}\n\nFondo crema, una sola idea por imagen.\n`, 'archivos');
  files.write('bases', 'estrategia.md', '# Estrategia\n\nHablar de delegar a dueños de pymes.\n', 'archivos');
  assert.deepEqual(files.templatesFor({ format: 'post' }), []);
  return id;
}

test('un perfil sin plantillas produce su post desde la marca, la estrategia y los recursos', async () => {
  const { ctx, make, composing } = world();
  const profile_id = withoutTemplates(ctx);
  const item = await make({ profile_id });
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(item.assets.length, 1);
  const [{ prompt, writable }] = composing;
  assert.match(prompt, /Fondo crema, una sola idea por imagen/);
  assert.match(prompt, /Hablar de delegar a dueños de pymes/);
  assert.ok(!existsSync(join(writable as string, 'plantillas')));
  assert.doesNotMatch(prompt, /plantillas\//, 'no se le habla de una plantilla que no existe');
});

test('un post no tiene que llevar título: lo que dice y dónde lo dice lo decide quien lo crea', async () => {
  const { ctx, make, writing } = world(({ dir }) => writeFileSync(join(dir, 'lamina-1.html'), page('Pide el resultado.')), { title: '', body: 'Pide el resultado.', note: '', source: '' });
  const item = await make();
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(writing.length, 1, 'no se le pide otra vez');
  assert.deepEqual(ctx.store.listEvents(item.id).filter(({ kind }) => kind === 'aviso'), []);
});

test('la propuesta solo lleva textos: ni plantilla, ni foto, ni cómo se acomodan', async () => {
  const { make, writing } = world(undefined, { ...TEXTS, note: '', source: '', photo: 'https://images.pexels.com/photos/1/a.jpeg', align: 'left', position: 'center' });
  const item = await make();
  const { slides, ...rest } = (writing[0].schema as { properties: { slides: { items: { properties: object } }; template?: unknown } }).properties;
  assert.deepEqual(Object.keys(slides.items.properties), ['kicker', 'title', 'body', 'note', 'source']);
  assert.ok(!('template' in rest));
  assert.doesNotMatch(writing[0].prompt, /`align`|Templates disponibles/);
  assert.deepEqual(item.spec?.slides, [{ ...TEXTS, note: '', source: '' }], 'lo que no se pidió no se guarda');
});

const sized = (width: number, height: number, text = textOf(TEXTS)) =>
  `<!doctype html><html><head><meta name="size" content="${width}x${height}"></head><body>${text}</body></html>`;

test('la composición dice cuánto mide, dentro de lo que acepta la red', async () => {
  const { rendered, make, composing } = world(({ dir, turn }) => writeFileSync(join(dir, 'lamina-1.html'), turn === 1 ? sized(1080, 1920) : sized(1080, 1080)));
  const item = await make();
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(composing.length, 2);
  assert.match(composing[1].prompt, /1080×1920[^\n]*Instagram/, 'se le dice qué no acepta la red');
  assert.deepEqual([rendered.at(-1)?.width, rendered.at(-1)?.height], [1080, 1080]);
});

test('sin decirlo mide lo de siempre, y una red sin ese límite no lo impone', async () => {
  const usual = world();
  await usual.make();
  assert.deepEqual([usual.rendered.at(-1)?.width, usual.rendered.at(-1)?.height], [1080, 1350]);
  const tall = world(({ dir }) => writeFileSync(join(dir, 'lamina-1.html'), sized(1080, 1920)));
  const { id } = lifecycle.create(tall.ctx, { title: 'Delegar', format: 'post' }, [{ profile_id: 'squai', network: 'linkedin' }]);
  await tall.work();
  assert.equal(tall.get(id).status, 'revision', tall.get(id).error ?? '');
  assert.deepEqual([tall.rendered.at(-1)?.width, tall.rendered.at(-1)?.height], [1080, 1920]);
});

const SVG = (color: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="${color}"/></svg>`);
const upload = (name: string, bytes: Buffer) => ({ name, kind: 'svg' as const, mime: 'image/svg+xml', bytes });

test('los recursos que pide la persona llegan a quien compone, también una versión distinta de la que tiene la pieza', async () => {
  const { ctx, make, work, composing } = world();
  const { resources } = ctx.workspace.profile('squai');
  const [first] = resources.save([upload('Sello.svg', SVG('red'))] as never);
  const item = await make();
  const [second] = resources.save([upload('Sello.svg', SVG('blue'))] as never, first.id);
  lifecycle.edit(ctx, item.id, { status: 'ajustes', annotations: [{ target: 'general', text: `Junta recurso:${resourceKey(first)} con recurso:${resourceKey(second)}` }] });
  lifecycle.keepCited(ctx, item.id);
  await work();
  const { prompt, writable } = composing.at(-1) as ExecutorInput;
  for (const [resource, color] of [[first, 'red'], [second, 'blue']] as const) {
    const path = new RegExp(`^- \`([^\`]+)\`.*Es \`recurso:${resourceKey(resource)}\``, 'm').exec(prompt)?.[1];
    assert.ok(path, `no se dice dónde está ${resourceKey(resource)}`);
    assert.match(readFileSync(join(writable as string, path), 'utf8'), new RegExp(color));
  }
});

test('con una foto propia también se ofrecen las plantillas que no llevan foto', async () => {
  const { ctx, work, composing } = world();
  const { id } = lifecycle.create(ctx, { title: 'Delegar', format: 'post' });
  ctx.store.updateItem(id, { footage: 'foto-prueba.jpg' });
  mkdirSync(mediaFolder(ctx.config).root, { recursive: true });
  writeFileSync(mediaFolder(ctx.config).path('foto-prueba.jpg'), 'foto');
  await work();
  assert.match(composing[0]?.prompt ?? '', /foto\/persona\.jpg/, ctx.store.getItem(id)?.error ?? '');
  const offered = readdirSync(join(composing[0].writable as string, 'plantillas')).sort();
  assert.deepEqual(offered, ctx.workspace.profile('squai').templatesFor({ format: 'post' }).map(({ name }) => name).sort());
});

test('lo que no se pudo hacer se le dice a la persona, con el motivo y otra salida', async () => {
  const why = 'Pediste un código QR que se pueda escanear y aquí no hay con qué generarlo. Puedes subir su imagen y la pongo.';
  const { ctx, make } = world(({ dir }) => {
    writeFileSync(join(dir, 'lamina-1.html'), page(textOf(TEXTS)));
    return { revision: 'Lista.', no_se_pudo: why };
  });
  const item = await make();
  assert.equal(item.status, 'revision');
  assert.ok(ctx.store.listEvents(item.id).some(({ kind, detail }) => kind === 'aviso' && detail === why));
});

const FROM_TEMPLATE = (dir: string) => readFileSync(join(dir, 'plantillas/editorial.html'), 'utf8').replaceAll(/\{\{\w+\}\}/g, '').replace('</body>', `${textOf(TEXTS)}</body>`);

test('cambiar la composición conserva el mensaje, aunque quien compone lo reescriba', async () => {
  const { make, correct, delivered } = world(({ dir, turn }) => {
    writeFileSync(join(dir, 'lamina-1.html'), page(textOf(TEXTS), turn === 1 ? '' : 'body{background:navy}'));
    if (turn > 1) return { cambia: 'composicion', slides: [{ ...TEXTS, title: 'Otro titular' }], copies: copies('Otro copy.', 'squai/instagram') };
  });
  const { id, spec } = await make();
  const item = await correct(id, { target: 'general', text: 'Cambia la composición: fondo azul' });
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.deepEqual(item.spec?.slides, spec?.slides);
  assert.match(delivered(id, 'lamina-1.html'), /navy/);
});

test('si al cambiar la composición se pierde el mensaje, se le dice a quien compone', async () => {
  const { make, correct, composing } = world(({ dir, turn }) => {
    writeFileSync(join(dir, 'lamina-1.html'), page(turn === 2 ? 'Otro titular' : textOf(TEXTS)));
    if (turn > 1) return { cambia: 'composicion', slides: [{ ...TEXTS, title: 'Otro titular', body: '' }] };
  });
  const { id } = await make();
  await correct(id, { target: 'general', text: 'Cambia la composición' });
  assert.equal(composing.length, 3);
  assert.match(composing[2].prompt, /no muestra el texto «Delegar no es soltar»/);
});

test('cambiar el texto parte de la composición que la persona tiene en pantalla', async () => {
  const { make, correct, delivered, composing } = world(({ dir, turn }) => {
    const file = join(dir, 'lamina-1.html');
    if (turn === 1) return writeFileSync(file, page(textOf(TEXTS), 'body{background:navy}'));
    writeFileSync(file, readFileSync(file, 'utf8').replace(TEXTS.title, 'Soltar no es delegar'));
    return { cambia: 'texto', slides: [{ ...TEXTS, title: 'Soltar no es delegar' }] };
  });
  const { id } = await make();
  const item = await correct(id, { target: 'general', text: 'Cambia el texto: Soltar no es delegar' });
  assert.equal(item.spec?.slides[0].title, 'Soltar no es delegar');
  assert.match(delivered(id, 'lamina-1.html'), /navy.*Soltar no es delegar/s);
  assert.match(composing[1].prompt, /`cambia`/);
});

test('tres correcciones seguidas de un post que nació de una plantilla, y vuelta a la primera', async () => {
  const looks = ['', 'body{background:navy}', 'body{background:navy;font-size:80px}', 'body{display:grid}'];
  const { ctx, make, correct, delivered, work, get } = world(({ dir, turn }) =>
    writeFileSync(join(dir, 'lamina-1.html'), FROM_TEMPLATE(dir).replace('</body>', `<style>${looks[turn - 1] ?? ''}</style></body>`)));
  const other = await make({ title: 'Otra pieza' });
  const files = ctx.workspace.profile('squai');
  const before = files.templatesFor({ format: 'post' }).map(({ name }) => files.read('templates', name));
  const untouched = delivered(other.id, 'lamina-1.html');
  const { id } = await make();
  const first = delivered(id, 'lamina-1.html');
  for (const text of ['Fondo azul', 'Letra más grande', 'Otra estructura, sin la plantilla']) await correct(id, { target: 'general', text });
  assert.equal(get(id).iteration, 4, get(id).error ?? '');
  assert.equal(new Set([1, 2, 3, 4].map((iteration) => delivered(id, 'lamina-1.html', iteration))).size, 4, 'cada versión guarda su composición');
  lifecycle.reproduceVersion(ctx, id, 1);
  await work();
  assert.equal(get(id).status, 'revision', get(id).error ?? '');
  assert.equal(get(id).iteration, 5);
  assert.equal(delivered(id, 'lamina-1.html'), first);
  assert.deepEqual(files.templatesFor({ format: 'post' }).map(({ name }) => files.read('templates', name)), before, 'ninguna plantilla cambió');
  assert.equal(delivered(other.id, 'lamina-1.html'), untouched, 'la otra pieza sigue igual');
});

/** El hilo de un perfil: la persona pide y el coordinador usa una herramienta; el resto lo hace el productor de `world`. */
async function thread(compose?: (turn: Turn) => object | void) {
  const env = world(compose);
  const { ctx } = env;
  activate(ctx);
  const produce = ctx.executor;
  let turn: [string, Record<string, unknown>];
  const answers: string[] = [];
  ctx.executor = async (input) => {
    if (input.agent !== 'coordinador') return produce(input);
    answers.push(JSON.stringify(await useTool(input, ...turn).catch((error: Error) => ({ error: error.message }))));
    return { respuesta: 'Listo.', piezas: [] };
  };
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: unknown) =>
    (await app.request(`/api/${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json();
  let path = 'profiles/squai/conversations';
  const cards = async () => ((await api('GET', path)) as ConversationView).messages.flatMap((message) => message.cards) as Extract<Card, { type: 'propuesta' }>[];
  /** Pide algo y confirma la tarjeta que sale. */
  const ask = async (text: string, tool: string, args: Record<string, unknown>) => {
    turn = [tool, args];
    const started = path.split('/').length > 3;
    const sent = (await api('POST', started ? `${path}/messages` : path, { text, key: crypto.randomUUID() })) as ConversationView;
    path = `profiles/squai/conversations/${sent.id}`;
    await ctx.queue.work('chat');
    const card = (await cards()).at(-1);
    if (card?.status !== 'propuesta') return null;
    await api('POST', `profiles/squai/proposals/${card.id}/confirm`);
    return (await cards()).at(-1);
  };
  return { ...env, api, ask, cards, answers };
}

test('pedido desde el hilo: la tarjeta cuenta cómo va la pieza y abre su imagen y su copy en el perfil correcto', async () => {
  const why = 'No hay con qué generar el código QR. Sube su imagen y la pongo.';
  const { ctx, clock, api, ask, cards, work } = await thread(({ dir, turn }) => {
    writeFileSync(join(dir, 'lamina-1.html'), page(textOf(TEXTS), turn === 1 ? '' : 'body{background:navy}'));
    if (turn > 1) return { cambia: 'composicion', no_se_pudo: why };
  });
  ctx.store.updateHook('aprobar-preproduccion', { enabled: true });
  const { id } = ctx.store.createItem({ title: 'Delegar', format: 'post' });
  const produced = await ask('Produce el post de delegar', 'proponer_produccion', { pieza: id });
  assert.deepEqual([produced?.work?.busy, produced?.copy], [true, null], 'mientras trabaja no hay qué revisar');
  await work();
  const ready = (await cards())[0];
  assert.deepEqual([ready.work, ready.piece?.status], [{ busy: false, error: null, notices: [] }, 'revision']);
  assert.deepEqual(ready.copy, { profile_id: 'squai', network: 'instagram', number: 1 });
  const seen = (await api('GET', `items/${id}`)) as ItemView;
  assert.equal(seen.assets.length, 1);
  assert.deepEqual(seen.active_channels.map(({ profile_name, network }) => [profile_name, network]), [['Squai', 'instagram']]);

  clock.advance(60_000);
  await ask('Fondo azul y un código QR', 'proponer_ajuste', { pieza: id, indicacion: 'Fondo azul y un código QR' });
  await work();
  const [first, second] = await cards();
  assert.deepEqual(first.work?.notices, [], 'el aviso es de quien lo causó');
  assert.deepEqual(second.work?.notices, [why]);
});

test('desde el hilo se vuelve a la primera imagen, y la de ahora no se pierde', async () => {
  const { make, correct, ask, work, get, delivered, answers } = await thread(({ dir, turn }) =>
    writeFileSync(join(dir, 'lamina-1.html'), page(textOf(TEXTS), `body{order:${turn}}`)));
  const { id } = await make();
  for (const text of ['Otra', 'Otra más']) await correct(id, { target: 'general', text });
  assert.equal(get(id).iteration, 3);
  assert.equal(await ask('Vuelve a la novena', 'proponer_version_visual', { pieza: id, version: 9 }), null);
  assert.match(answers.at(-1) ?? '', /versiones 1, 2 y 3/);
  const card = await ask('Vuelve a la primera', 'proponer_version_visual', { pieza: id, version: 1 });
  assert.match(card?.summary.title ?? '', /versión 1/);
  await work();
  assert.equal(get(id).iteration, 4);
  assert.equal(delivered(id, 'lamina-1.html'), delivered(id, 'lamina-1.html', 1));
  assert.match(delivered(id, 'lamina-1.html', 3), /order:3/);
  await ask('Vuelve a la anterior', 'proponer_version_visual', { pieza: id, version: 0 });
  await work();
  assert.equal(delivered(id, 'lamina-1.html'), delivered(id, 'lamina-1.html', 3));
});

test('la anterior es la que se veía distinta: un cambio de copy no cuenta', async () => {
  const { make, correct, ask, work, delivered, get } = await thread(({ dir, turn }) =>
    writeFileSync(join(dir, 'lamina-1.html'), page(textOf(TEXTS), `body{order:${turn}}`)));
  const { id } = await make();
  await correct(id, { target: 'general', text: 'Otra' });
  await correct(id, { target: 'copy', text: 'Más corto' });
  assert.equal(get(id).iteration, 3);
  await ask('Vuelve a la imagen anterior', 'proponer_version_visual', { pieza: id, version: 0 });
  await work();
  assert.equal(delivered(id, 'lamina-1.html'), delivered(id, 'lamina-1.html', 1));
});

test('la actualización 219 quita la plantilla como primer paso, aclara la guía de foto y enseña al coordinador, sin tocar lo demás', () => {
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 219);
  const { ctx } = setup(async () => null, {}, { updates: [201] });
  const at = (path: string) => join(ctx.workspace.root, path);
  const read = (path: string) => readFileSync(at(path), 'utf8');
  const design = '.claude/skills/diseno-pieza/SKILL.md';
  const photo = 'bases/perfiles/squai/skills/post-foto-squai/SKILL.md';
  const before = [read(design), read(photo)];
  applyWorkspaceUpdates(ctx, update);
  assert.doesNotMatch(read(design), /Elige el template|revisa los templates/);
  assert.match(read(design), /si ninguna sirve, compón sin ella/);
  assert.equal(read(design).split('\n').length, before[0].split('\n').length, 'los demás pasos quedan igual');
  assert.match(read(photo), /^# .+\r?\n\r?\n## Cómo se usa esta guía/m);
  assert.ok(read(photo).includes(before[1].split(/^# .+$/m)[1]), 'la guía sigue entera');
  assert.match(read('.claude/agents/coordinador.md'), /proponer_version_visual/);
  const applied = [read(design), read(photo)];
  applyWorkspaceUpdates(ctx, update);
  assert.deepEqual([read(design), read(photo)], applied, 'aplicarla otra vez no repite nada');
  revertWorkspaceUpdate(ctx, 219);
  assert.deepEqual([read(design), read(photo)], before);
});
