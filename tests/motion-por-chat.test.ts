import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Card, ConversationView, Item, PreproductionCard } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { RESTARTED } from '../src/server/proposals.ts';
import { joinCards } from '../src/web/publicaciones.ts';
import { type Proposal, scene as chat } from './chat-support.ts';
import { MP3, reelProposal } from './support.ts';

type Shown = PreproductionCard;
const OTHER_MP3 = Buffer.concat([MP3, Buffer.alloc(32, 7)]);

/** Un hilo desde el que se pide un motion, con lo que la persona ve y puede hacer en él. */
async function scene() {
  const env = await chat();
  const { ctx, call, cards } = env;
  const drain = async () => { while (await ctx.queue.work()); };
  const item = (id: string) => ctx.store.getItem(id) as Item;
  const all = async (path: string) => ((await call('GET', path)).body as ConversationView).messages.flatMap((message) => message.cards) as Card[];
  /** La tarjeta del plan del motion en ese hilo. */
  const plan = async (path: string) => {
    const found = (await all(path)).filter((card): card is Shown => card.type === 'preproduccion');
    assert.ok(found.length <= 1, 'una sola tarjeta por pieza');
    return found[0];
  };
  /** Pide producir un motion en un hilo nuevo y espera su preproducción. */
  const ask = async (voiceover = false) => {
    const { id } = ctx.store.createItem({ title: 'Qué es un agente', format: 'motion', profile_id: 'squai', voiceover } as never);
    const path = await env.say('Produce el motion de agentes', ['proponer_produccion', { pieza: id }]);
    const [producir] = (await cards(path)) as Proposal[];
    assert.equal((await env.decide(producir.id, 'confirm')).status, 200);
    return { id, path };
  };
  const planned = async (voiceover = false) => {
    const asked = await ask(voiceover);
    await drain();
    return asked;
  };
  const approve = async (path: string, version?: string, profile = 'squai') => {
    const card = await plan(path);
    return call('POST', `/profiles/${profile}/preproductions/${card.piece.id}/approve`, { version: version ?? card.version });
  };
  const upload = (id: string, audio = MP3, name = 'voz.mp3') => call('POST', `/items/${id}/voice?name=${name}`, undefined, audio);
  const jobs = (id: string) => ctx.store.listItemJobs(id);
  return { ...env, drain, item, all, plan, ask, planned, approve, upload, jobs };
}

test('motion sin narración: el hilo muestra guion y propuesta, y una sola aprobación lo produce', async () => {
  const { ctx, ask, plan, drain, approve, item, jobs, all, folderRenders } = await scene();
  const { id, path } = await ask();
  assert.equal((await plan(path)).status, 'escribiendo', 'mientras se escribe, el hilo lo dice');
  await drain();

  const card = await plan(path);
  assert.equal(card.status, 'por-aprobar');
  assert.equal(card.guion, reelProposal.script);
  assert.deepEqual(card.parts, reelProposal.propuesta);
  assert.equal(card.material, null, 'sin narración no espera nada de la persona');
  assert.equal(folderRenders.length, 0);

  const approved = await approve(path);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.status, 'produciendo');
  await drain();
  const done = await plan(path);
  assert.equal(done.status, 'lista');
  assert.ok(done.copy, 'se abre para revisarla');
  assert.equal(item(id).status, 'revision');
  assert.equal(jobs(id).length, 2, 'una preproducción y una producción');
  assert.equal(ctx.store.listEvents(id).filter(({ kind }) => kind === 'aprobacion').length, 1);
  // El encargo que lo pidió no repite el avance que ya cuenta la tarjeta del plan.
  assert.equal((await all(path)).filter((each) => each.type === 'propuesta' && each.work).length, 0);
});

