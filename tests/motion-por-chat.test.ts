import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Card, ConversationView, Item, PreproductionCard } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { RESTARTED } from '../src/server/proposals.ts';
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
