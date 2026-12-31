/** Un hilo que ya no cabe entero: qué recupera el coordinador al perder la sesión, y qué ya no vuelve. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import { createStore } from '../src/server/db.ts';
import { type ConversationView, SessionLostError } from '../src/server/domain.ts';
import * as learnings from '../src/server/learnings.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { guiasDeMarca } from '../src/server/workspace-updates/210-guias-de-marca.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { createContext } from '../src/server/wiring.ts';
import { login, proposal, setup, useTool } from './support.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const LONG = 'r'.repeat(7000);
type Step = (input: ExecutorInput) => unknown;

/** La app sobre un archivo de datos que sobrevive a un reinicio, con un coordinador que sigue los pasos que se le den. */
async function scene() {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-registro-')), 'content.db');
  const { ctx: base, clock } = setup(async () => proposal);
  const asked: ExecutorInput[] = [];
  const state: { step: Step | null; lost: boolean; down: boolean; reply: string } = { step: null, lost: false, down: false, reply: LONG };
  let sessions = 0;
  const boot = async () => {
    const ctx: Context = createContext({
      ...base,
      store: createStore(path, base.now),
      executor: async (input) => {
        if (input.agent !== 'coordinador') return proposal;
        asked.push(input);
        if (state.lost && input.session?.resume) throw new SessionLostError('No conversation found');
        if (state.down) throw new Error('caído');
        input.onUsage?.({ cost_usd: 0.01, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id: input.session?.resume ?? `sesion-${++sessions}` });
        const { step } = state;
        state.step = null;
        await step?.(input);
        return { respuesta: state.reply, piezas: [] };
      },
    });
    const app = createApp(ctx);
    const cookie = await login(app);
    const call = async (method: string, route: string, data?: unknown, bytes?: Uint8Array) => {
      const response = await app.request(`/api/profiles/${route}`, {
        method, headers: { cookie, ...(bytes ? {} : { 'content-type': 'application/json' }) }, body: (bytes as BodyInit | undefined) ?? (data === undefined ? undefined : JSON.stringify(data)),
      });
      return { status: response.status, body: await response.json() };
    };
    /** Envía un mensaje a la conversación fija del perfil y deja que se responda. */
    const say = async (text: string, step: Step | null = null, { profile = 'squai', attachments = [] as { id: string; use: string }[], refs = [] as object[] } = {}) => {
      state.step = step;
      const sent = await call('POST', `${profile}/conversations/principal-${profile}/messages`, { key: crypto.randomUUID(), text, refs, attachments });
      assert.equal(sent.status, 200, JSON.stringify(sent.body));
      await ctx.queue.work('chat');
      clock.advance(1000);
      return asked.at(-1) as ExecutorInput;
    };
    const view = async (profile = 'squai') => (await call('GET', `${profile}/conversations/principal-${profile}`)).body as ConversationView;
    const fill = async (profile = 'squai', turns = 7) => {
      for (let turn = 0; turn < turns; turn += 1) await say(`Relleno ${turn}`, null, { profile });
    };
    const attach = async (name: string, bytes: Uint8Array | string) => {
      const id = crypto.randomUUID();
      const { status, body } = await call('PUT', `squai/attachments/${id}?name=${encodeURIComponent(name)}`, undefined, Buffer.from(bytes));
      assert.equal(status, 201, JSON.stringify(body));
      return { id, use: 'referencia' };
    };
    /** Propone producir una pieza y, si `confirm`, la persona lo confirma. */
    const decide = async (text: string, tool: string, args: Record<string, unknown>, { profile = 'squai', confirm = true, attachments = [] as { id: string; use: string }[] } = {}) => {
      let result: { propuesta?: string } = {};
      await say(text, async (input) => { result = await useTool(input, tool, args); }, { profile, attachments });
      assert.ok(result.propuesta, JSON.stringify(result));
      if (confirm) assert.equal((await call('POST', `${profile}/proposals/${result.propuesta}/confirm`)).body.status, 'confirmada');
      clock.advance(1000);
      return result.propuesta;
    };
    return { ctx, call, say, view, fill, attach, decide, restart: () => { ctx.store.close(); return boot(); } };
  };
  return { ...(await boot()), asked, state, clock, path };
}

const count = (text: string, part: string) => text.split(part).length - 1;

