/** Deshacer desde su tarjeta un cambio de archivos ya confirmado, sin que el coordinador tenga que responder. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Call, scene, voice } from './chat-support.ts';

type Edit = { archivo: string; anterior?: string; instruccion?: string; restaurar?: number; borrar?: boolean };
const change = (...cambios: Edit[]): Call => [
  'proponer_cambio',
  { alcance: 'todo', conflicto: '', cambios: cambios.map((edit) => ({ anterior: '', seccion: '', instruccion: '', restaurar: 0, borrar: false, ...edit })) },
];
const COORDINATOR = 'agents/coordinador.md';

test('un cambio que deja al coordinador sin poder responder se deshace desde su tarjeta, sin pasar por él', async () => {
  const { ctx, call, say, cards, decide } = await scene();
  const files = ctx.workspace.files(null);
  const before = files.read('agents', 'coordinador.md');
  const model = /^model: .*$/m.exec(before ?? '')?.[0] ?? assert.fail('El coordinador del ejemplo declara su modelo');
  const path = await say('Usa otro modelo', change({ archivo: COORDINATOR, anterior: model, instruccion: 'model: modelo-que-no-existe' }));
  const [card] = await cards(path);
  assert.equal(card.undoable, false, 'sin confirmar no hay nada que deshacer');
  await decide(card.id, 'confirm');
  assert.equal((await cards(path))[0].undoable, true);
  assert.equal(ctx.workspace.agentSettings('coordinador').model, 'modelo-que-no-existe');

  const turns = ctx.store.listQueue().length;
  const undone = await call('POST', `/profiles/squai/proposals/${card.id}/undo`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(ctx.store.listQueue().length, turns, 'no pide otra respuesta');
  assert.equal(files.read('agents', 'coordinador.md'), before?.replaceAll('\r\n', '\n'));
  assert.equal(files.versions('agents', 'coordinador.md')[0].origin, 'restauracion');
  const [after] = await cards(path);
  assert.equal(after.undoable, false);
  assert.match(after.outcome ?? '', /Se deshizo/);
  assert.equal((await call('POST', `/profiles/squai/proposals/${card.id}/undo`)).status, 409, 'una sola vez');
});

test('deshacer devuelve todos los archivos del cambio y quita el que se creó', async () => {
  const { ctx, call, agree } = await scene();
  const files = ctx.workspace.profile('squai');
  const card = await agree('Tono y cierre', change(
    { archivo: 'bases/voz-y-tono.md', anterior: 'Tono formal.', instruccion: 'Tono cercano.' },
    { archivo: 'bases/cierres.md', instruccion: '# Cierres\n\nSin urgencia.' },
  ));
  assert.ok(files.read('bases', 'cierres.md'));
  assert.equal((await call('POST', `/profiles/squai/proposals/${card.id}/undo`)).status, 200);
  assert.equal(files.read('bases', 'voz-y-tono.md'), voice('Tono formal.'));
  assert.equal(files.read('bases', 'cierres.md'), null);
});

test('dos cambios seguidos se deshacen del último al primero', async () => {
  const { ctx, call, agree } = await scene();
  const files = ctx.workspace.profile('squai');
  const undo = async (id: string) => (await call('POST', `/profiles/squai/proposals/${id}/undo`)).status;
  const first = await agree('Más cercano', change({ archivo: 'bases/voz-y-tono.md', anterior: 'Tono formal.', instruccion: 'Tono cercano.' }));
  const second = await agree('Más sobrio', change({ archivo: 'bases/voz-y-tono.md', anterior: 'Tono cercano.', instruccion: 'Tono sobrio.' }));
  assert.equal(await undo(first.id), 409, 'primero va el último');
  assert.equal(await undo(second.id), 200);
  assert.equal(files.read('bases', 'voz-y-tono.md'), voice('Tono cercano.'));
  assert.equal(await undo(first.id), 200);
  assert.equal(files.read('bases', 'voz-y-tono.md'), voice('Tono formal.'));
});

test('no pisa lo que cambió después ni lo de otro perfil', async () => {
  const { ctx, call, agree } = await scene();
  const files = ctx.workspace.profile('squai');
  const card = await agree('Más cercano', change({ archivo: 'bases/voz-y-tono.md', anterior: 'Tono formal.', instruccion: 'Tono cercano.' }));
  assert.equal((await call('POST', `/profiles/ana/proposals/${card.id}/undo`)).status, 404);
  files.write('bases', 'voz-y-tono.md', voice('Tono sobrio.'), 'archivos');
  const { status, body } = await call('POST', `/profiles/squai/proposals/${card.id}/undo`);
  assert.equal(status, 409);
  assert.match(body.error, /voz y tono.*cambió después/);
  assert.equal(files.read('bases', 'voz-y-tono.md'), voice('Tono sobrio.'));
});

test('un componente retirado vuelve a su perfil, también si hay uno General con su nombre', async () => {
  const { ctx, call, agree } = await scene();
  const chip = (text: string) => `<!-- Chip: ${text} -->\n<span class="chip">${text}</span>\n`;
  ctx.workspace.files('squai').write('componentes', 'chip.html', chip('Squai'), 'archivos');
  ctx.workspace.files(null).write('componentes', 'chip.html', chip('General'), 'archivos');
  const card = await agree('Quita nuestro chip', change({ archivo: 'componentes/chip.html', borrar: true }));
  assert.equal(ctx.workspace.files('squai').read('componentes', 'chip.html'), chip('General'));
  assert.equal((await call('POST', `/profiles/squai/proposals/${card.id}/undo`)).status, 200);
  assert.equal(ctx.workspace.files('squai').read('componentes', 'chip.html'), chip('Squai'));
  assert.equal(ctx.workspace.files(null).read('componentes', 'chip.html'), chip('General'));
});