test('aprobar dos veces no produce dos veces, y no se aprueba lo que cambió mientras se leía', async () => {
  const { planned, plan, approve, call, jobs, drain, item } = await scene();
  const { id, path } = await planned();
  const seen = (await plan(path)).version;
  assert.equal((await call('PATCH', `/items/${id}`, { script: 'Otro guion.' })).status, 200);
  const stale = await approve(path, seen);
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /cambió/i);
  assert.equal(item(id).status, 'preproduccion');
  const now = await plan(path);
  assert.equal(now.guion, 'Otro guion.');
  assert.equal(now.status, 'por-aprobar');

  assert.equal((await approve(path)).status, 200);
  assert.equal((await approve(path, now.version)).body.status, 'produciendo', 'repetirla devuelve cómo va');
  await drain();
  assert.equal(jobs(id).length, 2);
  assert.equal((await approve(path, now.version)).body.status, 'lista');
});

test('motion con narración: aprobado, espera solo la voz; al subirla se produce una vez aunque se suba dos', async () => {
  const { planned, plan, approve, upload, drain, item, jobs, inputs, ctx } = await scene();
  const { id, path } = await planned(true);
  assert.deepEqual((await plan(path)).material, { kind: 'voz', ready: false });
  assert.equal((await approve(path)).body.status, 'esperando');
  assert.equal(await ctx.queue.work(), false, 'sin la voz no se produce');

  assert.equal((await upload(id)).status, 200);
  assert.equal((await upload(id, OTHER_MP3)).status, 200);
  assert.equal(jobs(id).filter(({ status }) => status === 'queued').length, 1);
  const producing = await plan(path);
  assert.equal(producing.status, 'produciendo');
  assert.deepEqual(producing.material, { kind: 'voz', ready: true });
  await drain();
  assert.equal((await plan(path)).status, 'lista');
  assert.equal(item(id).iteration, 1);
  assert.equal(item(id).spec?.script, reelProposal.script, 'lo aprobado no se reescribe');
  assert.ok(inputs.some(({ prompt }) => /Voz en off de la persona/.test(prompt)));
});

test('repetir la misma voz o enviar un archivo inválido no interrumpe ni vuelve a producir el motion aprobado', async () => {
  const { planned, approve, upload, drain, call } = await scene();
  const { id, path } = await planned(true);
  await approve(path);
  const first = await upload(id);
  assert.equal(first.body.status, 'produciendo');
  const detail = async () => (await call('GET', `/items/${id}`)).body;
  const queued = (await detail()).jobs;
  assert.ok(queued.length);
  assert.equal((await upload(id)).status, 200);
  assert.deepEqual((await detail()).jobs, queued, 'la misma voz conserva la ejecución en cola');
  assert.equal((await upload(id, Buffer.from('no es audio'))).status, 400);
  assert.equal((await detail()).status, 'produciendo', 'el rechazo conserva la producción');
  await drain();
  const done = await upload(id);
  assert.deepEqual([done.body.status, done.body.iteration], ['revision', 1], 'el reenvío tras terminar conserva la versión lista');
  assert.equal((await upload(id, OTHER_MP3)).body.status, 'produciendo', 'otra lectura sí reemplaza la anterior');
});

test('una voz que ya estaba se reutiliza: aprobar pasa directo a producción', async () => {
  const { planned, plan, approve, upload, drain } = await scene();
  const { id, path } = await planned(true);
  assert.equal((await upload(id)).status, 200);
  assert.deepEqual((await plan(path)).material, { kind: 'voz', ready: true });
  assert.equal((await approve(path)).body.status, 'produciendo');
  await drain();
  assert.equal((await plan(path)).status, 'lista');
});

test('un reinicio a mitad de la producción no duplica nada: el hilo sigue contando la misma', async () => {
  const { ctx, planned, plan, approve, drain, item, jobs } = await scene();
  const { id, path } = await planned();
  await approve(path);
  // El servidor se detuvo con la ejecución en marcha.
  assert.ok(ctx.store.claimJob(ctx.now().toISOString()));
  assert.equal((await plan(path)).status, 'produciendo');
  ctx.store.requeueInterrupted();
  ctx.store.coordination.interruptConfirming(RESTARTED);
  lifecycle.recover(ctx);
  assert.equal((await plan(path)).status, 'produciendo');
  await drain();
  assert.equal((await plan(path)).status, 'lista');
  assert.deepEqual([item(id).iteration, jobs(id).length], [1, 2]);
});

