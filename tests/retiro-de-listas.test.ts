/**
 * Regresión de retirar las listas editoriales (#236), por la API y con dos marcas: actualizar una instalación que las tenía
 * no pierde ni repite nada, nada las vuelve a crear, y se puede volver atrás con lo que cambió después. Redes y agentes
 * simulados. Se ejecuta sola: `node --test tests/retiro-de-listas.test.ts`. Es evidencia para #230.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import type { Card, ConversationView, EditorialBalance, Item, ItemView, LibraryEntry, Profile, Taxonomy } from '../src/server/domain.ts';
import { deniedReads } from '../src/server/isolation.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { lists, restart, saveLists } from './listas-editoriales.ts';
import { copies, insights, login, proposal, setup, slide, useTool } from './support.ts';

const NOW = '2026-12-28T15:00:00Z';
const LISTS: Record<string, Taxonomy> = {
  acme: { pillars: ['Bodegas honestas'], services: ['Taller'], funnel: ['Curiosos de Acme'], ctas: ['Pide el plano'], hooks: ['El inventario que miente'], situations: ['Cierra el mes contando'] },
  beta: { pillars: ['Viajes lentos'], services: ['Taller'], funnel: ['Viajeros de Beta'], ctas: ['Reserva la ruta'], hooks: ['La maleta vacía'], situations: ['Planea en domingo'] },
};
const PRICE: Record<string, string> = { acme: '300', beta: '900' };
const TEMPLATE = '<!doctype html><html><head><meta name="size" content="1080x1350"><meta name="formats" content="post"><style>{{tokens}}</style></head><body><h1>{{title}}</h1><p>{{service}}</p></body></html>';

type Agent = (input: ExecutorInput) => unknown;

/** Los archivos bajo una carpeta, con su contenido. */
function filesIn(root: string, dir = ''): Record<string, string> {
  if (!existsSync(join(root, dir))) return {};
  return Object.fromEntries(readdirSync(join(root, dir)).flatMap((entry) => {
    const path = dir ? `${dir}/${entry}` : entry;
    return statSync(join(root, path)).isDirectory() ? Object.entries(filesIn(root, path)) : [[path, readFileSync(join(root, path), 'utf8')]];
  }));
}

