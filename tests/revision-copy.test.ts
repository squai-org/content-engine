/**
 * Texto y revisión por canal (#218), por la API que usan la web y el agente: pedir un texto, corregirlo en un canal,
 * comparar versiones, volver a una y qué pasa con lo aprobado. El proveedor y las redes son simulados.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { ConversationView, CopyRef, ItemView, Publication } from '../src/server/domain.ts';
import { publishDue } from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { linkedinAccount, login, setup, useTool, seeing } from './support.ts';

type Turn = { name: string; args: Record<string, unknown> };
type Written = { title?: string; copy: string; first_comment: string; motivo: string; figures?: { text: string; source: string }[] };
type Assigned = Extract<ConversationView['messages'][number]['cards'][number], { type: 'encargo' }>;

const BASE = 'Esperar cuesta tiempo.\n\nUn tablero lo mostró.';

async function scene() {
  let turn: Turn;
  let write = (_input: ExecutorInput): Written | Promise<Written> => ({ title: 'Menos esperas', copy: BASE, first_comment: 'Caso de uso', motivo: 'Una experiencia del equipo' });
  const env = setup(async (input) => {
    if (input.agent !== 'coordinador') return write(input);
    const result = await useTool(input, turn.name, turn.args);
    return { respuesta: result.error ?? 'En marcha', piezas: [] };
  });
  const { ctx } = env;
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === 218));
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
  ctx.store.saveChannel('ana', 'linkedin', { ...linkedinAccount(ctx.now()), accountId: 'ana' });
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(`/api/${path}`, {
      method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, `${method} ${path} → ${JSON.stringify(data)}`);
    return data;
  };
  let thread = '';
  /** La persona escribe, el coordinador usa una herramienta y el especialista termina. Devuelve la última respuesta. */
  const send = async (text: string, next: Turn, refs: { id: string; copy?: CopyRef }[] = []) => {
    turn = next;
    const path = 'profiles/squai/conversations';
    const body = { text, key: crypto.randomUUID(), refs: refs.map((ref) => ({ kind: 'pieza', ...ref })) };
    thread = (await api('POST', thread ? `${path}/${thread}/messages` : path, body, thread ? 200 : 201)).id;
    await ctx.queue.work('chat');
    await ctx.queue.work('encargo');
    return ((await api('GET', `${path}/${thread}`)) as ConversationView).messages.at(-1)!;
  };
  const piece = (id: string): Promise<ItemView> => api('GET', `items/${id}`);
  const ask = (args: Record<string, unknown> = {}) => send('Un texto', { name: 'encargar_texto', args: { encargo: 'Cómo ahorrar tiempo', referencias: [], ...args } });
  /** Una pieza de texto que sale en el LinkedIn de Squai y en el de Ana. */
  const twoChannels = async () => {
    const { id } = ((await ask()).cards[0] as Assigned).piece!;
    await api('PUT', `items/${id}/publications/ana/linkedin`);
    await api('PATCH', `items/${id}/publications/ana/linkedin`, seeing(ctx, id, 'ana/linkedin', { copy: 'Texto de Ana' }));
    return id;
  };
  const correct = (id: string, pedido: string, version = 0, canal = 'squai/linkedin', refs: { id: string; copy?: CopyRef }[] = []) =>
    send(pedido, { name: 'corregir_texto', args: { pieza: id, canal, version, pedido } }, refs);
  return { ...env, api, send, ask, piece, twoChannels, correct, provide: (next: typeof write) => { write = next; } };
}

const of = (item: ItemView, profile: string) => item.publications!.find((entry) => entry.profile_id === profile) as Publication;
const texts = (item: ItemView, profile = 'squai') => item.copy_versions!.filter((entry) => entry.profile_id === profile).map(({ number, copy, base }) => [number, copy, base]);
const answer = (copy: string): Written => ({ copy, first_comment: 'Caso de uso', motivo: 'Lo que pediste' });

