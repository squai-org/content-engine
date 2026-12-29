/**
 * Publicar o programar un archivo terminado desde el chat (#231), por la API que usa el hilo: el archivo sale tal cual, a
 * cada destino con su copy, y nada se confirma mientras falte un dato. Con reloj, cola, proveedor y redes simulados.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import { type ConversationView, type Item, type ItemView, type Output, zonedToUtc } from '../src/server/domain.ts';
import { prepareFile } from '../src/server/final-file-preparation.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { linkedinAccount, login, setup, useTool } from './support.ts';

const at = (date: string, time: string) => zonedToUtc(date, time, 'America/Bogota').toISOString();
type Args = Record<string, unknown>;
type Card = ConversationView['messages'][number]['cards'][number];
type Proposed = Extract<Card, { type: 'propuesta' }>;
type Prepared = { error?: string; pieza: string; falta: string[]; ya_confirmados: string[]; encargos: { encargo: string; estado: string }[]; propuesta: string | null };

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9, 9]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom video con su audio')]);
const TOMORROW = '2027-03-30 16:00';

/** Un destino del pedido; lo que no se nombra queda como lo manda el agente cuando nadie lo mencionó. */
const to = (canal: string, copy: string | null = null, more: Args = {}) => ({
  canal, formato: '', copy_estado: copy === null ? 'pendiente' : 'dado', copy: copy ?? '', comentario_estado: 'igual', comentario: '', indicacion: '', ...more,
});
const written = (canal: string, more: Args = {}) => to(canal, null, { copy_estado: 'redactar', ...more });
const kept = (canal: string, more: Args = {}) => to(canal, null, { copy_estado: 'igual', ...more });

/** El archivo con que quedó un destino. */
const sentTo = (ctx: Context, id: string, network: string) => ctx.store.listPublications(id).find((entry) => entry.network === network)?.assets?.[0] ?? '';

