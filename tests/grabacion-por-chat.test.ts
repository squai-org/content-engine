/** Reel y story grabados desde el hilo (#224): el video llega antes o después de aprobar y se produce una sola vez sobre él. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Card, type ConversationView, type Item, type PreproductionCard, SQUAI } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { PNG, type Proposal, scene as chat } from './chat-support.ts';
import { linkedinAccount, MP3, reelProposal, setup, transcript } from './support.ts';

const take = (fill: number) => Buffer.concat([Buffer.from('\0\0\0\x18ftypisom0000'), Buffer.alloc(300, fill)]);
const CLIP = take(0x41);
const OTHER_CLIP = take(0x62);
const TITLE = 'Detrás de cámara';
const FORMATS = [
  { name: 'reel', seed: { format: 'reel' }, formato: 'reel', kind: 'reel' },
  { name: 'story de video', seed: { format: 'story', story_material: 'video' }, formato: 'story', kind: 'story de video' },
] as const;

async function scene() {
  const env = await chat();
  const { ctx, call, cards } = env;
  const drain = async () => { while (await ctx.queue.work()); };
  const item = (id: string) => ctx.store.getItem(id) as Item;
  const plan = async (path: string) => {
    const all = ((await call('GET', path)).body as ConversationView).messages.flatMap((message) => message.cards) as Card[];
    const found = all.filter((card): card is PreproductionCard => card.type === 'preproduccion');
    assert.ok(found.length <= 1, 'una sola tarjeta por pieza');
    return found[0];
  };
  const create = (seed: object) => ctx.store.createItem({ title: TITLE, profile_id: 'squai', ...seed } as never).id;
  /** Una pieza sin grabar, con el guion y la propuesta ya escritos en su hilo. */
  const planned = async (seed: object) => {
    const id = create(seed);
    const path = await env.say('Prepara el video', ['proponer_produccion', { pieza: id }]);
    const [producir] = (await cards(path)) as Proposal[];
    assert.equal((await env.decide(producir.id, 'confirm')).status, 200);
    await drain();
    return { id, path };
  };
  const approve = async (path: string) => {
    const card = await plan(path);
    return call('POST', `/profiles/squai/preproductions/${card.piece.id}/approve`, { version: card.version });
  };
  /** Sube un video como lo hace la tarjeta: en partes y con su cierre. */
  const send = async (target: object, bytes: Buffer = CLIP) => {
    const id = randomUUID();
    const path = `/profiles/squai/uploads/${id}`;
    assert.equal((await call('POST', path, { name: 'toma.mp4', size: bytes.length, ...target })).status, 201);
    assert.equal((await call('PUT', `${path}/parts/0`, undefined, bytes)).status, 200);
    return { id, ...(await call('POST', `${path}/complete`)) };
  };
  const record = (item: string, bytes?: Buffer) => send({ target: 'footage', item }, bytes);
  const attach = async (bytes?: Buffer) => (await send({ target: 'attachment' }, bytes)).id;
  const use = (args: object) => ['proponer_grabacion', { pieza: '', adjunto: '', formato: '', titulo: '', encargo: '', ...args }] as [string, Record<string, unknown>];
  const own = (id: string) => ({ id, use: 'referencia' });
  /** Lo que recibió quien compone, y lo que recibió quien escribe el guion. */
  const composed = () => env.inputs.filter(({ writable }) => writable);
  const written = () => env.inputs.filter(({ schema }) => 'propuesta' in ((schema as { properties: object }).properties ?? {}));
  const jobs = (id: string) => ctx.store.listItemJobs(id).filter(({ status }) => status !== 'cancelled').length;
  return { ...env, drain, item, plan, create, planned, approve, record, attach, use, own, composed, written, jobs };
}
type Scene = Awaited<ReturnType<typeof scene>>;

/** Una producción, sobre esta grabación y su transcripción, con el guion que se aprobó. */
function assertProduced({ item, composed, jobs, ctx }: Scene, id: string, clip = CLIP) {
  const piece = item(id);
  assert.deepEqual([piece.status, piece.iteration, piece.error], ['revision', 1, null]);
  assert.equal(composed().length, 1, 'una sola composición');
  const [{ prompt, writable }] = composed();
  assert.ok(prompt.includes(reelProposal.script), 'compone sobre el guion aprobado');
  assert.deepEqual(readFileSync(join(writable as string, 'grabacion', 'video.mp4')), clip);
  const { words } = JSON.parse(readFileSync(join(writable as string, 'grabacion', 'transcripcion.json'), 'utf8'));
  assert.deepEqual(words, transcript);
  assert.equal(jobs(id), 2, 'una preproducción y una producción');
  assert.equal(ctx.store.listEvents(id).filter(({ kind }) => kind === 'aprobacion').length, 1, 'una sola aprobación');
}