test('un hilo largo que pierde la sesión tras reiniciar recupera lo decidido, sin lo retirado ni lo de otro perfil', async () => {
  const first = await scene();
  first.ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  const piece = (title: string, profile_id = 'squai') => first.ctx.store.createItem({ title, format: 'post', profile_id });
  const [kept, gone, hers] = [piece('Faro azul'), piece('Muelle rojo'), piece('Diario íntimo', 'ana')];
  const chosen = await first.decide('Produce el faro', 'proponer_produccion', { pieza: kept.id });
  const dropped = await first.decide('Produce el muelle', 'proponer_produccion', { pieza: gone.id });
  const foreign = await first.decide('Produce el diario', 'proponer_produccion', { pieza: hers.id }, { profile: 'ana' });
  await first.fill();
  await lifecycle.remove(first.ctx, gone.id);

  first.state.lost = true;
  const next = await first.restart();
  const { prompt } = await next.say('¿Qué habíamos decidido?');
  assert.equal(count(prompt, chosen as string), 1, 'la decisión vigente está, una sola vez');
  assert.ok(prompt.includes(`"decision":"${chosen}"`), 'y se nombra como decisión, como la lee el documento del coordinador');
  assert.ok(!prompt.includes(dropped as string) && !prompt.includes('Muelle rojo'), 'lo retirado no vuelve');
  assert.ok(!prompt.includes(foreign as string) && !prompt.includes('Diario íntimo'), 'lo de otro perfil no cruza');
  assert.doesNotMatch(prompt, /Relleno 0/);
  assert.match(prompt, /Relleno 6/);

  const { record } = await next.view();
  assert.ok(record);
  assert.deepEqual(record.decisions.map(({ id, piece }) => [id, piece?.id]), [[chosen, kept.id]]);
  const { messages } = await next.view();
  assert.equal(messages.find(({ id }) => id === record.decisions[0].message)?.text, 'Produce el faro', 'dice en qué mensaje se decidió');
  next.ctx.store.close();
});

test('la guía que se corrige sustituye a la anterior, y al retirarla deja de estar decidida y la sesión no se retoma', async () => {
  const { ctx, attach, decide, fill, view, say, state } = await scene();
  applyWorkspaceUpdates(ctx, [guiasDeMarca]);
  const guide = async (name: string) => {
    const file = await attach(name, `# ${name}\n\nTono sereno.`);
    return decide(`Usa ${name}`, 'proponer_guia', { adjuntos: [file.id], contenido: `Lo que dice ${name}.` }, { attachments: [file] });
  };
  const [before, after] = [await guide('Primera.md'), await guide('Segunda.md')];
  await fill();
  assert.deepEqual((await view()).record?.decisions.map(({ id }) => id), [after]);
  state.lost = true;
  const rebuilt = await say('¿Cuál es mi guía?');
  assert.ok(!rebuilt.prompt.split('\n').some((line) => line.includes(before as string) && !line.includes('"vigente":false')), 'la anterior no se da por vigente');
  assert.ok(rebuilt.prompt.includes(`"decision":"${after}"`) && !rebuilt.prompt.includes(`"decision":"${before}"`), 'solo la que rige es una decisión');

  state.lost = false;
  ctx.workspace.profile('squai').write('bases', 'guia-de-marca.md', '# Guía\n\nSin original.\n', 'archivos');
  const next = await say('¿Y ahora?');
  assert.equal(next.session?.resume, null, 'la sesión que la leyó no se retoma');
  assert.ok(!next.prompt.includes('como guía de marca'));
  assert.deepEqual((await view()).record?.decisions, []);
  ctx.store.close();
});

test('un recurso retirado deja de estar citado y la sesión que pudo leerlo no se retoma', async () => {
  const { ctx, fill, view, say } = await scene();
  const [resource] = ctx.workspace.profile('squai').resources.save([{ kind: 'imagen', name: 'Terraza.png', mime: 'image/png', bytes: Buffer.from('png'), origin: { type: 'subida' } }]);
  await say('Usa esta', null, { refs: [{ kind: 'recurso', id: resource.id }] });
  await fill();
  assert.deepEqual((await view()).record?.cited.map(({ ref }) => ref.id), [resource.id]);
  assert.ok((await say('¿Sigues?')).session?.resume, 'mientras está, la sesión sigue');
  ctx.workspace.profile('squai').resources.retire(resource.id);
  assert.equal((await say('¿Y ahora?')).session?.resume, null);
  assert.deepEqual((await view()).record?.cited, []);
  ctx.store.close();
});