/** Una instalación de antes de #236: dos marcas con listas, ficha, plantilla, y piezas publicadas, programadas y con conversiones. */
async function installed() {
  const asked: ExecutorInput[] = [];
  const agents: Record<string, Agent> = {
    coordinador: () => ({ respuesta: 'Listo.', piezas: [] }),
    productor: (input) => ({ ...structuredClone(proposal), slides: [slide], copies: copies('Contar a mano sale caro.', `${input.profile}/instagram`) }),
  };
  const env = setup(async (input) => {
    asked.push(input);
    return agents[input.agent](input);
  }, { APP_TIMEZONE: 'America/Bogota' });
  const { clock } = env;
  let { ctx } = env;
  clock.set(NOW);
  for (const { id } of ctx.store.listHooks()) ctx.store.updateHook(id, { enabled: false });
  let app = createApp(ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const api = async <T = any>(method: string, path: string, body?: unknown, status = 200): Promise<T> => {
    const response = await app.request(`/api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const answer = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(answer)}`);
    return answer as T;
  };
  const boot = () => {
    ctx = restart(ctx);
    app = createApp(ctx);
    return ctx;
  };
  const produce = async (profile_id: string, title: string, extra: object = {}) => {
    const { id } = await api<Item>('POST', 'items', { profile_id, title, format: 'post', ...extra }, 201);
    lifecycle.requestRun(ctx, 'produce', id);
    await ctx.queue.work();
    lifecycle.approve(ctx, id);
    await ctx.queue.work();
    assert.equal(ctx.store.getItem(id)?.status, 'revision', ctx.store.getItem(id)?.error ?? '');
    return id;
  };
  const approve = (id: string, at: string) => api('PATCH', `items/${id}`, { status: 'aprobada', scheduled_at: at });

  const pieces: Record<string, { published: string; scheduled: string; plain: string }> = {};
  for (const [id, name] of [['acme', 'Acme'], ['beta', 'Beta']]) {
    await api('POST', 'profiles', { name, type: 'empresa' }, 201);
    ctx.store.saveChannel(id, 'instagram', { accountId: id, username: id, avatar: '', token: 'tok', expiresAt: null });
    await api('PUT', `files/servicios/taller.md?profile=${id}`, { content: `# Taller\n\n- Precio: ${PRICE[id]} dólares.\n` });
    await api('PUT', `files/templates/historica.html?profile=${id}`, { content: TEMPLATE });
    const lista = LISTS[id];
    const published = await produce(id, `Publicada de ${name}`, { pillar: lista.pillars[0], service: 'Taller', hook: lista.hooks[0], cta: lista.ctas[0] });
    await approve(published, '2026-12-28T15:01:00.000Z');
    const plain = await produce(id, `Sin clasificar de ${name}`);
    await approve(plain, '2026-12-28T15:02:00.000Z');
    pieces[id] = { published, plain, scheduled: '' };
  }
  clock.set('2026-12-28T15:05:00Z');
  await lifecycle.publishDue(ctx);
  for (const id of ['acme', 'beta']) {
    // Las redes simuladas dan el mismo enlace a todo: cada publicación necesita el suyo para cruzarla con sus métricas.
    for (const [kind, piece] of Object.entries(pieces[id])) if (piece) ctx.store.updatePublication(piece, id, 'instagram', { permalink: `https://instagram.com/p/${id}-${kind}` });
    ctx.store.updateItem(pieces[id].published, { conversions: 2 });
    pieces[id].scheduled = await produce(id, `Programada de ${id}`, { situation: LISTS[id].situations[0] });
    await approve(pieces[id].scheduled, '2026-12-30T15:00:00.000Z');
    saveLists(ctx, id, LISTS[id]);
  }
  return { ...env, asked, agents, api, boot, produce, pieces, current: () => ctx };
}

/** Todo lo que la limpieza no puede tocar: la base, y el workspace sin las listas ni la estrategia que las recupera. */
function kept({ store, workspace }: Context) {
  const items = store.listItems();
  const changes = /(?:taxonomia\.json|estrategia\.md)(?:\.json)?$/;
  return {
    items,
    publications: items.map(({ id }) => store.listPublications(id)),
    copies: items.map(({ id }) => store.copies.ofItem(id)),
    versions: items.map(({ id }) => store.listEvents(id)),
    learnings: store.listLearnings(),
    hooks: store.listHooks(),
    channels: store.listChannels(),
    files: Object.fromEntries(Object.entries(filesIn(workspace.root)).filter(([path]) => !changes.test(path))),
  };
}

test('actualizar y arrancar dos veces retira las listas sin perder ni repetir nada', async () => {
  const { api, boot, current, pieces, published, clock } = await installed();
  const before = kept(current());
  const sample = () => api('POST', 'templates/preview', { content: TEMPLATE, service: 'Taller', profile: 'acme' });
  const drawn = await sample();
  assert.ok(drawn.slides[0].includes('<p>Taller</p>'));
  const sent = published.length;
  assert.equal(sent, 4);

  for (const start of [1, 2]) {
    const ctx = boot();
    assert.deepEqual(kept(ctx), before, `arranque ${start}`);
    assert.deepEqual(['squai', 'acme', 'beta'].map((id) => lists(ctx, id)), [null, null, null], `arranque ${start}`);
    await lifecycle.publishDue(ctx);
    assert.equal(published.length, sent, 'arrancar no publica');
  }
  assert.deepEqual(await sample(), drawn, 'una plantilla con servicio sale igual');

  for (const id of ['acme', 'beta']) {
    const { original, entries } = await api<EditorialBalance>('GET', `profiles/${id}/editorial`);
    assert.deepEqual(original, LISTS[id]);
    assert.ok(entries.filter(({ field }) => field !== 'frequency').every(({ state }) => state === 'migrado'));
    const { content } = await api('GET', `files/bases/estrategia.md?profile=${id}`);
    assert.ok(content.includes(LISTS[id].pillars[0]));
    assert.ok(!content.includes(LISTS[id === 'acme' ? 'beta' : 'acme'].pillars[0]), 'sin lo de la otra marca');
    assert.deepEqual(await api('GET', `profiles/${id}/services`), ['Taller']);
  }

  // Lo que ya estaba programado sale a su hora, una sola vez.
  clock.set('2026-12-30T15:01:00Z');
  await lifecycle.publishDue(current());
  await lifecycle.publishDue(boot());
  assert.equal(published.length, sent + 2);
  assert.deepEqual(['acme', 'beta'].map((id) => current().store.getItem(pieces[id].scheduled)?.status), ['publicada', 'publicada']);
});

test('después de retirarlas, el alta, el encargo, el plan, la corrección, el aprendizaje y los resultados funcionan en cada marca', async () => {
  const { api, boot, current, agents, asked, produce, pieces, instagram } = await installed();
  boot();
  asked.length = 0;
  const own = (profile: string) => current().store.listItems().filter(({ profile_id }) => profile_id === profile);
  const say = async (profile: string, text: string, tool: string, args: Record<string, unknown>) => {
    agents.coordinador = async (input) => {
      const result = await useTool(input, tool, args);
      assert.ok(!result.error, result.error);
      return { respuesta: 'Listo.', piezas: [] };
    };
    const { id } = await api('POST', `profiles/${profile}/conversations`, { text, key: crypto.randomUUID(), refs: [], attachments: [] }, 201);
    await current().queue.work('chat');
    await current().queue.work('encargo');
    const view = await api<ConversationView>('GET', `profiles/${profile}/conversations/${id}`);
    return view.messages.flatMap(({ cards }) => cards) as Extract<Card, { type: 'encargo' }>[];
  };

  // Alta.
  const nueva = await api<Profile>('POST', 'profiles', { name: 'Nueva', type: 'empresa', copyFrom: 'acme' }, 201);
  assert.equal((await api('GET', `profiles/${nueva.id}/editorial`)).state, 'sin migrar');

  for (const id of ['acme', 'beta']) {
    // Encargo y campaña.
    agents.planner = () => ({ aclaracion: '', idea: { title: `Idea de ${id}`, message: 'De qué trata.', format: 'post' }, motivo: 'Porque sí.', referencias: [], fuentes: [] });
    await say(id, 'Dame una idea', 'encargar_idea', { encargo: 'Una idea', referencias: [] });
    agents.planner = () => ({ aclaracion: '', resumen: 'Una campaña.', hipotesis: [], referencias: [], fuentes: [], desde: '2027-01-04', hasta: '2027-01-10', ideas: [{ title: `Campaña de ${id}`, message: 'De qué trata.', format: 'post', motivo: 'Porque sí.' }] });
    const [plan] = await say(id, 'Arma la campaña', 'encargar_plan', { encargo: 'La campaña', referencias: [] });
    await api('POST', `profiles/${id}/assignments/${plan.id}/pieces`, { ideas: [1] });
    assert.deepEqual(own(id).map(({ title }) => title).filter((title) => /^(Idea|Campaña)/.test(title)).sort(), [`Campaña de ${id}`, `Idea de ${id}`]);

    // Corrección, con el aprendizaje que deja, que solo llega a su marca.
    const piece = await produce(id, `Nueva de ${id}`, { service: 'Taller' });
    agents.revisor = (input) => ({ ...(agents.productor(input) as object), figures: [], rules: [], learning: `Nombra el barrio de ${id}.`, learning_scope: 'servicio' });
    await api('PATCH', `items/${piece}`, { status: 'ajustes', annotations: [{ target: 'copy', text: 'Más corto.' }] });
    await current().queue.work();
    if (current().store.getItem(piece)?.status === 'ajustes') {
      lifecycle.requestRun(current(), 'revise', piece);
      await current().queue.work();
    }
    assert.deepEqual([current().store.getItem(piece)?.status, current().store.getItem(piece)?.iteration], ['revision', 2]);
    const { learnings } = await api('GET', `aprendizajes?profile=${id}`);
    assert.deepEqual(learnings.map(({ text, scope }: { text: string; scope: object }) => [text, scope]), [[`Nombra el barrio de ${id}.`, { kind: 'servicio', value: 'Taller' }]]);
    await api('POST', `aprendizajes/${learnings[0].id}/aprobar`, { scope: 'servicio', value: 'Taller' });
  }
  for (const [id, other] of [['acme', 'beta'], ['beta', 'acme']]) {
    await produce(id, `Con lo aprendido de ${id}`, { service: 'Taller' });
    const { prompt } = asked.at(-1)!;
    assert.match(prompt, new RegExp(`Precio: ${PRICE[id]}`));
    assert.match(prompt, new RegExp(`barrio de ${id}`));
    assert.doesNotMatch(prompt, new RegExp(`Precio: ${PRICE[other]}|barrio de ${other}`));
  }
  for (const { prompt, profile } of asked) {
    assert.doesNotMatch(prompt, /taxonom[ií]a/i);
    const other = LISTS[profile === 'acme' ? 'beta' : 'acme'];
    for (const value of [...other.pillars, ...other.hooks, ...other.funnel, ...other.ctas, ...other.situations]) assert.ok(!prompt.includes(value), `${profile} recibió «${value}»`);
  }

  // Resultados: el histórico conserva cómo estaba clasificado y sus conversiones, y lo que nadie clasificó no se inventa.
  const media = Object.entries(pieces).flatMap(([id, { published, plain }]) => Object.entries({ published, plain }).map(([kind], index) => ({
    id: `${id}-${kind}`, caption: '', type: 'IMAGE', permalink: `https://instagram.com/p/${id}-${kind}`, thumbnail: '', timestamp: '2026-12-28T15:05:00+0000', likes: 0, comments: 0, reach: 100, saved: 10 - index, shares: 0, views: null,
  })));
  instagram.stats = { ...insights, media };
  for (const id of ['acme', 'beta']) {
    const { performance } = await api('GET', `insights?refresh=1&profile=${id}&network=instagram`);
    const numbers = { pieces: 1, interactions: 10, saves_shares: 10, reach: 100, conversions: 2 };
    const unclassified = { value: '', pieces: 1, interactions: 9, saves_shares: 9, reach: 100, conversions: null };
    assert.deepEqual(performance.groups.pillar, [{ value: LISTS[id].pillars[0], ...numbers }, unclassified]);
    assert.deepEqual(performance.groups.hook, [{ value: LISTS[id].hooks[0], ...numbers }, unclassified]);
    assert.deepEqual(performance.conversions, { total: 2, pieces: 1 });
    const { sources } = await api('GET', `profiles/${id}/results?from=2026-12-28&to=2026-12-28`);
    const rows = sources.flatMap(({ publications }: { publications: { item: string; classification: Record<string, unknown>; conversions: number | null }[] }) => publications);
    const row = (item: string) => rows.find((entry: { item: string }) => entry.item === item);
    assert.deepEqual([row(pieces[id].published).classification.pillar, row(pieces[id].published).conversions], [LISTS[id].pillars[0], 2]);
    assert.deepEqual([row(pieces[id].plain).classification.pillar, row(pieces[id].plain).conversions], [null, null]);
  }
  boot();
  for (const id of ['squai', 'acme', 'beta', nueva.id]) assert.equal(lists(current(), id), null, id);
});

test('ninguna ruta, archivo, pieza ni agente vuelve a usar las listas, ni mientras esperan un pendiente', async () => {
  const { api, boot, current, pieces, agents } = await installed();
  // Con un servicio sin ficha queda algo por confirmar: las listas siguen en su archivo.
  saveLists(current(), 'acme', { ...LISTS.acme, services: ['Taller', 'Mudanzas'] });
  boot();
  assert.ok(lists(current(), 'acme'));

  const call = async (method: string, path: string, body?: unknown) => {
    const app = createApp(current());
    const headers = { cookie: await login(app), 'content-type': 'application/json' };
    return app.request(`/api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  };
  // Una dirección que no existe responde la página de la app, no datos.
  assert.ok(!(await (await call('GET', 'profiles/acme/taxonomy')).text()).includes(LISTS.acme.pillars[0]));
  assert.equal((await call('PUT', 'profiles/acme/taxonomy', LISTS.beta)).status, 404);
  for (const kind of ['bases', 'servicios', 'research', 'manifiesto']) {
    const file = `files/${kind}/taxonomia.json`;
    for (const [method, path, body] of [['GET', file], ['PUT', file, { content: '{}' }], ['DELETE', file], ['GET', `${file}/versions`], ['POST', `${file}/restore`, { id: 1 }]] as const) {
      assert.ok((await call(method, `${path}?profile=acme`, body)).status >= 400, `${method} ${path}`);
    }
  }
  assert.ok(!(await api<string[]>('GET', 'files/bases?profile=acme')).some((name) => /taxonom/.test(name)));
  assert.ok(!(await api<LibraryEntry[]>('GET', 'library?scope=acme')).some(({ id, title }) => /taxonom/i.test(`${id} ${title}`)));

  // El detalle de una pieza no las trae, y editarla no las toca.
  const view = await api<ItemView>('GET', `items/${pieces.acme.scheduled}`);
  assert.ok(!('taxonomy' in view));
  await api('PATCH', `items/${pieces.acme.scheduled}`, { message: 'Otro mensaje', taxonomy: LISTS.beta });
  assert.ok(!('taxonomy' in (await api<ItemView>('GET', `items/${pieces.acme.scheduled}`))));

  // Un agente no puede leer el archivo ni su historial, y desde el chat no se puede escribir.
  const denied = deniedReads(current().workspace.root, 'acme');
  for (const path of ['bases/perfiles/acme/taxonomia.json', '.versiones/bases/perfiles/acme/taxonomia.json.json']) assert.ok(denied.includes(`Read(./${path})`), path);
  let answer: { error?: string } = {};
  agents.coordinador = async (input) => {
    answer = await useTool(input, 'proponer_cambio', { cambios: [{ archivo: 'recursos:bases/taxonomia.json', seccion: '', anterior: '', instruccion: '{"pillars":["Vuelve"]}', restaurar: 0 }], motivo: 'x', alcance: 'perfil' });
    return { respuesta: 'Listo.', piezas: [] };
  };
  await api('POST', 'profiles/acme/conversations', { text: 'Vuelve a las listas', key: crypto.randomUUID(), refs: [], attachments: [] }, 201);
  await current().queue.work('chat');
  assert.ok(answer.error, 'el chat no escribe las listas');
  assert.deepEqual(lists(current(), 'acme')?.services, ['Taller', 'Mudanzas']);
});

test('volver atrás devuelve las listas a su archivo y conserva lo que cambió después', async () => {
  const { api, boot, current, produce } = await installed();
  boot();
  const strategy = 'files/bases/estrategia.md?profile=acme';
  const { content } = await api('GET', strategy);
  await api('PUT', strategy, { content: `${content}\nAñadido después.\n` });
  const later = await produce('acme', 'Posterior', { service: 'Taller' });

  assert.equal((await api<EditorialBalance>('POST', 'profiles/acme/editorial/revert')).state, 'revertido');
  assert.deepEqual(lists(current(), 'acme'), LISTS.acme);
  const reverted = (await api('GET', strategy)).content;
  assert.ok(reverted.includes('Añadido después.') && !reverted.includes(LISTS.acme.pillars[0]));
  assert.equal(lists(current(), 'beta'), null, 'la otra marca no cambia');

  // Esta versión no las retoma sola, y la pieza posterior sigue.
  boot();
  assert.deepEqual(lists(current(), 'acme'), LISTS.acme);
  assert.equal((await api('GET', strategy)).content, reverted);
  assert.equal((await api<ItemView>('GET', `items/${later}`)).status, 'revision');

  // Al volver a esta versión se pide otra vez, y termina igual.
  assert.equal((await api<EditorialBalance>('POST', 'profiles/acme/editorial/migrate')).state, 'hecho');
  assert.equal(lists(current(), 'acme'), null);
  assert.ok((await api('GET', strategy)).content.includes(LISTS.acme.pillars[0]));
});