for (const { name, seed, formato, kind } of FORMATS) {
  test(`${name}: se aprueba, se lee lo aprobado mientras se graba y el video subido en el hilo lo produce una vez`, async () => {
    const env = await scene();
    const { id, path } = await env.planned(seed);
    const card = await env.plan(path);
    assert.deepEqual(
      [card.status, card.kind, card.guion, card.tomas, card.parts, card.material],
      ['por-aprobar', kind, reelProposal.script, reelProposal.tomas, reelProposal.propuesta, { kind: 'video', ready: false }],
    );
    assert.equal((await env.approve(path)).body.status, 'esperando');
    const waiting = await env.plan(path);
    assert.deepEqual([waiting.guion, waiting.tomas, waiting.parts], [card.guion, card.tomas, card.parts], 'lo aprobado sigue a la vista');
    assert.equal(await env.ctx.queue.work(), false, 'sin la grabación no se produce');

    const sent = await env.record(id);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal((await env.plan(path)).status, 'produciendo');
    assert.equal((await env.record(id)).status, 200);
    await env.drain();
    assert.equal((await env.plan(path)).status, 'lista');
    assertProduced(env, id);
    assert.equal((await env.record(id)).body.status, 'revision', 'el mismo video otra vez no vuelve a producir');
    assert.equal(env.jobs(id), 2);
  });

  test(`${name}: la grabación que llega antes de aprobar no cambia lo escrito y al aprobar se produce directo`, async () => {
    const env = await scene();
    const { id, path } = await env.planned(seed);
    assert.equal((await env.record(id)).status, 200);
    const card = await env.plan(path);
    assert.deepEqual([card.status, card.guion, card.material], ['por-aprobar', reelProposal.script, { kind: 'video', ready: true }]);
    assert.equal(env.written().length, 1, 'el guion que leyó para grabar no se reescribe');
    assert.equal((await env.approve(path)).body.status, 'produciendo');
    await env.drain();
    assertProduced(env, id);
  });

  test(`${name}: un video adjunto hace una pieza nueva cuyo guion parte de lo grabado, sin pedirlo otra vez`, async () => {
    const env = await scene();
    const clip = await env.attach();
    const path = await env.say('Haz esto con lo que grabé', env.use({ adjunto: clip, formato, titulo: TITLE, encargo: 'Que cierre con una pregunta.' }), [env.own(clip)]);
    const [card] = await env.cards(path);
    assert.equal(env.ctx.store.listItems().length, 0, 'sin confirmar no existe');
    assert.match(card.summary.detail, /toma\.mp4[\s\S]*cierre con una pregunta/);
    assert.equal(/Sale como story de .* en Instagram/.test(card.summary.detail), formato === 'story');
    await env.decide(card.id, 'confirm');
    await env.decide(card.id, 'confirm');
    const [piece, ...rest] = env.ctx.store.listItems();
    assert.equal(rest.length, 0, 'confirmar dos veces no la duplica');
    assert.deepEqual([piece.format, piece.title, piece.profile_id], [formato, TITLE, 'squai']);
    assert.equal((await env.plan(path)).status, 'escribiendo');
    await env.drain();
    const plan = await env.plan(path);
    assert.deepEqual([plan.status, plan.kind, plan.material], ['por-aprobar', kind, { kind: 'video', ready: true }]);
    assert.match(env.written()[0].prompt, /ya grabó su video[\s\S]*Transcripción/);
    assert.match(env.written()[0].prompt, /cierre con una pregunta/);
    assert.equal((await env.approve(path)).body.status, 'produciendo');
    await env.drain();
    assertProduced(env, piece.id);
  });
}

for (const { name, formato, kind } of FORMATS) {
  test(`${name}: se empieza por grabar desde el hilo, sin video y sin elegir nada en la ventana de la pieza`, async () => {
    const env = await scene();
    const path = await env.say('Quiero grabarme', env.use({ formato, titulo: TITLE, encargo: 'Sobre el equipo.' }));
    const [card] = await env.cards(path);
    assert.match(card.summary.detail, /por hacer[\s\S]*Sobre el equipo/);
    await env.decide(card.id, 'confirm');
    await env.drain();
    const plan = await env.plan(path);
    assert.deepEqual([plan.status, plan.kind, plan.material], ['por-aprobar', kind, { kind: 'video', ready: false }]);
    await env.approve(path);
    await env.record(plan.piece.id);
    await env.drain();
    assertProduced(env, plan.piece.id);
  });
}

