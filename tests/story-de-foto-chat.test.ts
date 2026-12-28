/**
 * Una story de foto pedida y corregida desde el hilo (#222), por la API que usa el chat: la foto llega antes, después,
 * repetida o equivocada. Claude, la red y el render son de prueba; lo que se mira es lo que ve la persona.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Card, ConversationView, Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { activate, copies, login, setup, useTool } from './support.ts';

const image = (name: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(name)]);
const PHOTO = image('el equipo');
const OTHER = image('la oficina');
type Proposal = Extract<Card, { type: 'propuesta' }>;
type Args = Record<string, unknown>;
const TOOL = 'proponer_story_de_foto';

/** Un hilo de Squai. `text` es lo que el productor escribe sobre la foto; lo que compone lleva también la foto que usó. */
async function scene() {
  let turn: [string, Args];
  const state = { text: 'Así trabajamos', answer: {} as object, results: [] as string[] };
  const making: ExecutorInput[] = [];
  const coordinator: ExecutorInput[] = [];
  const env = setup(async (input) => {
    if (input.agent === 'coordinador') {
      coordinator.push(input);
      state.results.push(JSON.stringify(await useTool(input, ...turn)));
      return { respuesta: 'Listo.', piezas: [] };
    }
    making.push(input);
    const written = { copies: copies('El equipo.'), rules: [], script: '', slides: [{ title: state.text, body: '', note: '', source: '' }] };
    if (!input.writable) return written;
    const [photo] = readdirSync(join(input.writable, 'foto'));
    const approved = /"title":"([^"]*)"/.exec(input.prompt)?.[1];
    const composesOnly = !('slides' in (input.schema as { properties: object }).properties);
    const bytes = readFileSync(join(input.writable, 'foto', photo)).subarray(8);
    writeFileSync(join(input.writable, 'lamina-1.html'), `<img src="foto/${photo}" alt="${bytes}"><p>${composesOnly ? approved : state.text}</p>`);
    return composesOnly ? { revision: 'Lista.' } : { ...written, revision: 'Lista.', learning: '', learning_scope: 'formato', cambia: 'texto', ...state.answer };
  }, {}, { composes: true });
  const { ctx } = env;
  activate(ctx);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana', 'squai');
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: object | Buffer) => {
    const response = await app.request(`/api${path}`, { method, headers: { cookie }, body: (Buffer.isBuffer(body) ? body : JSON.stringify(body)) as BodyInit });
    return { status: response.status, body: await response.json() };
  };
  const attach = async (bytes: Buffer, name = 'equipo.png', profile = 'squai') => {
    const id = crypto.randomUUID();
    const { status, body } = await api('PUT', `/profiles/${profile}/attachments/${id}?name=${name}`, bytes);
    assert.equal(status, 201, JSON.stringify(body));
    return id;
  };
  let path = '';
  /** La persona escribe en el hilo y el coordinador usa una herramienta. Devuelve las tarjetas de su respuesta. */
  const say = async (text: string, tool: string, args: Args, attachments: string[] = []) => {
    turn = [tool, args];
    const sent = await api('POST', path ? `${path}/messages` : '/profiles/squai/conversations', {
      text, key: crypto.randomUUID(), refs: [], attachments: attachments.map((id) => ({ id, use: 'publicar' })),
    });
    assert.ok(sent.status < 300, JSON.stringify(sent.body));
    path = `/profiles/squai/conversations/${(sent.body as ConversationView).id}`;
    await ctx.queue.work('chat');
    return ((await api('GET', path)).body as ConversationView).messages.at(-1)?.cards as Proposal[];
  };
  const story = (args: Args) => ({ pieza: '', adjunto: '', titulo: '', encargo: '', ...args });
  const card = async (id: string) =>
    ((await api('GET', path)).body as ConversationView).messages.flatMap(({ cards }) => cards).find((each) => each.id === id) as Proposal;
  const confirm = async ({ id }: Proposal) => {
    await api('POST', `/profiles/squai/proposals/${id}/confirm`);
    return card(id);
  };
  const work = async () => { while (await ctx.queue.work()); };
  const items = () => ctx.store.listItems();
  const get = (id: string) => ctx.store.getItem(id) as Item;
  /** Lo que muestra ahora la imagen de la pieza. */
  const seen = (id: string) => readFileSync(mediaFolder(ctx.config).path(get(id).assets[0]), 'utf8');
  /** Una story hecha desde el hilo, en revisión. */
  const made = async () => {
    const photo = await attach(PHOTO);
    const [proposal] = await say('Haz una story con esta foto', TOOL, story({ adjunto: photo, titulo: 'El equipo', encargo: 'Presenta al equipo.' }), [photo]);
    await confirm(proposal);
    await work();
    const [{ id }] = items();
    assert.equal(get(id).status, 'revision', get(id).error ?? '');
    return id;
  };
  return { ...env, state, making, coordinator, api, attach, say, story, card, confirm, work, items, get, seen, made };
}

