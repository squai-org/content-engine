// Memoria en el hilo (#226): una corrección puede dejar un aprendizaje, que se decide en el mismo hilo. Nada de lo que se
// propone, se descarta o se retira llega a otro encargo; lo guardado llega solo a los trabajos que cubre su alcance.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { ConversationView, Item, Learning, LibraryEntry } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { memoriaEnElHilo } from '../src/server/workspace-updates/226-memoria-en-el-hilo.ts';
import { scene as chatScene } from './chat-support.ts';

const RULE = 'Cerrar cada pieza con una pregunta cercana.';

/** El hilo de prueba con un revisor que propone `lesson` cada vez que corrige. */
async function scene() {
  const world = await chatScene();
  const { ctx, call, piece, say, cards, agree } = world;
  const lesson = { learning: RULE, learning_scope: 'formato' };
  const base = ctx.executor;
  // Una charla sin herramienta también es un turno.
  const rest: typeof base = (input) => (input.prompt.includes('¿Seguimos?') ? (world.inputs.push(input), Promise.resolve({ respuesta: 'Sigamos.', piezas: [] })) : base(input));
  ctx.executor = async (input: ExecutorInput) => {
    const asked = (input.schema as { properties: object }).properties;
    // Con sesión propia, un hilo se retoma mientras nada de lo que leyó se retire.
    if (input.agent === 'coordinador') input.onUsage?.({ cost_usd: 0, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id: 'sesion' });
    if (input.agent === 'coordinador' || !('learning' in asked)) return rest(input);
    if ('copy' in asked) return { copy: 'Texto más cercano', first_comment: '', motivo: 'Más cercano.', aclaracion: '', fuentes: [], ...lesson };
    return { ...((await rest(input)) as object), ...lesson };
  };
  /** Una pieza lista para corregirse. */
  const ready = async (title: string, profile = 'squai'): Promise<Item> => {
    const { id } = await piece(title, profile);
    lifecycle.approve(ctx, id);
    await ctx.queue.work();
    return ctx.store.getItem(id) as Item;
  };
  /** Corrige la pieza desde un hilo nuevo y devuelve el hilo. */
  const correct = async (id: string, asked = 'Un cierre más cercano') => {
    const path = await say(asked, ['proponer_ajuste', { pieza: id, indicacion: asked, laminas: [] }]);
    await world.decide((await cards(path))[0].id, 'confirm');
    await ctx.queue.work();
    assert.equal(ctx.store.getItem(id)?.status, 'revision', ctx.store.getItem(id)?.error ?? '');
    return path;
  };
  const lessons = async (path: string) => (await cards(path)).filter(({ kind }) => kind === 'aprendizaje');
  const learnings = async (profile = 'squai') => ((await call('GET', `/aprendizajes?profile=${profile}`)).body as { learnings: Learning[] }).learnings;
  const memory = async (profile = 'squai') => ((await call('GET', `/library?scope=${profile}`)).body as LibraryEntry[]).filter(({ section }) => section === 'memoria');
  /** Si el trabajo siguiente de ese perfil y formato recibe la regla. */
  const receives = async (rule = RULE, profile = 'squai', format: Item['format'] = 'carrusel') => {
    const from = world.inputs.length;
    lifecycle.create(ctx, { title: 'Siguiente', format, profile_id: profile });
    await ctx.queue.work();
    const next = world.inputs.slice(from);
    assert.ok(next.length, 'el trabajo siguiente corrió');
    return next.some(({ prompt }) => prompt.includes(rule));
  };
  return { ...world, lesson, ready, correct, lessons, learnings, memory, receives, agree };
}

test('la corrección deja en su hilo una propuesta con origen, alcance y motivo, y por sí sola no es una preferencia', async () => {
  const { ready, correct, lessons, memory, receives } = await scene();
  const { id } = await ready('Delegar');
  const path = await correct(id);
  const [card, ...others] = await lessons(path);
  assert.deepEqual(others, []);
  assert.equal(card.status, 'propuesta');
  assert.match(card.summary.detail, /Cerrar cada pieza con una pregunta cercana/);
  assert.match(card.summary.detail, /Origen: .*«Delegar»/);
  assert.match(card.summary.detail, /Alcance: .*carrusel/i);
  assert.match(card.summary.detail, /Motivo: .*Un cierre más cercano/);
  assert.equal(await receives(), false);
  assert.deepEqual((await memory()).map(({ title, open }) => [title, open?.type]), [[RULE, 'pendiente']], 'Memoria lo enseña como pendiente');
});