test('un adjunto antiguo grande no vuelve solo ni desplaza el pedido, y se lee por referencia igual que los mensajes omitidos', async () => {
  const { ctx, attach, fill, say, state } = await scene();
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  const big = await attach('Informe.txt', `Comienzo del informe. ${'dato '.repeat(30_000)}`);
  const pdf = await attach('Plano.pdf', `%PDF-1.4\n${'x'.repeat(60_000)}\nstartxref\n0\n%%EOF`);
  await say('Aquí va el informe', null, { attachments: [big, pdf] });
  state.reply = 'Hecho.';
  state.lost = true;
  const request = `Pedido actual ${'a'.repeat(6000)} fin`;
  const { prompt, media } = await say(request);
  assert.deepEqual(media ?? [], [], 'el PDF grande tampoco vuelve solo');
  assert.match(prompt, /Plano\.pdf[^\n]*un PDF solo llega con el mensaje que lo adjunta/);
  assert.ok(prompt.includes(request));
  assert.ok(!prompt.includes('Comienzo del informe'));
  assert.ok(prompt.includes(big.id), 'queda su nombre y su id');

  state.reply = LONG;
  await fill();
  let read: Record<string, any> = {};
  let page: Record<string, any> = {};
  let found: Record<string, any> = {};
  const later = await say('¿Qué decía el informe?', async (input) => {
    read = await useTool(input, 'leer_mensajes', {});
    found = await useTool(input, 'leer_mensajes', { texto: 'relleno 3' });
    page = await useTool(input, 'abrir_adjunto', { adjunto: big.id });
  });
  assert.doesNotMatch(later.prompt, /Aquí va el informe/);
  assert.equal(read.mensajes[0].texto, 'Aquí va el informe');
  assert.equal(read.mensajes[1].autor, 'coordinador', 'el intercambio va entero');
  assert.ok(read.siguiente > read.mensajes.at(-1).mensaje);
  assert.deepEqual(found.mensajes.map(({ texto }: { texto: string }) => texto.slice(0, 9)), ['Relleno 3', 'rrrrrrrrr']);
  assert.match(page.contenido, /^Comienzo del informe/);
  assert.ok(page.siguiente);
  let foreign: Record<string, unknown> = {};
  await say('Dame el de Squai', async (input) => { foreign = await useTool(input, 'abrir_adjunto', { adjunto: big.id }); }, { profile: 'ana' });
  assert.match(String(foreign.error), /No existe ese adjunto/);
  ctx.store.close();
});

test('un turno cortado se repite sin duplicar pendientes, sin consumir cambios y sin aplicar dos veces lo confirmado', async () => {
  const { ctx, call, decide, fill, view, say, state } = await scene();
  const [done, waiting] = ['Faro azul', 'Muelle rojo'].map((title) => ctx.store.createItem({ title, format: 'post', profile_id: 'squai' }));
  const confirmed = await decide('Produce el faro', 'proponer_produccion', { pieza: done.id });
  const pending = await decide('Prepara el muelle', 'proponer_produccion', { pieza: waiting.id }, { confirm: false });
  await fill();
  const before = (await view()).record;
  assert.deepEqual(before?.pending.map(({ id }) => id), [pending]);

  state.lost = true;
  state.down = true;
  const cut = await say('Sigue');
  state.down = false;
  const again = await say('Sigue otra vez');
  for (const { prompt } of [cut, again]) assert.deepEqual([confirmed, pending].map((id) => count(prompt, id as string)), [1, 1]);
  assert.deepEqual((await view()).record?.pending, before?.pending);

  const jobs = ctx.store.listQueue().length;
  assert.equal((await call('POST', `squai/proposals/${confirmed}/confirm`)).body.status, 'confirmada');
  assert.equal(ctx.store.listQueue().length, jobs, 'confirmar de nuevo no la vuelve a pedir');

  // Lo que cambió mientras un turno falla se avisa en el siguiente.
  state.lost = false;
  ctx.store.updateItem(waiting.id, { title: 'Muelle verde' });
  state.down = true;
  await say('Falla');
  state.down = false;
  assert.match((await say('¿Qué cambió?')).prompt, /Muelle verde/);
  ctx.store.close();
});

