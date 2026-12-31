/** Lo que muestra el chat mientras la respuesta se escribe: Markdown a medias y tiempo (#194). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeMarkdown, opening, spent, statements } from '../src/web/writing.ts';

test('el Markdown a medias no deja ver sus marcas', () => {
  const cases = {
    'Falta **produ': 'Falta **produ**',
    'Falta **producir ': 'Falta **producir**',
    'Falta **producir*': 'Falta **producir**',
    'Falta **': 'Falta ',
    'Usa `npm': 'Usa `npm`',
    'Mira [la gu': 'Mira ',
    'Mira [la guía]': 'Mira ',
    'Mira [la guía](https://ej': 'Mira ',
    'Mira [la guía](https://ejemplo.com)': 'Mira [la guía](https://ejemplo.com)',
    '**Hecho**\n\n- Uno\n- **Do': '**Hecho**\n\n- Uno\n- **Do**',
    'Texto ya **completo**.': 'Texto ya **completo**.',
    '': '',
  };
  for (const [partial, shown] of Object.entries(cases)) assert.equal(closeMarkdown(partial), shown, partial);
});

test('el tiempo se lee en segundos y minutos', () => {
  assert.deepEqual([0, 12, 60, 65, 125].map(spent), ['0 s', '12 s', '1 min', '1 min 5 s', '2 min 5 s']);
});

test('de un texto largo se ve el comienzo, y lo que anuncia si termina en dos puntos', () => {
  assert.equal(opening('Corto.\nEn dos líneas.'), 'Corto.\nEn dos líneas.');
  assert.equal(opening('El fondo pasa a claro.\n\nUno\nDos\nTres'), 'El fondo pasa a claro.');
  assert.equal(opening('Dos cosas quedaron distintas:\n\n- La foto.\n- El logo.\n\nLo demás sigue igual.'), 'Dos cosas quedaron distintas:\n- La foto.\n- El logo.');
  assert.equal(opening('palabra '.repeat(60)).at(-1), '…');
});

test('de un texto hecho de frases no se pierde la última', () => {
  const lines = Array.from({ length: 20 }, (_, index) => `Frase ${index + 1}.`);
  assert.deepEqual(statements(lines.join('\n')).split('\n'), [...lines.slice(0, 6), '…', 'Frase 20.']);
});