test('guardar lo lleva a Memoria con su procedencia y solo a los trabajos de su alcance y su perfil, aunque se confirme dos veces', async () => {
  const { ready, correct, lessons, learnings, memory, receives, decide } = await scene();
  const { id } = await ready('Delegar');
  const path = await correct(id);
  const [card] = await lessons(path);
  const [first, second] = await Promise.all([decide(card.id, 'confirm'), decide(card.id, 'confirm')]);
  assert.deepEqual([first.status, second.status], [200, 200]);
  assert.equal((await decide(card.id, 'confirm')).body.status, 'confirmada');

  const [entry, ...others] = await memory();
  assert.deepEqual(others, []);
  assert.equal(entry.title, RULE);
  assert.ok(entry.open?.type === 'text');
  assert.match(entry.open.text, /Origen: .*«Delegar»[\s\S]*Alcance: .*carrusel[\s\S]*Motivo: .*Un cierre más cercano/);
  assert.deepEqual((await learnings()).map(({ status, item_id }) => [status, item_id]), [['aprobado', id]]);

  assert.equal(await receives(), true, 'otro carrusel del perfil');
  assert.equal(await receives(RULE, 'squai', 'post'), false, 'otro formato');
  assert.equal(await receives(RULE, 'ana'), false, 'otro perfil');
  assert.deepEqual([await memory('ana'), await learnings('ana')], [[], []]);
  assert.equal((await decide(card.id, 'confirm', 'ana')).status, 404);
});

test('lo descartado no llega a nadie ni se vuelve a proponer, y ya no se puede guardar', async () => {
  const { ready, correct, lessons, learnings, memory, receives, decide } = await scene();
  const { id } = await ready('Delegar');
  const path = await correct(id);
  const [card] = await lessons(path);
  assert.equal((await decide(card.id, 'discard')).body.status, 'descartada');
  assert.equal((await decide(card.id, 'discard')).body.status, 'descartada');
  assert.equal((await decide(card.id, 'confirm')).status, 409);
  assert.deepEqual(await memory(), []);
  assert.equal(await receives(), false);
  assert.deepEqual(await lessons(await correct(id, 'Otra vez más cercano')), []);
  assert.deepEqual((await learnings()).map(({ status }) => status), ['descartado']);
  assert.equal((await lessons(path))[0].status, 'descartada');
});

test('volver a corregir no repite lo que ya espera decisión: la tarjeta del otro hilo queda decidida con la primera', async () => {
  const { ready, correct, lessons, learnings, decide } = await scene();
  const { id } = await ready('Delegar');
  const [one, two] = [await correct(id), await correct(id, 'Un cierre todavía más cercano')];
  assert.equal((await learnings()).length, 1);
  await decide((await lessons(two))[0].id, 'confirm');
  const [earlier] = await lessons(one);
  assert.equal(earlier.status, 'confirmada');
  assert.equal((await decide(earlier.id, 'confirm')).status, 200);
  assert.equal((await learnings()).length, 1);
  // Con la regla ya guardada, corregir otra vez no la ofrece de nuevo.
  assert.deepEqual(await lessons(await correct(id, 'Y otra más')), []);
});

