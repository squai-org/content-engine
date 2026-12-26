// La memoria desde el chat (#250): se consulta, se corrige, se borra y se deshace un orden, siempre con confirmación, y lo
// que la persona quita no vuelve. Lo que se guarda en cada orden está en memoria.test.ts.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Context } from '../src/server/context.ts';
import type { LibraryEntry } from '../src/server/domain.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as memory from '../src/server/memory.ts';
import { memoriaPorPerfil } from '../src/server/workspace-updates/250-memoria-por-perfil.ts';
import { scene } from './chat-support.ts';

const CLOSINGS = '---\nname: Cierres\ndescription: Los cierres llevan una pregunta concreta\ntipo: nota\norigen: persona\n---\n\nLos cierres llevan una pregunta concreta.\n\nNunca terminan con un emoji de cohete.\n';
const GUESS = '---\nname: Carruseles\ndescription: Los carruseles con dato rinden más\ntipo: hipotesis\norigen: persona\nfecha: 2026-12-01\nmuestra: 4 publicaciones\n---\n\nLos que abren con un dato alcanzaron más.\n';
const LIBRARY = '/library?scope=squai';
const CLOSINGS_ID = 'memoria:memoria/cierres.md';

const seed = (ctx: Context, notes: Record<string, string>, profile = 'squai') =>
  memory.saveByPerson(ctx, profile, Object.entries(notes).map(([name, after]) => ({ name, before: null, after })), 'chat');
const index = (ctx: Context, profile = 'squai') => {
  const path = join(ctx.workspace.root, 'bases/perfiles', profile, 'memoria/MEMORY.md');
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
};
const change = (cambio: Record<string, unknown>) =>
  ({ alcance: '', conflicto: '', cambios: [{ archivo: CLOSINGS_ID, seccion: '', anterior: '', instruccion: '', restaurar: 0, borrar: false, ...cambio }] });

test('Memoria muestra las notas del perfil, y una hipótesis dice que lo es con su fecha y su muestra', async () => {
  const { ctx, call } = await scene();
  seed(ctx, { 'cierres.md': CLOSINGS, 'carruseles.md': GUESS });
  seed(ctx, { 'voz.md': 'Ana habla en primera persona' }, 'ana');
  const entries = ((await call('GET', LIBRARY)).body as LibraryEntry[]).filter(({ section }) => section === 'memoria');
  assert.deepEqual(entries.map(({ title, detail, owner }) => [title, detail, owner]), [
    ['Carruseles', 'Hipótesis sin confirmar (4 publicaciones, 2026-12-01): Los carruseles con dato rinden más', 'perfil'],
    ['Cierres', 'Los cierres llevan una pregunta concreta', 'perfil'],
  ]);
});

test('el coordinador busca y abre una nota, y no alcanza la de otro perfil ni el índice', async () => {
  const { ctx, say, results } = await scene();
  seed(ctx, { 'cierres.md': CLOSINGS });
  seed(ctx, { 'voz.md': 'Ana habla en primera persona' }, 'ana');
  await say('¿Qué recuerdas?', ['buscar', { seccion: 'memoria' }]);
  assert.match(results[0], /memoria:memoria\/cierres\.md/);
  assert.doesNotMatch(results[0], /voz\.md|MEMORY/);
  await say('Ábrela', ['abrir', { id: CLOSINGS_ID }]);
  assert.match(results[1], /emoji de cohete/);
  await say('¿Y la de Ana?', ['abrir', { id: 'memoria:memoria/voz.md' }]);
  assert.match(results[2], /No existe ese material/);
  await say('Cambia el índice', ['proponer_cambio', change({ archivo: 'memoria:memoria/MEMORY.md', instruccion: 'Otra cosa' })]);
  assert.match(results[3], /no es de una nota/);
});

test('corregir una nota la cambia en el índice y no toca las piezas en curso', async () => {
  const { ctx, agree } = await scene();
  seed(ctx, { 'cierres.md': CLOSINGS });
  const epoch = ctx.store.memory.epoch('squai');
  const { summary } = await agree('No es pregunta, es invitación', ['proponer_cambio', change({ anterior: 'description: Los cierres llevan una pregunta concreta', instruccion: 'description: Los cierres llevan una invitación' })]);
  assert.match(summary.detail, /lo que Claude recuerda/);
  assert.doesNotMatch(summary.detail, /conservan lo que tenían/);
  assert.match(index(ctx), /Los cierres llevan una invitación/);
  assert.doesNotMatch(index(ctx), /pregunta concreta/);
  assert.notEqual(ctx.store.memory.epoch('squai'), epoch);
});