test('la confirmación sigue valiendo si la pieza avanzó, y caduca si llegó otra grabación', async () => {
  const env = await scene();
  const { id, path } = await env.planned({ format: 'reel' });
  const [first, second] = [await env.attach(), await env.attach(OTHER_CLIP)];
  const [one] = await env.cards(await env.say('Esta es', env.use({ pieza: id, adjunto: first }), [env.own(first)]));
  await env.approve(path);
  assert.equal((await env.decide(one.id, 'confirm')).body.status, 'confirmada');
  await env.drain();
  assertProduced(env, id);

  const other = await env.planned({ format: 'reel', title: 'Otro' });
  const [late] = await env.cards(await env.say('Esta es', env.use({ pieza: other.id, adjunto: second }), [env.own(second)]));
  await env.record(other.id);
  assert.equal((await env.decide(late.id, 'confirm')).status, 409, 'no pisa la que subió después');
});

test('con el guion escrito y la preproducción en error, la grabación adjunta solo se guarda, como en la tarjeta', async () => {
  const env = await scene();
  const { id } = await env.planned({ format: 'reel' });
  env.ctx.store.setStatus(id, 'error', 'Se detuvo.');
  const clip = await env.attach();
  await env.agree('Esta es', env.use({ pieza: id, adjunto: clip }), [env.own(clip)]);
  await env.drain();
  assert.equal(env.written().length, 1, 'el guion no se reescribe');
  assert.ok(env.item(id).footage);
});

test('un video adjunto se usa en la pieza que lo espera solo cuando la persona lo confirma', async () => {
  const env = await scene();
  const { id, path } = await env.planned({ format: 'reel' });
  await env.approve(path);
  const clip = await env.attach();
  const other = await env.say('Aquí está la grabación', env.use({ pieza: id, adjunto: clip }), [env.own(clip)]);
  assert.equal((await env.plan(path)).status, 'esperando', 'adjuntarlo no lo usa');
  const [card] = await env.cards(other);
  assert.match(card.summary.title, /«toma\.mp4».*«Detrás de cámara»/);
  assert.match(card.summary.detail, /lo que ya aprobaste/);
  assert.equal((await env.decide(card.id, 'confirm')).body.status, 'confirmada');
  await env.drain();
  assertProduced(env, id);
});

test('otra grabación rehace el video con el guion aprobado; una pieza aprobada para salir no la cambia', async () => {
  const env = await scene();
  const { id, path } = await env.planned({ format: 'reel' });
  await env.approve(path);
  await env.record(id);
  await env.drain();
  const [first, second] = [await env.attach(), await env.attach(OTHER_CLIP)];
  await env.say('Usa esta', env.use({ pieza: id, adjunto: first }), [env.own(first)]);
  assert.match(env.results.at(-1) as string, /ya tiene esa grabación/);
  const card = await env.agree('Mejor esta toma', env.use({ pieza: id, adjunto: second }), [env.own(second)]);
  assert.match(card.summary.detail, /otra vez con esta grabación/);
  await env.drain();
  assert.deepEqual([env.item(id).status, env.item(id).iteration, env.item(id).spec?.script], ['revision', 2, reelProposal.script]);
  assert.equal(env.written().length, 1);
  assert.deepEqual(readFileSync(join(env.composed()[1].writable as string, 'grabacion', 'video.mp4')), OTHER_CLIP);

  lifecycle.edit(env.ctx, id, { status: 'aprobada', scheduled_at: new Date(env.ctx.now().getTime() + 86_400_000).toISOString() });
  const third = await env.attach();
  await env.say('Y ahora esta', env.use({ pieza: id, adjunto: third }), [env.own(third)]);
  assert.match(env.results.at(-1) as string, /no puede cambiar su grabación ahora/);
});