test('un texto de LinkedIn pedido en el chat queda por revisar, con su versión en la tarjeta', async () => {
  const { ask, piece } = await scene();
  const card = (await ask()).cards[0] as Assigned;
  assert.deepEqual([card.status, card.copy], ['hecho', { profile_id: 'squai', network: 'linkedin', number: 1 }]);
  const item = await piece(card.piece!.id);
  assert.deepEqual([item.format, item.status, item.scheduled_at, item.title], ['texto', 'revision', null, 'Menos esperas']);
  assert.deepEqual([of(item, 'squai').copy, of(item, 'squai').first_comment], [BASE, 'Caso de uso']);
});

test('cambiar la skill de copy del perfil cambia el siguiente texto sin reiniciar, y solo el de ese perfil', async () => {
  const { ask, piece, provide, ctx, correct } = await scene();
  provide(async (input) => {
    const { contenido } = await useTool(input, 'abrir', { id: 'skills:skills/copy-linkedin' });
    return { title: 'T', ...answer(contenido.includes('ABRE-CON-UN-DATO') ? 'Un dato' : 'Una tesis') };
  });
  const copyOf = async () => of(await piece(((await ask()).cards[0] as Assigned).piece!.id), 'squai').copy;
  assert.equal(await copyOf(), 'Una tesis');
  ctx.workspace.profile('squai').write('skills', 'copy-linkedin', '# Copy\n\nABRE-CON-UN-DATO', 'archivos');
  assert.equal(await copyOf(), 'Un dato');
  assert.doesNotMatch(ctx.workspace.profile('ana').read('skills', 'copy-linkedin') ?? '', /ABRE-CON-UN-DATO/);
  // Corregir lee la misma skill.
  const { id } = ((await ask()).cards[0] as Assigned).piece!;
  await correct(id, 'Más corto');
  assert.equal(of(await piece(id), 'squai').copy, 'Un dato');
});

test('LinkedIn recibe 3000 caracteres y quien escribe y corrige recibe ficha y red sin buscarlas', async () => {
  const { ask, correct, piece, provide, ctx } = await scene();
  const files = ctx.workspace.profile('squai');
  files.write('bases', 'ficha.md', '# Voz propia de Squai', 'archivos');
  ctx.workspace.files(null).write('redes', 'linkedin.md', '# Regla propia de LinkedIn', 'archivos');
  const seen: string[] = [];
  provide(({ prompt }) => {
    seen.push(prompt);
    return { title: 'T', ...answer('a'.repeat(3000)) };
  });
  const card = (await ask()).cards[0] as Assigned;
  assert.equal(card.status, 'hecho');
  const id = card.piece!.id;
  assert.equal(of(await piece(id), 'squai').copy.length, 3000);
  files.write('bases', 'ficha.md', '# Voz actualizada de Squai', 'archivos');
  await correct(id, 'Revisar');
  assert.match(seen[0], /Voz propia de Squai/);
  assert.match(seen[1], /Voz actualizada de Squai/);
  for (const prompt of seen) assert.match(prompt, /Regla propia de LinkedIn/);
});

test('el estilo no bloquea un texto; uno vacío o que no cabe en la red, sí', async () => {
  const { ask, piece, provide } = await scene();
  provide(() => ({ title: 'T', ...answer('🚀🚀🚀🚀 #a #b #c #d #e #f #g') }));
  assert.equal(of(await piece(((await ask()).cards[0] as Assigned).piece!.id), 'squai').copy, '🚀🚀🚀🚀 #a #b #c #d #e #f #g');
  for (const [copy, problem] of [['  ', /vacío/], ['a'.repeat(4000), /supera/]] as const) {
    provide(() => ({ title: 'T', ...answer(copy) }));
    const card = (await ask()).cards[0] as Assigned;
    assert.deepEqual([card.status, card.piece], ['fallido', null]);
    assert.match(card.error!, problem);
  }
});