test('con la foto en el mensaje, una sola confirmación hace la story y la deja lista para revisar', async () => {
  const { ctx, attach, say, story, confirm, card, work, items, seen, making, rendered } = await scene();
  const photo = await attach(PHOTO);
  const [proposal] = await say('Haz una story con esta foto', TOOL, story({ adjunto: photo, titulo: 'El equipo', encargo: 'Presenta al equipo.' }), [photo]);
  assert.equal(proposal.summary.title, 'Hacer la story «El equipo»');
  assert.match(proposal.summary.detail, /equipo\.png/);
  assert.match(proposal.summary.detail, /Squai en Instagram/);
  assert.match(proposal.summary.detail, /Presenta al equipo\./);
  assert.deepEqual(items(), [], 'proponer no crea nada');

  const working = await confirm(proposal);
  assert.equal(working.work?.busy, true, 'la tarjeta sigue a la pieza que creó');
  await work();
  const [item] = items();
  assert.deepEqual([item.format, item.story_material, item.status, item.title], ['story', 'foto', 'revision', 'El equipo']);
  assert.deepEqual(ctx.store.listPublications(item.id).map(({ profile_id, network }) => `${profile_id}/${network}`), ['squai/instagram']);
  assert.equal(making.length, 1, 'el texto se escribe mirando la foto, en el mismo encargo que la compone');
  assert.match(making[0].prompt, /Presenta al equipo\./);
  assert.match(seen(item.id), /alt="el equipo".*Así trabajamos/);
  assert.deepEqual([rendered.at(-1)?.width, rendered.at(-1)?.height], [1080, 1920]);
  assert.equal(item.music_id, null);
  const done = await card(proposal.id);
  assert.deepEqual([done.piece?.id, done.work?.busy, done.work?.error, done.copy !== null], [item.id, false, null, true]);
});

test('sin foto solo se pide la foto, y al llegar después hace la story que esperaba', async () => {
  const { ctx, state, attach, say, story, confirm, work, get, seen, coordinator } = await scene();
  assert.deepEqual(await say('Haz una story del equipo', TOOL, story({ titulo: 'El equipo', encargo: 'Presenta al equipo.' })), []);
  assert.match(state.results[0], /Falta la foto/);
  const { id } = ctx.store.createItem({ title: 'El equipo', format: 'story', message: 'Presenta al equipo.' });
  assert.deepEqual(await say('Haz la del equipo', TOOL, story({ pieza: id })), []);
  assert.match(state.results[1], /Falta la foto/);
  assert.match(coordinator[1].prompt, /"material":\{"tipo":"foto","entregado":false\}/, 'el coordinador sabe qué falta');

  const photo = await attach(PHOTO);
  const [proposal] = await say('Aquí está', TOOL, story({ pieza: id, adjunto: photo }), [photo]);
  assert.equal(proposal.summary.title, 'Hacer la story «El equipo»');
  await confirm(proposal);
  await work();
  assert.equal(ctx.store.listItems().length, 1, 'es la misma pieza');
  assert.equal(get(id).status, 'revision', get(id).error ?? '');
  assert.match(seen(id), /alt="el equipo"/);
  await say('¿Cómo va?', TOOL, story({ pieza: id }));
  assert.match(coordinator.at(-1)!.prompt, /"entregado":true/);
});

test('la foto que la pieza ya tenía se reconoce: no se pide otra vez', async () => {
  const { ctx, api, say, story, confirm, work, get, seen } = await scene();
  const { id } = ctx.store.createItem({ title: 'El equipo', format: 'story' });
  assert.equal((await api('POST', `/items/${id}/photo?name=foto.png`, PHOTO)).status, 200);
  const [proposal] = await say('Haz la del equipo', TOOL, story({ pieza: id }));
  assert.match(proposal.summary.detail, /la que ya tiene la pieza/);
  await confirm(proposal);
  await work();
  assert.equal(get(id).status, 'revision', get(id).error ?? '');
  assert.match(seen(id), /alt="el equipo"/);
});

