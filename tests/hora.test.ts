import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSchedule } from '../src/server/domain.ts';

const zone = 'Europe/Madrid';
const now = new Date('2026-12-23T12:00:00Z');
const read = (date: string, time: string, saved?: string | null) => readSchedule(date, time, zone, now, saved);

test('la hora local se guarda como el instante de la zona, aunque en UTC caiga otro día', () => {
  assert.deepEqual(read('2027-01-15', '00:00', null), { at: '2027-01-14T23:00:00.000Z' });
  assert.deepEqual(read('2027-01-15', '23:59', null), { at: '2027-01-15T22:59:00.000Z' });
});

test('sin fecha y sin hora no se programa; con una sola de las dos no se guarda nada', () => {
  assert.deepEqual(read('', '', '2027-01-15T10:00:00.000Z'), { at: null });
  for (const [date, time] of [['2027-01-15', ''], ['', '10:00']]) {
    assert.match(read(date, time, null).error ?? '', /la fecha y la hora/);
  }
});

test('una hora que el cambio de horario se salta no se corre: es un error', () => {
  assert.match(read('2027-03-28', '02:30', null).error ?? '', /no existe/);
});

test('una hora que se repite avisa y usa la primera', () => {
  const result = read('2027-10-31', '02:30', null);
  assert.equal(result.at, '2027-10-31T00:30:00.000Z');
  assert.match(result.warning ?? '', /dos veces/);
});

test('sin tocar la hora, el instante guardado no se mueve: ni la segunda vuelta ni los segundos', () => {
  assert.equal(read('2027-10-31', '02:30', '2027-10-31T01:30:00.000Z').at, '2027-10-31T01:30:00.000Z');
  assert.equal(read('2027-01-15', '11:00', '2027-01-15T10:00:42.000Z').at, '2027-01-15T10:00:42.000Z');
});

test('una pieza guardada no pasa a una hora pasada; la que ya la tenía solo avisa', () => {
  assert.match(read('2026-01-15', '10:00', null).error ?? '', /ya pasó/);
  const kept = read('2026-01-15', '10:00', '2026-01-15T09:00:00.000Z');
  assert.equal(kept.error, undefined);
  assert.match(kept.warning ?? '', /ya pasó/);
});

test('una pieza nueva en un día pasado avisa y se puede crear como idea', () => {
  const result = read('2026-01-15', '10:00');
  assert.equal(result.at, '2026-01-15T09:00:00.000Z');
  assert.match(result.warning ?? '', /ya pasó/);
});
