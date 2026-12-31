// Crear sin listas editoriales (#235): por la API y el hilo, con un proveedor simulado y dos perfiles.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import type { Context } from '../src/server/context.ts';
import type { Card, ConversationView, Item, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import * as profiles from '../src/server/profiles.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { assetText } from '../src/server/workspace-updates/assets.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, copies, login, proposal, reelProposal, setup, slide, useTool } from './support.ts';

type Agent = (input: ExecutorInput) => unknown;
const NEW_HOOK = 'Una bodega que se cuenta sola';

/** Una marca nueva, con su Instagram: sin estrategia, sin fichas y sin listas. */
function brand(ctx: Context, name = 'Acme') {
  const { id } = profiles.create(ctx, { name, type: 'empresa' });
  ctx.store.saveChannel(id, 'instagram', { accountId: id, username: id, avatar: '', token: 'tok', expiresAt: null });
  return id;
}

async function scene() {
  const asked: ExecutorInput[] = [];
  const agents: Record<string, Agent> = {
    coordinador: () => ({ respuesta: 'Listo.', piezas: [] }),
    productor: (input) => ({ ...structuredClone(proposal), slides: [slide], copies: copies('Contar a mano sale caro.', `${input.profile}/instagram`) }),
  };
  const { ctx, clock, instagram } = setup(async (input) => {
    asked.push(input);
    return agents[input.agent](input);
  }, { APP_TIMEZONE: 'America/Bogota' });
  clock.set('2026-12-28T15:00:00Z');
  activate(ctx);
  // Las piezas nuevas se quedan quietas hasta que la prueba las produce.
  for (const { id } of ctx.store.listHooks()) ctx.store.updateHook(id, { enabled: false });
  const app = createApp(ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const api = async <T = any>(method: string, path: string, body?: unknown, status = 200): Promise<T> => {
    const response = await app.request(`/api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const answer = await response.json();
    assert.equal(response.status, status, JSON.stringify(answer));
    return answer as T;
  };
  /** La persona abre un hilo del perfil y el coordinador hace esa llamada. */
  const say = async (profile: string, text: string, tool: string, args: Record<string, unknown>) => {
    let result: any;
    agents.coordinador = async (input) => {
      result = await useTool(input, tool, args);
      return { respuesta: 'Listo.', piezas: [] };
    };
    const { id } = await api('POST', `profiles/${profile}/conversations`, { text, key: crypto.randomUUID(), refs: [], attachments: [] }, 201);
    await ctx.queue.work('chat');
    await ctx.queue.work('encargo');
    const cards = async () => (await api<ConversationView>('GET', `profiles/${profile}/conversations/${id}`)).messages.flatMap(({ cards }) => cards) as Extract<Card, { type: 'encargo' }>[];
    return { result, cards };
  };
  const own = (profile: string) => ctx.store.listItems().filter((item) => item.profile_id === profile);
  return { ctx, clock, instagram, asked, agents, api, say, own };
}

const editorial = ({ pillar, service, funnel, cta, hook, situation }: Item) => ({ pillar, service, funnel, cta, hook, situation });
const NOTHING = { pillar: '', service: '', funnel: '', cta: '', hook: '', situation: '' };

test('por la API una marca sin listas crea una pieza sin notas, y un gancho nuevo se conserva y se corrige', async () => {
  const { ctx, api } = await scene();
  const acme = brand(ctx);
  const plain = await api<Item>('POST', 'items', { profile_id: acme, title: 'Sin clasificar' }, 201);
  assert.deepEqual(editorial(plain), NOTHING);

  const { id } = await api<Item>('POST', 'items', { profile_id: acme, title: 'Bodega', hook: ` ${NEW_HOOK} `, situation: 'Cierra el mes contando cajas' }, 201);
  const read = async () => editorial(await api<ItemView>('GET', `items/${id}`));
  assert.deepEqual(await read(), { ...NOTHING, hook: NEW_HOOK, situation: 'Cierra el mes contando cajas' });
  await api('PATCH', `items/${id}`, { hook: 'El inventario que miente', situation: '' });
  assert.deepEqual(await read(), { ...NOTHING, hook: 'El inventario que miente' });
});

/** Lo que un esquema exige, en cualquier nivel. */
const demanded = (schema: unknown): string[] => {
  if (!schema || typeof schema !== 'object') return [];
  const { required } = schema as { required?: unknown };
  return [...(Array.isArray(required) ? required.map(String) : []), ...Object.values(schema).flatMap(demanded)];
};
/** Las listas de fábrica y la plantilla de frases con que llegaban al mensaje. */
const LISTS = /Anti-humo|TOFU|MOFU|BOFU|Creencia corregida|Usa IA a ratos|Pilares:|Ganchos:|Situaciones:|Etapas del embudo|Servicios:|Llamadas a la acción:/;

function assertFree({ prompt, schema }: ExecutorInput) {
  assert.deepEqual(demanded(schema).filter((key) => key in NOTHING), [], 'ninguna clave editorial es obligatoria');
  const [request] = prompt.split('Responde únicamente con un objeto JSON válido');
  assert.doesNotMatch(request, LISTS);
}

test('la parrilla semanal, el plan y la idea del chat salen sin claves editoriales, también en un perfil sin estrategia', async () => {
  const { ctx, agents, asked, say, own, api } = await scene();
  const [acme, beta] = [brand(ctx), brand(ctx, 'Beta')];
  lifecycle.create(ctx, { title: 'Título que solo es de Beta', format: 'post', profile_id: beta });
  const bare = (title: string) => ({ title, message: `De qué trata ${title}.`, format: 'post' });

  agents.planner = () => ({ items: [{ ...bare('De la parrilla'), scheduled_at: '2027-01-05T12:00:00-05:00' }], research: '' });
  ctx.store.setPlannerProfiles([acme]);
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();

  agents.planner = () => ({ aclaracion: '', idea: { ...bare('Del chat'), hook: NEW_HOOK }, motivo: 'Abre con algo que nadie ha dicho.', referencias: [], fuentes: [] });
  await say(acme, 'Dame una idea', 'encargar_idea', { encargo: 'Una idea', referencias: [] });

  agents.planner = () => ({ aclaracion: '', resumen: 'Una sola idea.', hipotesis: [], referencias: [], fuentes: [], desde: '2027-01-04', hasta: '2027-01-10', ideas: [{ ...bare('Del plan'), motivo: 'Porque sí.' }] });
  const { cards } = await say(acme, 'Arma la semana', 'encargar_plan', { encargo: 'La semana', referencias: [] });
  const [card] = await cards();
  assert.deepEqual([card.status, card.plan?.ideas.map(({ title }) => title)], ['hecho', ['Del plan']]);
  await api('POST', `profiles/${acme}/assignments/${card.id}/pieces`, { ideas: [1] });

  assert.deepEqual(own(acme).map((item) => [item.title, item.hook]).sort(), [['De la parrilla', ''], ['Del chat', NEW_HOOK], ['Del plan', '']]);
  for (const item of own(acme)) assert.deepEqual({ ...editorial(item), hook: '' }, NOTHING);
  const planner = asked.filter(({ agent }) => agent === 'planner');
  assert.equal(planner.length, 3);
  planner.forEach(assertFree);
  for (const { prompt } of planner) assert.doesNotMatch(prompt, /Título que solo es de Beta/);
});

test('una pieza que nace de una grabación o de una foto se completa sin claves editoriales y no borra lo que anotó la persona', async () => {
  const { ctx, agents, asked } = await scene();
  const acme = brand(ctx);
  const at = '2027-01-05T12:00:00-05:00';
  const base = { title: 'Desde el material', message: 'De qué trata.', scheduled_at: at, copies: copies('El copy.', `${acme}/instagram`) };
  agents.planner = (input) => ('script' in (input.schema as any).properties
    ? { ...base, format: 'reel', script: 'Lo que dice.', propuesta: reelProposal.propuesta }
    : { ...base, format: 'story', text: 'Bodega vacía', hook: 'El gancho que propone el planner' });
  for (const [need, name] of [['video', 'clip.mov'], ['foto', 'bodega.jpg']] as const) {
    const piece = await lifecycle.createFromMaterial(ctx, need, acme, [{ profile_id: acme, network: 'instagram' }], async (id) => {
      const media = mediaFolder(ctx.config);
      const body = new Blob([need === 'video' ? 'video' : new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]).stream() as import('node:stream/web').ReadableStream;
      return need === 'video' ? media.saveFootage(id, name, body) : media.saveBackdrop(id, '.jpg', body);
    });
    ctx.store.updateItem(piece.id, { hook: NEW_HOOK });
    await ctx.queue.work();
    const saved = ctx.store.getItem(piece.id) as Item;
    assert.deepEqual([saved.status, saved.error, saved.title], ['preproduccion', null, 'Desde el material']);
    assert.deepEqual(editorial(saved), { ...NOTHING, hook: NEW_HOOK });
  }
  const planner = asked.filter(({ agent }) => agent === 'planner');
  assert.equal(planner.length, 2);
  planner.forEach(assertFree);
  for (const { prompt } of planner) assert.ok(prompt.includes(NEW_HOOK), 'el planner recibe lo que anotó la persona');
});

const sheet = (name: string, price: string) => `# ${name}\n\n- Precio: ${price} dólares.\n\n## Lo que nunca se afirma\n\n- Que cuesta 10 dólares.\n`;

test('dos perfiles con un servicio del mismo nombre: cada especialista recibe solo lo de su perfil, y lo que cambia rige sin desplegar', async () => {
  const { ctx, api, agents, asked, say } = await scene();
  const [acme, beta] = [brand(ctx), brand(ctx, 'Beta')];
  ctx.workspace.profile(acme).write('servicios', 'taller.md', sheet('Taller de Acme', '300'), 'archivos');
  ctx.workspace.profile(beta).write('servicios', 'taller.md', sheet('Taller de Beta', '900'), 'archivos');
  ctx.workspace.profile(acme).write('bases', 'estrategia.md', '# Estrategia\n\n## Pilares\n\n- Bodegas honestas\n', 'archivos');
  const learning = ctx.store.addLearning({ text: 'Nombra la bodega por su barrio.', scope: { kind: 'servicio', value: 'Taller' }, profile_id: acme, status: 'aprobado', item_id: null });
  assert.ok(learning);
  const make = async (profile: string, title: string, extra: object = {}) => {
    const { id } = await api<Item>('POST', 'items', { profile_id: profile, title, ...extra }, 201);
    lifecycle.requestRun(ctx, 'produce', id);
    await ctx.queue.work();
    return asked.at(-1)!.prompt;
  };
  const ofAcme = await make(acme, 'Título de Acme', { service: 'Taller' });
  const ofBeta = await make(beta, 'Título de Beta', { service: 'Taller' });
  assert.match(ofAcme, /Precio: 300/);
  assert.match(ofAcme, /Bodegas honestas/);
  assert.match(ofAcme, /por su barrio/);
  assert.doesNotMatch(ofAcme, /Beta|Precio: 900/);
  assert.match(ofBeta, /Precio: 900/);
  assert.doesNotMatch(ofBeta, /Acme|Precio: 300|Bodegas honestas|por su barrio/);

  // Sin servicio no se supone cuál es: recibe dónde están las fichas de su perfil.
  const loose = await make(acme, 'Sin servicio');
  assert.match(loose, new RegExp(`${acme}/servicios/taller\\.md`));
  assert.doesNotMatch(loose, /Precio:/);
  // Un servicio sin ficha tampoco toma la de otro.
  assert.match(await make(acme, 'Otro servicio', { service: 'Mudanzas' }), /no tiene ficha de Mudanzas/);

  // Quien piensa ideas sabe que su estrategia y sus fichas existen, y las abre si le sirven.
  let opened: any;
  agents.planner = async (input) => {
    assert.match(input.prompt, /No tiene estrategia\. Fichas de servicio: taller\./);
    const { resultados } = await useTool(input, 'buscar', { texto: 'taller' });
    opened = await useTool(input, 'abrir', { id: resultados[0].id });
    return { aclaracion: '¿Qué precio tiene el taller de enero? La ficha no lo dice.', idea: null, motivo: '', referencias: [], fuentes: [] };
  };
  const { cards } = await say(beta, 'Una idea del taller de enero con su precio', 'encargar_idea', { encargo: 'El taller de enero con su precio', referencias: [] });
  assert.match(JSON.stringify(opened), /Precio: 900/);
  assert.doesNotMatch(asked.at(-1)!.prompt, /Acme|Bodegas honestas/);
  const [card] = await cards();
  assert.deepEqual([card.status, card.question, card.piece], ['aclaracion', '¿Qué precio tiene el taller de enero? La ficha no lo dice.', null]);

  // Una instrucción nueva llega al siguiente encargo de su perfil, y solo a él.
  ctx.workspace.profile(acme).write('bases', 'estrategia.md', '# Estrategia\n\nAbre siempre con una pregunta incómoda.\n', 'archivos');
  assert.match(await make(acme, 'Después del cambio'), /pregunta incómoda/);
  assert.doesNotMatch(await make(beta, 'La otra marca'), /pregunta incómoda/);
});

test('una pieza sin servicio puede dar un dato de una ficha de su perfil, y uno que nadie respalda se le avisa a la persona', async () => {
  const { ctx, api, agents, asked } = await scene();
  const [acme, beta] = [brand(ctx), brand(ctx, 'Beta')];
  ctx.workspace.profile(acme).write('servicios', 'taller.md', sheet('Taller', '300'), 'archivos');
  ctx.workspace.profile(beta).write('servicios', 'taller.md', sheet('Taller', '900'), 'archivos');
  const produce = async (copy: string, extra: object = {}) => {
    asked.length = 0;
    agents.productor = () => ({ figures: [{ text: copy.match(/\d+ dólares/)![0], source: 'servicios/taller.md' }], copies: copies(copy, `${acme}/instagram`), rules: [], script: '', slides: [slide], revision: '' });
    const { id } = await api<Item>('POST', 'items', { profile_id: acme, title: 'Precio', format: 'post', ...extra }, 201);
    lifecycle.requestRun(ctx, 'produce', id);
    await ctx.queue.work();
    return ctx.store.listEvents(id).filter(({ kind }) => kind === 'cifras').map(({ detail }) => detail);
  };
  assert.deepEqual(await produce('El taller cuesta 300 dólares.'), []);
  // Lo de otro perfil, lo que nunca se afirma y lo de un servicio sin ficha no respaldan nada.
  assert.deepEqual(await produce('El taller cuesta 900 dólares.'), ['900 dólares']);
  assert.deepEqual(await produce('El taller cuesta 10 dólares.'), ['10 dólares']);
  assert.deepEqual(await produce('La mudanza cuesta 300 dólares.', { service: 'Mudanzas' }), ['300 dólares']);
  assert.match(asked.at(-1)!.prompt, /Cifras sin respaldo/);
});

test('un aprendizaje de un servicio se aprueba y llega a sus piezas sin que el servicio esté en una lista', async () => {
  const { ctx, api, asked } = await scene();
  const [acme, beta] = [brand(ctx), brand(ctx, 'Beta')];
  ctx.workspace.profile(acme).write('servicios', 'asesoria.md', '# Asesoría\n', 'archivos');
  const { id } = await api<Item>('POST', 'items', { profile_id: acme, title: 'Una', service: 'Taller Exprés' }, 201);
  const add = (profile_id: string, scope: string) => ctx.store.addLearning({ text: `Nombra el barrio de ${scope}.`, scope: { kind: 'servicio', value: scope }, profile_id, status: 'pendiente', item_id: id });
  const { services } = await api('GET', `aprendizajes?profile=${acme}`);
  assert.deepEqual(services, ['Asesoría', 'Taller Exprés'], 'el de una ficha, con el nombre de su título');
  assert.deepEqual(await api('GET', `profiles/${acme}/services`), services);
  await api('POST', `aprendizajes/${add(acme, 'Taller Exprés').id}/aprobar`, { scope: 'servicio', value: 'Taller Exprés' });
  // En otro perfil ese servicio no existe.
  assert.deepEqual((await api('GET', `aprendizajes?profile=${beta}`)).services, []);
  await api('POST', `aprendizajes/${add(beta, 'Taller Exprés').id}/aprobar`, { scope: 'servicio', value: 'Taller Exprés' }, 400);

  const prompt = async (service: string) => {
    const piece = await api<Item>('POST', 'items', { profile_id: acme, title: 'Otra', service }, 201);
    lifecycle.requestRun(ctx, 'produce', piece.id);
    await ctx.queue.work();
    return asked.at(-1)!.prompt;
  };
  // Es el mismo servicio aunque se escriba distinto.
  assert.match(await prompt('taller expres'), /Nombra el barrio/);
  assert.doesNotMatch(await prompt('Asesoría'), /Nombra el barrio/);
});

/** Lo mínimo de un jpg para saber cuánto mide. */
const jpg = (width: number, height: number) =>
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0]);

test('ni la primera plantilla ni su nombre deciden el diseño de una pieza', async () => {
  const page = '<!doctype html><html><head></head><body>Contar a mano</body></html>';
  const texts = { ...slide, kicker: '', title: 'Contar a mano', body: '', note: '', source: '' };
  const briefs: string[] = [];
  const { ctx, rendered } = setup(async (input) => {
    if (input.writable) {
      briefs.push(input.prompt);
      writeFileSync(join(input.writable, 'lamina-1.html'), page);
      return { revision: 'Lista.', copies: copies('El copy.'), rules: [], slides: [texts], script: '' };
    }
    return { copies: copies('El copy.'), rules: [], slides: [texts], script: '' };
  }, {}, { composes: true });
  activate(ctx);
  const files = ctx.workspace.profile('squai');
  const base = files.read('templates', 'afirmacion.html');
  files.write('templates', '000-primera.html', files.read('templates', 'afirmacion.html')!.replace('1080x1350', '1080x1080'), 'archivos');
  const work = async () => { while (await ctx.queue.work()); };
  const { id } = lifecycle.create(ctx, { title: 'Bodega', format: 'post' });
  await work();
  const piece = () => ctx.store.getItem(id) as Item;
  assert.equal(piece().status, 'revision', piece().error ?? '');
  assert.deepEqual([rendered.at(-1)?.width, rendered.at(-1)?.height], [1080, 1350], 'la primera plantilla no pone la medida');

  // Una corrección sigue con la medida que la persona tiene en pantalla.
  writeFileSync(mediaFolder(ctx.config).path(piece().assets[0]), jpg(1080, 1080));
  lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Otro fondo' }] });
  await work();
  assert.equal(piece().iteration, 2, piece().error ?? '');
  assert.deepEqual([rendered.at(-1)?.width, rendered.at(-1)?.height], [1080, 1080]);

  // Una pieza de antes cuya plantilla ya no está no toma otra: ni para corregirla ni para volver a verla.
  const { id: old } = lifecycle.create(ctx, { title: 'De antes', format: 'post' });
  await work();
  compositionFolder(ctx.config).remove(old);
  const spec = { template: 'borrada.html', slides: [texts], script: '' };
  await lifecycle.recordVersion(ctx, ctx.store.getItem(old) as Item, { copies: [], spec, render: async (out) => out.images(1) });
  rendered.length = 0;
  lifecycle.reproduceVersion(ctx, old, 2);
  await work();
  assert.match(ctx.store.getItem(old)?.error ?? '', /borrada\.html/);
  assert.deepEqual(rendered, []);
  ctx.store.setStatus(old, 'revision', null);
  lifecycle.edit(ctx, old, { status: 'ajustes', annotations: [{ target: 'general', text: 'Más aire' }] });
  await work();
  assert.equal(ctx.store.getItem(old)?.iteration, 3, ctx.store.getItem(old)?.error ?? '');
  assert.deepEqual(rendered.map(({ html }) => html), [page]);
  assert.match(briefs.at(-1)!, /borrada\.html.*ya no está/);
  assert.doesNotMatch(briefs.at(-1)!, /La carpeta parte de la versión/);
  assert.equal(files.read('templates', 'afirmacion.html'), base, 'apartarse de una base no la modifica');

  // Rehacer una sola lámina necesita las demás, y sin plantilla no las hay.
  const { id: series } = lifecycle.create(ctx, { title: 'Serie de antes', format: 'carrusel' });
  await work();
  compositionFolder(ctx.config).remove(series);
  await lifecycle.recordVersion(ctx, ctx.store.getItem(series) as Item, {
    copies: [], spec: { template: 'borrada.html', slides: [texts, texts], script: '' }, render: async (out) => out.images(2),
  });
  ctx.store.setStatus(series, 'revision', null);
  const asked = briefs.length;
  const job = lifecycle.regenerate(ctx, series, 2);
  await work();
  assert.match(ctx.store.getJob(job.id)?.error ?? '', /borrada\.html.*toda la pieza/);
  assert.equal(briefs.length, asked);
});

test('del chat: un encargo sin llamada a la acción y otro con un gancho inédito se conservan, se corrige un solo canal y se vuelve a la versión previa', async () => {
  const { ctx, agents, asked, say, own, api } = await scene();
  const acme = brand(ctx);
  ctx.store.saveChannel(acme, 'linkedin', { accountId: 'li', username: 'Acme', avatar: '', token: 'li', expiresAt: null });
  const idea = (extra: object) => ({ aclaracion: '', idea: { title: 'Bodega', message: 'Contar a mano sale caro.', format: 'post', ...extra }, motivo: 'Abre distinto.', referencias: [], fuentes: [] });
  agents.planner = () => idea({ title: 'Sin pedir nada' });
  await say(acme, 'Una pieza que no pida nada', 'encargar_idea', { encargo: 'Una pieza sin llamada a la acción', referencias: [] });
  agents.planner = () => idea({ hook: NEW_HOOK });
  await say(acme, 'Una con un gancho que nadie haya usado', 'encargar_idea', { encargo: 'Un gancho inédito', referencias: [] });
  const [quiet, fresh] = ['Sin pedir nada', 'Bodega'].map((title) => own(acme).find((item) => item.title === title) as Item);
  assert.deepEqual([quiet.cta, fresh.hook], ['', NEW_HOOK]);

  const channels = [`${acme}/instagram`, `${acme}/linkedin`];
  agents.productor = () => ({ ...structuredClone(proposal), slides: [slide], copies: channels.map((channel) => ({ channel, copy: `Primer texto de ${channel}.`, first_comment: '' })) });
  for (const { id } of [quiet, fresh]) {
    lifecycle.requestRun(ctx, 'produce', id);
    while (await ctx.queue.work());
    assert.equal(ctx.store.getItem(id)?.error, null);
  }
  /** La pieza como la recibió quien la escribe. */
  const received = (title: string) => asked.filter(({ agent }) => agent === 'productor').map(({ prompt }) => JSON.parse(/Pieza:\n(\{[\s\S]*?\n\})/.exec(prompt)![1])).find(({ titulo }) => titulo === title);
  assert.deepEqual(Object.keys(received('Sin pedir nada')), ['titulo', 'mensaje', 'formato', 'fecha'], 'lo que nadie anotó no llega como un campo vacío');
  assert.equal(received('Bodega').gancho, NEW_HOOK);

  // Al volver a abrir la app sigue ahí, y el coordinador lo encuentra en la pieza.
  const reloaded = await api<ItemView>('GET', `items/${fresh.id}`);
  assert.equal(reloaded.hook, NEW_HOOK);
  const { result } = await say(acme, '¿Con qué abre la de la bodega?', 'abrir', { id: `piezas:${fresh.id}` });
  assert.match(JSON.stringify(result), new RegExp(NEW_HOOK));

  const texts = async () => Object.fromEntries((await api<ItemView>('GET', `items/${fresh.id}`)).publications!.map(({ network, copy }) => [network, copy]));
  agents.revisor = () => ({ aclaracion: '', copy: 'Otro texto, solo aquí.', first_comment: '', motivo: 'Más directo.', fuentes: [] });
  await say(acme, 'Hazlo más directo en LinkedIn', 'corregir_texto', { pieza: fresh.id, canal: channels[1], version: 0, pedido: 'Más directo' });
  assert.deepEqual(await texts(), { instagram: `Primer texto de ${channels[0]}.`, linkedin: 'Otro texto, solo aquí.' });
  assert.match(asked.at(-1)!.prompt, new RegExp(NEW_HOOK), 'el revisor del perfil conoce el gancho que se debe conservar');
  const back = await say(acme, 'Vuelve al anterior', 'proponer_version', { pieza: fresh.id, canal: channels[1], version: 0 });
  const [proposed] = await back.cards();
  await api('POST', `profiles/${acme}/proposals/${proposed.id}/confirm`);
  await ctx.queue.work();
  assert.deepEqual(await texts(), { instagram: `Primer texto de ${channels[0]}.`, linkedin: `Primer texto de ${channels[1]}.` });
  assert.equal(ctx.store.getItem(fresh.id)?.hook, NEW_HOOK);
});

test('el rendimiento que recibe el planner no nombra notas editoriales que ninguna pieza lleva', async () => {
  const { ctx, agents, asked, instagram } = await scene();
  agents.planner = () => ({ items: [], research: '' });
  const plan = async () => {
    ctx.store.enqueue('plan', 'planner', null);
    await ctx.queue.work();
    const [, block] = asked.filter(({ agent }) => agent === 'planner').at(-1)!.prompt.split('Rendimiento reciente (');
    return block?.split('Títulos recientes')[0];
  };
  ctx.store.setPlannerProfiles(['squai']);
  const { id } = lifecycle.create(ctx, { title: 'Publicada', format: 'post' });
  ctx.store.updatePublication(id, 'squai', 'instagram', { status: 'publicada', permalink: 'https://instagram.com/p/x' });
  instagram.stats = { ...instagram.stats, media: [{ id: '1', caption: '', type: 'IMAGE', permalink: 'https://instagram.com/p/x', thumbnail: '', timestamp: '2026-12-20T12:00:00Z', likes: 1, comments: 0, reach: 100, saved: 3, shares: 1, views: null }] };
  const bare = (await plan())!;
  assert.match(bare, /Publicada/);
  assert.doesNotMatch(bare, /sin definir|Gancho:|Pilar:|Situación:|CTA:/);
  ctx.store.updateItem(id, { hook: NEW_HOOK });
  assert.doesNotMatch((await plan())!, /Gancho:|4,0 %/);
  // Los resultados de un perfil no llegan a la parrilla de otro.
  ctx.store.setPlannerProfiles([brand(ctx)]);
  assert.doesNotMatch((await plan()) ?? '', new RegExp(`Publicada|${NEW_HOOK}`));
});

const PLANNER = '.claude/agents/planner.md';
const WEEKLY_PLAN = '.claude/skills/estrategia-parrilla/SKILL.md';
const COORDINATOR = '.claude/agents/coordinador.md';

/** Un workspace con todo lo desplegado antes de #235, y cómo aplicarle lo que sigue. */
function before235() {
  const { ctx } = setup(async () => null, {}, { updates: [] });
  const path = (file: string) => join(ctx.workspace.root, file);
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number !== 235));
  return {
    ctx,
    read: (file: string) => readFileSync(path(file), 'utf8'),
    write: (file: string, text: string) => writeFileSync(path(file), text),
    update: () => applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES),
  };
}