test('una corrección cambia un solo canal, conserva la base y se puede volver a ella', async () => {
  const { twoChannels, correct, piece, provide, api } = await scene();
  const id = await twoChannels();
  const ana = of(await piece(id), 'ana');
  let prompt = '';
  provide((input) => { prompt = input.prompt; return answer('Otra apertura.\n\nUn tablero lo mostró.'); });
  const card = (await correct(id, 'Mantén el argumento, cambia por completo la apertura')).cards[0] as Assigned;
  assert.deepEqual([card.status, card.copy?.number, card.piece?.id], ['hecho', 2, id]);
  assert.match(prompt, /Mantén el argumento, cambia por completo la apertura/);
  assert.match(prompt, /Un tablero lo mostró/);
  assert.doesNotMatch(prompt, /Texto de Ana/);
  const corrected = await piece(id);
  assert.deepEqual(texts(corrected), [[1, BASE, null], [2, 'Otra apertura.\n\nUn tablero lo mostró.', 1]]);
  assert.deepEqual([of(corrected, 'squai').copy_version, of(corrected, 'ana')], [2, ana]);

  await api('POST', `items/${id}/publications/squai/linkedin/versions/1/restore`, { revision: of(corrected, 'squai').revision - 1 }, 409);
  await api('POST', `items/${id}/publications/squai/linkedin/versions/1/restore`, { revision: of(corrected, 'squai').revision });
  const back = await piece(id);
  assert.deepEqual([of(back, 'squai').copy, of(back, 'squai').copy_version, texts(back).length], [BASE, 1, 2]);
  assert.deepEqual(of(back, 'ana'), ana);
});

test('«vuelve a la anterior» se confirma en el hilo y no cambia la marca', async () => {
  const { ask, correct, send, piece, provide, api, ctx } = await scene();
  const { id } = ((await ask()).cards[0] as Assigned).piece!;
  const files = () => ['copy-linkedin'].map((name) => ctx.workspace.profile('squai').read('skills', name)).concat(ctx.workspace.profile('squai').read('bases', 'voz-y-tono.md'));
  const brand = files();
  provide(() => answer('Otra apertura'));
  await correct(id, 'Mantén el argumento, cambia por completo la apertura');
  const [card] = (await send('Vuelve a la anterior', { name: 'proponer_version', args: { pieza: id, canal: '', version: 0 } })).cards;
  assert.ok(card.type === 'propuesta');
  assert.match(card.summary.title, /versión 1/);
  assert.equal(of(await piece(id), 'squai').copy, 'Otra apertura');
  await api('POST', `profiles/squai/proposals/${card.id}/confirm`, {});
  assert.equal(of(await piece(id), 'squai').copy, BASE);
  assert.deepEqual(files(), brand);
});

test('desde una versión citada se prueba otra dirección, aunque el agente nombre otra', async () => {
  const { ask, correct, piece, provide } = await scene();
  const { id } = ((await ask()).cards[0] as Assigned).piece!;
  provide(() => answer('Segunda'));
  await correct(id, 'Otra');
  let prompt = '';
  provide((input) => { prompt = input.prompt; return answer('Tercera'); });
  await correct(id, 'Otra dirección con el mismo argumento', 2, '', [{ id, copy: { profile_id: 'squai', network: 'linkedin', number: 1 } }]);
  assert.match(prompt, /Esperar cuesta tiempo/);
  assert.deepEqual(texts(await piece(id)).at(-1), [3, 'Tercera', 1]);
});

