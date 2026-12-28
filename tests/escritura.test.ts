/** Lo que muestra el chat mientras la respuesta se escribe: Markdown a medias y tiempo (#194). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeMarkdown, spent } from '../src/web/writing.ts';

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