test('si la producción falla, el hilo dice por qué y se reintenta con lo aprobado', async () => {
  const { planned, plan, approve, drain, failRender, call, inputs, item } = await scene();
  let broken = true;
  failRender(() => (broken ? 'Error: falta el timeline' : null));
  const { id, path } = await planned();
  await approve(path);
  await drain();
  const failed = await plan(path);
  assert.equal(failed.status, 'fallo');
  assert.match(failed.error ?? '', /falta el timeline/);
  assert.equal(failed.guion, reelProposal.script);

  broken = false;
  const written = () => inputs.filter(({ schema }) => 'propuesta' in ((schema as { properties: object }).properties ?? {})).length;
  assert.equal(written(), 1);
  const retried = await call('POST', `/profiles/squai/preproductions/${id}/retry`);
  assert.equal(retried.body.status, 'produciendo', JSON.stringify(retried.body));
  assert.equal((await call('POST', `/profiles/squai/preproductions/${id}/retry`)).body.status, 'produciendo');
  await drain();
  assert.equal((await plan(path)).status, 'lista');
  assert.deepEqual([written(), item(id).iteration], [1, 1]);
});

test('desde otro hilo se muestra el plan de una pieza que ya lo tenía; el de otro perfil no existe', async () => {
  const { planned, plan, approve, say, results, call, drain } = await scene();
  const { id, path } = await planned();
  const other = await say('Muéstrame el guion de agentes', ['mostrar_preproduccion', { pieza: id }]);
  assert.match(results.at(-1) as string, /por-aprobar/);
  assert.equal((await plan(other)).version, (await plan(path)).version);
  const { version } = await plan(other);
  assert.equal((await call('POST', `/profiles/ana/preproductions/${id}/approve`, { version })).status, 404);
  await approve(other);
  await drain();
  assert.equal((await plan(path)).status, 'lista', 'los dos hilos cuentan lo mismo');
});

test('pedir un cambio antes de aprobar reescribe la propuesta en vez de guardarlo para después', async () => {
  const { planned, plan, agree, drain, inputs, jobs } = await scene();
  const { id, path } = await planned();
  await agree('Que el cierre invite a comentar', ['proponer_ajuste', { pieza: id, indicacion: 'El cierre invita a comentar.' }]);
  assert.equal((await plan(path)).status, 'escribiendo');
  await drain();
  const last = inputs.filter(({ agent }) => agent === 'productor').at(-1)!.prompt;
  assert.match(last, /El cierre invita a comentar\./);
  assert.match(last, /Preproducción actual/);
  assert.equal((await plan(path)).status, 'por-aprobar');
  assert.equal(jobs(id).length, 2);
});

/** Un motion con su primera versión en revisión, y lo que pasa después en el hilo. */
async function produced() {
  const env = await scene();
  const { ctx, clock, planned, approve, drain, call, cards, decide } = env;
  const { id, path } = await planned();
  await approve(path);
  await drain();
  // El reloj de la prueba no avanza solo, y pedir un ajuste siempre es posterior a aprobar.
  const later = () => clock.advance(60_000);
  /** Pide un ajuste en un hilo nuevo, o en `at`, y lo confirma: queda en la cola. */
  const adjust = async (at?: string) => {
    later();
    const thread = at ?? await env.say('Mejora las transiciones', ['proponer_ajuste', { pieza: id, indicacion: 'Transiciones más cortas.', laminas: [], guion: 'igual' }]);
    const [card] = (await cards(thread)).filter(({ type, status }) => type === 'propuesta' && status === 'propuesta');
    assert.equal((await decide(card.id, 'confirm')).status, 200);
    assert.equal(ctx.store.latestJob(id)?.action, 'revise');
    return thread;
  };
  /** Las tarjetas de la pieza que se ven en un hilo. */
  const seen = async (thread: string) =>
    [...joinCards(((await call('GET', thread)).body as ConversationView).messages).values()].flat()
      .flatMap((card) => (card.type === 'preproduccion' || card.type === 'propuesta' ? [card] : []));
  return { ...env, id, path, later, adjust, seen };
}

