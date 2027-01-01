/** Los días que enseña el Calendario, cómo se llama lo que se mira y en qué orden va un día. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byDay, cell, dayKey, daysOf, inOrder, spokenDay, titleOf } from '../src/web/agenda.ts';

test('un mes se ve en semanas enteras, de lunes a domingo', () => {
  const days = daysOf('mes', cell('2027-01-15')).map(dayKey);
  assert.deepEqual([days.length, days[0], days.at(-1)], [35, '2026-12-28', '2027-01-31']);
  // Febrero de 2027 empieza en lunes y cabe justo; mayo empieza en sábado y necesita seis.
  assert.equal(daysOf('mes', cell('2027-02-10')).length, 28);
  assert.equal(daysOf('mes', cell('2027-05-31')).length, 42);
  assert.deepEqual(daysOf('semana', cell('2027-01-03')).map(dayKey), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
});

test('el título dice el mes o la semana, sin repetir lo que comparten sus dos puntas', () => {
  assert.equal(titleOf('mes', cell('2027-01-15')), 'Enero 2027');
  assert.equal(titleOf('semana', cell('2027-01-06')), '4 a 10 ene 2027');
  assert.equal(titleOf('semana', cell('2027-03-31')), '29 mar a 4 abr 2027');
  assert.equal(titleOf('semana', cell('2026-12-31')), '28 dic 2026 a 3 ene 2027');
  // Donde no hay ancho, la semana va sin el año.
  assert.equal(titleOf('semana', cell('2026-12-31'), true), '28 dic a 3 ene');
  assert.equal(titleOf('mes', cell('2027-01-15'), true), 'Enero 2027');
});

test('cada pieza va en el día que marca su hora en la zona del servidor, por orden de salida', () => {
  const at = (id: string, scheduled_at: string | null) => ({ id, scheduled_at });
  // Las 02:30 UTC del 1 de enero todavía son el 31 de diciembre en Bogotá.
  const days = byDay([at('noche', '2028-01-01T02:30:00.000Z'), at('tarde', '2027-12-31T20:00:00.000Z'), at('sin fecha', null)], 'America/Bogota');
  assert.deepEqual([...days].map(([day, items]) => [day, items.map(({ id }) => id)]), [['2027-12-31', ['tarde', 'noche']]]);
});

test('los huecos libres van entre las piezas, a su hora', () => {
  const piece = { id: 'a', scheduled_at: '2027-01-04T20:00:00.000Z' };
  assert.deepEqual(inOrder([piece], ['2027-01-04T22:00:00.000Z', '2027-01-04T17:00:00.000Z']), [
    { at: '2027-01-04T17:00:00.000Z' },
    { at: '2027-01-04T20:00:00.000Z', item: piece },
    { at: '2027-01-04T22:00:00.000Z' },
  ]);
});

test('abrir el Calendario no crea un formato de fecha por pieza: eso trababa el toque', (t) => {
  let made = 0;
  t.mock.method(Intl, 'DateTimeFormat', new Proxy(Intl.DateTimeFormat, { construct: (real, args: [string, object]) => (made++, new real(...args)) }));
  // Una zona que nadie ha usado antes: lo de las otras pruebas ya está hecho.
  const pieces = Array.from({ length: 200 }, (_, n) => ({ scheduled_at: new Date(Date.UTC(2027, 0, 1, n)).toISOString() }));
  byDay(pieces, 'America/Lima');
  daysOf('mes', cell('2027-01-15')).forEach(spokenDay);
  assert.ok(made <= 3, `creó ${made} formatos`);
});