test('un aprendizaje que se retira de la memoria sale del registro antes del siguiente turno', async () => {
  const { ctx, decide, fill, view, say } = await scene();
  const text = 'Los cierres llevan siempre una pregunta abierta.';
  const saved = await decide('Guárdalo', 'proponer_aprendizaje', { propuesta: '', texto: text, alcance: 'global', valor: '', pieza: '', motivo: '', destino: '' });
  const [{ id }] = ctx.store.listLearnings();
  await fill();
  assert.deepEqual((await view()).record?.decisions.map((each) => each.id), [saved]);
  learnings.archive(ctx, id);
  const next = await say('¿Qué recuerdas?');
  assert.equal(next.session?.resume, null);
  assert.ok(!next.prompt.includes(text));
  assert.deepEqual((await view()).record?.decisions, []);
  ctx.store.close();
});

test('el seguimiento anota el motivo y el tamaño recuperado sin el contenido, y un hilo corto no tiene registro', async () => {
  const { ctx, fill, view, say, state } = await scene();
  await say('Contraseña del faro');
  assert.equal((await view()).record, null);
  await fill();
  state.lost = true;
  await say('¿Sigues?');
  const run = ctx.store.listJobs().flatMap(({ id }) => ctx.store.agentRuns.of(id)).find(({ session }) => session === 'rehecha');
  assert.ok(run);
  assert.match(run.reason, /ya no estaba disponible/);
  assert.ok(run.recovered > 20_000 && run.recovered <= 40_000, String(run.recovered));
  assert.doesNotMatch(JSON.stringify(run), /faro|Relleno|rrr/);
  ctx.store.close();
});

test('una rutina que se cambia después deja en el registro solo la decisión que rige', async () => {
  const { ctx, decide, fill, view } = await scene();
  const weekly = { rutina: '', nombre: 'Ideas', objetivo: 'Tráeme tres ideas.', dias: ['lunes'], hora: '08:00' };
  await decide('Cada lunes', 'proponer_rutina', weekly);
  const [{ id }] = ctx.store.routines.list('squai');
  const moved = await decide('Mejor los martes', 'proponer_rutina', { ...weekly, rutina: id, dias: ['martes'] });
  await fill();
  assert.deepEqual((await view()).record?.decisions.map((each) => each.id), [moved]);
  ctx.store.close();
});

test('lo que se deshizo desde su tarjeta deja de estar decidido y vuelve a regir lo anterior', async () => {
  const { ctx, call, decide, say, fill, view, state } = await scene();
  const change = (instruccion: string) => ({
    alcance: 'todo', conflicto: '', cambios: [{ archivo: 'bases/cierres.md', anterior: '', seccion: '', instruccion, restaurar: 0, borrar: false }],
  });
  const first = await decide('Cierra sin urgencia', 'proponer_cambio', change('# Cierres\n\nSin urgencia.'));
  const second = await decide('Mejor con prisa', 'proponer_cambio', change('Con prisa.'));
  assert.equal((await call('POST', `squai/proposals/${second}/undo`)).status, 200);
  await fill();
  assert.deepEqual((await view()).record?.decisions.map(({ id }) => id), [first]);
  state.lost = true;
  const { prompt } = await say('¿En qué quedamos?');
  assert.ok(prompt.includes(`"decision":"${first}"`));
  assert.match(prompt, new RegExp(`"propuesta":"${second}"[^\\n]*"estado":"deshecha"`));
  ctx.store.close();
});

test('un sonido guardado desde el chat y después borrado deja de estar decidido, y su adjunto no se vuelve a leer', async () => {
  const { ctx, attach, decide, fill, view, say } = await scene();
  const audio = await attach('calma.mp3', Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64)]));
  const none = { sonido: '', enlace: '', titulo: '', descripcion: '', etiquetas: [], animo: '', bpm: 0, duracion: 0, quitar: [], autor: '', licencia: '', atribucion: '', origen: '' };
  const saved = await decide('Guárdala', 'proponer_sonido', { ...none, accion: 'guardar', adjunto: audio.id, tipo: 'musica' }, { attachments: [audio] });
  const [{ id }] = ctx.store.listMusic();
  await fill();
  assert.deepEqual((await view()).record?.decisions.map((each) => each.id), [saved]);
  const removed = await decide('Bórrala', 'proponer_sonido', { ...none, accion: 'borrar', sonido: id, adjunto: '', tipo: 'musica' });
  assert.deepEqual((await view()).record?.decisions.map((each) => each.id), [removed]);
  let opened: unknown;
  await say('Ábrela otra vez', async (input) => { opened = await useTool(input, 'abrir_adjunto', { adjunto: audio.id }); });
  assert.match(JSON.stringify(opened), /No existe ese adjunto/);
  ctx.store.close();
});