test('lo que la persona escribe mientras llega la corrección no se pisa', async () => {
  const { ask, correct, piece, provide, ctx } = await scene();
  const { id } = ((await ask()).cards[0] as Assigned).piece!;
  provide(() => {
    const { publications } = { publications: ctx.store.listPublications(id) };
    ctx.store.copies.use(publications[0], ctx.store.copies.add(publications[0], { copy: 'Lo mío', first_comment: '', base: 1, author: 'persona', request: '', assignment_id: null }), false);
    return answer('Lo del agente');
  });
  const card = (await correct(id, 'Más corto')).cards[0] as Assigned;
  const item = await piece(id);
  assert.deepEqual([of(item, 'squai').copy, card.copy?.number, texts(item).at(-1)], ['Lo mío', 3, [3, 'Lo del agente', 1]]);
});

test('cambiar un texto aprobado retira solo la aprobación de su canal, y no sale hasta aprobarlo otra vez', async () => {
  const { twoChannels, correct, piece, provide, api, ctx, clock, linkedin } = await scene();
  const id = await twoChannels();
  const at = new Date(ctx.now().getTime() + 3_600_000);
  await api('PATCH', `items/${id}`, { scheduled_at: at.toISOString() });
  await api('PATCH', `items/${id}`, { status: 'aprobada' });
  provide(() => answer('Corregido'));
  await correct(id, 'Más corto');
  const changed = await piece(id);
  assert.deepEqual([changed.status, of(changed, 'squai').withdrawn, of(changed, 'ana').withdrawn], ['aprobada', true, false]);
  assert.equal(texts(changed)[0][1], BASE);

  clock.set(new Date(at.getTime() + 60_000));
  await publishDue(ctx);
  const partial = await piece(id);
  assert.deepEqual([of(partial, 'ana').status, of(partial, 'squai').status], ['publicada', 'programada']);
  assert.deepEqual(linkedin.published.map(({ caption }) => caption), ['Texto de Ana']);
  // Lo publicado conserva el texto con que salió.
  await api('PATCH', `items/${id}/publications/ana/linkedin`, seeing(ctx, id, 'ana/linkedin', { copy: 'Otro' }), 409);

  await api('POST', `items/${id}/schedule`, { at: 'ahora', seen: (await api('GET', `items/${id}/output`)).seen });
  await publishDue(ctx);
  assert.deepEqual(linkedin.published.map(({ caption }) => caption), ['Texto de Ana', 'Corregido']);
  assert.equal((await piece(id)).status, 'publicada');
});

test('corregir el texto de la cuenta de otro perfil usa solo los documentos de ese perfil y la pieza terminada', async () => {
  const { ctx, twoChannels, send, piece, provide, api } = await scene();
  ctx.workspace.profile('squai').write('bases', 'voz-y-tono.md', '# Voz\n\nSEÑUELO DE SQUAI', 'archivos');
  ctx.workspace.profile('ana').write('bases', 'voz-y-tono.md', '# Voz\n\nSEÑUELO DE ANA', 'archivos');
  const id = await twoChannels();
  await api('PATCH', `items/${id}/publications/squai/linkedin`, seeing(ctx, id, 'squai/linkedin', { copy: BASE + ' Fueron 17 días.' }));
  await api('PATCH', `items/${id}`, { hook: 'APERTURA PRIVADA DEL DUEÑO' });
  let input: ExecutorInput | undefined;
  const opened: unknown[] = [];
  provide(async (received) => {
    input = received;
    for (const { id } of (await useTool(received, 'buscar', { texto: 'SEÑUELO' })).resultados) opened.push(await useTool(received, 'abrir', { id }));
    return { ...answer('Otro texto de Ana. Fueron 17 días.'), figures: [{ text: '17 días', source: 'pieza' }] };
  });
  const { cards: [card] } = await send('Más corto', { name: 'corregir_texto', args: { pieza: id, canal: 'ana/linkedin', version: 0, pedido: 'Más corto' } });
  assert.equal((card as Assigned).status, 'hecho', JSON.stringify(card));
  assert.equal(input?.profile, 'ana');
  assert.match(input!.prompt, /SEÑUELO DE ANA/);
  assert.match(input!.prompt, /Texto de Ana/);
  assert.ok(input!.prompt.includes(`Texto con que sale en squai/linkedin:\n${BASE}`), 'recibe la pieza terminada');
  assert.doesNotMatch(input!.prompt, /SEÑUELO DE SQUAI/);
  assert.doesNotMatch(input!.prompt, /APERTURA PRIVADA DEL DUEÑO/);
  assert.match(JSON.stringify(opened), /SEÑUELO DE ANA/);
  assert.doesNotMatch(JSON.stringify(opened), /SEÑUELO DE SQUAI/);
  assert.equal(of(await piece(id), 'ana').copy, 'Otro texto de Ana. Fueron 17 días.');
});