test('con un ajuste en curso, el video no se da por listo; si falla, el hilo donde nació dice por qué y lo reintenta', async () => {
  const { id, path, plan, adjust, drain, failRender, call, ctx } = await produced();
  let broken = true;
  failRender(() => (broken ? 'Error: falta el timeline' : null));
  await adjust();
  assert.equal((await plan(path)).status, 'produciendo');
  await drain();
  const failed = await plan(path);
  assert.deepEqual([failed.status, /falta el timeline/.test(failed.error ?? '')], ['fallo', true]);

  broken = false;
  assert.equal((await call('POST', `/profiles/squai/preproductions/${id}/retry`)).body.status, 'produciendo');
  assert.equal(ctx.store.latestJob(id)?.action, 'revise', 'reintentar continúa el ajuste');
  await drain();
  assert.equal((await plan(path)).status, 'lista');
});

test('un ajuste sale una vez en el hilo, en curso, también si la pieza perdió su aprobación', async () => {
  const { ctx, id, drain, item, adjust, seen } = await produced();
  // Falló, la persona la devolvió a idea y se produjo otra vez: ya tiene versiones y no vuelve a aprobarse.
  ctx.store.setStatus(id, 'error', 'Se cayó el render');
  lifecycle.edit(ctx, id, { status: 'idea' });
  await drain();
  assert.deepEqual([item(id).status, item(id).approved_at], ['revision', null]);

  const thread = await adjust();
  const state = async () => (await seen(thread)).map((card) => [card.type, card.type === 'propuesta' && card.work?.busy]);
  assert.deepEqual(await state(), [['propuesta', true]]);
  await drain();
  assert.deepEqual(await state(), [['propuesta', false]]);
});

test('en un hilo, un video que se produce y se ajusta varias veces es una sola tarjeta, donde se habló de él por última vez', async () => {
  const { id, path, drain, adjust, seen, say, clock, failRender, call } = await produced();
  assert.deepEqual((await seen(path)).map(({ type }) => type), ['preproduccion']);

  const ask = ['proponer_ajuste', { pieza: id, indicacion: 'Más lento.', laminas: [], guion: 'igual' }] as const;
  await say('Más lento', [...ask], [], path);
  assert.deepEqual((await seen(path)).map((card) => [card.type, card.type === 'propuesta' && card.status]), [['preproduccion', false], ['propuesta', 'propuesta']], 'lo que falta confirmar no tapa cómo va');
  await adjust(path);
  assert.deepEqual((await seen(path)).map((card) => card.type === 'propuesta' && card.work?.busy), [true]);
  await drain();

  await say('Otra vez', [...ask], [], path);
  await adjust(path);
  assert.deepEqual((await seen(path)).map((card) => card.type === 'propuesta' && card.work?.busy), [true]);
  failRender(() => 'Error: falta el timeline');
  await drain();
  assert.deepEqual((await seen(path)).map((card) => card.status), ['fallo'], 'si falla, queda la tarjeta que lo reintenta');
  failRender(() => null);
  await call('POST', `/profiles/squai/preproductions/${id}/retry`);
  await drain();
  clock.advance(60_000);
  await say('Muéstrame el plan', ['mostrar_preproduccion', { pieza: id }], [], path);
  assert.deepEqual((await seen(path)).map((card) => card.type === 'preproduccion' && card.status), ['lista']);
});