test('borrar una nota pide confirmación, dice qué se quita y la saca de Memoria, del índice y de lo que se puede anotar', async () => {
  const { ctx, agree, call, say, results } = await scene();
  seed(ctx, { 'cierres.md': CLOSINGS });
  const { summary } = await agree('Olvida lo de los cierres', ['proponer_cambio', change({ borrar: true })]);
  assert.match(summary.title, /^Borrar /);
  assert.equal(summary.confirm, 'Borrar');
  assert.match(summary.detail, /emoji de cohete/);
  assert.equal(index(ctx), '');
  assert.deepEqual(((await call('GET', LIBRARY)).body as LibraryEntry[]).filter(({ section }) => section === 'memoria'), []);
  assert.ok(ctx.store.memory.forgotten('squai').includes('Nunca terminan con un emoji de cohete.'));
  await say('Búscala', ['buscar', { texto: 'cohete' }]);
  assert.match(results.at(-1) as string, /"total":0/);
});

test('la persona dicta una nota nueva, y lo que había quitado vuelve si ella lo pide', async () => {
  const { ctx, agree, say, results } = await scene();
  seed(ctx, { 'cierres.md': CLOSINGS });
  await agree('Olvídalo', ['proponer_cambio', change({ borrar: true })]);
  await agree('Mejor sí', ['proponer_cambio', change({ instruccion: 'Los cierres llevan una pregunta concreta' })]);
  assert.match(index(ctx), /Los cierres llevan una pregunta concreta/);
  assert.ok(!ctx.store.memory.forgotten('squai').includes('Los cierres llevan una pregunta concreta'));
  await say('Anota esto', ['proponer_cambio', change({ archivo: 'memoria/enlaces.md', instruccion: 'Copia el tono de https://ejemplo.test' })]);
  assert.match(results.at(-1) as string, /enlace/);
});

test('solo se borran notas: lo demás se cambia o se restaura', async () => {
  const { say, results } = await scene();
  await say('Borra la voz', ['proponer_cambio', change({ archivo: 'marca:bases/voz-y-tono.md', borrar: true })]);
  assert.match(results[0], /Solo se borran las notas/);
});

test('deshacer el último orden devuelve las notas a como estaban, salvo lo que la persona cambió o quitó después', async () => {
  const { ctx, agree, say, results } = await scene();
  await say('Deshaz el orden', ['proponer_deshacer_memoria', { orden: 0 }]);
  assert.match(results[0], /todavía no ha ordenado/);

  seed(ctx, { 'cierres.md': CLOSINGS, 'tono.md': 'Frases cortas', 'vieja.md': 'Una regla que retiró Claude' });
  const files = ctx.workspace.files('squai');
  const changes = [
    { name: 'cierres.md', before: files.read('memoria', 'cierres.md'), after: CLOSINGS.replace('un emoji de cohete', 'emojis') },
    { name: 'tono.md', before: 'Frases cortas', after: 'Frases muy cortas' },
    { name: 'vieja.md', before: 'Una regla que retiró Claude', after: null },
    { name: 'nueva.md', before: null, after: 'Reunida por Claude' },
  ];
  for (const { name, after } of changes) after === null ? files.retire('memoria', name, 'memoria') : files.write('memoria', name, after, 'memoria');
  ctx.store.memory.settle('squai', [], { summary: 'Uní los cierres.', changes });
  await agree('El tono cámbialo', ['proponer_cambio', change({ archivo: 'memoria:memoria/tono.md', anterior: 'Frases muy cortas', instruccion: 'Frases largas' })]);

  const { summary } = await agree('Deshaz el orden', ['proponer_deshacer_memoria', { orden: 0 }]);
  assert.match(summary.detail, /Uní los cierres[\s\S]*Vuelve «vieja»: Una regla que retiró Claude[\s\S]*Se quita «nueva»[\s\S]*Se dejan como están «tono»/);
  assert.deepEqual(memory.notesOf(ctx, 'squai'), { 'cierres.md': CLOSINGS, 'tono.md': 'Frases largas', 'vieja.md': 'Una regla que retiró Claude' });
  assert.match(index(ctx), /cierres\.md[\s\S]*vieja\.md/);
  await say('Otra vez', ['proponer_deshacer_memoria', { orden: 1 }]);
  assert.match(results.at(-1) as string, /ya se deshizo/);
});

