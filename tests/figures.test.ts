import assert from 'node:assert/strict';
import { test } from 'node:test';
import { currentFigures } from '../src/server/domain.ts';
import { extractFigures, unsupportedFigures } from '../src/server/figures.ts';

const found = (text: string) => extractFigures(text).map(({ value, unit }) => `${value} ${unit}`);

test('extrae porcentajes, montos, "N veces", plazos, cantidades y años de experiencia', () => {
  assert.deepEqual(found('Ahorra un 20 % del tiempo y sube 35% la tasa, o 12 por ciento.'), [
    '20 porcentaje',
    '35 porcentaje',
    '12 porcentaje',
  ]);
  assert.deepEqual(found('Cuesta $1.200, USD 99, 500 dólares o 2 millones de pesos.'), [
    '1200 moneda',
    '99 moneda',
    '500 moneda',
    '2000000 moneda',
  ]);
  assert.deepEqual(found('Es 3 veces más rápido, 10x mejor.'), ['3 veces', '10 veces']);
  assert.deepEqual(found('En 15 minutos, 2 horas, 30 días, 8 semanas, 6 meses o 1 año.'), [
    '15 minutos',
    '2 horas',
    '30 días',
    '8 semanas',
    '6 meses',
    '1 años',
  ]);
  assert.deepEqual(found('Grupos de 15 personas, 300 clientes, 40 empresas, 1.500 estudiantes y 80 docentes.'), [
    '15 personas',
    '300 clientes',
    '40 empresas',
    '1500 estudiantes',
    '80 docentes',
  ]);
  assert.deepEqual(found('Con 10 años de experiencia.'), ['10 años']);
});

test('ignora conteos de lista, numeración de láminas, fechas y números sueltos', () => {
  assert.deepEqual(found('3 errores comunes. 5 pasos para delegar.'), []);
  assert.deepEqual(found('1/5\n01. Qué delegar\nLámina 2 de 7\nPaso 1: define la tarea.'), []);
  assert.deepEqual(found('El 26 de enero de 2026 empieza la cohorte.'), []);
});

test('normaliza el formato: espacios, separadores de miles, decimales y sinónimos de unidad', () => {
  const key = (text: string) => extractFigures(text).map(({ value, unit }) => `${value} ${unit}`)[0];
  assert.equal(key('20 %'), key('20%'));
  assert.equal(key('20 por ciento'), key('20%'));
  assert.equal(key('$1.200'), key('US$ 1,200'));
  assert.equal(key('1.200.000 pesos'), key('$1200000'));
  assert.equal(key('2,5 veces'), key('2.5x'));
  assert.equal(key('1 semana'), '1 semanas');
  assert.equal(key('300 alumnos'), key('300 estudiantes'));
  assert.equal(key('5 dias'), key('5 días'));
});

test('una cifra tiene respaldo si coinciden valor y categoría de unidad', () => {
  const sources = ['Grupos de hasta 15 personas.', 'Precio: USD 1.200.'];
  const unsupported = unsupportedFigures(['Somos 15 personas, cobramos $1,200 y duramos 15 semanas. Ahorra 20 %.'], sources);
  assert.deepEqual(
    unsupported.map((figure) => figure.text),
    ['15 semanas', '20 %'],
  );
  assert.deepEqual(unsupportedFigures(['20 % y luego 20%'], []).map((figure) => figure.text), ['20 %']);
});

test('el aviso de cifras es el de la versión actual de la pieza', () => {
  const event = (id: number, kind: string, detail = '') => ({ id, item_id: 'p', at: '', kind, detail });
  // Del más nuevo al más viejo, como los entrega el historial.
  assert.equal(currentFigures([event(3, 'propuesta', 'Versión 1'), event(2, 'cifras', '20 %'), event(1, 'creada')]), '20 %');
  assert.equal(
    currentFigures([event(5, 'ajustes', 'Más corto'), event(4, 'estado'), event(3, 'propuesta'), event(2, 'cifras', '20 %')]),
    null,
  );
  assert.equal(currentFigures([event(4, 'error', 'falló'), event(3, 'ajustes'), event(2, 'cifras', '3 veces')]), '3 veces');
  assert.equal(currentFigures([event(1, 'creada')]), null);
});
