// Las plantillas reutilizables (#221): se guardan desde una pieza, se citan por su versión y llegan a quien compone con su
// contexto y su muestra. El dibujo es de mentira; el recorrido con navegador está en plantillas-reutilizables-navegador.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Context } from '../src/server/context.ts';
import type { Card, Item, Job } from '../src/server/domain.ts';
import { designFile, isDesign, linksOf, partsOf, sheetOf, templateCites, unpack } from '../src/server/plantillas.ts';
import { confirm, propose } from '../src/server/proposals.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { copies, setup } from './support.ts';

const slide = (text: string, color = '#fff') => `<!doctype html><html><head><link rel="stylesheet" href="estilos/base.css"></head><body style="background:${color}"><p>${text}</p></body></html>`;
const CONTEXT = 'Sirve para una idea con contraste. No la uses para datos.';

type Turn = { input: ExecutorInput; dir: string; turn: number };
function world(compose: (turn: Turn) => object | void | Promise<object | void>) {
  const composing: ExecutorInput[] = [];
  const env: ReturnType<typeof setup> = setup(async (input) => {
    const channel = /Canales activos: ([\w-]+\/\w+)/.exec(input.prompt)?.[1] ?? 'squai/instagram';
    const slides = env.ctx.store.listItems().some(({ format }) => format === 'carrusel') ? ['Uno', 'Dos', 'Tres', 'Cuatro'] : ['Uno'];
    const written = { copies: [{ ...copies('Copy')[0], channel }], rules: [], script: '', slides: slides.map((title) => ({ title, body: '', note: '', source: '' })) };
    if (!input.writable) return written;
    composing.push(input);
    input.onSession?.('sesion');
    const answer = await compose({ input, dir: input.writable, turn: composing.length });
    return 'slides' in (input.schema as { properties: object }).properties ? { ...written, revision: '', no_se_pudo: '', ...answer } : { revision: '', no_se_pudo: '', ...answer };
  }, {}, { composes: true });
  const { ctx } = env;
  // La producción la pide la prueba.
  ctx.store.updateHook('producir-propuesta', { enabled: false });
  ctx.store.updateHook('aprobar-preproduccion', { enabled: true });
  const conversation_id = ctx.store.conversations.open('squai', 'Plantillas', { key: 'plantillas-de-prueba', text: 'Hola', refs: [], attachments: [] }, () => ctx.store.enqueue('chat', 'coordinador', null) as Job);
  const [{ id: message_id }] = ctx.store.conversations.messages(conversation_id);
  const origin = { profile_id: 'squai', conversation_id, message_id };
  const act = async (kind: string, input: Record<string, unknown>): Promise<Extract<Card, { type: 'propuesta' }>> => {
    const { id } = propose(ctx, origin, kind, input);
    return (await confirm(ctx, 'squai', id, 'admin')) as Extract<Card, { type: 'propuesta' }>;
  };
  return {
    ...env, composing, act, origin, files: ctx.workspace.profile('squai'),
    get: (id: string) => ctx.store.getItem(id) as Item,
    async make(input: Partial<Item> = {}): Promise<Item> {
      const { id } = ctx.store.createItem({ title: 'Delegar', format: 'post', profile_id: 'squai', ...input });
      await act('producir', { pieza: id });
      while (await ctx.queue.work());
      return ctx.store.getItem(id) as Item;
    },
    async work() { while (await ctx.queue.work()); },
  };
}

/** Compone con una hoja propia y una foto que no está en la Biblioteca. */
const design = ({ dir }: { dir: string }, texts = ['Uno'], color = '#fff') => {
  mkdirSync(join(dir, 'estilos'), { recursive: true });
  mkdirSync(join(dir, 'foto'), { recursive: true });
  writeFileSync(join(dir, 'estilos/base.css'), 'body{background-image:url("../foto/mia.jpg")}');
  writeFileSync(join(dir, 'foto/mia.jpg'), 'una foto');
  texts.forEach((text, index) => writeFileSync(join(dir, `lamina-${index + 1}.html`), slide(text, color)));
};
const save = (pieza: string, more: object = {}) => ({ pieza, version: 0, nombre: 'Idea con contraste', contexto: CONTEXT, formatos: [], reemplaza: '', ...more });
const events = (ctx: Context, id: string) => ctx.store.listEvents(id).map(({ detail }) => detail).join('\n');

