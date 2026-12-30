import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import type { Card, ConversationView, Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { copies, login, reelProposal, setup, useTool } from './support.ts';

// El guion de un video que ya tiene versiones: se guarda como quedó, no cambia si no se pidió y se puede leer el de antes.

const VIEJO = reelProposal.script;
const UVAS = 'Esta noche vas a tener las uvas en la mano\n\nVas a pedir salud, plata y amor';

/** Una composición con una escena por línea del guion y una palabra resaltada, como las que escribe el productor. */
const page = (guion: string) => `<!doctype html><html><head><style>.a{color:red}</style></head><body><div data-composition-id="root">${
  guion.split('\n\n').map((line) => `\n  <div class="linea">\n    ${line.split(' ').map((word) => `<span>${word}</span>`).join('\n    ')}\n  </div>`).join('')
}</div><script>const tl = gsap.timeline();</script></body></html>`;

type Turn = { guion: string; input: ExecutorInput; before: string };

/** `next`: el guion con que quedará cada composición. Guarda lo que el productor encontró en su carpeta. */
async function scene(...next: string[]) {
  const turns: Turn[] = [];
  const tools: [string, Record<string, unknown>][] = [];
  const results: string[] = [];
  const env = setup(async (input: ExecutorInput) => {
    if (input.agent === 'coordinador') {
      const [tool, args] = tools.shift() ?? assert.fail('Turno de más');
      results.push(JSON.stringify(await useTool(input, tool, args).catch((error: Error) => error.message)));
      return { respuesta: 'Listo.', piezas: [] };
    }
    const asked = (input.schema as { properties?: object }).properties ?? {};
    if ('aprobado' in asked || !('revision' in asked)) return 'propuesta' in asked ? reelProposal : {};
    const entry = join(input.writable as string, 'index.html');
    const before = (() => { try { return readFileSync(entry, 'utf8'); } catch { return ''; } })();
    const guion = next.shift() ?? assert.fail('Composición de más');
    turns.push({ guion, input, before });
    writeFileSync(entry, page(guion));
    return { copies: copies('Copy'), revision: 'ok', learning: '', learning_scope: 'formato', ...('guion' in asked && { guion }) };
  });
  const { ctx } = env;
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 144));
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(`/api${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  const created = lifecycle.create(ctx, { title: 'Año nuevo', format: 'motion' });
  const drain = async () => { while (await ctx.queue.work()); };
  await drain();
  lifecycle.approve(ctx, created.id);
  await drain();
  const item = () => ctx.store.getItem(created.id) as Item;
  assert.equal(item().status, 'revision', item().error ?? '');
  const adjust = async (annotations: unknown[]) => {
    assert.equal((await call('PATCH', `/items/${created.id}`, { status: 'ajustes', annotations })).status, 200);
    await drain();
    assert.equal(item().status, 'revision', item().error ?? '');
  };
  /** El coordinador hace esa llamada en un hilo nuevo; devuelve lo que recibió y las tarjetas del hilo. */
  const ask = async (tool: string, args: Record<string, unknown>) => {
    tools.push([tool, args]);
    const sent = await call('POST', '/profiles/squai/conversations', { key: crypto.randomUUID(), text: 'Pedido', refs: [], attachments: [] });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    await ctx.queue.work('chat');
    const thread = (await call('GET', `/profiles/squai/conversations/${sent.body.id}`)).body as ConversationView;
    return { result: results.at(-1) as string, cards: thread.messages.flatMap(({ cards }) => cards) as Extract<Card, { type: 'propuesta' }>[] };
  };
  const confirm = async (id: string) => {
    assert.equal((await call('POST', `/profiles/squai/proposals/${id}/confirm`)).status, 200);
    await drain();
  };
  return { ...env, id: created.id, item, turns, adjust, ask, confirm, folder: compositionFolder(ctx.config) };
}

test('un ajuste que cambia el guion lo deja guardado como quedó, y cada versión conserva el suyo', async () => {
  const { ctx, id, item, adjust, turns } = await scene(VIEJO, UVAS, UVAS);
  await adjust([{ target: 'guion', text: `Reemplaza todo el guion por este texto exacto: ${UVAS}` }]);
  assert.equal(item().spec?.script, UVAS);
  assert.deepEqual(ctx.store.listItemVersions(id).map(({ spec }) => spec.script), [VIEJO, UVAS]);
  await adjust([{ target: 'general', text: 'Mejora las transiciones' }]);
  assert.ok(!turns[2].input.prompt.includes(VIEJO), 'el siguiente ajuste no recibe el guion reemplazado');
});

test('si la carpeta de trabajo perdió la composición, el ajuste parte de la versión en pantalla y no la rehace', async () => {
  const { id, adjust, turns, folder } = await scene(VIEJO, UVAS, UVAS);
  await adjust([{ target: 'guion', text: 'Otro guion' }]);
  rmSync(folder.work(id), { recursive: true });
  await adjust([{ target: 'general', text: 'Mejora las transiciones' }]);
  assert.equal(turns[2].before, page(UVAS));
});

test('un guion guardado que ya no es el del video no engaña a nadie: se ve lo que hay en pantalla', async () => {
  const { ctx, id, item, adjust, ask, turns } = await scene(UVAS, UVAS);
  // Así quedaron las piezas ajustadas antes de guardar el guion de cada versión.
  ctx.store.updateItem(id, { spec: { ...item().spec!, script: VIEJO } });
  const { result } = await ask('abrir', { id: `piezas:${id}` });
  assert.match(result, /Esta noche vas a tener las uvas en la mano/);
  await adjust([{ target: 'general', text: 'Mejora las transiciones' }]);
  assert.match(turns[1].input.prompt, /Esta noche vas a tener las uvas en la mano/);
  assert.equal(item().spec?.script, UVAS, 'el ajuste corrige el guion guardado');
});

test('el coordinador lee una versión anterior de un video, y una que no existe se lo dice', async () => {
  const { id, adjust, ask } = await scene(UVAS, VIEJO);
  await adjust([{ target: 'general', text: 'Mejora las transiciones' }]);
  const now = (await ask('abrir', { id: `piezas:${id}` })).result;
  assert.ok(!now.includes('las uvas'));
  assert.match(now, /historial.*numero.*1/);
  assert.match((await ask('abrir', { id: `piezas:${id}`, numero: 1 })).result, /Esta noche vas a tener las uvas en la mano/);
  assert.match((await ask('abrir', { id: `piezas:${id}`, numero: 9 })).result, /no tiene la versión 9/i);
  // El id que ve en la lista de piezas del chat no lleva la sección.
  assert.match((await ask('abrir', { id, numero: 1 })).result, /Esta noche vas a tener las uvas en la mano/);
});

test('pedir otras transiciones deja el guion igual: la tarjeta lo dice y, si el productor lo cambia, lo corrige antes de entregar', async () => {
  const { id, item, ask, confirm, turns, ctx } = await scene(UVAS, VIEJO, UVAS);
  assert.match((await ask('proponer_ajuste', { pieza: id, indicacion: 'Mejora las transiciones', laminas: [], guion: '' })).result, /guion/);
  const { cards: [card] } = await ask('proponer_ajuste', { pieza: id, indicacion: 'Mejora las transiciones', laminas: [], guion: 'igual' });
  assert.match(card.summary.detail, /El guion queda igual/);
  await confirm(card.id);
  assert.equal(turns.length, 3);
  assert.match(turns[2].input.prompt, /Esta noche vas a tener las uvas en la mano/);
  // El encargo lleva el dato; qué se hace con él lo dice la skill.
  assert.match(turns[2].input.prompt, /La persona pidió conservar el guion/);
  assert.doesNotMatch(turns.map(({ input }) => input.prompt).join(), /no la rehagas|palabra por palabra/);
  assert.equal(item().spec?.script, UVAS);
  assert.equal(item().iteration, 2);
  assert.ok(!ctx.store.listEvents(id).some(({ kind }) => kind === 'aviso'));
});

test('si aun así el guion cambia, el video se entrega y el hilo lo avisa', async () => {
  const { id, ask, confirm, ctx } = await scene(UVAS, VIEJO, VIEJO);
  const { cards: [card] } = await ask('proponer_ajuste', { pieza: id, indicacion: 'Mejora las transiciones', laminas: [], guion: 'igual' });
  await confirm(card.id);
  assert.ok(ctx.store.listEvents(id).some(({ kind, detail }) => kind === 'aviso' && /guion/.test(detail) && /Esta noche/.test(detail)));
});

test('pedir otras palabras cambia el guion sin aviso', async () => {
  const { id, item, ask, confirm, ctx, turns } = await scene(VIEJO, UVAS);
  const { cards: [card] } = await ask('proponer_ajuste', { pieza: id, indicacion: UVAS, laminas: [], guion: 'cambia' });
  assert.match(card.summary.detail, /Cambia el guion/);
  await confirm(card.id);
  assert.equal(turns.length, 2);
  assert.equal(item().spec?.script, UVAS);
  assert.ok(!ctx.store.listEvents(id).some(({ kind }) => kind === 'aviso'));
});