test('las instrucciones de los agentes dejan de pedir una casilla de cada lista, en las dos formas en que se entregaron', () => {
  for (const planner of [null, assetText('249-planner.md')]) {
    const { read, write, update } = before235();
    if (planner) write(PLANNER, planner);
    update();
    assert.doesNotMatch(read(PLANNER), /pilar|etapa|manda sobre cualquier idea/);
    assert.match(read(PLANNER), /no la contradi/);
    assert.doesNotMatch(read(WEEKLY_PLAN), /un pilar|una etapa|una sola llamada|arquetipos|Grow|Learn|embudo/);
    assert.match(read(WEEKLY_PLAN), /^5\. Cada idea lleva un título concreto, .* un gancho nuevo también\.$/m);
    assert.match(read(COORDINATOR), /## Lo que una pieza necesita\n\nUna idea o una pieza necesita un tema\./);
  }
});

test('la actualización respeta lo que la persona cambió y conserva el ritmo exclusivo de Squai solo en su perfil', async () => {
  const { ctx, read, write, update } = before235();
  const strategy = 'bases/perfiles/squai/estrategia.md';
  write(PLANNER, read(PLANNER).replace('cada una con pilar, formato', 'cada una con pilar, tono, formato'));
  write(COORDINATOR, `${read(COORDINATOR).trimEnd()}\n\n## Lo que una pieza necesita\n\nLo que yo diga.\n`);
  write(strategy, '# Estrategia\n\nPublicar sobre One.\n');
  const coordinator = read(COORDINATOR);
  const owned = (profile: string) => `bases/perfiles/${profile}/skills/estrategia-parrilla/SKILL.md`;
  // Un perfil creado antes copiando a Squai puede traer su ritmo en una skill propia.
  const heir = profiles.create(ctx, { name: 'Heredera', type: 'empresa' }).id;
  mkdirSync(dirname(join(ctx.workspace.root, owned(heir))), { recursive: true });
  write(owned(heir), `${read(WEEKLY_PLAN)}\nLo que cambió la persona.\n`);
  update();
  const inherited = read(owned(heir));
  assert.doesNotMatch(inherited, /Grow y Learn|Diagnóstico/);
  assert.match(inherited, /Lo que cambió la persona/);
  const planner = read(PLANNER);
  update();
  assert.deepEqual([read(PLANNER), read(COORDINATOR), read(owned(heir))], [planner, coordinator, inherited], 'aplicarla otra vez no cambia nada');
  assert.match(read(PLANNER), /cada una con pilar, tono, formato/);
  assert.equal(read(COORDINATOR), coordinator);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const weekly = async (profile: string) => {
    const response = await app.request(`/api/files/skills/estrategia-parrilla?profile=${profile}`, { headers });
    assert.equal(response.status, 200);
    return (await response.json() as { content: string }).content;
  };
  assert.match(await weekly('squai'), /- Grow y Learn: una pieza cada 2 a 3 semanas/);
  assert.doesNotMatch(await weekly(brand(ctx)), /Grow y Learn|Diagnóstico/);
  const copied = profiles.create(ctx, { name: 'Lago', type: 'empresa', copyFrom: 'squai' });
  assert.doesNotMatch(await weekly(copied.id), /Grow y Learn|Diagnóstico/);
  const second = profiles.create(ctx, { name: 'Segunda', type: 'empresa', copyFrom: heir });
  assert.match(await weekly(second.id), /Lo que cambió la persona/);
});