test('promover lo escribe una sola vez en el documento del perfil que se elige, con su alcance, y la pieza en curso conserva el suyo', async () => {
  const { ctx, call, ready, piece, correct, lessons, memory, receives, read, inputs } = await scene();
  const { id } = await ready('Delegar');
  const underway = await piece('En curso');
  const [card] = await lessons(await correct(id));
  const options = card.summary.choices?.options ?? [];
  assert.equal(card.summary.choices?.value, 'memoria');
  assert.ok(options.some(({ value }) => value === 'bases/voz-y-tono.md'));
  assert.ok(!options.some(({ value }) => value === 'skills/copy-instagram' || value === 'bases/aprendizajes.md'), 'ni una skill de todos los perfiles ni la base de antes');
  const confirm = (choice: string) => call('POST', `/profiles/squai/proposals/${card.id}/confirm`, { choice });
  assert.equal((await confirm('skills/copy-instagram')).status, 400);
  const ana = await read('ana');
  for (let time = 0; time < 2; time += 1) assert.equal((await confirm('bases/voz-y-tono.md')).body.status, 'confirmada');
  assert.equal((await read()).split(RULE).length, 2);
  assert.match(await read(), new RegExp(`Solo en piezas de formato carrusel: ${RULE}`));
  assert.equal(await read('ana'), ana);
  const from = inputs.length;
  lifecycle.approve(ctx, underway.id);
  await ctx.queue.work();
  assert.deepEqual(await lessons(await correct(underway.id, 'Portada más corta')), [], 'no vuelve a ofrecer una regla vigente en el documento');
  const work = inputs.slice(from).filter(({ agent }) => agent !== 'coordinador');
  assert.ok(work.length && work.every(({ prompt }) => !prompt.includes(RULE)));
  assert.match((await memory()).find(({ title }) => title === RULE)?.detail ?? '', /voz y tono/);
  assert.equal(await receives(), true);
});

test('promover una corrección reemplaza el aprendizaje parecido del mismo alcance', async () => {
  const { ready, correct, lessons, decide, lesson, call, read, learnings } = await scene();
  const [first] = await lessons(await correct((await ready('Primera')).id));
  await decide(first.id, 'confirm');
  lesson.learning = 'Cerrar cada pieza con una pregunta cercana y breve.';
  const [second] = await lessons(await correct((await ready('Segunda')).id));
  assert.ok(second.summary.detail.includes(RULE));
  const result = await call('POST', `/profiles/squai/proposals/${second.id}/confirm`, { choice: 'bases/voz-y-tono.md' });
  assert.equal(result.body.status, 'confirmada');
  assert.ok((await read()).includes(lesson.learning));
  assert.ok(!(await learnings()).some(({ status }) => status === 'aprobado'));
});

test('una regla dictada en el chat queda propuesta, se cambia sin duplicarse y rige solo al guardarla', async () => {
  const { say, lessons, learnings, receives, decide, results } = await scene();
  const dictated = { propuesta: '', texto: 'Hablar siempre de equipos.', alcance: 'global', valor: '', pieza: '', motivo: 'Lo pidió la persona.', destino: '' };
  const path = await say('Recuérdalo', ['proponer_aprendizaje', dictated]);
  const [card] = await lessons(path);
  assert.match(card.summary.detail, /Hablar siempre de equipos[\s\S]*Origen: lo que pediste en el chat[\s\S]*todas las piezas/);
  assert.equal(await receives('Hablar siempre de equipos.'), false);

  const again = await say('Solo en carruseles', ['proponer_aprendizaje', { ...dictated, propuesta: card.id, texto: '', alcance: 'formato', valor: 'carrusel', motivo: '' }]);
  assert.equal((await learnings()).length, 1);
  assert.equal((await decide(card.id, 'confirm')).status, 409, 'la tarjeta de antes dice otro alcance');
  const [fresh] = await lessons(again);
  assert.match(fresh.summary.detail, /de formato carrusel/);
  assert.equal((await decide(fresh.id, 'confirm')).body.status, 'confirmada');
  assert.equal(await receives('Hablar siempre de equipos.', 'squai', 'post'), false);
  assert.equal(await receives('Hablar siempre de equipos.'), true);

  await say('Con cifras', ['proponer_aprendizaje', { ...dictated, texto: 'Decir que ahorramos 40 % del tiempo.' }]);
  assert.match(results.at(-1) ?? '', /error|cifra/i);
  assert.equal((await learnings()).length, 1);
});