for (const format of ['post', 'carrusel'] as const) {
  test(`el diseño de un ${format} se guarda con su nombre, su contexto y su procedencia, y la pieza no cambia`, async () => {
    const texts = format === 'post' ? ['Uno'] : ['Uno', 'Dos', 'Tres', 'Cuatro'];
    const { make, act, files, get } = world((turn) => design(turn, texts));
    const piece = await make({ format });
    assert.equal(piece.status, 'revision', piece.error ?? '');
    const card = await act('plantilla', save(piece.id));
    assert.equal(card.status, 'confirmada', card.error ?? '');
    const html = files.read('templates', 'idea-con-contraste.html') as string;
    assert.deepEqual(sheetOf('idea-con-contraste', html), { name: 'Idea con contraste', context: CONTEXT, origin: `pieza:${piece.id}-v1` });
    assert.deepEqual(partsOf(html).map(({ path }) => path), [...texts.map((_, index) => `lamina-${index + 1}.html`), 'estilos/base.css', 'foto/mia.jpg']);
    assert.deepEqual(files.templatesFor({ format }).some(({ name }) => name === 'idea-con-contraste.html'), true);
    assert.deepEqual(get(piece.id), piece);
    assert.equal(files.resources.retired().length + files.resources.list().filter(({ name }) => name.startsWith('Idea')).length, 0, 'su foto no aparece como recurso de la marca');
  });
}

test('la tarjeta dice perfil, alcance, procedencia y contexto, y muestra las láminas', async () => {
  const { ctx, make, origin } = world((turn) => design(turn));
  const piece = await make();
  const { summary } = propose(ctx, origin, 'plantilla', save(piece.id));
  for (const expected of [/Perfil: Squai/, /Formatos: post/, /«Delegar», versión 1/, /Contexto: Sirve para una idea/, /su foto/]) assert.match(summary.detail, expected);
  assert.deepEqual(summary.sample, piece.assets.map((asset) => `media/${asset}`));
});

test('un nombre que ya existe no se sobrescribe: se pide otro o una versión nueva, y la anterior se conserva', async () => {
  const { make, act, files } = world((turn) => design(turn, ['Uno'], turn.turn === 1 ? '#fff' : '#000'));
  const [first, second] = [await make(), await make({ title: 'Otra' })];
  await act('plantilla', save(first.id));
  const before = files.read('templates', 'idea-con-contraste.html');
  await assert.rejects(act('plantilla', save(second.id, { nombre: '  IDEA con  contraste ' })), /Ya hay una plantilla «Idea con contraste» \(plantilla:idea-con-contraste-v1\)/);
  assert.equal(files.read('templates', 'idea-con-contraste.html'), before);
  const card = await act('plantilla', save(second.id, { reemplaza: 'plantilla:idea-con-contraste-v1' }));
  assert.equal(card.status, 'confirmada', card.error ?? '');
  assert.match(files.read('templates', 'idea-con-contraste.html') as string, /#000/);
  assert.equal(files.version('templates', 'idea-con-contraste.html', 1)?.content, before);
});

test('la pieza cita una versión: esa llega a la carpeta aunque la plantilla cambie, y la aprobada queda como estaba', async () => {
  const seen: string[] = [];
  const { make, act, composing, files, get } = world(({ dir, turn }) => {
    if (turn === 1) return design({ dir });
    const [folder] = readdirSync(join(dir, 'plantillas')).filter((name) => name === 'idea-con-contraste-v1');
    seen.push(folder);
    writeFileSync(join(dir, 'lamina-1.html'), readFileSync(join(dir, 'plantillas', folder, 'lamina-1.html')));
    return { plantillas: ['plantilla:idea-con-contraste-v1', 'plantilla:inventada-v9'] };
  });
  const first = await make();
  await act('plantilla', save(first.id));
  await act('contexto-plantilla', { plantilla: 'idea-con-contraste', nombre: '', contexto: 'Otro contexto.' });
  const second = await make({ title: 'Otra', message: 'Usa exactamente plantilla:idea-con-contraste-v1' });
  assert.equal(second.status, 'revision', second.error ?? '');
  assert.deepEqual(seen, ['idea-con-contraste-v1']);
  assert.match(composing.at(-1)?.prompt ?? '', /Es la que nombra la persona, en esa versión\. Contexto: Sirve para una idea con contraste/);
  assert.deepEqual(second.spec?.templates, ['plantilla:idea-con-contraste-v1'], 'solo cuenta las que se le ofrecieron');
  assert.equal(files.versions('templates', 'idea-con-contraste.html').length, 2);
  assert.deepEqual(get(first.id), first);
});

test('quien compone recibe el contexto y la muestra de cada plantilla, y puede traer otra', async () => {
  let opened: { text: string } | undefined;
  const { make, files, composing } = world(async ({ input, dir }) => {
    const server = input.servers?.find((each) => 'url' in each) as { url: string; headers: Record<string, string> };
    const response = await fetch(server.url, { method: 'POST', headers: { ...server.headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'abrir_plantilla', arguments: { plantilla: 'plantilla:solo-carrusel-v1' } } }) });
    opened = ((await response.json()) as { result: { content: { text: string }[] } }).result.content[0];
    writeFileSync(join(dir, 'lamina-1.html'), slide('Uno'));
  });
  files.write('templates', 'solo-carrusel.html', '<html><head><meta name="size" content="1080x1350"><meta name="formats" content="carrusel"><meta name="contexto" content="Para pasos."></head><body>{{title}}</body></html>', 'archivos');
  await make();
  const { prompt } = composing[0];
  assert.match(prompt, /`plantillas\/editorial\.html`: plantilla «editorial», `plantilla:editorial-v\d+`\. Nadie ha escrito para qué sirve\. Muestra: `muestras\/editorial-1\.jpg`/);
  assert.match(prompt, /Otras plantillas del perfil.*«solo-carrusel», `plantilla:solo-carrusel-v1`, de carrusel: Para pasos\./);
  assert.match(opened?.text ?? '', /`plantillas\/solo-carrusel-v1\.html`: plantilla «solo-carrusel»/);
});