test('la actualización 291 suma al coordinador cómo leer el registro, una vez, y conserva lo que la persona escribió', () => {
  const run = (mine = '') => {
    const { ctx } = setup(async () => null, {}, { updates: [131, 201] });
    const files = ctx.workspace.files(null);
    const before = `${(files.read('agents', 'coordinador.md') as string).trimEnd()}\n${mine}`;
    files.write('agents', 'coordinador.md', before, 'archivos');
    for (let times = 0; times < 2; times += 1) applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === 291));
    return { before, after: files.read('agents', 'coordinador.md') as string };
  };
  const added = run('\n## Lo mío\n\nHabla de usted.\n');
  assert.ok(added.after.startsWith(added.before.trimEnd()), 'solo añade al final');
  assert.equal(count(added.after, '## Cuando el hilo es largo'), 1);
  assert.match(added.after, /`confirmado: false` es una suposición/);

  const own = run('\n## Cuando el hilo es largo\n\nPregúntame siempre.\n');
  assert.equal(own.after, own.before, 'si ya tiene ese apartado, no se toca');
});

test('lo que contó un recurso o una guía que se retira tampoco vuelve por la conversación, sus mensajes, sus encargos ni sus adjuntos', async () => {
  const { ctx, attach, decide, say, state } = await scene();
  applyWorkspaceUpdates(ctx, [guiasDeMarca]);
  const library = ctx.workspace.profile('squai').resources;
  const keep = (name: string) => library.save([{ kind: 'imagen', name, mime: 'image/png', bytes: Buffer.from('png'), origin: { type: 'subida' } }])[0];
  const [gone, kept] = [keep('Terraza.png'), keep('Balcón.png')];
  state.reply = 'La terraza tiene toldos amarillos.';
  let left: Record<string, any> = {};
  await say('Describe esta', async (input) => {
    left = await useTool(input, 'encargar_investigacion', { encargo: 'Busca toldos amarillos.', referencias: [] });
  }, { refs: [{ kind: 'recurso', id: gone.id }] });
  state.reply = 'El balcón tiene macetas azules.';
  await say('¿Y esta?', null, { refs: [{ kind: 'recurso', id: kept.id }] });
  const original = await attach('Guía.md', '# Guía\n\nLa voz es de marinero.');
  state.reply = 'La guía pide voz de marinero.';
  await say('Te paso esto', null, { attachments: [original] });
  state.reply = 'Listo, guía de marinero propuesta.';
  await decide('Úsala como guía', 'proponer_guia', { adjuntos: [original.id], contenido: 'Voz de marinero.' });
  state.reply = 'Hecho.';
  state.lost = true;
  const before = (await say('¿Qué tenemos?')).prompt;
  for (const said of ['toldos amarillos', 'macetas azules', 'marinero']) assert.ok(before.includes(said), said);

  library.retire(gone.id);
  ctx.workspace.profile('squai').write('bases', 'guia-de-marca.md', '# Guía\n\nSin original.\n', 'archivos');
  let read = {};
  let opened: Record<string, unknown> = {};
  const { prompt } = await say('¿Y ahora?', async (input) => {
    read = await useTool(input, 'leer_mensajes', {});
    opened = await useTool(input, 'abrir_adjunto', { adjunto: original.id });
  });
  for (const [where, text] of Object.entries({ prompt, mensajes: JSON.stringify(read) })) {
    assert.doesNotMatch(text, /toldos amarillos|marinero/, where);
    assert.match(text, /macetas azules/, where);
  }
  assert.ok(left.encargo, JSON.stringify(left));
  assert.match(String(opened.error), /No existe ese adjunto/);

  library.restore(gone.id);
  assert.match((await say('¿Y si vuelve?')).prompt, /toldos amarillos/, 'al recuperarlo se puede volver a leer');
  ctx.store.close();
});

