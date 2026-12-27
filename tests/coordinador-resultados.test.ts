import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Card, ConversationView, MediaInsight } from '../src/server/domain.ts';
import { coordinadorConResultados } from '../src/server/workspace-updates/229-coordinador-con-resultados.ts';
import { insights, login, proposal, setup, useTool } from './support.ts';

type Results = Extract<Card, { type: 'resultados' }>;

const ZERO = 'https://instagram.com/p/cero';
const MISSING = 'https://instagram.com/p/pendiente';
const OTHER = 'https://instagram.com/p/ajena';
const PUBLISHED = '2026-11-25T15:00:00.000Z';
const FETCHED = '2026-11-30T12:00:00.000Z';
const SUGGESTION = 'Una idea que repita el gancho de la pieza con cero alcance.';

const metric = (permalink: string, counts: Partial<MediaInsight> = {}): MediaInsight => ({
  permalink, id: permalink, caption: '', thumbnail: '', timestamp: PUBLISHED, type: 'IMAGE',
  likes: 0, comments: 0, reach: 0, saved: null, shares: 0, views: null, ...counts,
});

async function scene() {
  let coordinator: (input: ExecutorInput) => Promise<unknown> = async () => ({});
  const { ctx, clock } = setup((input) => (input.agent === 'coordinador' ? (coordinator(input) as never) : Promise.resolve(proposal)));
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(`/api/profiles/${path}`, {
      method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (await response.json()) as ConversationView;
  };
  clock.set(PUBLISHED);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana', 'squai');
  const publish = (profile: string, title: string, permalink: string) => {
    const item = ctx.store.createItem({ profile_id: profile, title, format: 'post' }, [{ profile_id: profile, network: 'instagram' }]);
    ctx.store.updatePublication(item.id, profile, 'instagram', { permalink, status: 'publicada' });
    return item;
  };
  for (const profile of ['squai', 'ana']) {
    ctx.store.saveChannel(profile, 'instagram', { accountId: `cuenta-${profile}`, username: profile, token: 'falso', expiresAt: null, avatar: '' });
  }
  const zero = publish('squai', 'Con cero', ZERO);
  publish('squai', 'Sin medición', MISSING);
  const other = publish('ana', 'Ajena', OTHER);
  ctx.networks.instagram.insights = async () => ({ ...insights, fetchedAt: clock.current.getTime(), media: [metric(ZERO), metric(OTHER, { reach: 500 })] });
  clock.set(FETCHED);

  let keys = 0;
  /** Un turno completo: la persona escribe y el coordinador simulado hace `turn`. */
  const ask = async (text: string, turn: (input: ExecutorInput) => Promise<unknown>) => {
    coordinator = async (input) => {
      await turn(input);
      return { respuesta: 'Ahí van los resultados.', piezas: [] };
    };
    const thread = await api('POST', 'squai/conversations', { text, key: `resultados-${++keys}`, refs: [] });
    await ctx.queue.work('chat');
    const view = await api('GET', `squai/conversations/${thread.id}`);
    return view.messages.flatMap(({ cards }) => cards) as Results[];
  };
  return { ctx, ask, zero, other };
}

test('el coordinador consulta resultados, los muestra con su fuente y solo sugiere el siguiente encargo', async () => {
  const { ctx, ask, zero } = await scene();
  let told: any;
  const [card, ...more] = await ask('¿Cómo van las piezas?', async (input) => {
    await useTool(input, 'consultar_resultados', {});
    told = await useTool(input, 'consultar_resultados', { sugerencia: SUGGESTION, perfil: 'ana' });
  });

  assert.equal(more.length, 0, 'La misma consulta del mismo mensaje es una sola tarjeta');
  assert.equal(card.type, 'resultados');
  assert.equal(card.suggestion, SUGGESTION);
  assert.equal(card.report.profile, 'squai');
  const [source] = card.report.sources;
  assert.deepEqual([source.network, source.account, source.username], ['instagram', 'cuenta-squai', 'squai']);
  assert.deepEqual(source.summary.publications, { available: 1, missing: 1, inaccessible: 0 });
  assert.deepEqual(source.summary.metrics.reach, { total: 0, measured: 1 });
  assert.deepEqual(source.summary.metrics.saved, { total: null, measured: 0 });
  const measured = source.publications.find(({ item }) => item === zero.id)!;
  assert.deepEqual([measured.permalink, measured.publishedAt, measured.measuredAt, measured.metrics.reach], [ZERO, PUBLISHED, FETCHED, 0]);
  assert.equal(told.fuentes[0].resumen.metricas.alcance.total, 0);
  assert.equal(told.fuentes[0].resumen.metricas.guardados.total, null);
  assert.doesNotMatch(JSON.stringify(told), /Ajena/);

  // Sugerir no encarga ni prepara nada: solo quedó el turno del chat.
  const [{ id }] = ctx.store.conversations.list('squai');
  assert.deepEqual(ctx.store.coordination.assignments(id), []);
  assert.deepEqual(ctx.store.coordination.proposals(id), []);
  assert.deepEqual(ctx.store.listJobs().map(({ action }) => action), ['chat']);
  // Lo medido espera en la memoria del perfil para compararlo con lo que se hizo.
  const facts = ctx.store.memory.facts('squai', 10);
  assert.deepEqual(facts.map(({ kind }) => kind), ['metricas']);
  assert.match(JSON.stringify(facts), /Con cero/);
  assert.doesNotMatch(JSON.stringify(facts), /Ajena|Sin medición/);
});

test('la consulta acota por pieza e intervalo, no alcanza a otro perfil y el hilo recuerda la sugerencia', async () => {
  const { ctx, ask, zero, other } = await scene();
  const errors: string[] = [];
  const cards = await ask('Solo la pieza con cero', async (input) => {
    errors.push((await useTool(input, 'consultar_resultados', { pieza: other.id })).error);
    errors.push((await useTool(input, 'consultar_resultados', { desde: '2026-11-30', hasta: '2026-11-01' })).error);
    await useTool(input, 'consultar_resultados', { pieza: `piezas:${zero.id}`, sugerencia: SUGGESTION });
  });
  await ask('Solo ese día', (input) => useTool(input, 'consultar_resultados', { desde: '2026-11-25', hasta: '2026-11-25' }));
  assert.deepEqual(ctx.store.memory.facts('squai', 10), [], 'una consulta acotada no gasta la comparación de la semana');
  assert.deepEqual(errors, ['Pieza no encontrada.', 'La fecha inicial debe ser anterior o igual a la final.']);
  assert.deepEqual(cards.map(({ report }) => report.sources.flatMap(({ publications }) => publications.map(({ title }) => title))), [['Con cero']]);
});

test('el coordinador de un espacio de trabajo existente aprende a consultar resultados sin perder lo suyo', () => {
  let file = '---\nname: coordinador\n---\n\nAtiendes el chat. Regla propia de la persona.\n';
  const update = () => coordinadorConResultados.apply({ read: () => file, write: (_path: string, text: string) => { file = text; } } as never);
  update();
  update();
  assert.match(file, /Regla propia de la persona\./);
  assert.equal(file.match(/## Resultados/g)?.length, 1);
  assert.match(file, /consultar_resultados/);
});