test('una plantilla que falta se resuelve en el hilo: no se produce con otra en su lugar', async () => {
  const { ctx, make, act, composing, files, get, work } = world((turn) => design(turn));
  const first = await make();
  await act('plantilla', save(first.id));
  await assert.rejects(make({ title: 'Otra', message: 'Usa plantilla:no-existe-v1' }), /pide la plantilla plantilla:no-existe-v1, que ya no está/);
  assert.equal(composing.length, 1);
  await assert.rejects(act('ajustar', { pieza: first.id, indicacion: 'Usa plantilla:no-existe-v1', laminas: [] }), /no existe en este perfil/);

  const [pending] = ctx.store.listItems().filter(({ title }) => title === 'Otra');
  await act('ajustar', { pieza: pending.id, indicacion: 'Hazla sin plantilla', laminas: [] });
  await act('producir', { pieza: pending.id });
  await work();
  assert.equal(get(pending.id).status, 'revision', get(pending.id).error ?? '');

  // Retirada después de guardarse: la versión que alguien citó sigue sirviendo.
  files.retire('templates', 'idea-con-contraste.html', 'archivos');
  const cited = await make({ title: 'Con la retirada', message: 'Usa plantilla:idea-con-contraste-v1' });
  assert.equal(cited.status, 'revision', cited.error ?? '');
  assert.ok(existsSync(join(composing.at(-1)?.writable as string, 'plantillas/idea-con-contraste-v1/lamina-1.html')));
  assert.doesNotMatch(events(ctx, cited.id), /ya no está/);
});

test('una pieza aprobada conserva la plantilla que citó aunque su historial se pierda', async () => {
  const { ctx, make, act, files } = world((turn) => design(turn));
  await act('plantilla', save((await make()).id));
  const { id } = ctx.store.createItem({ title: 'Fijada', format: 'post', profile_id: 'squai', message: 'Usa plantilla:idea-con-contraste-v1' });
  const { captureInsumos, citedTemplate } = await import('../src/server/insumos.ts');
  const item = ctx.store.getItem(id) as Item;
  const { hash } = captureInsumos(ctx, item);
  const html = files.read('templates', 'idea-con-contraste.html');
  const [cite] = templateCites(item.message);
  const { withCitedNames } = await import('../src/server/citas.ts');
  assert.equal(withCitedNames(ctx, 'squai', `${cite.cite} y ${cite.cite}2`), `la plantilla «Idea con contraste», versión 1 y ${cite.cite}2`);
  for (let index = 0; index < 60; index += 1) files.write('templates', 'idea-con-contraste.html', `${html}<!-- ${index} -->`, 'archivos');
  assert.equal(citedTemplate(ctx, { ...item, insumos: hash }, cite), html);
});

