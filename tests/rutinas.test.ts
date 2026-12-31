import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import * as automations from '../src/server/automations.ts';
import type { Context } from '../src/server/context.ts';
import { createStore } from '../src/server/db.ts';
import type { Card, ConversationSummary, ConversationView, LibraryEntry, RoutineView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { tickRoutines } from '../src/server/routine-runs.ts';
import { createContext } from '../src/server/wiring.ts';
import { coordinadorConRutinas } from '../src/server/workspace-updates/215-coordinador-con-rutinas.ts';
import { activate, login, proposal, setup, useTool } from './support.ts';

type Proposal = Extract<Card, { type: 'propuesta' }>;
type Assignment = Extract<Card, { type: 'encargo' }>;
type Call = [tool: string, args: Record<string, unknown>];

// En America/Bogota (UTC-5). El 4 de enero de 2027 es lunes.
const FRIDAY = '2027-01-01T15:00:00Z';
const BEFORE = '2027-01-04T12:59:00Z';
const MONDAY = '2027-01-04T13:00:00Z';
const NEXT_MONDAY = '2027-01-11T13:00:00Z';

const weekly = { rutina: '', nombre: 'Ideas del lunes', objetivo: 'Propón un plan con las ideas de la semana.', dias: ['lunes'], hora: '08:00' };
const planCall: Call = ['encargar_plan', { encargo: 'Plan de la semana con tres ideas.', referencias: [] }];
const plan = {
  resultado: 'plan', pregunta: '', resumen: 'Un plan corto.', hipotesis: [], desde: '2027-01-04', hasta: '2027-01-10', fuentes: [],
  ideas: [{ title: 'Contar menos', format: 'post', message: 'Contar inventario sin parar la tienda.', motivo: 'Abre la semana.' }],
};

/** Dos perfiles, un coordinador que hace las llamadas que se le den en cada turno y un reloj controlado. */
async function scene(path?: string) {
  const turns: Call[][] = [];
  const results: string[] = [];
  const asked: ExecutorInput[] = [];
  const { ctx: base, clock, published } = setup(async (input) => {
    asked.push(input);
    if (input.agent === 'planner') return plan;
    if (input.agent !== 'coordinador') return proposal;
    for (const [tool, args] of turns.shift() ?? []) {
      results.push(JSON.stringify(await useTool(input, tool, args).catch((error: Error) => error.message)));
    }
    return { respuesta: 'Te dejo una propuesta.', piezas: [] };
  });
  clock.set(FRIDAY);
  let ctx: Context = base;
  const restart = () => {
    if (!path) return;
    const { queue: _queue, ...parts } = base;
    ctx = createContext({ ...parts, store: createStore(path, parts.now) });
  };
  restart();
  activate(ctx);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana', 'squai');
  const connect = async () => {
    const app = createApp(ctx);
    const cookie = await login(app);
    return async (method: string, route: string, body?: unknown) => {
      const response = await app.request(`/api${route}`, {
        method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: (await response.json()) as never };
    };
  };
  let call = await connect();
  const get = async <T>(route: string) => (await call('GET', route)).body as T;
  const threads = (profile = 'squai') => get<ConversationSummary[]>(`/profiles/${profile}/conversations`);
  const thread = (id: string, profile = 'squai') => get<ConversationView>(`/profiles/${profile}/conversations/${id}`);
  const routines = (profile = 'squai') => get<RoutineView[]>(`/profiles/${profile}/routines`);
  /** Un mensaje de la persona en un hilo nuevo, o en `into`. Devuelve sus tarjetas y el hilo. */
  const say = async (text: string, calls: Call[], { profile = 'squai', into = '' } = {}) => {
    turns.push(calls);
    const sent = await call('POST', `/profiles/${profile}/conversations${into && `/${into}/messages`}`, { key: crypto.randomUUID(), text, refs: [] });
    assert.ok(sent.status < 300, JSON.stringify(sent.body));
    await ctx.queue.work('chat');
    const view = await thread((sent.body as ConversationView).id, profile);
    return { id: view.id, cards: view.messages.at(-1)?.cards as Proposal[] };
  };
  const decide = (id: string, action: 'confirm' | 'discard', body?: object, profile = 'squai') =>
    call('POST', `/profiles/${profile}/proposals/${id}/${action}`, body);
  const create = async (args: object = {}, profile = 'squai') => {
    const { cards: [card] } = await say('Cada lunes a las 8, tráeme ideas', [['proponer_rutina', { ...weekly, ...args }]], { profile });
    assert.ok(card, results.at(-1));
    const done = await decide(card.id, 'confirm', undefined, profile);
    assert.equal((done.body as Proposal).status, 'confirmada', JSON.stringify(done.body));
    return (await routines(profile)).at(-1) as RoutineView;
  };
  /** Lo que hace el servidor cada treinta segundos, a esa hora, y las respuestas que deja. */
  const at = async (time: string, calls: Call[] = []) => {
    clock.set(time);
    tickRoutines(ctx);
    if (calls.length) turns.push(calls);
    while (await ctx.queue.work('chat'));
    while (await ctx.queue.work('encargo'));
  };
  return {
    get ctx() { return ctx; }, asked, results, turns, clock, published, call: (...args: Parameters<typeof call>) => call(...args), threads, thread, routines, say, decide, create, at,
    async restart() { restart(); call = await connect(); },
  };
}

test('una rutina pedida en el chat se activa al confirmarla y el lunes trae una sola propuesta', async () => {
  const app = await scene();
  const { id, cards: [card] } = await app.say('Cada lunes a las 8, tráeme ideas', [['proponer_rutina', weekly]]);
  assert.equal(card.status, 'propuesta');
  assert.deepEqual(card.summary.routine, { profile: 'Squai', name: 'Ideas del lunes', goal: weekly.objetivo, days: [1], time: '08:00', timezone: 'America/Bogota', enabled: true });
  assert.deepEqual(await app.routines(), [], 'sin confirmar no hay rutina');
  await app.decide(card.id, 'confirm');
  await app.decide(card.id, 'confirm');
  const [routine, ...others] = await app.routines();
  assert.deepEqual(others, []);
  assert.equal(routine.next_at, '2027-01-04T13:00:00.000Z');

  await app.at(BEFORE);
  assert.deepEqual((await app.threads()).map((each) => each.id), [id]);
  await app.at(MONDAY, [planCall]);
  await app.at('2027-01-04T13:00:30Z');
  await app.at('2027-01-04T23:00:00Z');
  const [opened, ...rest] = (await app.threads()).filter((each) => each.id !== id);
  assert.deepEqual(rest, []);
  assert.equal(opened.title, 'Ideas del lunes');
  assert.equal(opened.proposal, true);
  const { messages } = await app.thread(opened.id);
  assert.deepEqual(messages.map(({ author, cards }) => [author, cards.length]), [['rutina', 0], ['coordinador', 1]]);
  assert.deepEqual(await app.threads('ana'), []);
});

test('en pausa no corre, al reanudar no recupera lo que tocaba y se puede hacer desde el chat o la Biblioteca', async () => {
  const app = await scene();
  const { id } = await app.create();
  const switched = (action: string, profile = 'squai') => app.call('POST', `/profiles/${profile}/routines/${id}/${action}`);
  assert.equal((await switched('pause', 'ana')).status, 404, 'otro perfil no la ve');
  const paused = (await switched('pause')).body as RoutineView;
  assert.deepEqual([paused.enabled, paused.next_at], [false, null]);
  await app.at(MONDAY);
  assert.equal((await app.threads()).length, 1);

  await app.at('2027-01-04T15:00:00Z');
  const { cards: [card] } = await app.say('Reanuda las ideas del lunes', [['proponer_estado_de_rutina', { rutina: id, estado: 'activa' }]]);
  await app.decide(card.id, 'confirm');
  await app.at('2027-01-04T15:01:00Z');
  assert.equal((await app.routines())[0].next_at, '2027-01-11T13:00:00.000Z');
  assert.equal((await app.threads()).filter(({ title }) => title === weekly.nombre).length, 0, 'lo de hoy ya pasó');
  await app.at(NEXT_MONDAY, [planCall]);
  assert.equal((await app.threads()).filter(({ title }) => title === weekly.nombre).length, 1);

  const entry = ((await app.call('GET', '/library?scope=squai')).body as LibraryEntry[]).find(({ title }) => title === weekly.nombre);
  assert.deepEqual([entry?.section, entry?.owner, entry?.detail], ['rutinas', 'perfil', 'Cada lunes a las 08:00']);
  assert.equal(((await app.call('GET', '/library?scope=ana')).body as LibraryEntry[]).some(({ title }) => title === weekly.nombre), false);
});

test('una instalación anterior y dos reinicios conservan las pausas y no repiten la intervención', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-rutinas-')), 'app.db');
  const app = await scene(path);
  // Como la deja quien ya usaba las automatizaciones, antes de que existieran las rutinas.
  automations.edit(app.ctx, 'parrilla-semanal', { enabled: false, weekday: 3 });
  automations.edit(app.ctx, 'aprobar-preproduccion', { enabled: false });
  const before = app.ctx.store.listHooks();
  const old = new DatabaseSync(path);
  old.exec('DROP TABLE routines');
  old.close();
  await app.restart();
  await app.restart();
  assert.deepEqual(app.ctx.store.listHooks(), before);
  assert.deepEqual(await app.routines(), []);

  await app.create();
  await app.at(MONDAY, [planCall]);
  const thread = (await app.threads()).find(({ title }) => title === weekly.nombre)!;
  const jobs = app.ctx.store.listJobs().length;
  for (const time of ['2027-01-04T13:05:00Z', '2027-01-04T20:00:00Z']) {
    await app.restart();
    await app.at(time);
  }
  assert.equal(app.ctx.store.listJobs().length, jobs, 'nada se ejecuta dos veces');
  assert.equal((await app.thread(thread.id)).messages.length, 2);
  assert.deepEqual(app.ctx.store.listHooks(), before);
});

test('un reinicio justo al disparar no abre otra conversación', async () => {
  const app = await scene();
  await app.create();
  const { routines } = app.ctx.store;
  const { ran } = routines;
  // El servidor se detiene después de abrir el hilo y antes de anotar que la rutina corrió.
  routines.ran = () => { throw new Error('detenido'); };
  app.clock.set(MONDAY);
  assert.throws(() => tickRoutines(app.ctx), /detenido/);
  routines.ran = ran;
  await app.at('2027-01-04T13:01:00Z', [planCall]);
  assert.equal((await app.threads()).filter(({ title }) => title === weekly.nombre).length, 1);
});

test('cada semana sigue en el mismo hilo, y espera si todavía se está respondiendo', async () => {
  const app = await scene();
  await app.create();
  await app.at(MONDAY, [planCall]);
  const { id } = (await app.threads()).find(({ title }) => title === weekly.nombre)!;
  app.clock.set(NEXT_MONDAY);
  await app.call('POST', `/profiles/squai/conversations/${id}/messages`, { key: crypto.randomUUID(), text: '¿Cuál prefieres?', refs: [] });
  tickRoutines(app.ctx);
  assert.equal((await app.thread(id)).messages.length, 3);
  app.turns.push([]);
  await app.at('2027-01-11T13:01:00Z');
  await app.at('2027-01-11T13:02:00Z');
  assert.deepEqual((await app.thread(id)).messages.map(({ author }) => author), ['rutina', 'coordinador', 'persona', 'coordinador', 'rutina', 'coordinador']);
  const [same, ...rest] = (await app.threads()).filter(({ title }) => title === weekly.nombre);
  assert.deepEqual([same.proposal, rest], [false, []], 'sin nada que decidir, no pide atención');
});

test('la persona corrige los días y la hora en la tarjeta, y lo que no vale no la activa', async () => {
  const app = await scene();
  const { cards: [card] } = await app.say('Cada lunes a las 8, tráeme ideas', [['proponer_rutina', weekly]]);
  for (const choice of [{ days: [], time: '08:00' }, { days: [1], time: '25:00' }, { days: [9], time: '08:00' }, 'lunes']) {
    assert.equal((await app.decide(card.id, 'confirm', { choice })).status, 400, JSON.stringify(choice));
  }
  assert.deepEqual(await app.routines(), []);
  const done = (await app.decide(card.id, 'confirm', { choice: { days: [4, 2], time: '09:30' } })).body as Proposal;
  assert.match(done.outcome ?? '', /Cada martes y jueves a las 09:30.*martes, 5 de enero de 2027, 9:30/);
  assert.deepEqual((await app.routines()).map(({ days, time, next_at }) => [days, time, next_at]), [[[2, 4], '09:30', '2027-01-05T14:30:00.000Z']]);

  const again = await app.say('Otra igual', [['proponer_rutina', weekly]]);
  assert.deepEqual(again.cards, []);
  assert.match(app.results.at(-1)!, /Ya hay una rutina/);
});

test('tres publicaciones por semana cambian la estrategia, no las rutinas, la agenda ni los envíos', async () => {
  const app = await scene();
  const { ctx } = app;
  for (const { id } of ctx.store.listHooks()) ctx.store.updateHook(id, { enabled: false });
  const { id } = await app.create();
  const agenda = ['2027-01-06T15:00:00.000Z', '2027-01-08T15:00:00.000Z'].map((scheduled_at, index) =>
    lifecycle.create(ctx, { title: `Pieza ${index}`, format: 'post', profile_id: 'squai', scheduled_at }).id);
  const state = () => agenda.map((piece) => { const { status, scheduled_at } = ctx.store.getItem(piece)!; return [status, scheduled_at]; });
  const before = [state(), await app.routines()];
  ctx.workspace.profile('squai').write('bases', 'estrategia.md', '# Estrategia\n\nDos publicaciones por semana.\n', 'archivos');

  const strategy = { alcance: 'el ritmo de publicación', conflicto: '', cambios: [{ archivo: 'perfil:bases/estrategia.md', anterior: 'Dos publicaciones por semana.', seccion: '', instruccion: 'Tres publicaciones por semana.', restaurar: 0, borrar: false }] };
  const { cards: [card] } = await app.say('A partir de ahora, tres publicaciones por semana', [['proponer_cambio', strategy]]);
  assert.ok(card, app.results.at(-1));
  await app.decide(card.id, 'confirm');
  assert.deepEqual([state(), await app.routines()], before);

  const moved = await app.say('Mejor los martes a las 9', [['proponer_rutina', { rutina: id, nombre: '', objetivo: '', dias: ['martes'], hora: '09:00' }]]);
  assert.match(moved.cards[0].summary.detail, /Ahora: Cada lunes a las 08:00/);
  await app.decide(moved.cards[0].id, 'confirm');
  const [routine, ...rest] = await app.routines();
  assert.deepEqual([rest, routine.id, routine.name, routine.goal, routine.next_at], [[], id, weekly.nombre, weekly.objetivo, '2027-01-05T14:00:00.000Z']);
  assert.deepEqual(state(), before[0]);

  await app.at(MONDAY);
  const turn = app.results.length;
  await app.at('2027-01-05T14:00:00Z', [['abrir', { id: 'recursos:bases/estrategia.md' }], planCall]);
  const request = app.asked.findLast(({ agent }) => agent === 'coordinador')!.prompt;
  assert.match(request, /recursos:bases\/estrategia\.md/);
  assert.match(app.results[turn], /Tres publicaciones por semana/);
  assert.match(request, /Propón un plan con las ideas de la semana/);
  assert.deepEqual(state(), before[0]);
  assert.equal(app.published.length, 0);
});

test('nadie escribió: la rutina trae una sola propuesta y no puede crear, programar ni publicar', async () => {
  const app = await scene();
  await app.create();
  const { id: piece } = app.ctx.store.createItem({ title: 'Idea guardada', format: 'post', profile_id: 'squai' });
  const items = app.ctx.store.listItems().length;
  await app.at(MONDAY, [
    ['encargar_idea', { encargo: 'Una idea', referencias: [] }],
    ['encargar_texto', { encargo: 'Un texto', referencias: [] }],
    ['proponer_publicacion', { pieza: piece, cuando: 'ahora' }],
    ['proponer_rutina', { ...weekly, nombre: 'Otra' }],
    planCall,
    ['encargar_plan', { encargo: 'Otro plan distinto.', referencias: [] }],
    ['proponer_produccion', { pieza: piece }],
  ]);
  const thread = (await app.threads()).find(({ title }) => title === weekly.nombre)!;
  const cards = (await app.thread(thread.id)).messages.flatMap((message) => message.cards) as Assignment[];
  assert.deepEqual(cards.map(({ kind, status }) => [kind, status]), [['plan', 'hecho']]);
  assert.match(app.results.at(-1)!, /ya dejó su propuesta/);
  assert.equal(app.ctx.store.listItems().length, items, 'proponer no crea piezas');
  assert.equal((await app.routines()).length, 1);
  assert.equal(app.published.length, 0);

  // Elegir una idea ya es un pedido de la persona: sigue la tarea y deja de esperar por ella.
  const { status } = await app.call('POST', `/profiles/squai/assignments/${cards[0].id}/pieces`, { ideas: [1] });
  assert.equal(status, 200);
  assert.equal(app.ctx.store.listItems().length, items + 1);
  assert.equal((await app.threads()).find(({ id }) => id === thread.id)?.proposal, false);
});

test('una automatización apagada no elige al especialista de un pedido manual', async () => {
  const { ctx } = await scene();
  automations.edit(ctx, 'producir-propuesta', { agent: 'revisor', enabled: false });
  automations.edit(ctx, 'aprobar-preproduccion', { enabled: false });
  const { id } = lifecycle.create(ctx, { title: 'A mano', format: 'post', profile_id: 'squai' });
  lifecycle.requestRun(ctx, 'produce', id);
  assert.equal(ctx.store.latestJob(id)?.agent, 'productor');
});

test('el coordinador recibe la guía de rutinas una vez y conserva lo demás', () => {
  const files = new Map([['.claude/agents/coordinador.md', '---\nname: coordinador\n---\n\nLo mío.\n']]);
  const space = { read: (path: string) => files.get(path) ?? null, write: (path: string, content: string) => void files.set(path, content) };
  coordinadorConRutinas.apply(space as never);
  const once = files.get('.claude/agents/coordinador.md');
  coordinadorConRutinas.apply(space as never);
  assert.match(once!, /Lo mío\.[\s\S]*## Rutinas/);
  assert.equal(files.get('.claude/agents/coordinador.md'), once);
});