/** El hilo de Squai el lunes 29 de marzo de 2027 a las 8:00 de Bogotá, con Instagram y LinkedIn conectados. */
async function scene() {
  let turn: { name: string; args: Args } | null = null;
  let result!: Prepared;
  const drafts: ExecutorInput[] = [];
  const writes = { answer: (_input: ExecutorInput): Args => ({ copy: `Generado ${drafts.length}`, first_comment: '', motivo: 'Parte de la imagen.', aclaracion: '', fuentes: [] }) };
  const env = setup(async (input) => {
    if (input.agent !== 'coordinador') {
      drafts.push(input);
      return writes.answer(input);
    }
    if (turn) result = (await useTool(input, turn.name, turn.args)) as Prepared;
    return { respuesta: 'Listo.', piezas: [] };
  });
  const { ctx, clock } = env;
  clock.set('2027-03-29T08:00:00-05:00');
  env.instagram.connected = true;
  ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(`/api/${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const api = async (method: string, path: string, body?: unknown) => {
    const { status, body: data } = await call(method, path, body);
    assert.ok(status < 300, `${method} ${path} → ${status} ${JSON.stringify(data)}`);
    return data;
  };
  const attach = async (name: string, bytes: Buffer) => {
    const id = crypto.randomUUID();
    const response = await app.request(`/api/profiles/squai/attachments/${id}?name=${encodeURIComponent(name)}`, { method: 'PUT', headers: { cookie }, body: new Uint8Array(bytes) });
    assert.equal(response.status, 201);
    return id;
  };
  let thread = '';
  const path = 'profiles/squai/conversations';
  /** Un mensaje de la persona, con lo que el coordinador hace en ese turno. */
  const say = async (args: Args | null, attachments: string[] = [], name = 'preparar_archivo') => {
    turn = args && { name, args: name === 'preparar_archivo' ? { pieza: '', adjunto: '', titulo: 'Taller', cuando: '', destinos: [], quitar: [], ...args } : args };
    const body = { text: 'Programa esta imagen', key: crypto.randomUUID(), attachments: attachments.map((id) => ({ id, use: 'publicar' })) };
    thread = (await api('POST', thread ? `${path}/${thread}/messages` : path, body)).id;
    await ctx.queue.work('chat');
    return result;
  };
  const cards = async () => ((await api('GET', `${path}/${thread}`)) as ConversationView).messages.flatMap((message) => message.cards);
  const proposals = async () => (await cards()).filter((card): card is Proposed => card.type === 'propuesta');
  const open = async () => (await proposals()).filter(({ status }) => status === 'propuesta');
  const decide = (id: string, action = 'confirm') => call('POST', `profiles/squai/proposals/${id}/${action}`);
  const items = async () => (await api('GET', 'items')) as ItemView[];
  const output = (id: string): Promise<Output> => api('GET', `items/${id}/output`);
  const work = async () => { while (ctx.store.listJobs().some(({ status }) => status === 'queued')) await ctx.queue.work('encargo'); };
  const tick = async (date?: string, time?: string) => {
    if (date && time) clock.set(at(date, time));
    await lifecycle.publishDue(ctx);
  };
  const stored = (asset: string) => readFileSync(join(ctx.config.dataDir, 'media', asset));
  return { ...env, app, call, api, attach, say, cards, proposals, open, decide, items, output, work, tick, stored, drafts, writes, thread: () => thread };
}

test('el caso real: un PNG para Instagram y LinkedIn mañana a las 4 pide solo lo que falta y sale a su hora', async () => {
  const { attach, say, open, decide, items, tick, stored, instagram, linkedin, ctx } = await scene();
  const png = await attach('taller.png', PNG);
  const first = await say({ adjunto: png, cuando: TOMORROW, destinos: [to('instagram'), to('linkedin')] }, [png]);
  assert.equal(first.propuesta, null);
  assert.deepEqual(first.falta.map((line) => line.split(':')[0]), ['Squai en Instagram', 'Squai en LinkedIn']);
  assert.doesNotMatch(first.falta.join('\n'), /PNG|JPG/);
  assert.deepEqual([await open(), (await items()).map(({ status }) => status)], [[], ['revision']]);

  const second = await say({ pieza: first.pieza, destinos: [to('instagram', 'Copy de IG\n\n#taller '), to('linkedin', 'Copy de LinkedIn')] });
  assert.deepEqual(second.falta, []);
  const [card] = await open();
  assert.deepEqual([card.summary.title, card.summary.confirm, card.summary.output?.timezone], ['Programar «Taller» para el martes, 30 de marzo de 2027, 16:00', 'Programar', 'America/Bogota']);
  assert.deepEqual(card.summary.output?.destinations.map(({ network, copy, format }) => [network, copy, format]), [['instagram', 'Copy de IG\n\n#taller ', 'post'], ['linkedin', 'Copy de LinkedIn', 'post']]);
  await decide(card.id);
  const [item] = await items();
  assert.deepEqual([item.status, item.scheduled_at], ['aprobada', at('2027-03-30', '16:00')]);
  // El original queda como llegó; solo Instagram recibe el JPG, y la tarjeta lo dice.
  assert.deepEqual(stored(item.assets[0]), PNG);
  assert.deepEqual(card.summary.output?.destinations.map(({ jpg }) => !!jpg), [true, false]);
  await tick('2027-03-30', '15:59');
  assert.equal(instagram.published.length, 0);
  await tick('2027-03-30', '16:00');
  assert.deepEqual([instagram.published.map(({ caption }) => caption), linkedin.published.map(({ caption }) => caption)], [['Copy de IG\n\n#taller '], ['Copy de LinkedIn']]);
  assert.deepEqual([stored(sentTo(ctx, item.id, 'instagram')).toString().slice(0, 4), stored(sentTo(ctx, item.id, 'linkedin'))], ['jpg:', PNG]);
  assert.deepEqual(ctx.store.listJobs().map(({ action }) => action).filter((action) => action !== 'chat'), [], 'nadie lo produjo');
});

for (const [kind, name, bytes, format, extension] of [['imagen', 'final.jpg', JPG, 'post', '.jpg'], ['video', 'final.mp4', MP4, 'reel', '.mp4']] as const) {
  for (const cuando of ['ahora', TOMORROW]) {
    test(`${kind} ${cuando === 'ahora' ? 'ahora' : 'programado'}: sale el archivo original, byte por byte y sin producción`, async () => {
      const { attach, say, open, decide, items, tick, stored, instagram, linkedin, drafts, ctx } = await scene();
      const file = await attach(name, bytes);
      const { pieza, falta } = await say({ adjunto: file, cuando, destinos: [to('instagram', 'IG', { comentario_estado: 'dado', comentario: 'Fuente' }), to('linkedin', 'LI')] }, [file]);
      assert.deepEqual(falta, []);
      const [card] = await open();
      assert.equal(card.summary.confirm, cuando === 'ahora' ? 'Publicar ahora' : 'Programar');
      await decide(card.id);
      const item = ctx.store.getItem(pieza) as Item;
      assert.deepEqual([item.format, item.iteration, item.assets[0].endsWith(extension), stored(item.assets[0]).equals(bytes)], [format, 1, true, true]);
      await tick(...(cuando === 'ahora' ? [] : (['2027-03-30', '16:00'] as const)));
      const [ig] = instagram.published;
      assert.deepEqual([ig.format, ig.caption, ig.firstComment, ig.mediaUrls.length], [format, 'IG', 'Fuente', 1]);
      assert.deepEqual(linkedin.published.map((sent) => [sent.format, sent.caption, sent.files.length]), [[format, 'LI', 1]]);
      assert.equal(drafts.length, 0);
      // El resultado sigue unido a la pieza y al hilo tras la limpieza.
      const published = (await items()).find(({ id }) => id === pieza);
      assert.deepEqual([published?.status, !!published?.conversation_id, published?.active_channels.every(({ status }) => status === 'publicada')], ['publicada', true, true]);
      assert.deepEqual(ctx.store.listJobs().filter(({ action }) => action !== 'chat'), []);
    });
  }
}

test('un copy dado y otro generado: no se confirma a medias, ni por la tarjeta ni por la API', async () => {
  const { attach, say, open, output, call, api, work, drafts, cards, decide, stored, ctx } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza, encargos, falta } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'El mío', { comentario_estado: 'dado', comentario: 'Mi comentario' }), written('linkedin', { indicacion: 'Que invite al taller' })] }, [file]);
  assert.deepEqual([encargos.length, falta], [1, ['Squai en LinkedIn: Se está escribiendo su texto.']]);
  assert.equal((await open()).length, 0);
  const shown = await output(pieza);
  assert.match(shown.blocked ?? '', /LinkedIn/);
  assert.equal((await call('POST', `items/${pieza}/schedule`, { at: at('2027-03-30', '16:00'), seen: shown.seen })).status, 409);
  assert.equal((await call('PATCH', `items/${pieza}`, { status: 'aprobada', scheduled_at: at('2027-03-30', '16:00') })).status, 409);
  assert.equal(ctx.store.getItem(pieza)?.status, 'revision');

  await work();
  assert.match(drafts[0].prompt, /Que invite al taller/);
  assert.equal(drafts[0].media?.[0].data, JPG.toString('base64'));
  const [card] = await open();
  assert.deepEqual(card.summary.output?.destinations.map(({ copy, first_comment }) => [copy, first_comment]), [['El mío', 'Mi comentario'], ['Generado 1', '']]);
  assert.ok((await cards()).some((each) => each.type === 'encargo' && each.kind === 'copy' && each.status === 'hecho'));

  // Corregir solo uno conserva el archivo, el otro texto y su comentario, y deja sin efecto la tarjeta anterior.
  const before = ctx.store.getItem(pieza)?.assets;
  await say({ pieza, destinos: [to('linkedin', 'Corregido')] });
  const now = await open();
  assert.equal(now.length, 1);
  assert.notEqual(now[0].id, card.id);
  assert.deepEqual(now[0].summary.output?.destinations.map(({ copy, first_comment }) => [copy, first_comment]), [['El mío', 'Mi comentario'], ['Corregido', '']]);
  assert.deepEqual(ctx.store.getItem(pieza)?.assets, before);
  assert.ok(stored(before![0]).equals(JPG));
  assert.equal((await decide(card.id)).status, 409);
  assert.equal(ctx.store.getItem(pieza)?.status, 'revision');
  // Una corrección escrita por el agente vuelve a dejar la tarjeta al terminar.
  await say({ pieza, canal: 'squai/linkedin', version: 0, pedido: 'Más corto' }, [], 'corregir_texto');
  assert.equal((await open()).length, 0, 'mientras se escribe no hay nada que confirmar');
  await work();
  assert.deepEqual((await open())[0].summary.output?.destinations.map(({ copy }) => copy), ['El mío', 'Generado 2']);
  await api('GET', `items/${pieza}`);
});

test('los dos generados: la tarjeta llega con el último, una sola vez', async () => {
  const { attach, say, open, work, drafts } = await scene();
  const file = await attach('final.mp4', MP4);
  const { encargos } = await say({ adjunto: file, cuando: 'ahora', destinos: [written('instagram'), written('linkedin')] }, [file]);
  assert.equal(encargos.length, 2);
  await work();
  assert.equal(drafts.length, 2);
  const cards = await open();
  assert.equal(cards.length, 1);
  assert.equal(new Set(cards[0].summary.output?.destinations.map(({ copy }) => copy)).size, 2);
});

test('si quien escribe necesita un dato, lo pregunta y no hay tarjeta hasta tenerlo', async () => {
  const { attach, say, open, work, writes, cards } = await scene();
  const file = await attach('final.jpg', JPG);
  const answer = writes.answer;
  writes.answer = () => ({ copy: '', first_comment: '', motivo: '', aclaracion: '¿Cuánto cuesta el taller?', fuentes: [] });
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [written('instagram')] }, [file]);
  await work();
  assert.equal((await open()).length, 0);
  assert.ok((await cards()).some((card) => card.type === 'encargo' && card.question === '¿Cuánto cuesta el taller?'));
  writes.answer = answer;
  await say({ pieza, destinos: [written('instagram', { indicacion: 'Cuesta 20 dólares' })] });
  await work();
  assert.equal((await open()).length, 1);
});

test('un turno repetido no encarga dos veces, y una indicación nueva llega a quien escribe', async () => {
  const { attach, say, work, drafts, ctx } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza, encargos } = await say({ adjunto: file, cuando: TOMORROW, destinos: [written('instagram', { indicacion: 'Que sea corto' })] }, [file]);
  const again = await say({ pieza, destinos: [written('instagram', { indicacion: 'Menciona el cupo limitado' })] });
  assert.equal(again.encargos[0].encargo, encargos[0].encargo);
  await work();
  assert.equal(drafts.length, 1);
  assert.match(drafts[0].prompt, /Que sea corto[\s\S]*Menciona el cupo limitado/);
  // El mismo mensaje vuelve a correr después de que el texto terminó.
  const [{ message_id, conversation_id }] = ctx.store.coordination.assignments(ctx.store.getItem(pieza)!.conversation_id!);
  const repeated = await prepareFile(ctx, { profile_id: 'squai', conversation_id, message_id }, { adjunto: file, cuando: TOMORROW, destinos: [written('instagram', { indicacion: 'Que sea corto' })] });
  assert.deepEqual([repeated.pieza, repeated.encargos, repeated.falta], [pieza, [], []]);
  assert.equal(ctx.store.listPublications(pieza)[0].copy, 'Generado 1');
});

test('quien escribe para una cuenta no recibe el texto de la cuenta de otro perfil', async () => {
  const { attach, say, work, drafts, ctx } = await scene();
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.store.saveChannel('ana', 'linkedin', { ...linkedinAccount(ctx.now()), accountId: 'ana', username: 'Ana' });
  const file = await attach('final.jpg', JPG);
  await say({ adjunto: file, cuando: TOMORROW, destinos: [to('ana/linkedin', 'PRIVADO DE ANA'), written('instagram'), to('linkedin', 'De la empresa')] }, [file]);
  await work();
  assert.doesNotMatch(drafts[0].prompt, /PRIVADO DE ANA/);
  assert.match(drafts[0].prompt, /De la empresa/);
});

test('el copy que da la persona no espera al que se estaba escribiendo, y otro archivo se vuelve a leer', async () => {
  const { attach, say, open, work, drafts, writes } = await scene();
  const [one, two] = [await attach('uno.jpg', JPG), await attach('dos.jpg', Buffer.concat([JPG, JPG]))];
  const { pieza } = await say({ adjunto: one, cuando: TOMORROW, destinos: [written('instagram')] }, [one, two]);
  await say({ pieza, adjunto: two });
  await work();
  assert.deepEqual([drafts.length, drafts[0].media?.[0].data, (await open()).length], [1, Buffer.concat([JPG, JPG]).toString('base64'), 1]);
  await say({ pieza, destinos: [written('instagram')] });
  assert.deepEqual((await say({ pieza, destinos: [to('instagram', 'El mío')] })).falta, []);
  writes.answer = () => { throw new Error('se cayó'); };
  await work();
  assert.deepEqual((await open()).map(({ summary }) => summary.output?.destinations[0].copy), ['El mío']);
});

test('una story que vuelve al feed pregunta por su copy, y recuperar un texto no espera a los demás destinos', async () => {
  const { attach, say, proposals } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'Uno'), to('linkedin')] }, [file]);
  await say({ pieza, destinos: [to('instagram', 'Dos')] });
  await say({ pieza, canal: 'squai/instagram', version: 1 }, [], 'proponer_version');
  assert.equal((await proposals()).find(({ kind }) => kind === 'recuperar-texto')?.status, 'propuesta');
  await say({ pieza, quitar: ['squai/linkedin'], destinos: [to('instagram', null, { formato: 'story', copy_estado: 'ninguno', comentario_estado: 'ninguno' })] });
  assert.match((await say({ pieza, destinos: [kept('instagram', { formato: 'feed' })] })).falta.join(), /Falta el copy/);
});

test('lo ya publicado no se retira ni cambia; quitar el destino que falló termina la pieza', async () => {
  const { attach, say, open, decide, tick, linkedin, ctx } = await scene();
  const [one, two] = [await attach('uno.jpg', JPG), await attach('dos.jpg', JPG)];
  const { pieza } = await say({ adjunto: one, cuando: 'ahora', destinos: [to('instagram', 'IG'), to('linkedin', 'LI')] }, [one, two]);
  await decide((await open())[0].id);
  linkedin.failure = 'LinkedIn rechazó la imagen.';
  await tick();
  assert.match((await say({ pieza, adjunto: two, quitar: ['squai/instagram'] })).error ?? '', /ya salió/);
  assert.deepEqual([ctx.store.getItem(pieza)?.iteration, ctx.store.getItem(pieza)?.status], [1, 'error']);
  await say({ pieza, quitar: ['squai/linkedin'] });
  assert.deepEqual([ctx.store.getItem(pieza)?.status, !!ctx.store.getItem(pieza)?.finished_at], ['publicada', true]);
});

test('un destino confirmado sale aunque se sume otro incompleto, y se avisa', async () => {
  const { attach, say, open, decide, tick, instagram, linkedin } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'IG')] }, [file]);
  await decide((await open())[0].id);
  const { ya_confirmados, falta } = await say({ pieza, destinos: [to('linkedin')] });
  assert.deepEqual([ya_confirmados, falta], [['squai/instagram'], ['Squai en LinkedIn: Falta el copy.']]);
  await tick('2027-03-30', '16:00');
  assert.deepEqual([instagram.published.length, linkedin.published.length], [1, 0]);
});

test('sumar Instagram a un PNG ya programado hace su JPG sin tocar lo confirmado; quitarlo deja solo el original', async () => {
  const { attach, say, open, decide, call, tick, stored, instagram, linkedin, ctx } = await scene();
  const png = await attach('taller.png', PNG);
  const { pieza } = await say({ adjunto: png, cuando: TOMORROW, destinos: [to('linkedin', 'LI')] }, [png]);
  const file = () => ctx.store.getItem(pieza)?.final_file;
  assert.equal(file()?.jpeg, undefined, 'LinkedIn recibe PNG: no se convierte nada');
  await decide((await open())[0].id);

  const added = await say({ pieza, destinos: [to('instagram', 'IG')] });
  assert.deepEqual([added.falta, added.ya_confirmados, ctx.store.getItem(pieza)?.iteration], [[], ['squai/linkedin'], 1]);
  assert.match(stored(file()?.jpeg?.asset ?? '').toString(), /^jpg:/);
  await say({ pieza, quitar: ['squai/instagram'] });
  assert.deepEqual([(await open()).filter(({ summary }) => summary.output?.destinations.some(({ jpg }) => jpg)).length, ctx.store.getItem(pieza)?.status], [0, 'aprobada']);

  // Desde la pieza, sumar Instagram también lo prepara.
  assert.equal((await call('PUT', `items/${pieza}/publications/squai/instagram`)).status, 200);
  await say({ pieza, destinos: [to('instagram', 'IG otra vez')] });
  await decide((await open())[0].id);
  await tick('2027-03-30', '16:00');
  assert.deepEqual([instagram.published.length, linkedin.published.length], [1, 1]);
  assert.deepEqual([stored(sentTo(ctx, pieza, 'instagram')).toString().slice(0, 4), stored(sentTo(ctx, pieza, 'linkedin'))], ['jpg:', PNG]);
});

test('sumar Instagram desde la pieza convierte el PNG aunque nadie vuelva al chat', async () => {
  const { attach, say, call, ctx } = await scene();
  const png = await attach('taller.png', PNG);
  const { pieza } = await say({ adjunto: png, cuando: TOMORROW, destinos: [to('linkedin', 'LI')] }, [png]);
  ctx.media.toJpeg = async () => { throw new Error('sin navegador'); };
  const failed = await call('PUT', `items/${pieza}/publications/squai/instagram`);
  assert.match(failed.body.error, /no se pudo convertir a JPG/);
  assert.equal(ctx.store.listPublications(pieza).length, 1, 'el destino no queda a medias');
  ctx.media.toJpeg = async (_source, target) => writeFileSync(target, 'jpg:');
  await call('PUT', `items/${pieza}/publications/squai/instagram`);
  assert.ok(ctx.store.getItem(pieza)?.final_file?.jpeg);
});

test('otro archivo descarta el JPG del anterior, y el límite de peso de Instagram se mide sobre el JPG', async () => {
  const { attach, say, output, stored, ctx } = await scene();
  const heavy = Buffer.concat([PNG, Buffer.alloc(9 * 1024 * 1024)]);
  const [one, two, three] = [await attach('uno.png', heavy), await attach('dos.png', PNG), await attach('tres.jpg', JPG)];
  ctx.media.toJpeg = async (source, target) => writeFileSync(target, `jpg:${readFileSync(source).length}`);
  const { pieza, falta } = await say({ adjunto: one, cuando: TOMORROW, destinos: [to('instagram', 'IG')] }, [one, two, three]);
  assert.deepEqual(falta, []);
  await say({ pieza, adjunto: two });
  const jpeg = ctx.store.getItem(pieza)?.final_file?.jpeg?.asset ?? '';
  assert.deepEqual([jpeg, stored(jpeg).toString()], [`${pieza}/v2.jpg`, `jpg:${PNG.length}`]);
  // Con Instagram solo, la tarjeta enseña el JPG: es lo que sale.
  assert.deepEqual((await output(pieza)).assets, [jpeg]);
  await say({ pieza, adjunto: three });
  assert.deepEqual([ctx.store.getItem(pieza)?.final_file?.jpeg, stored(ctx.store.getItem(pieza)?.assets[0] ?? '')], [undefined, JPG]);
});

test('la actualización 271 quita la pregunta del JPG a quien ya tenía la 231, sin tocar una frase cambiada', () => {
  const ASKED = 'hazlo solo si la persona acepta';
  const run = (edit: (text: string) => string) => {
    const { ctx } = setup(async () => null, {}, { updates: [201, 231] });
    const path = join(ctx.workspace.root, '.claude/agents/coordinador.md');
    const read = () => readFileSync(path, 'utf8');
    writeFileSync(path, edit(read()));
    const before = read();
    const update = WORKSPACE_UPDATES.filter(({ number }) => number === 271);
    applyWorkspaceUpdates(ctx, update);
    const after = read();
    revertWorkspaceUpdate(ctx, 271);
    assert.equal(read(), before, 'se puede deshacer');
    return after;
  };
  const shipped = run((text) => text);
  assert.ok(!shipped.includes(ASKED));
  assert.match(shipped, /copia en JPG/);
  const mine = 'Pregúntame siempre antes de convertir.';
  assert.ok(run((text) => text.replace(ASKED, mine)).includes(mine));
});

test('un video terminado no se toma como la grabación de un reel, ni desde el chat ni desde la pieza', async () => {
  const { attach, say, open, ctx } = await scene();
  const [one, two] = [await attach('final.mp4', MP4), await attach('otro.mp4', Buffer.concat([MP4, MP4]))];
  const { pieza } = await say({ adjunto: one, cuando: TOMORROW, destinos: [to('instagram', 'IG')] }, [one, two]);
  assert.match((await say({ pieza, adjunto: two, formato: '', titulo: '', encargo: '' }, [], 'proponer_grabacion')).error ?? '', /archivo terminado/);
  await assert.rejects(lifecycle.replaceFootage(ctx, pieza, () => assert.fail('no debe recibir el video')), /archivo terminado/);
  assert.deepEqual([ctx.store.getItem(pieza)?.footage || '', (await open()).map(({ kind }) => kind)], ['', ['publicar']]);
});

test('lo que la persona escribe mientras el agente redacta es lo que vale', async () => {
  const { attach, say, work, ctx } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [written('instagram')] }, [file]);
  lifecycle.editPublication(ctx, pieza, 'squai', 'instagram', { copy: 'Lo escribí yo' });
  await work();
  assert.equal(ctx.store.listPublications(pieza)[0].copy, 'Lo escribí yo');
});

test('una story sale solo con el medio; un texto que no puede llevar se resuelve con la persona', async () => {
  const { attach, say, open, decide, tick, instagram, linkedin } = await scene();
  const file = await attach('final.mp4', MP4);
  const refused = await say({ adjunto: file, cuando: 'ahora', destinos: [to('instagram', 'Un texto', { formato: 'story' })] }, [file]);
  assert.match(refused.error ?? '', /una story sale solo con la imagen o el video/);
  const none = { formato: 'story', copy_estado: 'igual' };
  assert.match((await say({ adjunto: file, cuando: 'ahora', destinos: [to('linkedin', null, none)] })).error ?? '', /no publica stories/);
  const { falta } = await say({ adjunto: file, cuando: 'ahora', destinos: [to('instagram', null, none), to('linkedin', 'En LinkedIn sí')] });
  assert.deepEqual(falta, []);
  const [card] = await open();
  assert.deepEqual(card.summary.output?.destinations.map(({ format }) => format), ['story', 'reel']);
  await decide(card.id);
  await tick();
  assert.deepEqual([instagram.published.map(({ format, caption }) => [format, caption]), linkedin.published.map(({ format, caption }) => [format, caption])], [[['story', '']], [['reel', 'En LinkedIn sí']]]);
});

test('pasar a story un destino con texto exige quitarlo antes', async () => {
  const { attach, say, open } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'Texto')] }, [file]);
  assert.match((await say({ pieza, destinos: [kept('instagram', { formato: 'story' })] })).error ?? '', /ya tiene texto/);
  const { falta } = await say({ pieza, destinos: [to('instagram', null, { formato: 'story', copy_estado: 'ninguno', comentario_estado: 'ninguno' })] });
  assert.deepEqual([falta, (await open())[0].summary.output?.destinations.map(({ format, copy }) => [format, copy])], [[], [['story', '']]]);
});

test('una hora vencida, a medias o que falta se resuelve antes; nunca se vuelve «ahora»', async () => {
  const { attach, say, open, items, decide, clock, instagram, tick } = await scene();
  const file = await attach('final.jpg', JPG);
  const asked = (cuando: string) => say({ adjunto: file, cuando, destinos: [to('instagram', 'Texto')] }, []);
  await say(null, [file]);
  assert.deepEqual(await items(), [], 'adjuntar no prepara nada');
  assert.match((await asked('2027-03-29 07:00')).error ?? '', /ya pasó/);
  assert.match((await asked('mañana a las 4')).error ?? '', /AAAA-MM-DD/);
  assert.deepEqual(await items(), []);
  assert.match((await asked('')).falta.join(), /Falta cuándo sale/);
  await asked(TOMORROW);
  const [card] = await open();
  clock.set(at('2027-03-31', '09:00'));
  await decide(card.id);
  await tick();
  assert.deepEqual([instagram.published.length, (await items())[0].status], [0, 'revision']);
});

test('otro archivo, otra hora u otro destino dejan sin efecto la tarjeta anterior', async () => {
  const { attach, say, open, decide, proposals, stored, ctx } = await scene();
  const [one, two] = [await attach('uno.jpg', JPG), await attach('dos.jpg', Buffer.concat([JPG, JPG]))];
  const { pieza } = await say({ adjunto: one, cuando: TOMORROW, destinos: [to('instagram', 'IG'), to('linkedin', 'LI')] }, [one, two]);
  const old = [(await open())[0].id];
  for (const change of [{ adjunto: two }, { cuando: '2027-03-30 18:00' }, { quitar: ['squai/linkedin'] }]) {
    await say({ pieza, ...change });
    const now = await open();
    assert.equal(now.length, 1);
    assert.ok(!old.includes(now[0].id));
    old.push(now[0].id);
  }
  for (const id of old.slice(0, -1)) assert.equal((await decide(id)).status, 409);
  const item = ctx.store.getItem(pieza) as Item;
  assert.deepEqual([item.status, item.iteration, stored(item.assets[0]).length], ['revision', 2, JPG.length * 2]);
  // Descartar no publica ni deja otra tarjeta.
  await decide(old.at(-1)!, 'discard');
  assert.deepEqual([(await open()).length, (await proposals()).at(-1)?.status, ctx.store.getItem(pieza)?.scheduled_at], [0, 'descartada', null]);
});

test('cambiar el archivo de una pieza ya programada retira su aprobación', async () => {
  const { attach, say, open, decide, tick, instagram, ctx } = await scene();
  const [one, two] = [await attach('uno.jpg', JPG), await attach('dos.jpg', JPG)];
  const { pieza } = await say({ adjunto: one, cuando: TOMORROW, destinos: [to('instagram', 'IG')] }, [one, two]);
  await decide((await open())[0].id);
  assert.equal(ctx.store.getItem(pieza)?.status, 'aprobada');
  await say({ pieza, adjunto: two });
  assert.equal(ctx.store.getItem(pieza)?.status, 'revision');
  await tick('2027-03-30', '16:00');
  assert.equal(instagram.published.length, 0);
});

test('cambiar el formato, o pedir otro texto, de una pieza ya programada retira su aprobación', async () => {
  const { attach, say, open, decide, tick, instagram, ctx, work } = await scene();
  const file = await attach('uno.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', null, { formato: 'story', copy_estado: 'igual' })] }, [file]);
  await decide((await open())[0].id);
  await say({ pieza, destinos: [to('instagram', null, { formato: 'feed' })] });
  assert.deepEqual([ctx.store.getItem(pieza)?.status, (await open()).length], ['revision', 0], 'como publicación le falta el copy');
  await say({ pieza, destinos: [to('instagram', 'Ahora sí')] });
  await decide((await open())[0].id);
  assert.equal(ctx.store.getItem(pieza)?.status, 'aprobada');
  await say({ pieza, destinos: [written('instagram')] });
  assert.equal(ctx.store.getItem(pieza)?.status, 'revision');
  await work();
  await tick('2027-03-30', '16:00');
  assert.equal(instagram.published.length, 0);
  await decide((await open())[0].id);
  assert.equal(ctx.store.getItem(pieza)?.status, 'revision', 'su hora ya pasó y no se vuelve «ahora»');
});

test('un archivo dañado, ajeno o que no llegó nunca se cambia por otra pieza', async () => {
  const { attach, say, items, ctx } = await scene();
  const file = await attach('final.jpg', JPG);
  assert.match((await say({ cuando: 'ahora', destinos: [to('instagram', 'X')] }, [])).error ?? '', /Falta el archivo/);
  assert.match((await say({ adjunto: file, cuando: 'ahora', destinos: [to('instagram', 'X')] }, [])).error ?? '', /no se envió en este hilo/);
  ctx.media.imageSize = async () => null;
  assert.match((await say({ adjunto: file, cuando: 'ahora', destinos: [to('instagram', 'X')] }, [file])).error ?? '', /no se puede abrir/);
  assert.deepEqual(await items(), []);
});

test('cada perfil publica en sus cuentas, y una cuenta desconectada se dice antes de confirmar', async () => {
  const { attach, say, items, ctx, open, decide, call, tick, linkedin } = await scene();
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.store.createProfile({ id: 'lago', name: 'Lago', type: 'empresa' });
  const file = await attach('final.jpg', JPG);
  assert.match((await say({ adjunto: file, cuando: 'ahora', destinos: [to('lago/linkedin', 'X')] }, [file])).error ?? '', /no puede publicar en el canal de Lago/);
  assert.match((await say({ adjunto: file, cuando: 'ahora', destinos: [to('ana/linkedin', 'X')] })).error ?? '', /Ana en LinkedIn: .+/);
  assert.deepEqual(await items(), []);
  // Un texto para cada cuenta de la misma red.
  ctx.store.saveChannel('ana', 'linkedin', { ...linkedinAccount(ctx.now()), accountId: 'ana', username: 'Ana' });
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('linkedin', 'De la empresa'), to('ana/linkedin', 'En primera persona')] });
  const [card] = await open();
  assert.deepEqual(card.summary.output?.destinations.map(({ profile_name, username, copy }) => [profile_name, username, copy]), [['Squai', linkedinAccount(ctx.now()).username, 'De la empresa'], ['Ana', 'Ana', 'En primera persona']]);
  assert.equal((await call('POST', `profiles/lago/proposals/${card.id}/confirm`)).status, 404);
  // Si cambia la cuenta que se vio, la tarjeta deja de valer.
  ctx.store.saveChannel('ana', 'linkedin', { ...linkedinAccount(ctx.now()), accountId: 'otra', username: 'Otra cuenta' });
  assert.equal((await decide(card.id)).status, 409);
  await say({ pieza });
  await decide((await open())[0].id);
  await tick('2027-03-30', '16:00');
  assert.deepEqual(linkedin.published.map(({ caption }) => caption), ['De la empresa', 'En primera persona']);
  ctx.store.disconnectChannel('squai', 'linkedin');
  assert.match((await say({ adjunto: file, cuando: 'ahora', destinos: [to('linkedin', 'Y')] })).error ?? '', /Squai en LinkedIn: .+/);
});

test('repetir la confirmación no duplica envíos, y un fallo de una red se reintenta solo en esa', async () => {
  const { attach, say, open, decide, tick, items, api, instagram, linkedin } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: 'ahora', destinos: [to('instagram', 'IG'), to('linkedin', 'LI')] }, [file]);
  const [card] = await open();
  await Promise.all([decide(card.id), decide(card.id)]);
  linkedin.failure = 'LinkedIn rechazó la imagen.';
  await tick();
  await decide(card.id);
  await tick();
  assert.deepEqual([instagram.published.length, linkedin.published.length], [1, 0]);
  assert.match((await items())[0].error ?? '', /LinkedIn rechazó la imagen/);
  linkedin.failure = null;
  await api('POST', `items/${pieza}/publications/squai/linkedin/retry`);
  await tick();
  assert.deepEqual([instagram.published.length, linkedin.published.map(({ caption }) => caption), (await items())[0].status], [1, ['LI'], 'publicada']);
});

test('repetir un turno cortado no abre otra pieza; la misma imagen para otra red sí', async () => {
  const { attach, say, items } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'IG')] }, [file]);
  assert.equal((await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'IG')] })).pieza, pieza);
  await say({ adjunto: file, cuando: '2027-04-01 10:00', destinos: [to('linkedin', 'LI')] });
  assert.equal((await items()).length, 2);
});

test('nadie produce ni edita un archivo terminado', async () => {
  const { attach, say, call, items } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, destinos: [to('instagram')] }, [file]);
  const [{ allowed }] = await items();
  assert.deepEqual([allowed.runs, allowed.footage, allowed.regenerate, allowed.moves], [[], false, false, ['aprobada']]);
  assert.ok((await call('POST', `items/${pieza}/run`, { action: 'produce' })).status >= 400);
});