test('el contexto se corrige desde el chat sin tocar el diseño, y se vuelve a una versión previa', async () => {
  const { act, files } = world(() => {});
  const before = files.read('templates', 'editorial.html') as string;
  const card = await act('contexto-plantilla', { plantilla: 'recursos:templates/editorial.html', nombre: 'Texto editorial', contexto: 'Para "argumentos" <largos>.' });
  assert.equal(card.status, 'confirmada', card.error ?? '');
  const after = files.read('templates', 'editorial.html') as string;
  assert.deepEqual(sheetOf('editorial', after), { name: 'Texto editorial', context: 'Para "argumentos" <largos>.', origin: '' });
  assert.equal(after.replace(/<meta name="(?:nombre|contexto)"[^>]*>\n?/g, '').replaceAll('\r', '').replaceAll('\n', ''), before.replaceAll('\r', '').replaceAll('\n', ''));
  const [first] = files.versions('templates', 'editorial.html').slice(-1);
  assert.equal((await act('archivo', { alcance: 'la plantilla', conflicto: '', cambios: [{ archivo: 'recursos:templates/editorial.html', anterior: '', seccion: '', instruccion: '', restaurar: first.id, borrar: false }] })).status, 'confirmada');
  assert.equal(files.read('templates', 'editorial.html')?.replaceAll('\r\n', '\n').trim(), before.replaceAll('\r\n', '\n').trim());
});

test('un diseño guardado se lee igual que se escribió, y sus rutas siguen sirviendo al copiar una lámina', () => {
  const parts = [{ path: 'lamina-1.html', text: '<link href="estilos/a.css"><img src="foto/x.jpg?v=1"><a href="#z">' }, { path: 'estilos/a.css', text: 'a{background:url(../foto/x.jpg)}' }];
  const html = designFile({ name: 'A & "B"', context: 'c', origin: 'pieza:x-v1', formats: ['post'], size: { width: 1080, height: 1350 }, parts });
  assert.ok(isDesign(html));
  assert.deepEqual(partsOf(html), parts);
  assert.deepEqual(partsOf(html.replaceAll('\n', '\r\n')).map(({ path }) => path), ['lamina-1.html', 'estilos/a.css']);
  assert.deepEqual(linksOf('estilos/a.css', 'url(../foto/x.jpg) url(https://x.test/a) url(../../fuera)'), ['foto/x.jpg']);
  assert.throws(() => partsOf('<!-- archivo: ../fuera.html -->\n'), /no puede tener/);
  const { ctx } = setup(async () => null);
  const dir = join(ctx.config.dataDir, 'salida');
  unpack(dir, partsOf(html), ctx.workspace.profile('squai'), 'plantillas/a-v1');
  assert.match(readFileSync(join(dir, 'plantillas/a-v1/lamina-1.html'), 'utf8'), /href="plantillas\/a-v1\/estilos\/a\.css"/);
});

test('un workspace nuevo enseña al productor a usar las plantillas desde la primera composición', () => {
  const { ctx } = setup(async () => null);
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number >= 201));
  const skill = readFileSync(join(ctx.workspace.root, '.claude/skills/composicion-de-laminas/SKILL.md'), 'utf8');
  assert.match(skill, /## Plantillas[\s\S]*abrir_plantilla/);
});

test('la actualización 276 enseña a elegir por contexto, una vez y sin tocar lo demás', () => {
  const { ctx } = setup(async () => null);
  const path = join(ctx.workspace.root, '.claude/agents/coordinador.md');
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, '---\nname: coordinador\n---\n\nLo mío.\n');
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 276);
  applyWorkspaceUpdates(ctx, update);
  const once = readFileSync(path, 'utf8');
  assert.match(once, /Lo mío\.[\s\S]*## Plantillas[\s\S]*proponer_plantilla/);
  update[0].apply({ read: (file: string) => (file.endsWith('coordinador.md') ? once : null), write: () => assert.fail('No la repite'), list: () => [] } as never);
});
