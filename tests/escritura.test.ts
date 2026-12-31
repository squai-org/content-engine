/** Lo que muestra el chat mientras la respuesta se escribe: Markdown a medias y tiempo (#194). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeMarkdown, glance, paragraphs, plain, spent } from '../src/web/writing.ts';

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

test('de un texto de cualquier largo se ve lo que cabe de un vistazo, sin marcas ni frases a medias', () => {
  const cases = {
    'Corto.': 'Corto.',
    '## Pilares\n\n- Inventario': 'Pilares',
    'Dos cosas quedaron **distintas**:\n\n- La foto.\n- El logo.': 'Dos cosas quedaron distintas',
    '- Con `código` y un [enlace](https://a.test)': 'Con código y un enlace',
    [`El fondo pasa a claro. ${'palabra '.repeat(30)}`]: 'El fondo pasa a claro.',
    ['palabra '.repeat(30)]: `${'palabra '.repeat(15).trim()}…`,
  };
  for (const [text, seen] of Object.entries(cases)) assert.equal(glance(text), seen, text);
});

test('dos textos dicen lo mismo aunque cambien sus marcas y sus líneas', () => {
  assert.equal(plain('**Uno**\n\n- Dos'), plain('Uno\nDos'));
  assert.notEqual(plain('Uno\nDos'), plain('Uno'));
});

test('un texto escrito en líneas las conserva como párrafos y no parte sus listas', () => {
  assert.equal(paragraphs('Trae:\n- Una\n- Dos\nY nada más.\n\nFin.'), 'Trae:\n\n- Una\n- Dos\n\nY nada más.\n\nFin.');
});