test('la confirmación caduca si cambia la foto de la pieza aunque conserve el nombre', async () => {
  const { ctx, api, say, story, confirm, get } = await scene();
  const { id } = ctx.store.createItem({ title: 'El equipo', format: 'story' });
  const url = `/items/${id}/photo?name=foto.png`;
  assert.equal((await api('POST', url, PHOTO)).status, 200);
  const [proposal] = await say('Haz la del equipo', TOOL, story({ pieza: id }));
  assert.equal((await api('POST', url, OTHER)).status, 200);
  assert.equal((await confirm(proposal)).status, 'vencida');
  assert.equal(get(id).status, 'idea');
});

test('una edición durante la lectura de la foto invalida la propuesta antes de cambiar la pieza', async () => {
  const { ctx, api, attach, say, story, confirm, get } = await scene();
  const { id } = ctx.store.createItem({ title: 'El equipo', format: 'story' });
  const photo = await attach(PHOTO);
  const [proposal] = await say('Usa esta foto', TOOL, story({ pieza: id, adjunto: photo }), [photo]);
  ctx.media.opensImage = async () => {
    await api('PATCH', `/items/${id}`, { title: 'Otra campaña' });
    return true;
  };
  const result = await confirm(proposal);
  const item = get(id);
  assert.deepEqual([item.title, result.status, item.status, item.footage], ['Otra campaña', 'vencida', 'idea', '']);
});

test('si no se puede comprobar la foto, la propuesta se puede confirmar otra vez', async () => {
  const { ctx, attach, say, story, confirm } = await scene();
  const photo = await attach(PHOTO);
  const [proposal] = await say('Usa esta foto', TOOL, story({ adjunto: photo, titulo: 'El equipo' }), [photo]);
  const opensImage = ctx.media.opensImage;
  ctx.media.opensImage = async () => {
    throw new Error('Chromium no arrancó');
  };
  const failed = await confirm(proposal);
  assert.deepEqual([failed.status, failed.error], ['propuesta', 'No se pudo comprobar. Confirma otra vez.']);
  ctx.media.opensImage = opensImage;
  assert.equal((await confirm(proposal)).status, 'confirmada');
});

test('un texto ya escrito se muestra al confirmar y va tal cual; con otra indicación, se vuelve a escribir', async () => {
  for (const encargo of ['', 'Menciona la oficina nueva.']) {
    const { ctx, state, attach, say, story, confirm, work, get, seen, making } = await scene();
    const { id } = ctx.store.createItem({ title: 'El equipo', format: 'story' });
    lifecycle.requestRun(ctx, 'produce', id);
    await work();
    assert.equal(get(id).status, 'preproduccion');
    state.text = 'Escrito mirando la foto';
    const photo = await attach(PHOTO);
    const [proposal] = await say('Usa esta foto', TOOL, story({ pieza: id, adjunto: photo, encargo }), [photo]);
    assert.match(proposal.summary.detail, encargo ? /Menciona la oficina nueva\./ : /Texto: «Así trabajamos»/);
    await confirm(proposal);
    await work();
    assert.equal(get(id).status, 'revision', get(id).error ?? '');
    assert.match(seen(id), encargo ? /Escrito mirando la foto/ : /Así trabajamos/);
    if (encargo) assert.match(making.at(-1)!.prompt, /Así trabajamos[\s\S]*Menciona la oficina nueva|Menciona la oficina nueva[\s\S]*Así trabajamos/);
  }
});

test('una story aprobada que esperaba su foto se produce al confirmarla', async () => {
  for (const encargo of ['', 'Menciona la oficina nueva.']) {
    const { ctx, attach, say, story, confirm, work, get, making } = await scene();
    const { id } = ctx.store.createItem({ title: 'El equipo', format: 'story' });
    lifecycle.requestRun(ctx, 'produce', id);
    await work();
    assert.equal(lifecycle.approve(ctx, id).status, 'esperando-material');
    const photo = await attach(PHOTO);
    const [proposal] = await say('Aquí está', TOOL, story({ pieza: id, adjunto: photo, encargo }), [photo]);
    assert.equal((await confirm(proposal)).error, null);
    await work();
    assert.deepEqual([get(id).status, get(id).iteration], ['revision', 1], get(id).error ?? '');
    assert.equal(making.length, 2);
  }
});

