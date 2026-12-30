// Lo que la migración de la configuración anterior dejó por confirmar (#234) se resuelve en el chat, con confirmación.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SQUAI } from '../src/server/domain.ts';
import * as editorial from '../src/server/editorial.ts';
import { coordinadorResuelvePendientes } from '../src/server/workspace-updates/234-coordinador-resuelve-pendientes.ts';
import { scene } from './chat-support.ts';

const STRATEGY = '# Estrategia\n\n- **Pilares:** Precio justo\n';
const SHEET = '# Planos técnicos\n\nPrecio: 100 USD, vigente hasta el 2030-01-31.\n';
const TOOL = 'proponer_resolver_pendientes';
type Dato = { campo: string; valor: string; accion: 'enlazar' | 'descartar'; ficha: string };
const enlazar = (valor: string, ficha: string): Dato => ({ campo: 'Servicios', valor, accion: 'enlazar', ficha });
const descartar = (campo: string, valor: string): Dato => ({ campo, valor, accion: 'descartar', ficha: '' });

async function pending() {
  const base = await scene();
  const { ctx } = base;
  const files = ctx.workspace.profile('squai');
  files.write('bases', 'estrategia.md', STRATEGY, 'archivos');
  files.write('servicios', 'planos-tecnicos.md', SHEET, 'archivos');
  ctx.workspace.profile('ana').write('servicios', 'secreta.md', '# Secreta\n', 'archivos');
  ctx.workspace.setTaxonomy({ pillars: ['Obra limpia'], services: ['Planos', 'Foto A', 'Foto-A'], funnel: [], ctas: [], hooks: [], situations: [] }, 'archivos', SQUAI);
  editorial.migrateAll(ctx);
  const entryOf = (value: string) => editorial.balance(ctx, 'squai').entries.find((entry) => entry.value === value);
  const states = () => ['Obra limpia', 'Planos', 'Foto A', 'Foto-A'].map((value) => entryOf(value)?.state);
  assert.deepEqual(states(), ['pendiente', 'pendiente', 'pendiente', 'pendiente']);
  const ask = (...datos: Dato[]) => base.say('Resolvamos lo pendiente', [TOOL, { datos }]);
  return { ...base, files, entryOf, states, ask };
}

test('un nombre ambiguo se enlaza con la ficha elegida solo al confirmar, y reiniciar no lo deshace', async () => {
  const { ctx, files, entryOf, states, ask, cards, decide } = await pending();
  const path = await ask(enlazar('Planos', 'servicios/planos-tecnicos.md'));
  const [card] = await cards(path);
  assert.match(card.summary.detail, /Planos[\s\S]*servicios\/planos-tecnicos\.md/);
  assert.equal(entryOf('Planos')?.state, 'pendiente', 'proponer no resuelve nada');

  await decide(card.id, 'confirm');
  assert.equal((await cards(path))[0].status, 'confirmada');
  editorial.migrateAll(ctx);
  assert.deepEqual(states(), ['pendiente', 'migrado', 'pendiente', 'pendiente']);
  const sheet = entryOf('Planos')?.sheet;
  assert.deepEqual([sheet?.ref, sheet?.valid_until], ['servicios/planos-tecnicos.md', ['2030-01-31']]);
  assert.equal(files.read('servicios', 'planos-tecnicos.md'), SHEET);

  files.remove('servicios', 'planos-tecnicos.md');
  assert.equal(entryOf('Planos')?.state, 'pendiente', 'sin su ficha vuelve a quedar por confirmar');
});

test('dos nombres para una misma ficha se resuelven juntos, y cada uno queda como se decidió', async () => {
  const { states, ask, cards, decide } = await pending();
  const path = await ask(enlazar('Foto A', 'servicios/planos-tecnicos.md'), descartar('Servicios', 'Foto-A'));
  await decide((await cards(path))[0].id, 'confirm');
  assert.deepEqual(states(), ['pendiente', 'pendiente', 'migrado', 'omitido']);
});