test('sin otro canal aprobado, cambiar el texto devuelve la pieza a revisión y aprobarla la deja lista', async () => {
  const { ask, piece, api, ctx } = await scene();
  const { id } = ((await ask()).cards[0] as Assigned).piece!;
  await api('PATCH', `items/${id}`, { scheduled_at: new Date(ctx.now().getTime() + 3_600_000).toISOString() });
  await api('PATCH', `items/${id}`, { status: 'aprobada' });
  for (const copy of ['Escribo', 'Escribo yo']) await api('PATCH', `items/${id}/publications/squai/linkedin`, seeing(ctx, id, 'squai/linkedin', { copy }));
  const edited = await piece(id);
  assert.equal(edited.status, 'revision');
  // Lo que sigue escribiendo la persona es la misma versión; la aprobada queda como estaba.
  assert.deepEqual(texts(edited), [[1, BASE, null], [2, 'Escribo yo', 1]]);
  await api('PATCH', `items/${id}`, { status: 'aprobada' });
  assert.deepEqual([(await piece(id)).status, of(await piece(id), 'squai').withdrawn], ['aprobada', false]);
});

test('si LinkedIn rechaza la longitud se conserva la versión y se ve el motivo', async () => {
  const { ask, api, piece, ctx, linkedin } = await scene();
  const { id } = ((await ask()).cards[0] as Assigned).piece!;
  linkedin.failure = 'LinkedIn: el texto supera el límite de caracteres';
  await api('POST', `items/${id}/schedule`, { at: 'ahora', seen: (await api('GET', `items/${id}/output`)).seen });
  await publishDue(ctx);
  const rejected = await piece(id);
  assert.match(of(rejected, 'squai').error ?? '', /supera el límite/);
  assert.deepEqual(texts(rejected), [[1, BASE, null]]);
});

test('un texto pedido y su corrección llegan con el informe hecho: cifras declaradas y tono, una lectura por texto', async () => {
  const { ask, piece, provide, correct, ctx } = await scene();
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === 294));
  const critic = '.claude/agents/critico.md';
  writeFileSync(join(ctx.workspace.root, critic), INITIAL_FILES[critic].replace('enabled: false', 'enabled: true'));
  ctx.workspace.profile('squai').write('bases', 'ficha.md', '# Ficha\n\nEl 40 % espera.', 'archivos');
  const read: string[] = [];
  const writing = (copy: string) => provide((input) => {
    if (input.agent !== 'critico') return { title: 'T', ...answer(copy), figures: [{ text: '40 %', source: 'ficha.md' }] };
    read.push(input.prompt);
    return { hallazgos: [] } as unknown as Written;
  });
  const statuses = (item: ItemView) => item.copy_reports!['squai/linkedin'].checks.map(({ aspect, status }) => [aspect, status]);
  writing('El 40 % espera.');
  const { id } = ((await ask()).cards[0] as Assigned).piece!;
  const done = [['limite', 'superada'], ['limite', 'sin-comprobar'], ['cifras', 'superada'], ['tono', 'superada']];
  assert.deepEqual(statuses(await piece(id)), done);
  writing('Espera el 40 %.');
  await correct(id, 'Al revés');
  assert.deepEqual(statuses(await piece(id)), done);
  assert.equal(read.length, 2);
});