test('la misma foto dos veces: confirmar repite nada, otra story lo avisa y la pieza que ya la tiene no se rehace', async () => {
  const { state, attach, say, story, confirm, made, items, get, making } = await scene();
  const id = await made();
  const again = await attach(PHOTO, 'copia.png');
  assert.deepEqual(await say('Ponle esta foto', TOOL, story({ pieza: id, adjunto: again }), [again]), []);
  assert.match(state.results.at(-1)!, /ya tiene esa foto/);
  assert.equal(get(id).status, 'revision');

  const [other] = await say('Haz otra story con ella', TOOL, story({ adjunto: again, titulo: 'Otra' }));
  assert.match(other.summary.detail, /Ya hay una story con esta foto: «El equipo»/);
  const [newer] = await say('Mejor que hable de la oficina', TOOL, story({ adjunto: again, titulo: 'Otra', encargo: 'La oficina.' }));
  const calls = making.length;
  assert.deepEqual([(await confirm(other)).status, (await confirm(newer)).status, (await confirm(newer)).status], ['reemplazada', 'confirmada', 'confirmada']);
  assert.equal(items().length, 2, 'una sola story nueva');
  assert.equal(making.length, calls, 'espera su turno en la cola');
});

test('un archivo que no es una foto no crea nada: ni story, ni reel, ni story de video', async () => {
  const { ctx, state, attach, say, story, confirm, items, card } = await scene();
  const clip = await attach(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypmp42')]), 'clip.mp4');
  assert.deepEqual(await say('Haz una story de foto', TOOL, story({ adjunto: clip, titulo: 'Clip' }), [clip]), []);
  assert.match(state.results.at(-1)!, /«clip\.mp4» no sirve/);
  const theirs = await attach(PHOTO, 'ana.png', 'ana');
  assert.deepEqual(await say('Usa la de Ana', TOOL, story({ adjunto: theirs, titulo: 'Ana' })), []);

  ctx.media.opensImage = async () => false;
  const broken = await attach(PHOTO, 'rota.png');
  const [proposal] = await say('Prueba con esta', TOOL, story({ adjunto: broken, titulo: 'Rota' }), [broken]);
  const refused = await confirm(proposal);
  assert.deepEqual([refused.status, refused.error], ['propuesta', '«rota.png» no se puede abrir: puede estar dañada. Adjunta la foto otra vez.']);
  assert.deepEqual(items(), []);
  assert.deepEqual(ctx.store.listJobs().filter(({ action }) => action !== 'chat'), []);
  ctx.media.opensImage = async () => true;
  await confirm(await card(proposal.id));
  assert.deepEqual(items().map(({ format, story_material }) => [format, story_material]), [['story', 'foto']]);
});

test('la foto debe haberse enviado en este hilo, aunque el perfil tenga otros adjuntos', async () => {
  const { ctx, api, attach, say, story, items, state } = await scene();
  const photo = await attach(PHOTO);
  const request = story({ adjunto: photo, titulo: 'El equipo' });
  assert.deepEqual(await say('Haz la story', TOOL, request), [], 'la foto sigue en el borrador');
  const sent = await api('POST', '/profiles/squai/conversations', {
    text: 'Esta foto es para otra campaña', key: crypto.randomUUID(), refs: [], attachments: [{ id: photo, use: 'publicar' }],
  });
  assert.ok(sent.status < 300);
  await ctx.queue.work('chat');
  assert.deepEqual(await say('Haz la story', TOOL, request), [], 'la foto se envió a otro hilo del mismo perfil');
  assert.match(state.results.at(-1)!, /no se envió en este hilo/);
  assert.deepEqual(items(), []);
});

test('una foto solo entra en una story de foto que se pueda cambiar', async () => {
  const { ctx, state, attach, say, story } = await scene();
  const photo = await attach(PHOTO);
  const video = ctx.store.createItem({ title: 'De video', format: 'story', story_material: 'video' });
  const post = ctx.store.createItem({ title: 'Un post', format: 'post' });
  const sent = ctx.store.createItem({ title: 'Ya salió', format: 'story' });
  ctx.store.setStatus(sent.id, 'publicada', null);
  const theirs = ctx.store.createItem({ title: 'De Ana', format: 'story', profile_id: 'ana' });
  for (const [id, why] of [[video.id, /no es una story de foto/], [post.id, /no es una story de foto/], [sent.id, /publicada/], [theirs.id, /No existe esa pieza/]] as const) {
    assert.deepEqual(await say('Usa esta foto', TOOL, story({ pieza: id, adjunto: photo }), id === video.id ? [photo] : []), []);
    assert.match(state.results.at(-1)!, why);
  }
  for (const { id, format, story_material } of ctx.store.listItems()) assert.ok(id !== video.id || (format === 'story' && story_material === 'video'));
});

test('cambiar la foto conserva el texto; con una indicación, cambia también lo que se pidió', async () => {
  const { attach, say, story, confirm, work, made, get, seen, making, state } = await scene();
  const id = await made();
  state.text = 'Texto que nadie pidió';
  const office = await attach(OTHER, 'oficina.png');
  const [swap] = await say('Cambia la foto', TOOL, story({ pieza: id, adjunto: office }), [office]);
  assert.equal(swap.summary.title, 'Cambiar la foto de «El equipo»');
  assert.match(swap.summary.detail, /El texto sigue igual/);
  await confirm(swap);
  await work();
  assert.deepEqual([get(id).status, get(id).iteration], ['revision', 2]);
  assert.match(seen(id), /alt="la oficina".*Así trabajamos/);

  state.text = 'Oficina nueva';
  const back = await attach(PHOTO);
  const [both] = await say('Vuelve a la primera foto y di «Oficina nueva»', TOOL, story({ pieza: id, adjunto: back, encargo: 'Que diga «Oficina nueva».' }), [back]);
  assert.match(both.summary.detail, /Que diga «Oficina nueva»\./);
  await confirm(both);
  await work();
  assert.match(making.at(-1)!.prompt, /Que diga «Oficina nueva»/);
  assert.match(seen(id), /alt="el equipo".*Oficina nueva/);
});

test('una story aprobada pierde la aprobación al cambiar la foto, y la tarjeta lo dice antes', async () => {
  const { ctx, attach, say, story, confirm, work, made, get } = await scene();
  const id = await made();
  lifecycle.edit(ctx, id, { status: 'aprobada', scheduled_at: new Date(ctx.now().getTime() + 86400000).toISOString() });
  const office = await attach(OTHER);
  const [swap] = await say('Cambia la foto', TOOL, story({ pieza: id, adjunto: office }), [office]);
  assert.match(swap.summary.detail, /habrá que aprobarla otra vez/);
  await confirm(swap);
  await work();
  assert.equal(get(id).status, 'revision');
});

test('una corrección que falló por la foto sigue con la foto nueva, sin empezar otra story', async () => {
  const { ctx, attach, say, story, confirm, work, made, get, seen, failSlides, clock } = await scene();
  const id = await made();
  failSlides((html) => (html.includes('alt="la oficina"') ? 'no se pudo dibujar' : null));
  const office = await attach(OTHER);
  await confirm((await say('Cambia la foto', TOOL, story({ pieza: id, adjunto: office }), [office]))[0]);
  for (let attempt = 0; attempt < 3; attempt += 1) { await work(); clock.advance(3600_000); }
  assert.equal(get(id).status, 'error');
  const third = await attach(image('la terraza'));
  const [retry] = await say('Prueba con esta', TOOL, story({ pieza: id, adjunto: third }), [third]);
  await confirm(retry);
  await work();
  assert.equal(get(id).status, 'revision', get(id).error ?? '');
  assert.match(seen(id), /alt="la terraza".*Así trabajamos/);
  assert.equal(ctx.store.listItems().length, 1);
});

test('una corrección local cambia solo el texto de esa story, sobre la misma foto', async () => {
  const { say, confirm, work, made, get, seen, state, making } = await scene();
  const id = await made();
  state.text = 'Así trabajamos juntos';
  const [adjust] = await say('Di «Así trabajamos juntos»', 'proponer_ajuste', { pieza: id, indicacion: 'Cambia solo el texto: «Así trabajamos juntos». Conserva la composición.' });
  await confirm(adjust);
  await work();
  assert.deepEqual([get(id).status, get(id).iteration, get(id).spec?.slides[0].title], ['revision', 2, 'Así trabajamos juntos']);
  assert.match(seen(id), /alt="el equipo".*Así trabajamos juntos/);
  assert.match(making.at(-1)!.prompt, /La carpeta parte de la versión 1/);
});

test('el texto de una story está en la imagen: no se corrige como el copy de un canal', async () => {
  const { ctx, say, made, state } = await scene();
  const id = await made();
  assert.deepEqual(await say('Cambia el texto', 'corregir_texto', { pieza: id, canal: '', version: 0, pedido: 'Más corto' }), []);
  assert.match(state.results.at(-1)!, /proponer_ajuste/);
  assert.equal(ctx.store.listJobs().filter(({ action }) => action === 'encargo').length, 0);
});

test('producir una story de foto pide la foto o se hace con ella, sin dejar un texto a medias', async () => {
  const { ctx, say, state, get } = await scene();
  const { id } = ctx.store.createItem({ title: 'El equipo', format: 'story' });
  assert.deepEqual(await say('Produce la del equipo', 'proponer_produccion', { pieza: id }), []);
  assert.match(state.results.at(-1)!, /proponer_story_de_foto/);
  assert.equal(get(id).status, 'idea');
});

test('volver a una versión trae su foto, y la siguiente corrección sigue sobre ella', async () => {
  const { attach, say, story, confirm, work, made, get, seen, state } = await scene();
  const id = await made();
  const office = await attach(OTHER);
  await confirm((await say('Cambia la foto', TOOL, story({ pieza: id, adjunto: office }), [office]))[0]);
  await work();
  assert.match(seen(id), /alt="la oficina"/);
  await confirm((await say('Vuelve a la primera', 'proponer_version_visual', { pieza: id, version: 1 }))[0]);
  await work();
  assert.deepEqual([get(id).iteration, get(id).status], [3, 'revision']);
  assert.match(seen(id), /alt="el equipo".*Así trabajamos/);
  state.text = 'Más corto';
  await confirm((await say('Más corto', 'proponer_ajuste', { pieza: id, indicacion: 'Texto más corto.' }))[0]);
  await work();
  assert.match(seen(id), /alt="el equipo".*Más corto/, 'no vuelve la foto que se descartó');
});

test('la story se programa y sale sola en Instagram, como story y con la imagen que se revisó', async () => {
  const { ctx, made, get, say, confirm, clock, published } = await scene();
  const id = await made();
  const [output] = await say('Publícala ahora', 'proponer_publicacion', { pieza: id, cuando: 'ahora' });
  await confirm(output);
  clock.advance(1000);
  await lifecycle.publishDue(ctx);
  assert.equal(get(id).status, 'publicada');
  assert.deepEqual(published.map(({ format, mediaUrls }) => [format, mediaUrls.length]), [['story', 1]]);
  assert.ok(existsSync(mediaFolder(ctx.config).path(get(id).assets[0])));
});

test('una story aprobada tal cual cambia de foto sin perder su imagen, y se puede volver a la primera', async () => {
  const { ctx, attach, say, story, confirm, work, get, making, rendered } = await scene();
  const office = await attach(OTHER);
  const { id } = ctx.store.createItem({ title: 'El equipo', format: 'story' });
  const footage = await mediaFolder(ctx.config).saveBackdrop(id, '.png', new Blob([PHOTO]).stream() as Parameters<ReturnType<typeof mediaFolder>['saveBackdrop']>[2]);
  ctx.store.updateItem(id, { spec: { template: '', slides: [], rules: [], script: '' }, footage });
  ctx.store.setStatus(id, 'preproduccion', null);
  await lifecycle.approveAsIs(ctx, id);
  await confirm((await say('Cambia la foto', TOOL, story({ pieza: id, adjunto: office }), [office]))[0]);
  await work();
  assert.deepEqual([get(id).status, get(id).iteration, get(id).assets.length], ['revision', 2, 1], get(id).error ?? '');
  assert.match(rendered.at(-1)!.html, new RegExp(OTHER.toString('base64')));
  await confirm((await say('Vuelve a la primera', 'proponer_version_visual', { pieza: id, version: 1 }))[0]);
  await work();
  assert.deepEqual([get(id).status, get(id).iteration, get(id).assets.length], ['revision', 3, 1], get(id).error ?? '');
  assert.match(rendered.at(-1)!.html, new RegExp(PHOTO.toString('base64')));
  assert.equal(making.length, 0, 'nadie compone');
});

test('una foto con otra extensión deja una sola foto a quien compone, también al volver a la primera extensión', async () => {
  const { attach, say, story, confirm, work, made, seen } = await scene();
  const id = await made();
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]), Buffer.from('la calle')]);
  for (const [bytes, name, alt] of [[jpg, 'calle.jpg', 'la calle'], [OTHER, 'oficina.png', 'la oficina']] as const) {
    const next = await attach(bytes, name);
    await confirm((await say(`Usa ${name}`, TOOL, story({ pieza: id, adjunto: next }), [next]))[0]);
    await work();
    assert.match(seen(id), new RegExp(`alt="${alt}"`));
  }
});