/** Adjunta un audio al hilo, como lo hace la persona con el clip del mensaje. */
const attach = async ({ call }: Awaited<ReturnType<typeof scene>>, bytes: Buffer = MP3, name = 'narracion.mp3') => {
  const id = crypto.randomUUID();
  const { status, body } = await call('PUT', `/profiles/squai/attachments/${id}?name=${name}`, undefined, bytes);
  assert.equal(status, 201, JSON.stringify(body));
  return id;
};

test('un audio adjunto sirve de narración solo cuando la persona lo confirma, y entonces la pieza que lo esperaba se produce', async () => {
  const env = await scene();
  const { planned, approve, say, cards, decide, plan, drain, item } = env;
  const { id, path } = await planned(true);
  await approve(path);
  const audio = await attach(env);
  const other = await say('Esta es la voz', ['proponer_voz', { pieza: id, voz: 'adjunta', adjunto: audio }], [{ id: audio, use: 'publicar' }]);
  assert.equal((await plan(path)).status, 'esperando', 'adjuntarlo no lo usa');
  const [card] = await cards(other);
  assert.match(card.summary.title, /«narracion\.mp3».*«Qué es un agente»/);
  assert.equal((await decide(card.id, 'confirm')).body.status, 'confirmada');
  assert.equal((await plan(path)).status, 'produciendo');
  await drain();
  assert.equal((await plan(path)).status, 'lista');
  assert.equal(item(id).iteration, 1);
});

test('sumar o quitar la narración antes de producir reescribe la propuesta y pide aprobarla de nuevo', async () => {
  const env = await scene();
  const { planned, approve, agree, plan, drain, item, inputs } = env;
  const asked = () => inputs.filter(({ agent }) => agent === 'productor').at(-1)!.prompt;
  const { id, path } = await planned();
  await agree('Lo narro yo', ['proponer_voz', { pieza: id, voz: 'por-subir', adjunto: '' }]);
  await drain();
  assert.deepEqual((await plan(path)).material, { kind: 'voz', ready: false });
  assert.match(asked(), /grabará su voz en off/);

  assert.equal((await approve(path)).body.status, 'esperando');
  await agree('Mejor sin voz', ['proponer_voz', { pieza: id, voz: 'sin-voz', adjunto: '' }]);
  await drain();
  const without = await plan(path);
  assert.deepEqual([without.status, without.material], ['por-aprobar', null]);
  assert.match(asked(), /no lleva grabación ni voz/);

  const audio = await attach(env);
  await agree('Usa este audio', ['proponer_voz', { pieza: id, voz: 'adjunta', adjunto: audio }], [{ id: audio, use: 'publicar' }]);
  await drain();
  assert.deepEqual((await plan(path)).material, { kind: 'voz', ready: true });
  assert.match(asked(), /ya grabó su voz en off/, 'la propuesta parte de esa voz');
  assert.equal((await approve(path)).body.status, 'produciendo');
  await drain();
  assert.equal(item(id).iteration, 1);
});

test('la narración solo se propone con un audio y para un motion que la admite', async () => {
  const env = await scene();
  const { planned, say, results, cards, ctx } = env;
  const { id } = await planned();
  const refused = async (args: object, uses: { id: string; use: string }[] = []) => {
    const path = await say('Usa esto', ['proponer_voz', { pieza: id, voz: 'adjunta', adjunto: '', ...args }], uses);
    assert.equal((await cards(path)).length, 0);
    return results.at(-1) as string;
  };
  assert.match(await refused({}), /adjunto/i);
  const text = await attach(env, Buffer.from('hola'), 'nota.txt');
  assert.match(await refused({ adjunto: text }, [{ id: text, use: 'referencia' }]), /no es un audio/);
  assert.match(await refused({ voz: 'sin-voz' }), /ya va sin voz/);
  const reel = ctx.store.createItem({ title: 'Un reel', format: 'reel', profile_id: 'squai' }).id;
  assert.match(await refused({ pieza: reel, voz: 'por-subir' }), /motion/);
});
