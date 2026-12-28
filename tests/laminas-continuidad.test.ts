// Lo que pasa entre un intento y el siguiente de una pieza de láminas: reintentar sigue el mismo encargo; otro encargo parte
// de lo que la persona tiene en pantalla, no de lo que quedó a medias.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import type { Context } from '../src/server/context.ts';
import { type Annotation, type Item, LimitReachedError } from '../src/server/domain.ts';
import { insumosFolder } from '../src/server/insumos.ts';
import { SLIDES_SKILL, writePages } from '../src/server/laminas.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { proposal, setup, slide } from './support.ts';

type Producer = (dir: string, turn: number, input: ExecutorInput) => object | void;
const answer = { slides: proposal.slides, copies: proposal.copies, rules: [], revision: 'ok', learning: '', learning_scope: 'formato' };
const write = (dir: string, number: number, text: string) => writeFileSync(join(dir, `lamina-${number}.html`), `<!doctype html><html><body>${text}</body></html>`);
const read = (dir: string, number: number) => readFileSync(join(dir, `lamina-${number}.html`), 'utf8');
const words = (index: number) => [proposal.slides[index].kicker, proposal.slides[index].title, proposal.slides[index].body].join(' ').replace(/\[\[|\]\]/g, '');
const writeAll = (dir: string, tag = '') => proposal.slides.forEach((_, index) => write(dir, index + 1, `${words(index)} ${tag}`));

function world(produce: Producer, proposed: object = proposal) {
  const composing: ExecutorInput[] = [];
  const env = setup(async (input) => {
    if (!input.writable) return structuredClone(proposed);
    composing.push(input);
    input.onSession?.('sesion');
    return produce(input.writable, composing.length, input) ?? {};
  }, {}, { composes: true });
  const { ctx } = env;
  const get = (id: string) => ctx.store.getItem(id) as Item;
  const work = async () => { while (await ctx.queue.work()); };
  return {
    ...env, composing, get, work,
    async make(input: Partial<Item> = {}, prepare: (id: string) => unknown = () => {}): Promise<Item> {
      const { id } = lifecycle.create(ctx, { title: 'Una idea', format: 'carrusel', ...input });
      await prepare(id);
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
    delivered: (id: string, file: string) => readFileSync(compositionFolder(ctx.config).deliveredFile(id, get(id).iteration, file) as string, 'utf8'),
    notices: (id: string) => ctx.store.listEvents(id).filter(({ kind }) => kind === 'aviso').map(({ detail }) => detail),
  };
}

const jpg = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag.padEnd(40, '.'))]);
const saveBackdrop = (ctx: Context, id: string, tag: string) =>
  mediaFolder(ctx.config).saveBackdrop(id, '.jpg', new Blob([jpg(tag)]).stream() as Parameters<ReturnType<typeof mediaFolder>['saveBackdrop']>[2]);

test('reintentar una corrección que llegó a un tope la continúa, con lo que anotó la persona y lo que ya estaba hecho', async () => {
  const { ctx, make, correct, composing, get, work } = world((dir, turn) => {
    if (turn === 1) return writeAll(dir);
    if (turn === 2) {
      write(dir, 2, `${words(1)} A-MEDIAS`);
      throw new LimitReachedError('tope');
    }
    assert.match(read(dir, 2), /A-MEDIAS/);
    return answer;
  });
  const { id } = await make();
  const copy = ctx.store.listPublications(id)[0].copy;
  assert.equal((await correct(id, { target: 2, text: 'MAS-GRANDE' })).status, 'error');
  lifecycle.requestRun(ctx, 'produce', id);
  await work();
  assert.match(composing[2].prompt, /MAS-GRANDE/);
  assert.equal(composing[2].session?.resume, 'sesion');
  const item = get(id);
  assert.deepEqual([item.status, item.iteration, item.annotations], ['revision', 2, []], item.error ?? '');
  assert.equal(ctx.store.listPublications(id)[0].copy, copy);
});

test('reintentar la regeneración de una lámina regenera esa lámina', async () => {
  const { ctx, make, composing, get, work } = world((dir, turn) => {
    if (turn === 1) return writeAll(dir);
    if (turn === 2) throw new LimitReachedError('tope');
    return answer;
  });
  const { id } = await make();
  lifecycle.regenerate(ctx, id, 3);
  await work();
  assert.equal(get(id).status, 'error');
  lifecycle.requestRun(ctx, 'produce', id);
  await work();
  assert.match(composing[2].prompt, /Solo cambia la lámina 3/);
  assert.equal(get(id).status, 'revision');
});