test('un adjunto guardado en la Biblioteca y después retirado no se vuelve a leer en el hilo', async () => {
  const { ctx, attach, say, state } = await scene();
  const photo = await attach('Patio.png', PNG);
  state.reply = 'Un patio con glicinas.';
  await say('Mira', null, { attachments: [photo] });
  state.reply = 'Hecho.';
  const { message, conversation } = (() => {
    const [first] = ctx.store.conversations.messages('principal-squai');
    return { message: first.id, conversation: first.conversation_id };
  })();
  // La validación de la imagen necesita un navegador: aquí queda guardada y confirmada como la deja la acción.
  const library = ctx.workspace.profile('squai').resources;
  const [saved] = library.save([{ kind: 'imagen', name: 'Patio.png', mime: 'image/png', bytes: PNG, origin: { type: 'subida' } }]);
  const card = ctx.store.coordination.propose({
    profile_id: 'squai', conversation_id: conversation, message_id: message, kind: 'recurso', target: photo.id, expected_version: null, item_id: null,
    payload: { profile: 'squai', attachment: photo.id, kind: 'imagen', description: '' }, summary: { title: 'Guardar «Patio.png» en la Biblioteca', detail: '', confirm: 'Guardar' },
  });
  ctx.store.coordination.claim(card.id, 'persona');
  ctx.store.coordination.settle(card.id, 'confirmando', 'confirmada', { outcome: '«Patio.png» ya está en la Biblioteca de Squai, como imagen.' });
  state.lost = true;
  assert.match((await say('¿Sigue?')).prompt, /glicinas/);
  library.retire(saved.id);
  let opened: Record<string, unknown> = {};
  const { prompt, media } = await say('¿Y ahora?', async (input) => { opened = await useTool(input, 'abrir_adjunto', { adjunto: photo.id }); });
  assert.doesNotMatch(prompt, /glicinas/);
  assert.deepEqual(media ?? [], []);
  assert.match(String(opened.error), /No existe ese adjunto/);
  ctx.store.close();
});

test('un aprendizaje que se corrige deja decidida la corrección, aunque diga casi lo mismo', async () => {
  const { ctx, decide, fill, view } = await scene();
  const base = { propuesta: '', alcance: 'global', valor: '', pieza: '', motivo: '', destino: '' };
  await decide('Guárdalo', 'proponer_aprendizaje', { ...base, texto: 'Los cierres llevan siempre una pregunta abierta.' });
  const [{ id }] = ctx.store.listLearnings();
  const change = { aprendizaje: String(id), accion: 'corregir', destino: '' };
  const corrected = await decide('Mejor así', 'proponer_cambio_aprendizaje', { ...change, texto: 'Los cierres llevan casi siempre una pregunta abierta.' });
  await fill();
  const decisions = async () => (await view()).record?.decisions.map((each) => [each.id, each.outcome?.includes('casi siempre')]);
  assert.deepEqual(await decisions(), [[corrected, true]]);
  learnings.edit(ctx, id, { text: 'Los cierres terminan en punto.' });
  assert.deepEqual(await decisions(), [], 'si después cambia en la app, esa decisión ya no rige');
  ctx.store.close();
});

test('una publicación que se mueve o se desprograma en la app deja de estar decidida para la fecha de antes', async () => {
  const { ctx, fill, view, say, state } = await scene();
  const item = ctx.store.createItem({ title: 'Faro azul', format: 'post', profile_id: 'squai' });
  await say('Prográmala');
  const [{ id: message_id, conversation_id }] = ctx.store.conversations.messages('principal-squai');
  const at = '2027-03-30T14:00:00.000Z';
  const card = ctx.store.coordination.propose({
    profile_id: 'squai', conversation_id, message_id, kind: 'publicar', target: item.id, expected_version: null, item_id: item.id,
    payload: { item: item.id, at, seen: '' }, summary: { title: 'Programar «Faro azul» para el martes', detail: '', confirm: 'Programar' },
  });
  ctx.store.coordination.claim(card.id, 'persona');
  ctx.store.coordination.settle(card.id, 'confirmando', 'confirmada', { outcome: 'Programada para el martes.' });
  ctx.store.updateItem(item.id, { scheduled_at: at });
  ctx.store.setStatus(item.id, 'aprobada', null);
  await fill();
  const decisions = async () => (await view()).record?.decisions.map(({ id }) => id);
  assert.deepEqual(await decisions(), [card.id]);

  ctx.store.updateItem(item.id, { scheduled_at: '2027-04-02T14:00:00.000Z' });
  assert.deepEqual(await decisions(), []);
  state.lost = true;
  const line = (await say('¿Cuándo sale?')).prompt.split('\n').find((each) => each.includes(card.id));
  assert.match(line ?? '', /"vigente":false/);

  ctx.store.updateItem(item.id, { scheduled_at: at });
  assert.deepEqual(await decisions(), [card.id]);
  ctx.store.setStatus(item.id, 'revision', null);
  assert.deepEqual(await decisions(), [], 'sin la aprobación tampoco rige');
  ctx.store.close();
});

