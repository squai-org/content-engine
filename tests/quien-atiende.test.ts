// Qué agente hace cada encargo lo dice un documento del workspace, que se cambia desde el chat (#214).
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ASSIGNMENT_KINDS } from '../src/server/assignments.ts';
import { ATTENDANTS } from '../src/server/attendants.ts';
import { type Call, scene } from './chat-support.ts';

const DOCUMENT = 'sistema:manifiesto/encargos.md';
const change = (anterior: string, instruccion: string): Call => [
  'proponer_cambio',
  { alcance: 'los encargos', conflicto: '', cambios: [{ archivo: DOCUMENT, anterior, seccion: '', instruccion, restaurar: 0, borrar: false }] },
];
const order: Call = ['encargar_idea', { encargo: 'Una idea sobre inventario', referencias: [] }];

test('el documento de fábrica nombra todos los encargos, menos los de video: cada uno tiene su agente fijo', async () => {
  const { ctx } = await scene();
  const text = ctx.workspace.files(null).read('manifiesto', ATTENDANTS) ?? '';
  const named = [...text.matchAll(/^- ([a-z-]+): ([a-z-]+)$/gm)].map(([, kind, agent]) => [kind, agent]);
  assert.deepEqual(Object.fromEntries(named), { idea: 'planner', investigacion: 'planner', plan: 'planner', texto: 'productor', copy: 'productor', correccion: 'revisor' });
  const fixed = Object.entries(ASSIGNMENT_KINDS).filter(([kind]) => kind !== 'especialista' && !named.some(([name]) => name === kind));
  assert.deepEqual(fixed.map(([kind, { agent }]) => [kind, agent]).sort(), [
    ['corte-youtube', 'productor'], ['ficha-de-produccion', 'productor'], ['final-youtube', 'productor'], ['guion-youtube', 'productor'], ['resumen-de-video', 'explorador'],
  ]);
});

test('cambiar quién atiende un encargo desde el chat rige desde el siguiente, sin desplegar', async () => {
  const { ctx, say, agree } = await scene();
  const card = await agree('Que las ideas las piense el revisor', change('- idea: planner', '- idea: revisor'));
  assert.match(card.summary.title, /Quién atiende cada encargo/);
  assert.match(card.summary.detail, /todos los perfiles/);
  await say('Dame una idea', order);
  assert.deepEqual(ctx.store.listJobs().filter(({ action }) => action === 'encargo').map(({ agent }) => agent), ['revisor']);
});

test('si el agente no existe o el documento deja de decir quién atiende algo, el cambio se rechaza y sigue el anterior', async () => {
  const { ctx, results, call, say, cards } = await scene();
  const files = ctx.workspace.files(null);
  const before = files.read('manifiesto', ATTENDANTS);
  for (const [text, reason] of [['- idea: nadie', /«nadie», que no existe/], ['', /quién atiende «idea»/], ['- idea: revisor\n- idea: planner', /«idea» dos veces/], ['- idea: planner\n- baile: planner', /«baile»/]] as const) {
    assert.deepEqual(await cards(await say('Cámbialo', change('- idea: planner', text))), [], text);
    assert.match(results.at(-1) ?? '', reason);
  }
  // También desde la Biblioteca.
  assert.equal((await call('PUT', '/files/manifiesto/encargos.md', { content: before?.replace('idea: planner', 'idea: nadie') })).status, 400);
  assert.equal((await call('DELETE', '/files/manifiesto/encargos.md')).status, 400);
  assert.equal(files.read('manifiesto', ATTENDANTS), before);
  await say('Dame una idea', order);
  assert.equal(ctx.store.listJobs().find(({ action }) => action === 'encargo')?.agent, 'planner');
});

test('si el agente nombrado desaparece del disco, atiende el de fábrica', async () => {
  const { ctx, say, agree } = await scene();
  await agree('Que las ideas las piense el revisor', change('- idea: planner', '- idea: revisor'));
  rmSync(join(ctx.workspace.root, '.claude/agents/revisor.md'));
  await say('Dame una idea', order);
  assert.equal(ctx.store.listJobs().find(({ action }) => action === 'encargo')?.agent, 'planner');
});