test('una corrección abandonada no aparece en la siguiente', async () => {
  const { ctx, make, correct, delivered, notices } = world((dir, turn) => {
    if (turn === 1) return writeAll(dir);
    if (turn === 2) {
      write(dir, 2, `${words(1)} ABANDONADA`);
      throw new LimitReachedError('tope');
    }
    write(dir, 1, `${words(0)} NUEVA`);
    return answer;
  });
  const { id } = await make();
  await correct(id, { target: 2, text: 'x' });
  lifecycle.edit(ctx, id, { status: 'revision', annotations: [] });
  const item = await correct(id, { target: 1, text: 'solo la primera' });
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.match(delivered(id, 'lamina-1.html'), /NUEVA/);
  assert.doesNotMatch(delivered(id, 'lamina-2.html'), /ABANDONADA/);
  assert.deepEqual(notices(id), []);
});

test('si quien corrige cambia una lámina sin anotación, sigue como estaba', async () => {
  const { make, correct, delivered, notices } = world((dir, turn) => {
    writeAll(dir);
    if (turn === 1) return;
    write(dir, 1, `${words(0)} NUEVA`);
    write(dir, 3, `${words(2)} OTRO-ASPECTO`);
    return answer;
  });
  const { id } = await make();
  await correct(id, { target: 1, text: 'x' });
  assert.match(delivered(id, 'lamina-1.html'), /NUEVA/);
  assert.doesNotMatch(delivered(id, 'lamina-3.html'), /OTRO-ASPECTO/);
  assert.deepEqual(notices(id), []);
});

test('corregir una versión recuperada de las de antes parte de ella, no de la que se descartó', async () => {
  let start = '';
  const { ctx, make, correct, get, work } = world((dir, turn) => {
    if (turn === 3) start = read(dir, 2);
    writeAll(dir, `TOMA-${turn}`);
    return turn === 1 ? undefined : answer;
  });
  const { id } = await make();
  // La primera versión es de antes de componer en carpeta: solo guardaba su plantilla.
  compositionFolder(ctx.config).remove(id);
  ctx.store.sessions.forgetPiece(id);
  const legacy = { ...proposal, template: 'editorial.html' };
  ctx.store.updateItem(id, { spec: legacy });
  const { insumos } = ctx.store.listItemVersions(id)[0];
  ctx.store.deleteItemVersions(id);
  ctx.store.addItemVersion(id, { iteration: 1, spec: legacy, insumos, music_id: null, replay: null });
  await correct(id, { target: 'general', text: 'Más aire' });
  lifecycle.reproduceVersion(ctx, id, 1);
  await work();
  assert.equal(get(id).iteration, 3, get(id).error ?? '');
  await correct(id, { target: 1, text: 'Otra' });
  assert.match(start, /Qué delegar/);
  assert.doesNotMatch(start, /TOMA/);
});

test('regenerar una lámina usa la foto vigente, aunque la versión anterior tuviera otra', async () => {
  const photo = { ...slide, title: 'La IA [[no piensa]] por ti', align: 'left', position: 'center' };
  const { ctx, make, delivered, get, work } = world((dir, turn) => {
    write(dir, 1, `<img src="foto/persona.jpg">${slide.kicker} La IA no piensa por ti ${slide.body}`);
    if (turn === 2) throw new LimitReachedError('tope');
    return turn === 1 ? undefined : { ...answer, slides: [photo] };
  }, { ...proposal, template: 'post-foto-squai.html', slides: [photo] });
  const { id } = await make({ format: 'post' }, async (id) => ctx.store.updateItem(id, { footage: await saveBackdrop(ctx, id, 'VIEJA') }));
  await lifecycle.replaceBackdrop(ctx, id, () => saveBackdrop(ctx, id, 'NUEVA'));
  await work();
  lifecycle.edit(ctx, id, { status: 'revision' });
  lifecycle.regenerate(ctx, id, 1);
  await work();
  assert.equal(get(id).status, 'revision', get(id).error ?? '');
  assert.match(delivered(id, 'foto/persona.jpg'), /NUEVA/);
});