test('solo se propone con un video de este hilo, para una pieza que se graba y con el formato claro', async () => {
  const env = await scene();
  const reel = env.create({ format: 'reel' });
  const clip = await env.attach();
  const refused = async (args: object, reason: RegExp, attachments = [] as { id: string; use: string }[]) => {
    const path = await env.say('Usa esto', env.use(args), attachments);
    assert.equal((await env.cards(path)).length, 0);
    assert.match(env.results.at(-1) as string, reason);
  };
  await refused({ pieza: reel }, /Falta el id del adjunto/);
  await refused({ pieza: reel, adjunto: clip }, /no se envió en este hilo/);
  const file = async (name: string, bytes: Buffer) => {
    const id = randomUUID();
    assert.equal((await env.call('PUT', `/profiles/squai/attachments/${id}?name=${name}`, undefined, bytes)).status, 201);
    return id;
  };
  const [audio, photo] = [await file('voz.mp3', MP3), await file('foto.png', PNG)];
  await refused({ pieza: reel, adjunto: audio }, /no es un video/, [env.own(audio)]);
  await refused({ pieza: reel, adjunto: photo }, /no es un video/, [env.own(photo)]);
  const video = async () => { const id = await env.attach(); return [id, [env.own(id)]] as const; };
  for (const [seed, reason] of [[{ format: 'story', story_material: 'foto' }, /una story de foto/], [{ format: 'motion' }, /un motion/]] as const) {
    const [adjunto, sent] = await video();
    await refused({ pieza: env.create(seed), adjunto }, reason, [...sent]);
  }
  const [adjunto, sent] = await video();
  await refused({ adjunto, titulo: TITLE }, /formato/, [...sent]);
  assert.equal(env.ctx.store.listItemJobs(reel).length, 0);
});

test('un video dañado no reemplaza la grabación ni crea una pieza', async () => {
  const env = await scene();
  env.ctx.media.frameRate = async () => { throw new Error('moov atom not found'); };
  const clip = await env.attach();
  const path = await env.say('Haz un reel', env.use({ adjunto: clip, formato: 'reel', titulo: TITLE }), [env.own(clip)]);
  const [card] = await env.cards(path);
  const refused = await env.decide(card.id, 'confirm');
  assert.match(refused.body.error, /no se puede abrir como video/);
  assert.equal(refused.body.status, 'propuesta', 'se puede confirmar otra vez');
  assert.equal(env.ctx.store.listItems().length, 0);
});

test('la story de video solo llega a Instagram, como story; el reel sale en los canales del perfil', async () => {
  const env = await scene();
  env.ctx.store.saveChannel(SQUAI.id, 'linkedin', linkedinAccount(env.ctx.now()));
  const make = async (formato: string, bytes: Buffer) => {
    const clip = await env.attach(bytes);
    await env.agree('Hazlo', env.use({ adjunto: clip, formato, titulo: formato }), [env.own(clip)]);
    await env.drain();
    const { id } = env.ctx.store.listItems().find(({ title }) => title === formato) as Item;
    return id;
  };
  const networks = (id: string) => env.ctx.store.listPublications(id).map(({ network }) => network).sort();
  assert.deepEqual(networks(await make('reel', CLIP)), ['instagram', 'linkedin']);
  const story = await make('story', OTHER_CLIP);
  assert.deepEqual(networks(story), ['instagram']);
  lifecycle.approve(env.ctx, story);
  await env.drain();
  lifecycle.edit(env.ctx, story, { status: 'aprobada', scheduled_at: new Date(env.ctx.now().getTime() - 60_000).toISOString() });
  await lifecycle.publishDue(env.ctx);
  assert.equal(env.item(story).status, 'publicada', env.item(story).error ?? '');
  assert.deepEqual(env.published.map(({ format }) => format), ['story']);
  assert.match(env.published[0].mediaUrls[0], /\.mp4$/);
  assert.equal(env.linkedin.published.length, 0);
});

test('la actualización 224 enseña al coordinador a usar la grabación, una vez, sin tocar una frase cambiada', () => {
  const ASKED = 'Si manda un video, no es una story de foto: díselo y pregunta qué quiere hacer con él.';
  const run = (edit: (text: string) => string) => {
    const { ctx } = setup(async () => null, {}, { updates: [201, 219, 222, 223] });
    const path = join(ctx.workspace.root, '.claude/agents/coordinador.md');
    const read = () => readFileSync(path, 'utf8');
    writeFileSync(path, edit(read()));
    const before = read();
    const update = WORKSPACE_UPDATES.filter(({ number }) => number === 224);
    applyWorkspaceUpdates(ctx, update);
    const after = read();
    applyWorkspaceUpdates(ctx, update);
    assert.equal(read(), after, 'aplicarla otra vez no repite nada');
    revertWorkspaceUpdate(ctx, 224);
    assert.equal(read(), before, 'se puede deshacer');
    return after;
  };
  const shipped = run((text) => text);
  assert.match(shipped, /## Reel y story grabados\n\n[\s\S]*`proponer_grabacion`/);
  assert.ok(!shipped.includes(ASKED));
  const mine = 'Si manda un video, avísame.';
  assert.ok(run((text) => text.replace(ASKED, mine)).includes(mine));
});