test('lo que se pidió en una corrección que falló no vuelve después de recuperar una versión', async () => {
  const { attach, say, story, confirm, work, made, get, state, making, failSlides, clock } = await scene();
  const id = await made();
  const office = await attach(OTHER);
  failSlides((html) => (html.includes('alt="la oficina"') ? 'no se pudo dibujar' : null));
  await confirm((await say('Cambia la foto y ponle un chiste', TOOL, story({ pieza: id, adjunto: office, encargo: 'Ponle un chiste.' }), [office]))[0]);
  for (let attempt = 0; attempt < 3; attempt += 1) { await work(); clock.advance(3600_000); }
  assert.equal(get(id).status, 'error');
  assert.deepEqual(await say('Texto más corto', TOOL, story({ pieza: id, encargo: 'Más corto.' })), []);
  assert.match(state.results.at(-1)!, /su última corrección falló\. Vuelve a una versión con `proponer_version_visual`/);
  await confirm((await say('Vuelve a la primera', 'proponer_version_visual', { pieza: id, version: 1 }))[0]);
  await work();
  assert.deepEqual([get(id).status, get(id).annotations], ['revision', []]);
  await confirm((await say('Más corto', 'proponer_ajuste', { pieza: id, indicacion: 'Texto más corto.' }))[0]);
  await work();
  assert.doesNotMatch(making.at(-1)!.prompt, /chiste/);
});