test('si la marca cambia y la pieza se aprueba otra vez, se compone con la nueva', async () => {
  const { ctx, make, delivered, get, work } = world((dir, turn) => {
    writeAll(dir);
    if (turn === 1) throw new LimitReachedError('tope');
  });
  const { id } = await make();
  lifecycle.edit(ctx, id, { status: 'preproduccion' });
  const files = ctx.workspace.profile('squai');
  files.write('templates', 'tokens.css', `${files.read('templates', 'tokens.css')}\n:root{--nueva:#f00}`, 'archivos');
  lifecycle.approve(ctx, id);
  await work();
  assert.equal(get(id).status, 'revision', get(id).error ?? '');
  assert.match(delivered(id, 'marca/tokens.css'), /--nueva/);
  assert.match(delivered(id, 'lamina-1.html'), /Anti-humo/, 'lo que ya había escrito sigue ahí');
});

test('una story aprobada tal cual admite correcciones de su copy', async () => {
  const { ctx, correct, get } = world(() => {}, { ...answer, template: '', script: '', slides: [slide] });
  const { id } = lifecycle.create(ctx, { title: 'S', format: 'story' });
  ctx.store.updateItem(id, { footage: await saveBackdrop(ctx, id, 'A') });
  lifecycle.requestRun(ctx, 'produce', id);
  await ctx.queue.work();
  await lifecycle.approveAsIs(ctx, id);
  assert.deepEqual(get(id).spec?.slides, []);
  const item = await correct(id, { target: 'copy', text: 'corto' });
  assert.deepEqual([item.status, item.iteration], ['revision', 2], item.error ?? '');
});

test('un turno de más que falla no se lleva la pieza que ya servía', async () => {
  const { make, delivered } = world((dir, turn) => {
    if (turn === 1) {
      writeAll(dir);
      return write(dir, 2, 'Otra cosa');
    }
    // El aviso de un texto que falta le da otro turno, y ahí llega al tope con la carpeta a medias.
    write(dir, 1, 'A-MEDIAS');
    throw new LimitReachedError('tope');
  });
  const item = await make();
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.match(delivered(item.id, 'lamina-1.html'), /Anti-humo/);
});

test('una pieza aprobada antes de componer en carpeta recibe la skill y las instrucciones de ahora, con su misma marca', async () => {
  const { ctx, make, correct, composing } = world((dir) => {
    writeAll(dir);
    return composing.length === 1 ? undefined : answer;
  });
  const { id } = await make();
  // Sus insumos son de antes de la skill de láminas.
  const folder = insumosFolder(ctx.config, id);
  const insumos = JSON.parse(String(folder.get(ctx.store.getItem(id)?.insumos as string)));
  delete insumos.files[`skills/${SLIDES_SKILL}`];
  insumos.files['agents/productor.md'] = folder.put('---\nname: productor\ndescription: D.\n---\n\nINSTRUCCIONES-DE-ANTES\n');
  insumos.files['templates/tokens.css'] = folder.put(':root{--marca:de-antes}');
  ctx.store.updateItem(id, { insumos: folder.put(JSON.stringify(insumos)) });
  const general = ctx.workspace.files(null);
  general.write('skills', SLIDES_SKILL, `---\nname: ${SLIDES_SKILL}\ndescription: Láminas.\n---\n\nCompón.\n`, 'archivos');
  const manifest = general.read('manifiesto', 'manifiesto.md') ?? '';
  general.write('manifiesto', 'manifiesto.md', manifest.replace('## productor\n', `## productor\n- carrusel: ${SLIDES_SKILL}\n`), 'archivos');
  await correct(id, { target: 'general', text: 'Más aire' });
  assert.match(composing[1].prompt, new RegExp(SLIDES_SKILL));
  assert.doesNotMatch(composing[1].instructions ?? '', /INSTRUCCIONES-DE-ANTES/);
  assert.match(readFileSync(join(composing[1].writable as string, 'marca/tokens.css'), 'utf8'), /de-antes/);
});

test('las láminas de una plantilla con código llegan ya dibujadas, con las fuentes locales', async () => {
  const { ctx } = setup(async () => null);
  const dir = join(ctx.config.dataDir, 'prueba');
  mkdirSync(join(dir, 'recursos'), { recursive: true });
  writeFileSync(join(dir, 'recursos/fuentes.css'), '');
  const link = '<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">';
  const css = `<style>@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap');\n:root{--a:#fff}</style>`;
  writePages(dir, [`<html><head>${link}${css}</head><body>Uno</body></html>`]);
  const html = read(dir, 1);
  assert.doesNotMatch(html, /googleapis|display=swap/);
  assert.match(html, /<link rel="stylesheet" href="recursos\/fuentes\.css">/);
  assert.match(html, /<style>\s*:root\{--a:#fff\}/);
});
