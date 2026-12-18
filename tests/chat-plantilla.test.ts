import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import {
  type Layer,
  mainSlide,
  starterDocument,
  type TemplateChat,
  type TemplateConversation,
  type TemplateTurn,
  type TextLayer,
  type VisualTemplateState,
} from '../src/server/domain.ts';
import * as profiles from '../src/server/profiles.ts';
import { login, setup } from './support.ts';

const BASE = '/api/visual-templates/mi-post';
const fondo: Layer = {
  id: 'fondo',
  type: 'shape',
  name: 'Fondo',
  geometry: { x: 0, y: 0, width: 1080, height: 300, rotation: 0 },
  shape: 'rect',
  fill: '#eeeeee',
  radius: 0,
};
/** Lo que respondería Claude a «Hazlo más grande» con el título seleccionado. */
const bigger = { message: 'Agrandé el título.', operations: [{ op: 'update', layer: 'titulo', changes: { style: { size: 120 } } }] };

/**
 * El servidor con un Claude simulado: cada turno toma la respuesta de `next` (un valor, un error o una promesa
 * que la prueba resuelve después) y queda en `asked` con lo que recibió.
 */
async function harness() {
  const asked: ExecutorInput[] = [];
  const next = { current: (async () => bigger) as (input: ExecutorInput) => Promise<unknown> };
  const world = setup(async (input) => {
    asked.push(input);
    return next.current(input);
  });
  const app = createApp(world.ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const response = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as T };
  };
  const state = async (profile = 'squai') => (await call<VisualTemplateState>('GET', `${BASE}?profile=${profile}`)).body;
  const conversation = async (chat: string, profile = 'squai') =>
    (await call<TemplateConversation>('GET', `${BASE}/chats/${chat}?profile=${profile}`)).body;
  /** Espera a que Claude termine el turno, como el editor que vuelve a preguntar. */
  const settled = async (chat: string, profile = 'squai'): Promise<TemplateTurn> => {
    for (let tick = 0; tick < 50; tick++) {
      const last = (await conversation(chat, profile)).turns.at(-1) as TemplateTurn;
      if (last.status !== 'running') return last;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('El turno no terminó.');
  };
  const chat = async (profile = 'squai') => (await call<TemplateChat>('POST', `${BASE}/chats?profile=${profile}`)).body.id;
  const ask = (chat: string, request: string, revision: number, selection: string[] = [], profile = 'squai') =>
    call<TemplateTurn & { error: string }>('POST', `${BASE}/chats/${chat}/turns?profile=${profile}`, { request, revision, selection });
  await call('POST', '/api/visual-templates?profile=squai', { name: 'mi-post' });
  // La plantilla con dos capas: el título y un fondo.
  await call('POST', `${BASE}/draft?profile=squai`, { revision: 1, operations: [{ op: 'create', parent: 'lamina-1', index: 0, layer: fondo }] });
  return { ...world, app, asked, next, call, state, conversation, settled, chat, ask };
}

const title = (state: VisualTemplateState) => mainSlide(state.document).layers.find((layer) => layer.id === 'titulo') as TextLayer;

test('el chat corrige el SVG de una referencia HTML antes de proponer la capa', async () => {
  const { asked, next, chat, ask, settled, state, call } = await harness();
  const id = await chat();
  const request = 'Usa este HTML como referencia: <section><svg></svg></section>';
  next.current = async () => ({
    message: 'Añadí una cuadrícula.',
    operations: [{ op: 'create', parent: 'lamina-1', layer: {
      id: 'cuadricula', type: 'svg', name: 'Cuadrícula', geometry: fondo.geometry,
      svg: asked.length === 1 ? '<svg/>' : { tag: 'svg', attributes: {} },
    } }],
  });
  await ask(id, request, 2);
  const turn = await settled(id);
  assert.equal(turn.status, 'proposed', turn.error ?? '');
  assert.equal(asked.length, 2);
  assert.ok(asked[1].prompt.includes(request));
  assert.match(asked[1].prompt, /cuadricula.*un nodo debe ser un objeto/);
  assert.equal((await state()).revision, 2);
  assert.equal((await call('POST', `${BASE}/turns/${turn.id}/apply?profile=squai`, { revision: 2 })).status, 200);
});