test('un conflicto con la estrategia se descarta al confirmar y la estrategia no cambia; descartar la tarjeta lo deja pendiente', async () => {
  const { files, states, ask, cards, decide } = await pending();
  const first = await ask(descartar('Pilares', 'Obra limpia'));
  await decide((await cards(first))[0].id, 'discard');
  assert.equal(states()[0], 'pendiente');

  const second = await ask(descartar('Pilares', 'Obra limpia'));
  await decide((await cards(second))[0].id, 'confirm');
  assert.equal(states()[0], 'omitido');
  assert.equal(files.read('bases', 'estrategia.md'), STRATEGY);
});

test('un conflicto se aplica con un cambio confirmado en la estrategia, que lo saca de lo pendiente', async () => {
  const { states, agree } = await pending();
  await agree('Úsalo', ['proponer_cambio', { alcance: '', conflicto: '', cambios: [{ archivo: 'recursos:bases/estrategia.md', anterior: 'Precio justo', instruccion: 'Precio justo; Obra limpia', seccion: '', restaurar: 0, borrar: false }] }]);
  assert.equal(states()[0], 'omitido');
});

test('no se propone resolver lo que no está pendiente, una ficha que el perfil no tiene ni un conflicto como si fuera un servicio', async () => {
  const { ctx, results, ask, cards, states } = await pending();
  const cases: [RegExp, Dato[]][] = [
    [/no está pendiente/, [descartar('Servicios', 'Inventado')]],
    [/no tiene la ficha/, [enlazar('Planos', 'servicios/secreta.md')]],
    [/no tiene la ficha/, [enlazar('Planos', '')]],
    [/proponer_cambio/, [{ ...enlazar('Obra limpia', 'servicios/planos-tecnicos.md'), campo: 'Pilares' }]],
    [/una sola vez/, [descartar('Servicios', 'Planos'), enlazar('Planos', 'servicios/planos-tecnicos.md')]],
    [/Falta/, []],
  ];
  for (const [reason, datos] of cases) {
    assert.deepEqual(await cards(await ask(...datos)), []);
    assert.match(results.at(-1)!, reason);
  }
  editorial.revert(ctx, SQUAI);
  assert.deepEqual(await cards(await ask(descartar('Servicios', 'Planos'))), []);
  assert.deepEqual(states(), ['pendiente', 'pendiente', 'pendiente', 'pendiente']);
});

test('si el dato o su ficha cambiaron antes de confirmar, la propuesta vence y se conserva lo vigente', async () => {
  const { ctx, files, states, ask, cards, decide } = await pending();
  const one = await ask(enlazar('Planos', 'servicios/planos-tecnicos.md'));
  files.write('servicios', 'planos-tecnicos.md', `${SHEET}\nOtra condición.\n`, 'archivos');
  assert.equal((await decide((await cards(one))[0].id, 'confirm')).status, 409);
  assert.equal(states()[1], 'pendiente');

  const two = await ask(descartar('Pilares', 'Obra limpia'));
  editorial.discard(ctx, 'squai', { field: 'pillars', value: 'Obra limpia' });
  assert.equal((await decide((await cards(two))[0].id, 'confirm')).status, 409);
});

test('la actualización enseña al coordinador a abrir la estrategia y a resolver lo pendiente, sin perder lo que editó la persona', () => {
  let text = 'Recibes la estrategia, las fichas de servicio y las piezas del perfil, el hilo.\n\nHabla de usted.\n';
  const files = { read: () => text, write: (_path: string, next: string) => { text = next; } } as never;
  coordinadorResuelvePendientes.apply(files);
  assert.match(text, /Recibes dónde están la estrategia y las fichas de servicio, y las piezas del perfil/);
  assert.match(text, /Habla de usted\.[\s\S]*proponer_resolver_pendientes/);
  const once = text;
  coordinadorResuelvePendientes.apply(files);
  assert.equal(text, once);
});