test('un aprendizaje se corrige y se retira desde el chat: el hilo que lo leyó no retoma su sesión y ningún encargo lo recibe', async () => {
  const { ctx, say, correct, ready, lessons, learnings, memory, receives, decide, inputs, call } = await scene();
  const { id } = await ready('Delegar');
  const path = await correct(id);
  await decide((await lessons(path))[0].id, 'confirm');
  const [{ id: number }] = await learnings();
  const change = async (accion: string, texto = '') => {
    const thread = await say(accion, ['proponer_cambio_aprendizaje', { aprendizaje: `memoria:learning/${number}`, accion, texto, destino: '' }]);
    const card = (await cardsOf(thread)).find(({ kind }) => kind === 'cambio-aprendizaje');
    assert.ok(card, 'hay tarjeta');
    assert.equal((await decide(card.id, 'confirm')).body.status, 'confirmada');
  };
  const cardsOf = async (thread: string) => ((await call('GET', thread)).body as ConversationView).messages.flatMap(({ cards }) => cards).filter((card) => card.type === 'propuesta');

  const follow = async () => {
    const from = inputs.length;
    await call('POST', `${path}/messages`, { key: crypto.randomUUID(), text: '¿Seguimos?', refs: [], attachments: [] });
    await ctx.queue.work('chat');
    const turn = inputs.slice(from).find(({ agent }) => agent === 'coordinador');
    assert.ok(turn, 'el coordinador respondió');
    return turn;
  };
  await follow();
  assert.equal((await follow()).session?.resume, 'sesion', 'mientras nada se retira, el hilo sigue su sesión');

  await change('corregir', 'Cerrar con una pregunta que se responda en una línea.');
  assert.deepEqual((await memory()).map(({ title }) => title), ['Cerrar con una pregunta que se responda en una línea.']);
  assert.equal(await receives(), false);
  assert.equal(await receives('Cerrar con una pregunta que se responda en una línea.'), true);

  await change('retirar');
  assert.deepEqual(await memory(), []);
  assert.equal(await receives('Cerrar con una pregunta que se responda en una línea.'), false);

  // Seguir el hilo de la corrección parte de cero: ni la sesión de antes ni el resumen traen la regla.
  const turn = await follow();
  assert.equal(turn.session?.resume ?? null, null);
  assert.ok(!turn.prompt.includes(RULE) && !turn.prompt.includes('se responda en una línea'));
  assert.deepEqual(await lessons(await correct(id, 'Otra más cercana')), [], 'lo retirado no se vuelve a proponer');
});

test('el texto corregido por encargo ofrece su aprendizaje en ese hilo; el de la cuenta de otro perfil no se cuenta en este', async () => {
  const { ctx, say, lessons, learnings } = await scene();
  const both = [{ profile_id: 'squai', network: 'linkedin' as const }, { profile_id: 'ana', network: 'linkedin' as const }];
  const { id } = lifecycle.createText(ctx, { title: 'Un texto' }, both, { copy: 'Texto largo', first_comment: '' }, 'encargo');
  const fix = async (canal: string, pedido: string) => {
    const path = await say(pedido, ['corregir_texto', { pieza: id, canal, version: 0, pedido }]);
    await ctx.queue.work('encargo');
    return path;
  };
  const [card] = await lessons(await fix('squai/linkedin', 'Más cercano'));
  assert.match(card.summary.detail, /Origen: .*«Un texto»[\s\S]*Motivo: .*Más cercano/);
  assert.deepEqual(await lessons(await fix('ana/linkedin', 'Más cercano para Ana')), []);
  assert.deepEqual((await learnings('ana')).map(({ status }) => status), ['pendiente']);
  assert.equal((await learnings()).length, 1);
});

test('un espacio de trabajo que ya existe recibe la guía del coordinador una vez y conserva lo suyo', () => {
  const path = '.claude/agents/coordinador.md';
  const files: Record<string, string> = { [path]: 'Regla propia.\n' };
  const update = () => memoriaEnElHilo.apply({ read: (name: string) => files[name] ?? null, write: (name: string, text: string) => { files[name] = text; } } as never);
  update();
  const once = files[path];
  update();
  assert.equal(files[path], once);
  assert.match(once, /^Regla propia\.[\s\S]*proponer_aprendizaje[\s\S]*proponer_cambio_aprendizaje/);
});