test('una sesión guardada antes de anotar qué pudo leer se rehace una vez', async () => {
  const { ctx, say, path } = await scene();
  await say('Hola');
  // Como la dejó una versión de la app que todavía no anotaba qué se podía leer.
  const db = new DatabaseSync(path);
  const { changes } = db.prepare("UPDATE conversations SET session_state = json_remove(session_state, '$.sources') WHERE json_type(session_state, '$.sources') = 'array'").run();
  db.close();
  assert.equal(changes, 1);
  assert.equal((await say('¿Sigues?')).session?.resume, null);
  assert.ok((await say('¿Y ahora?')).session?.resume);
  ctx.store.close();
});

const saveArgs = (adjunto: string) => ({ adjunto, tipo: 'imagen', descripcion: '' });

test('de dos adjuntos con el mismo nombre se olvida solo el que se retira, y también si antes se reemplazó por otro archivo', async () => {
  const { ctx, attach, decide, say, state } = await scene();
  const library = ctx.workspace.profile('squai').resources;
  const keep = async (seen: string) => {
    const photo = await attach('Patio.png', PNG);
    state.reply = `Se ven ${seen}.`;
    await decide('Guárdala', 'proponer_recurso', saveArgs(photo.id), { attachments: [photo] });
    const known = new Set(kept.map(({ id }) => id));
    kept.push(library.list().find(({ id, kind }) => kind === 'imagen' && !known.has(id))!);
  };
  const kept: { id: string }[] = [];
  await keep('glicinas moradas');
  await keep('naranjos enanos');
  state.reply = 'Hecho.';
  state.lost = true;
  library.retire(kept[0].id);
  const one = (await say('¿Qué queda?')).prompt;
  assert.doesNotMatch(one, /glicinas moradas/);
  assert.match(one, /naranjos enanos/);

  library.save([{ kind: 'imagen', name: 'Terraza nueva.png', mime: 'image/png', bytes: PNG, origin: { type: 'subida' } }], kept[1].id);
  assert.match((await say('¿Y reemplazado?')).prompt, /naranjos enanos/, 'reemplazado sigue en el perfil');
  library.retire(kept[1].id);
  assert.doesNotMatch((await say('¿Y retirado?')).prompt, /naranjos enanos/);
  ctx.store.close();
});

test('un recurso que se guarda y se retira entre dos mensajes tampoco sigue en la sesión, que se rehace una sola vez', async () => {
  const { ctx, call, attach, say, state } = await scene();
  const library = ctx.workspace.profile('squai').resources;
  const saved = () => library.list().find(({ kind }) => kind === 'imagen');
  const photo = await attach('Patio.png', PNG);
  let card: { propuesta?: string } = {};
  state.reply = 'Hecho.';
  await say('Guárdala', async (input) => { card = await useTool(input, 'proponer_recurso', saveArgs(photo.id)); }, { attachments: [photo] });
  assert.equal((await call('POST', `squai/proposals/${card.propuesta}/confirm`)).body.status, 'confirmada');
  library.retire(saved()!.id);
  assert.equal((await say('¿Sigues?')).session?.resume, null, 'la sesión leyó el adjunto');
  assert.ok((await say('¿Y ahora?')).session?.resume, 'la rehecha ya no lo tiene');
  ctx.store.close();
});

test('un recurso que aparece mientras se responde cuenta como leído por esa sesión', async () => {
  const { ctx, say } = await scene();
  const library = ctx.workspace.profile('squai').resources;
  let id = '';
  await say('¿Qué hay?', () => { [{ id }] = library.save([{ kind: 'imagen', name: 'Nueva.png', mime: 'image/png', bytes: PNG, origin: { type: 'subida' } }]); });
  library.retire(id);
  assert.equal((await say('¿Y ahora?')).session?.resume, null);
  ctx.store.close();
});
