/**
 * Citar piezas y recursos (#205), con dos perfiles y datos controlados. El coordinador y el productor son de prueba;
 * la búsqueda, el hilo, la propuesta, la cola y las carpetas son los de verdad.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Card, ConversationView, Format, Item, Mention } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { videoSeconds, videoStill } from '../src/server/video-frames.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { activate, copies, login, proposal, setup, useTool } from './support.ts';

const LINK = 'https://www.instagram.com/reel/DdRXoLEhCoS/';
const UNKNOWN = 'https://www.instagram.com/reel/NoEsNuestra/';
const svg = (color: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/></svg>`);
type Proposal = Extract<Card, { type: 'propuesta' }>;
type Call = [tool: string, args: Record<string, unknown>];
type Shown = { type: string; text?: string; data?: string };

/** Mira un video de referencia como lo hace el productor. */
async function moments(input: ExecutorInput, video: number, segundos: number[]): Promise<{ text: string; images: string[]; failed: boolean }> {
  const server = input.servers?.find(({ name }) => name === 'referencias');
  assert.ok(server && 'url' in server, 'el productor recibe con qué mirar los videos');
  const response = await fetch(server.url, {
    method: 'POST',
    headers: { ...server.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fotogramas', arguments: { video, segundos } } }),
  });
  const { result } = (await response.json()) as { result: { content: Shown[]; isError?: boolean } };
  return {
    text: result.content.map(({ text }) => text ?? '').join('\n'),
    images: result.content.flatMap(({ data }) => (data ? [Buffer.from(data, 'base64').toString()] : [])),
    failed: Boolean(result.isError),
  };
}

async function world({ seconds = 20 } = {}) {
  const calls: Call[] = [];
  const answers: unknown[] = [];
  const coordinator: ExecutorInput[] = [];
  const producer: ExecutorInput[] = [];
  const hooks: { producing?: (input: ExecutorInput) => Promise<void>; assigned?: (input: ExecutorInput) => Promise<void> } = {};
  const env = setup(async (input) => {
    if (input.agent === 'coordinador') {
      coordinator.push(input);
      const next = calls.shift();
      if (next) answers.push(await useTool(input, ...next));
      return { respuesta: 'Listo.', piezas: [] };
    }
    if (input.prompt.includes('según este encargo del coordinador')) {
      await hooks.assigned?.(input);
      const idea = { title: 'Idea citada', message: 'Una frase.', pillar: '', format: 'post', service: '', funnel: '', cta: '', hook: '', situation: '', scheduled_at: '', channels: [] };
      return { aclaracion: '', idea, motivo: 'Responde a lo pedido.', referencias: [] };
    }
    if (input.writable) {
      producer.push(input);
      await hooks.producing?.(input);
    }
    const channel = /Canales activos: ([\w-]+\/\w+)/.exec(input.prompt)?.[1];
    return input.writable ? null : { ...structuredClone(proposal), copies: copies(proposal.copies[0].copy, channel) };
  }, {}, { composes: true, seconds: async () => seconds });
  const { ctx } = env;
  activate(ctx);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana', 'squai');
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = async (method: string, path: string, data?: unknown) => {
    const response = await app.request(`/api${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: response.status, body: await response.json() };
  };
  const work = async () => { while (await ctx.queue.work()); };
  const get = (id: string) => ctx.store.getItem(id) as Item;
  const make = async (title: string, format: Format = 'carrusel', profile_id = 'squai', message = ''): Promise<Item> => {
    const { id } = lifecycle.create(ctx, { title, format, profile_id, message });
    if (!ctx.store.latestJob(id)) lifecycle.requestRun(ctx, 'produce', id);
    await work();
    if (get(id).status === 'preproduccion') lifecycle.approve(ctx, id);
    await work();
    assert.equal(get(id).status, 'revision', get(id).error ?? '');
    return get(id);
  };
  const save = (profile: string, name: string, color: string) =>
    ctx.workspace.profile(profile).resources.save([{ kind: 'imagen', name, mime: 'image/svg+xml', bytes: svg(color) }])[0];
  const send = async (text: string, refs: object[] = [], next?: Call, key: string = crypto.randomUUID()) => {
    if (next) calls.push(next);
    const sent = await call('POST', '/profiles/squai/conversations', { key, text, refs, attachments: [] });
    await ctx.queue.work('chat');
    return { ...sent, path: `/profiles/squai/conversations/${(sent.body as ConversationView).id}` };
  };
  const card = async (path: string) => ((await call('GET', path)).body as ConversationView).messages.flatMap(({ cards }) => cards)[0] as Proposal;
  return {
    ...env, answers, coordinator, producer, hooks, call, work, get, make, save, send, card,
    search: async (q: string, profile = 'squai') => (await call('GET', `/profiles/${profile}/mentions?q=${encodeURIComponent(q)}`)).body as Mention[],
    confirm: (id: string) => call('POST', `/profiles/squai/proposals/${id}/confirm`),
    publish(piece: Item, permalink = LINK) {
      const [{ profile_id, network }] = ctx.store.listPublications(piece.id);
      ctx.store.updatePublication(piece.id, profile_id, network, { status: 'publicada', permalink });
      ctx.store.setStatus(piece.id, 'publicada', null);
      return get(piece.id);
    },
    notices: (id: string) => ctx.store.listEvents(id).filter(({ kind }) => kind === 'aviso').map(({ detail }) => detail).join('\n'),
  };
}
const cite = ({ id, iteration }: Item) => `pieza:${id}-v${iteration}`;

test('al buscar salen las piezas y los recursos del perfil con su tipo, su dueño y su versión, y nada de otro perfil', async () => {
  const { make, save, search } = await world();
  const own = await make('Guía de agentes');
  const foreign = await make('Guía de Ana', 'carrusel', 'ana');
  const [mine, hers] = [save('squai', 'guia-fondo.svg', 'navy'), save('ana', 'guia-ana.svg', 'red')];
  const found = await search('guia');
  assert.deepEqual(found.map(({ id }) => id).sort(), [own.id, mine.id].sort());
  const [piece, resource] = [found.find(({ id }) => id === own.id), found.find(({ id }) => id === mine.id)] as Mention[];
  assert.deepEqual([piece.kind, piece.type, piece.version, piece.title], ['pieza', 'carrusel', 1, 'Guía de agentes']);
  assert.deepEqual([resource.kind, resource.type, resource.version], ['recurso', 'imagen', 1]);
  assert.ok(piece.owner && resource.owner);
  assert.deepEqual((await search('guia', 'ana')).map(({ id }) => id).sort(), [foreign.id, hers.id].sort());
  // Tampoco por su identidad exacta.
  for (const query of [foreign.id, cite(foreign), `recurso:${hers.id}-v1`]) assert.deepEqual(await search(query), [], query);
});

test('un enlace registrado da su pieza, también como lo comparte la red, y uno desconocido o de otro perfil no da nada', async () => {
  const { make, publish, search } = await world();
  const piece = publish(await make('Reel publicado', 'motion'));
  const other = publish(await make('De Ana', 'carrusel', 'ana'), 'https://www.instagram.com/p/DeAna/');
  for (const link of [LINK, LINK.slice(0, -1), `${LINK}?igsh=abc`, piece.id]) assert.deepEqual((await search(link)).map(({ id }) => id), [piece.id], link);
  for (const link of [UNKNOWN, 'https://www.instagram.com/p/DeAna/', other.id, 'https://www.instagram.com/']) assert.deepEqual(await search(link), [], link);
});

test('«conserva la estructura de A y toma de B solo el fondo»: dos piezas con el mismo título llegan distintas, cada una con su papel', async () => {
  const { make, send, card, confirm, work, producer, coordinator, get, hooks } = await world();
  const [a, b, target] = [await make('Guía'), await make('Guía'), await make('Nueva')];
  const text = 'En la nueva, conserva la estructura de @Guía y toma de @Guía (2) solo el fondo.';
  const { status, path } = await send(
    text,
    [{ kind: 'pieza', id: a.id, version: 1, name: '@Guía' }, { kind: 'pieza', id: b.id, version: 1, name: '@Guía (2)' }],
    ['proponer_ajuste', { pieza: target.id, indicacion: `Conserva la estructura de ${cite(a)}. Toma de ${cite(b)} solo el fondo.`, laminas: [] }],
  );
  assert.equal(status, 201);
  const { prompt } = coordinator[0];
  for (const [name, piece] of [['@Guía', a], ['@Guía (2)', b]] as const) assert.ok(prompt.includes(`"mencion":"${name}","cita":"${cite(piece)}"`), name);

  const { id, summary: { detail } } = await card(path);
  assert.ok(!/[\da-f]{8}-[\da-f]{4}/.test(detail), 'la persona lee nombres y no identificadores');
  assert.equal(detail.match(/«Guía»/g)?.length, 2);

  producer.length = 0;
  const read: string[] = [];
  hooks.producing = async (input) => void read.push(...[...input.prompt.matchAll(/Imagen 1: `([^`]+)`/g)].map(([, file]) => readFileSync(file, 'utf8')));
  assert.equal((await confirm(id)).status, 200);
  await work();
  assert.equal(get(target.id).status, 'revision', get(target.id).error ?? '');
  const brief = producer[0].prompt;
  assert.ok(brief.includes(`Conserva la estructura de ${cite(a)}. Toma de ${cite(b)} solo el fondo.`));
  assert.ok(brief.includes(`\`${cite(a)}\`: «Guía», carrusel, versión 1.`) && brief.includes(`\`${cite(b)}\`: «Guía», carrusel, versión 1.`));
  assert.equal(read.length >= 2, true, 'el productor abre el resultado final de las dos');
});

test('el enlace de una publicación da el archivo de ese destino, y una versión exacta nunca da otra', async () => {
  const { ctx, make, publish, search, send, coordinator, producer, hooks } = await world();
  const piece = await make('Reel en dos redes', 'motion');
  const media = join(ctx.config.dataDir, 'media');
  const [old, current] = ['viejo.mp4', piece.assets.find((asset) => asset.endsWith('.mp4')) as string];
  writeFileSync(join(media, old), 'MP4 anterior');
  publish(piece);
  ctx.store.updatePublication(piece.id, 'squai', 'instagram', { assets: [old] });
  const other = 'https://www.linkedin.com/feed/update/urn:li:share:7/';
  ctx.store.addPublication(piece.id, 'squai', 'linkedin');
  ctx.store.updatePublication(piece.id, 'squai', 'linkedin', { status: 'publicada', permalink: other, assets: [current] });

  // Pegado, el enlace elige la pieza y conserva cuál publicación era.
  const [mention] = await search(other);
  assert.deepEqual([mention.id, mention.link], [piece.id, other]);
  await send('Como @Reel', [{ ...mention, name: '@Reel' }]);
  assert.ok(coordinator[0].prompt.includes(`"mencion":"@Reel","cita":"${other}"`));

  const seen: string[] = [];
  hooks.producing = async ({ prompt }) => { seen.push(readFileSync(/MP4 final `([^`]+)`/.exec(prompt)?.[1] ?? assert.fail('sin MP4'), 'utf8')); };
  const latest = readFileSync(join(media, current), 'utf8');
  for (const [cited, expected] of [[other, latest], [LINK, 'MP4 anterior'], [cite(piece), latest]]) {
    [seen.length, producer.length] = [0, 0];
    await make('Otra', 'motion', 'squai', `Con el ritmo de ${cited}`);
    assert.equal(seen[0], expected, cited);
  }
});

test('un archivo terminado en MOV también se puede citar y mirar', async () => {
  const { ctx, make, search, hooks } = await world({ seconds: 47 });
  const piece = await make('Video entregado', 'motion');
  const asset = `${piece.id}/entregado.mov`;
  mkdirSync(join(ctx.config.dataDir, 'media', piece.id), { recursive: true });
  writeFileSync(join(ctx.config.dataDir, 'media', asset), 'MOV de la persona');
  ctx.store.updateItem(piece.id, { assets: [asset], final_file: { attachment: 'adjunto', name: 'entregado.mov', bytes: 17, size: null, seconds: 47, when: null, waiting: [] } });
  assert.deepEqual((await search('entregado')).map(({ id }) => id), [piece.id]);
  const seen: string[] = [];
  hooks.producing = async (input) => {
    if (seen.length) return;
    seen.push(readFileSync(/MOV final `([^`]+)`/.exec(input.prompt)?.[1] ?? assert.fail('sin MOV'), 'utf8'), ...(await moments(input, 1, [40])).images);
  };
  const item = await make('Otra', 'motion', 'squai', `Con el ritmo de ${cite(piece)}`);
  assert.deepEqual(seen, ['MOV de la persona', 'jpg:40'], ctx.store.listEvents(item.id).map(({ detail }) => detail).join('\n'));
});

test('un encargo de idea recibe el resultado de lo citado y puede mirar el video; si ya no está, lo dice', async () => {
  const { ctx, make, send, hooks, call } = await world({ seconds: 47 });
  const reel = await make('Reel citado', 'motion');
  const refs = [{ kind: 'pieza', id: reel.id, version: 1, name: '@Reel citado' }];
  const [prompts, stills]: [string[], string[]] = [[], []];
  hooks.assigned = async (input) => {
    prompts.push(input.prompt);
    if (input.prompt.includes('MP4 final')) stills.push(...(await moments(input, 1, [40])).images);
  };
  await send('Una idea a partir de @Reel citado', refs, ['encargar_idea', { encargo: `Una idea con el ritmo de ${cite(reel)}`, referencias: [] }]);
  await ctx.queue.work('encargo');
  assert.deepEqual(stills, ['jpg:40']);

  const { path } = await send('Otra idea con @Reel citado', refs, ['encargar_idea', { encargo: `Otra idea con el ritmo de ${cite(reel)}`, referencias: [] }]);
  lifecycle.remove(ctx, reel.id);
  await ctx.queue.work('encargo');
  assert.match(prompts[1], /no están disponibles[^]*No las reemplaces/);
  const cards = ((await call('GET', path)).body as ConversationView).messages.flatMap((message) => message.cards);
  assert.match(JSON.stringify(cards), /No se usó una referencia: @Reel citado, no existe en este perfil/);
  assert.ok(!existsSync(join(ctx.config.dataDir, 'cache/referencias')) || !readdirSync(join(ctx.config.dataDir, 'cache/referencias')).length, 'no queda copia de lo citado');
});

test('al confirmar que se produzca, se dice si lo citado se retiró de la Biblioteca', async () => {
  const { ctx, save, send, card } = await world();
  const resource = save('squai', 'fondo.svg', 'navy');
  const { id } = ctx.store.createItem({ title: 'Con fondo', format: 'carrusel', message: `El color de recurso:${resource.id}-v1` });
  ctx.workspace.profile('squai').resources.retire(resource.id);
  const { path } = await send('Prodúcela', [], ['proponer_produccion', { pieza: id }]);
  assert.match((await card(path)).summary.detail, /recurso que ya se retiró de la Biblioteca/);
});

test('lo que no es del perfil no se puede citar, y sin esa cita el mismo pedido se envía', async () => {
  const { make, save, send, ctx } = await world();
  const [own, foreign] = [await make('Propia'), await make('Secreta de Ana', 'carrusel', 'ana')];
  const hers = save('ana', 'secreto.svg', 'red');
  const valid = { kind: 'pieza', id: own.id, version: 1, name: '@Propia' };
  const key = crypto.randomUUID();
  for (const ref of [{ kind: 'pieza', id: foreign.id, version: 1 }, { kind: 'recurso', id: hers.id, version: 1 }, { kind: 'pieza', id: own.id, version: 9 }]) {
    const { status, body } = await send('Hazlo así', [valid, ref], undefined, key);
    assert.ok(status === 404 || status === 409, String(status));
    assert.ok(!JSON.stringify(body).includes('Secreta') && !JSON.stringify(body).includes('secreto'), 'el error no cuenta qué es');
  }
  assert.equal(ctx.store.conversations.list('squai').length, 0, 'nada quedó a medias');
  assert.equal((await send('Hazlo así', [valid], undefined, key)).status, 201);
  assert.equal((await send('Hazlo así', [valid], undefined, key)).status < 300, true);
  assert.equal(ctx.store.conversations.list('squai').length, 1, 'repetir el envío no lo duplica');
});

test('un identificador o un enlace que no es del perfil se le dice al coordinador sin contar nada de él', async () => {
  const { make, send, coordinator, publish, call, producer, notices } = await world();
  const foreign = publish(await make('Secreta de Ana', 'carrusel', 'ana'), 'https://www.instagram.com/p/DeAna/');
  await send(`Como ${cite(foreign)}`);
  assert.ok(coordinator[0].prompt.includes(`{"mencion":"${cite(foreign)}","disponible":false}`));
  assert.ok(!coordinator[0].prompt.includes('Secreta'));

  // Un enlace de otro perfil se trata igual que uno de nadie: no se sabe que existe.
  for (const link of ['https://www.instagram.com/p/DeAna/', UNKNOWN]) {
    await send(`Como ${link}`);
    assert.ok(!coordinator.at(-1)?.prompt.includes('"disponible":false'), link);
    producer.length = 0;
    const item = await make('Nueva', 'carrusel', 'squai', `Como ${link}`);
    assert.ok(!producer[0].prompt.includes('no están disponibles') && !/No se usó/.test(notices(item.id)), link);
  }
  const many = await call('POST', '/profiles/squai/conversations', { key: crypto.randomUUID(), text: Array.from({ length: 11 }, (_, version) => `pieza:${foreign.id}-v${version}`).join(' '), refs: [], attachments: [] });
  assert.equal(many.status, 201, 'lo que no es del perfil no cuenta como cita');
});

test('una publicación cuyos temporales ya se borraron sirve por su resultado final, y no se copia a la Biblioteca', async () => {
  const { make, publish, ctx, producer, hooks, get } = await world({ seconds: 47 });
  const piece = publish(await make('Publicada', 'motion'));
  for (const folder of ['composiciones', 'cache', 'bocetos', 'grabaciones']) rmSync(join(ctx.config.dataDir, folder), { recursive: true, force: true });
  const before = ctx.workspace.profile('squai').resources.list().length;
  producer.length = 0;
  let final = '';
  hooks.producing = async ({ prompt }) => { final ||= readFileSync(/MP4 final `([^`]+)`/.exec(prompt)?.[1] ?? assert.fail('sin MP4'), 'utf8'); };
  await make('Otra', 'motion', 'squai', `Con el ritmo de ${LINK}`);
  assert.equal(final, readFileSync(join(ctx.config.dataDir, 'media', piece.assets[0]), 'utf8'));
  assert.equal(ctx.workspace.profile('squai').resources.list().length, before);
  assert.deepEqual(get(piece.id), piece, 'la publicación queda intacta');
});

test('el productor elige qué momentos mirar, en toda la duración, y puede pedir más', async () => {
  const { make, publish, hooks } = await world({ seconds: 47 });
  publish(await make('Referencia', 'motion'));
  const seen: Awaited<ReturnType<typeof moments>>[] = [];
  hooks.producing = async (input) => {
    if (seen.length) return;
    assert.match(input.prompt, /de 47 s/);
    for (const [video, at] of [[1, [0, 13.5, 47]], [1, [44, 44.5]], [1, [48]], [2, [1]], [1, []]] as const) seen.push(await moments(input, video, [...at]));
  };
  await make('Otra', 'motion', 'squai', `Con el ritmo de ${LINK}`);
  const [first, more, outside, none, empty] = seen;
  assert.equal(first.images.length, 3);
  assert.equal(first.images[1], 'jpg:13.5');
  assert.ok(Number(first.images[2].slice(4)) > 46, 'llega al final');
  assert.deepEqual(more.images, ['jpg:44', 'jpg:44.5']);
  assert.ok(outside.failed && /dura 47 s/.test(outside.text), outside.text);
  assert.ok(none.failed && empty.failed);
});

test('de un video de verdad se saca el momento pedido, también el del final', { skip: spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'falta FFmpeg' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ce-momentos-'));
  try {
    const video = join(dir, 'video.mp4');
    // Rojo los primeros 11 segundos y azul el último.
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x568:r=30:d=11', '-f', 'lavfi', '-i', 'color=blue:s=320x568:r=30:d=1', '-filter_complex', 'concat=n=2', '-pix_fmt', 'yuv420p', video], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);
    assert.equal(Math.round(await videoSeconds('ffmpeg', video)), 12);
    const color = async (at: number) => {
      const still = join(dir, `${at}.jpg`);
      await videoStill('ffmpeg', video, at, still);
      const [red, , blue] = spawnSync('ffmpeg', ['-v', 'error', '-i', still, '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).stdout;
      return red > blue ? 'rojo' : 'azul';
    };
    assert.deepEqual([await color(0), await color(10.5), await color(11.9)], ['rojo', 'rojo', 'azul']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('un recurso citado llega a quien compone en la versión que se citó', async () => {
  const { ctx, make, save, send, card, confirm, work, coordinator, get, hooks } = await world();
  const target = await make('Nueva');
  const resource = save('squai', 'fondo.svg', 'navy');
  const token = `recurso:${resource.id}-v${resource.version}`;
  const { path } = await send('Usa @fondo.svg en la nueva', [{ kind: 'recurso', id: resource.id, version: resource.version, name: '@fondo.svg' }], ['proponer_ajuste', { pieza: target.id, indicacion: `De ${token}, el color de fondo.`, laminas: [] }]);
  assert.ok(coordinator[0].prompt.includes(`"mencion":"@fondo.svg","cita":"${token}"`));
  // La vigente pasa a ser otra: vale la que se citó.
  ctx.workspace.profile('squai').resources.save([{ kind: 'imagen', name: 'fondo.svg', mime: 'image/svg+xml', bytes: svg('gold') }], resource.id);
  const staged = new Set<string>();
  hooks.producing = async ({ writable }) => {
    const folder = join(writable as string, 'marca/pedidos');
    if (existsSync(folder)) for (const name of readdirSync(folder)) staged.add(readFileSync(join(folder, name), 'utf8'));
  };
  await confirm((await card(path)).id);
  await work();
  assert.equal(get(target.id).status, 'revision', get(target.id).error ?? '');
  assert.ok([...staged].some((text) => text.includes('navy')) && ![...staged].some((text) => text.includes('gold')), [...staged].join('\n'));
});

test('si una referencia deja de estar antes de confirmar, se dice cuál y la pieza no cambia', async () => {
  const { make, save, send, card, confirm, get, ctx } = await world();
  const [a, target] = [await make('Guía'), await make('Nueva')];
  const { path } = await send('Como @Guía', [{ kind: 'pieza', id: a.id, version: 1, name: '@Guía' }], ['proponer_ajuste', { pieza: target.id, indicacion: `La estructura de ${cite(a)}.`, laminas: [] }]);
  lifecycle.remove(ctx, a.id);
  await confirm((await card(path)).id);
  const after = await card(path);
  assert.notEqual(after.status, 'confirmada');
  assert.match(after.error ?? '', /referencia/);
  assert.deepEqual([get(target.id).status, get(target.id).annotations], ['revision', []]);

  // Lo mismo al proponer un reel que se va a grabar.
  const b = await make('Otra guía');
  const pieces = ctx.store.listItems().length;
  const reel = await send('Un reel como @Otra guía', [{ kind: 'pieza', id: b.id, version: 1, name: '@Otra guía' }], ['proponer_grabacion', { pieza: '', adjunto: '', formato: 'reel', titulo: 'Reel nuevo', encargo: `El ritmo de ${cite(b)}.` }]);
  assert.match((await card(reel.path)).summary.detail, /El ritmo de «Otra guía»/);
  lifecycle.remove(ctx, b.id);
  await confirm((await card(reel.path)).id);
  assert.match((await card(reel.path)).error ?? '', /referencia/);
  assert.equal(ctx.store.listItems().length, pieces - 1);

  const resource = save('squai', 'fondo.svg', 'navy');
  const other = await send('Usa el fondo', [], ['proponer_ajuste', { pieza: target.id, indicacion: `El color de recurso:${resource.id}-v1.`, laminas: [] }]);
  ctx.workspace.profile('squai').resources.retire(resource.id);
  await confirm((await card(other.path)).id);
  assert.match((await card(other.path)).error ?? '', /recurso citado ya no está/);
  assert.equal(get(target.id).status, 'revision');
});

test('si deja de estar antes de producir, el productor no la reemplaza y la pieza lo avisa', async () => {
  const { make, producer, notices, ctx } = await world();
  const a = await make('Guía');
  lifecycle.remove(ctx, a.id);
  producer.length = 0;
  const item = await make('Nueva', 'carrusel', 'squai', `La estructura de ${cite(a)}`);
  assert.match(producer[0].prompt, /no están disponibles[^]*No las reemplaces/);
  assert.match(notices(item.id), /No se usó la referencia/);
});

test('la actualización 205 enseña los papeles de cada cita una sola vez, y se puede deshacer', () => {
  const { ctx } = setup(async () => null);
  const read = () => ['coordinador', 'productor'].map((agent) => readFileSync(join(ctx.workspace.root, `.claude/agents/${agent}.md`), 'utf8'));
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 205);
  const before = read();
  applyWorkspaceUpdates(ctx, update);
  const after = read();
  after.forEach((text, index) => assert.ok(text.startsWith(before[index].trimEnd()) && text !== before[index]));
  assert.ok(after[0].includes('`cita`') && after[1].includes('`fotogramas`'));
  applyWorkspaceUpdates(ctx, update);
  assert.deepEqual(read(), after);
  revertWorkspaceUpdate(ctx, 205);
  assert.deepEqual(read(), before);
});