test('una pieza sin título toma el de la tarjeta, y otra foto para la misma story reemplaza la tarjeta que esperaba', async () => {
  const { ctx, attach, say, story, confirm, card, work, get, items } = await scene();
  const [photo, office] = [await attach(PHOTO), await attach(OTHER)];
  const { id } = ctx.store.createItem({ title: '', format: 'story' });
  await confirm((await say('Haz esta', TOOL, story({ pieza: id, adjunto: photo, titulo: 'La sede' }), [photo]))[0]);
  await work();
  assert.equal(get(id).title, 'La sede');
  const [first] = await say('Una del equipo', TOOL, story({ adjunto: photo, titulo: 'El equipo' }), []);
  const [second] = await say('Mejor con esta', TOOL, story({ adjunto: office, titulo: 'El equipo' }), [office]);
  const [third] = await say('Y otra con esta misma', TOOL, story({ adjunto: office, titulo: 'La oficina' }), []);
  assert.notEqual((await card(first.id)).status, 'propuesta');
  assert.deepEqual([(await card(second.id)).status, (await card(third.id)).status], ['propuesta', 'propuesta']);
  assert.equal(items().length, 1);
});

test('la actualización 222 enseña al coordinador a hacer stories de foto, una vez, sin tocar una frase cambiada', () => {
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 222);
  const run = (edit: (text: string) => string) => {
    const { ctx } = setup(async () => null, {}, { updates: [201, 219] });
    const path = join(ctx.workspace.root, '.claude/agents/coordinador.md');
    const read = () => readFileSync(path, 'utf8');
    writeFileSync(path, edit(read()));
    const before = read();
    applyWorkspaceUpdates(ctx, update);
    const after = read();
    applyWorkspaceUpdates(ctx, update);
    assert.equal(read(), after, 'aplicarla otra vez no repite nada');
    revertWorkspaceUpdate(ctx, 222);
    assert.equal(read(), before, 'se puede deshacer');
    return after;
  };
  const shipped = run((text) => text);
  assert.match(shipped, /## Stories de foto\n\n[\s\S]*`proponer_story_de_foto`/);
  assert.match(shipped, /Un post, un carrusel o una story de video se produce con `proponer_produccion`/);
  const mine = 'Un post, un carrusel o una story se produce aquí.';
  assert.ok(run((text) => text.replace(/Un post, un carrusel o una story se produce con[^\n]+/, mine)).includes(mine), 'lo que escribió la persona sigue');
});