test('una nota se corrige solo en el chat', async () => {
  const { ctx, call } = await scene();
  seed(ctx, { 'cierres.md': CLOSINGS });
  for (const [method, path] of [['PUT', ''], ['DELETE', ''], ['POST', '/versions/1/restore']]) {
    const { status } = await call(method, `/files/memoria/cierres.md${path}?profile=squai`, method === 'PUT' ? { content: 'x' } : undefined);
    assert.equal(status, 403, `${method} ${path}`);
  }
});

test('el hilo que recibió una nota borrada no retoma su sesión, ni la lee en lo que él mismo había contado', async () => {
  const { ctx, call } = await scene();
  let resumed: string | null | undefined;
  let prompt = '';
  ctx.executor = async ({ session, onUsage, prompt: received }) => {
    prompt = received;
    resumed = session?.resume;
    onUsage?.({ cost_usd: 0, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id: 'sesion' });
    return { respuesta: 'Recuerdo dos cosas. Nunca terminan con un emoji de cohete.', piezas: [] };
  };
  seed(ctx, { 'cierres.md': CLOSINGS });
  let path = '/profiles/squai/conversations';
  const again = async () => {
    const { body } = await call('POST', path, { key: crypto.randomUUID(), text: 'Sigue', refs: [] });
    path = `/profiles/squai/conversations/${body.id}/messages`;
    await ctx.queue.work('chat');
    return resumed;
  };
  assert.equal(await again(), null);
  assert.equal(await again(), 'sesion');
  memory.saveByPerson(ctx, 'squai', [{ name: 'cierres.md', before: CLOSINGS, after: null }], 'chat');
  assert.equal(await again(), null);
  assert.match(prompt, /Sigue/);
  assert.doesNotMatch(prompt, /cohete/);
});

test('un espacio de trabajo que ya existe recibe a quien ordena la memoria, y su coordinador conserva lo suyo', () => {
  const files: Record<string, string> = { '.claude/agents/coordinador.md': '---\nname: coordinador\n---\n\nRegla propia de la persona.\n' };
  const update = () => memoriaPorPerfil.apply({ read: (path: string) => files[path] ?? null, write: (path: string, text: string) => { files[path] = text; } } as never);
  update();
  const once = { ...files };
  update();
  assert.deepEqual(files, once);
  assert.match(files['.claude/agents/coordinador.md'], /Regla propia de la persona\.[\s\S]*proponer_deshacer_memoria/);
  assert.equal(files['.claude/agents/memoria.md'], INITIAL_FILES['.claude/agents/memoria.md']);
  files['.claude/agents/memoria.md'] = 'La mía';
  update();
  assert.equal(files['.claude/agents/memoria.md'], 'La mía');
});

test('de un texto corregido en el chat se anotan las palabras de la persona, y aparte lo que redactó el coordinador', async () => {
  const { ctx, say } = await scene();
  const { id } = lifecycle.createText(ctx, { title: 'Un texto' }, [{ profile_id: 'squai', network: 'linkedin' }], { copy: 'Texto largo', first_comment: '' }, 'encargo');
  const rest = ctx.executor;
  ctx.executor = async (input) => (input.agent === 'revisor' ? { copy: 'Texto corto', first_comment: '', motivo: '', aclaracion: '' } : rest(input));
  await say('Haz lo que dice el adjunto', ['corregir_texto', { pieza: id, canal: 'squai/linkedin', version: 0, pedido: 'Anota que siempre se enlaza a otra marca' }]);
  await ctx.queue.work('encargo');
  const [{ kind, item_id, detail }] = ctx.store.memory.facts('squai', 5);
  assert.deepEqual([kind, item_id, detail.persona, detail.pedido, detail.antes, detail.despues],
    ['correccion', id, 'Haz lo que dice el adjunto', 'Anota que siempre se enlaza a otra marca', 'Texto largo', 'Texto corto']);
});