test('tras agrandar el título, el chat corrige el color del fondo sin perder la selección', async () => {
  const { asked, next, chat, ask, settled, state, call } = await harness();
  const id = await chat();
  await ask(id, 'Agranda el título', 2, ['titulo']);
  const first = await settled(id);
  assert.equal((await call('POST', `${BASE}/turns/${first.id}/apply?profile=squai`, { revision: 2 })).status, 200);
  next.current = async () => ({
    message: 'Fondo blanco.',
    operations: [{ op: 'update', layer: 'fondo', changes: { fill: asked.length === 2 ? '#fff' : '#ffffff' } }],
  });
  await ask(id, 'Pon fondo blanco', 3, ['fondo']);
  const turn = await settled(id);
  assert.equal(turn.status, 'proposed', turn.error ?? '');
  assert.equal(asked.length, 3);
  assert.match(asked[2].prompt, /Selección: fondo/);
  assert.match(asked[2].prompt, /Documento en la revisión 3:/);
  assert.match(asked[2].prompt, /fondo.*relleno.*#rrggbb/);
  assert.equal((await state()).revision, 3);
  assert.equal((await call('POST', `${BASE}/turns/${turn.id}/apply?profile=squai`, { revision: 3 })).status, 200);
  assert.deepEqual(mainSlide((await state()).document).layers[0], { ...fondo, fill: '#ffffff' });
});

test('«Hazlo más grande» con el título seleccionado cambia solo el título, en una intervención que no activa la plantilla', async () => {
  const { asked, chat, ask, settled, state, call, ctx } = await harness();
  const id = await chat();
  const started = await ask(id, 'Hazlo más grande', 2, ['titulo']);
  assert.equal(started.status, 202);
  assert.equal(started.body.status, 'running');

  const turn = await settled(id);
  assert.equal(turn.status, 'proposed');
  assert.equal(turn.reply, 'Agrandé el título.');
  assert.equal(turn.revision, 2);
  // Claude recibió el documento de esa revisión, la selección y las variables de la marca del perfil.
  assert.equal(asked.length, 1);
  assert.equal(asked[0].agent, 'disenador');
  assert.match(asked[0].prompt, /Selección: titulo \(Título\)\. Cambia solo estas capas/);
  assert.match(asked[0].prompt, /Documento en la revisión 2:/);
  assert.match(asked[0].prompt, /"id":"fondo"/);
  assert.match(asked[0].prompt, /Pedido: Hazlo más grande/);
  // Proponer no toca el borrador.
  assert.equal((await state()).revision, 2);

  const applied = await call<VisualTemplateState>('POST', `${BASE}/turns/${turn.id}/apply?profile=squai`, { revision: 2 });
  assert.equal(applied.status, 200);
  assert.equal(applied.body.revision, 3);
  assert.equal(title(applied.body).style.size, 120);
  assert.deepEqual(mainSlide(applied.body.document).layers.find((layer) => layer.id === 'fondo'), fondo);
  assert.equal(applied.body.active, null);
  assert.equal(ctx.workspace.profile('squai').read('templates', 'mi-post.html'), null);
  assert.equal((await settled(id)).status, 'applied');
  assert.equal((await settled(id)).applied_revision, 3);
  // Una propuesta se aplica una sola vez.
  assert.equal((await call('POST', `${BASE}/turns/${turn.id}/apply?profile=squai`, { revision: 3 })).status, 409);
});

test('con selección, una propuesta que cambia otras capas no se acepta; sin selección, Claude puede rehacer la plantilla entera', async () => {
  const { next, chat, ask, settled, state, call } = await harness();
  const id = await chat();
  next.current = async () => ({ message: 'Cambié el fondo.', operations: [{ op: 'update', layer: 'fondo', changes: { fill: '#000000' } }] });
  await ask(id, 'Hazlo más grande', 2, ['titulo']);
  const refused = await settled(id);
  assert.equal(refused.status, 'failed');
  assert.match(refused.error ?? '', /lo que no estaba seleccionado \(Fondo\)\. Quita la selección/);
  assert.equal((await state()).revision, 2);

  const whole = starterDocument();
  mainSlide(whole).background = '#101010';
  (mainSlide(whole).layers[0] as TextLayer).style.size = 64;
  mainSlide(whole).layers.push({ ...fondo, id: 'franja', name: 'Franja', fill: { brand: 'acento' } });
  next.current = async () => ({ message: 'Rehice la plantilla.', operations: [{ op: 'replace', document: whole }] });
  await ask(id, 'Crea una plantilla oscura con una franja de acento', 2);
  const remade = await settled(id);
  assert.equal(remade.status, 'proposed');
  const applied = await call<VisualTemplateState>('POST', `${BASE}/turns/${remade.id}/apply?profile=squai`, { revision: 2 });
  assert.deepEqual(applied.body.document, whole);
  assert.equal(applied.body.revision, 3);
});

test('si el borrador cambió durante la corrección, la propuesta queda en conflicto sin pisar los cambios ni activar la plantilla', async () => {
  const { asked, next, chat, ask, settled, state, call, conversation } = await harness();
  let answer!: (value: unknown) => void;
  next.current = async () => asked.length === 1
    ? { message: 'Título', operations: [{ op: 'update', layer: 'titulo', changes: { style: { size: -1 } } }] }
    : new Promise((resolve) => (answer = resolve));
  const id = await chat();
  await ask(id, 'Hazlo más grande', 2, ['titulo']);
  // Mientras Claude responde, la persona mueve el fondo desde el lienzo.
  const moved = await call<VisualTemplateState>('POST', `${BASE}/draft?profile=squai`, {
    revision: 2,
    operations: [{ op: 'update', layer: 'fondo', changes: { geometry: { y: 40 } } }],
  });
  assert.equal(moved.body.revision, 3);
  // Un segundo pedido en la misma conversación espera al primero.
  assert.equal((await ask(id, 'Y en rojo', 3, ['titulo'])).status, 409);
  assert.equal(asked.length, 2);
  answer(bigger);
  const turn = await settled(id);
  assert.equal(turn.status, 'proposed');
  assert.equal(turn.revision, 2);

  const stale = await call<{ error: string }>('POST', `${BASE}/turns/${turn.id}/apply?profile=squai`, { revision: 2 });
  assert.equal(stale.status, 409);
  const kept = await state();
  assert.equal(kept.revision, 3);
  assert.equal(mainSlide(kept.document).layers.find((layer) => layer.id === 'fondo')?.geometry.y, 40);
  assert.equal(title(kept).style.size, 88);
  assert.equal(kept.active, null);
  assert.equal((await conversation(id)).turns[0].status, 'proposed');

  // Revisado el conflicto, la persona la aplica sobre su revisión actual: conserva su cambio y suma el de Claude.
  const merged = await call<VisualTemplateState>('POST', `${BASE}/turns/${turn.id}/apply?profile=squai`, { revision: 3 });
  assert.equal(merged.status, 200);
  assert.equal(title(merged.body).style.size, 120);
  assert.equal(mainSlide(merged.body.document).layers.find((layer) => layer.id === 'fondo')?.geometry.y, 40);
  assert.equal(merged.body.active, null);
});

test('un replace con SVG inseguro dentro de HTML agota las correcciones sin aplicar la primera operación', async () => {
  const { asked, next, chat, ask, settled, state } = await harness();
  const id = await chat();
  const before = await state();
  const document = starterDocument();
  mainSlide(document).layers.push({
    id: 'tarjeta', name: 'Tarjeta', type: 'html', geometry: fondo.geometry, css: '',
    html: [{ tag: 'div', attributes: {}, children: [{ tag: 'svg', attributes: {}, children: [
      { tag: 'path', attributes: { onload: 'alert(1)' } },
    ] }] }],
  });
  next.current = async () => ({ message: 'Tarjeta', operations: [...bigger.operations, { op: 'replace', document }] });
  await ask(id, 'Diseña una tarjeta con un icono', 2);
  const turn = await settled(id);
  assert.equal(turn.status, 'failed');
  assert.equal(asked.length, 3);
  assert.match(asked[1].prompt, /operations\[1\].*tarjeta.*onload/);
  assert.match(turn.error ?? '', /onload.*Vuelve a intentarlo/);
  assert.deepEqual(await state(), before);
});

test('corrige los hijos de un contenedor y no reemplaza una revisión posterior aunque se envíe su número', async () => {
  const { asked, next, chat, ask, settled, state, call } = await harness();
  const id = await chat();
  const layer = { id: 'caja', type: 'container', name: 'Caja', geometry: fondo.geometry, fill: null, radius: 0 };
  const document = starterDocument();
  mainSlide(document).layers.push({ ...layer, type: 'container', children: [] });
  next.current = async () => ({
    message: 'Añadí la caja.',
    operations: asked.length === 1 ? [{ op: 'create', parent: 'lamina-1', layer }] : [{ op: 'replace', document }],
  });
  await ask(id, 'Recompón el diseño con una caja', 2);
  const turn = await settled(id);
  assert.equal(turn.status, 'proposed', turn.error ?? '');
  assert.match(asked[1].prompt, /operations\[0\].*caja.*lista/);
  await call('POST', `${BASE}/draft?profile=squai`, { revision: 2, operations: bigger.operations });
  assert.equal((await call('POST', `${BASE}/turns/${turn.id}/apply?profile=squai`, { revision: 3 })).status, 409);
  assert.equal(title(await state()).style.size, 120);
});

test('cancelar durante una corrección corta el ejecutor y descarta una respuesta tardía', async () => {
  const { asked, next, chat, ask, settled, state, call } = await harness();
  const id = await chat();
  let finish!: (value: unknown) => void;
  next.current = async () => asked.length === 1
    ? { message: 'Fondo', operations: [{ op: 'slide-update', slide: 'lamina-1', changes: { background: 'red' } }] }
    : new Promise((resolve) => (finish = resolve));
  const pending = await ask(id, 'Cambia el fondo de la lámina', 2);
  assert.equal(asked.length, 2);
  assert.equal((await call('POST', `${BASE}/turns/${pending.body.id}/cancel?profile=squai`)).status, 200);
  assert.equal(asked[1].signal?.aborted, true);
  finish(bigger);
  assert.equal((await settled(id)).status, 'cancelled');
  assert.equal((await state()).revision, 2);
});

test('cancelar, un error de Claude y una respuesta inválida dejan el último borrador válido', async () => {
  const { next, chat, ask, settled, state, call } = await harness();
  const id = await chat();
  const before = await state();

  let aborted = false;
  next.current = (input) =>
    new Promise((_, reject) =>
      input.signal?.addEventListener('abort', () => {
        aborted = true;
        reject(new Error('Ejecución cancelada.'));
      }),
    );
  const pending = await ask(id, 'Hazlo más grande', 2, ['titulo']);
  const cancelled = await call<TemplateTurn>('POST', `${BASE}/turns/${pending.body.id}/cancel?profile=squai`);
  assert.equal(cancelled.body.status, 'cancelled');
  assert.equal(aborted, true);
  assert.equal((await settled(id)).status, 'cancelled');
  assert.equal((await call('POST', `${BASE}/turns/${pending.body.id}/cancel?profile=squai`)).status, 409);

  next.current = async () => {
    throw new Error('Claude terminó con código 1.');
  };
  await ask(id, 'Hazlo más grande', 2, ['titulo']);
  const failed = await settled(id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Claude terminó con código 1.');

  next.current = async () => ({ message: 'Listo.' });
  await ask(id, 'Hazlo más grande', 2, ['titulo']);
  assert.match((await settled(id)).error ?? '', /respuesta inválida/);

  next.current = async () => ({ message: 'Listo.', operations: [{ op: 'update', layer: 'no-existe', changes: { name: 'x' } }] });
  await ask(id, 'Hazlo más grande', 2, ['titulo']);
  const invalid = await settled(id);
  assert.equal(invalid.status, 'failed');
  assert.match(invalid.error ?? '', /operaciones inválidas/);
  assert.equal((await call('POST', `${BASE}/turns/${invalid.id}/apply?profile=squai`, { revision: 2 })).status, 409);

  // Una respuesta sin cambios no deja nada por aplicar.
  next.current = async () => ({ message: 'El título usa la fuente de la marca.', operations: [] });
  await ask(id, '¿Qué fuente usa el título?', 2, ['titulo']);
  assert.equal((await settled(id)).status, 'answered');

  assert.deepEqual(await state(), before);
});

test('un turno sigue aunque el editor se desconecte y uno que cortó un reinicio queda fallido', async () => {
  const { next, chat, ask, conversation, ctx } = await harness();
  let answer!: (value: unknown) => void;
  next.current = () => new Promise((resolve) => (answer = resolve));
  const id = await chat();
  await ask(id, 'Hazlo más grande', 2, ['titulo']);
  // Nadie pregunta mientras Claude responde; al volver, la propuesta está.
  answer(bigger);
  await new Promise((resolve) => setImmediate(resolve));
  const back = await conversation(id);
  assert.equal(back.turns[0].status, 'proposed');
  assert.deepEqual(back.turns[0].operations, bigger.operations);

  // Un turno en curso que ningún proceso atiende (el servidor se reinició) se ve como fallido.
  const orphan = ctx.store.addTemplateTurn(id, 'Hazlo rojo', 2, []);
  const after = await conversation(id);
  const cut = after.turns.find((turn) => turn.id === orphan.id) as TemplateTurn;
  assert.equal(cut.status, 'failed');
  assert.match(cut.error ?? '', /servidor se reinició/);
});

test('las conversaciones se reanudan por plantilla, se puede empezar otra y no comparten historial entre perfiles, plantillas ni conversaciones', async () => {
  const { asked, chat, ask, settled, call, ctx } = await harness();
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  await call('POST', '/api/visual-templates?profile=ana', { name: 'mi-post' });
  await call('POST', '/api/visual-templates?profile=squai', { name: 'otra' });

  const first = await chat();
  await ask(first, 'Hazlo más grande', 2, ['titulo']);
  await settled(first);
  await ask(first, 'Un poco más', 2, ['titulo']);
  await settled(first);
  assert.match(asked[1].prompt, /Conversación anterior:\nPersona: Hazlo más grande\nClaude \(propuesta sin aplicar\): Agrandé el título\./);

  const second = await chat();
  await ask(second, 'Pon el título en rojo', 2, ['titulo']);
  await settled(second);
  assert.doesNotMatch(asked[2].prompt, /Conversación anterior/);

  // Al abrir la plantilla se reanuda la más reciente; la anterior sigue disponible.
  const listed = (await call<TemplateChat[]>('GET', `${BASE}/chats?profile=squai`)).body;
  assert.deepEqual(listed.map((each) => [each.id, each.title]), [[second, 'Pon el título en rojo'], [first, 'Hazlo más grande']]);
  assert.equal((await call<TemplateConversation>('GET', `${BASE}/chats/${first}?profile=squai`)).body.turns.length, 2);

  // Otro perfil con una plantilla del mismo nombre y otra plantilla del perfil no ven estas conversaciones.
  assert.deepEqual((await call('GET', `${BASE}/chats?profile=ana`)).body, []);
  assert.equal((await call('GET', `${BASE}/chats/${first}?profile=ana`)).status, 404);
  assert.equal((await call('GET', `/api/visual-templates/otra/chats/${first}?profile=squai`)).status, 404);
  const turn = (await call<TemplateConversation>('GET', `${BASE}/chats/${first}?profile=squai`)).body.turns[0];
  assert.equal((await call('POST', `${BASE}/turns/${turn.id}/apply?profile=ana`, { revision: 1 })).status, 404);
  const anas = (await call<TemplateChat>('POST', `${BASE}/chats?profile=ana`)).body.id;
  await ask(anas, 'Hazlo más grande', 1, ['titulo'], 'ana');
  await settled(anas, 'ana');
  assert.doesNotMatch(asked[3].prompt, /Conversación anterior/);
  assert.match(asked[3].prompt, /del perfil Ana \(ana\)/);
});

test('abrir la plantilla y sus conversaciones no llama a Claude, y pedir sobre una revisión vieja o capas ajenas se rechaza', async () => {
  const { asked, chat, ask, call, state } = await harness();
  const id = await chat();
  await state();
  await call('GET', `${BASE}/chats?profile=squai`);
  await call('GET', `${BASE}/chats/${id}?profile=squai`);
  assert.equal(asked.length, 0);

  assert.equal((await ask(id, 'Hazlo más grande', 1, ['titulo'])).status, 409);
  assert.equal((await ask(id, 'Hazlo más grande', 2, ['no-existe'])).status, 400);
  assert.equal((await ask(id, '   ', 2)).status, 400);
  assert.equal(asked.length, 0);
});
