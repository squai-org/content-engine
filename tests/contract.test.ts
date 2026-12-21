import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fromZonedInput, normalizeNewItem, toZonedInput, zonedToUtc } from '../src/server/domain.ts';
import { SQUAI_TAXONOMY } from '../src/server/workspace-updates/117-planificacion-y-taxonomia.ts';

const root = join(import.meta.dirname, '..');

test('el contrato que comparte la web no importa nada', () => {
  const source = readFileSync(join(root, 'src/server/domain.ts'), 'utf8');
  assert.doesNotMatch(source, /^\s*import\s/m);
});

test('la web solo importa del servidor el contrato', () => {
  const web = join(root, 'src/web');
  const files = readdirSync(web, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file));
  assert.ok(files.length > 5);
  for (const file of files) {
    const source = readFileSync(join(web, file), 'utf8');
    for (const [, path] of source.matchAll(/from '((?:\.\.\/)+server\/[^']+)'/g)) {
      assert.match(path, /^(\.\.\/)+server\/domain\.ts$/, `${file} importa ${path}`);
    }
  }
});

test('las fechas de la web van y vuelven por la zona del servidor', () => {
  const cases: [string, string, string][] = [
    ['America/Bogota', '2026-11-17T17:00:00.000Z', '2026-11-17T12:00'],
    ['America/Bogota', '2026-11-18T03:30:00.000Z', '2026-11-17T22:30'],
    ['Europe/Madrid', '2026-01-15T11:30:00.000Z', '2026-01-15T12:30'],
    ['Europe/Madrid', '2026-07-15T10:30:00.000Z', '2026-07-15T12:30'],
    // El día del cambio de horario, antes y después del salto.
    ['Europe/Madrid', '2026-03-29T00:30:00.000Z', '2026-03-29T01:30'],
    ['Europe/Madrid', '2026-03-29T01:30:00.000Z', '2026-03-29T03:30'],
    ['Europe/Madrid', '2026-10-25T11:00:00.000Z', '2026-10-25T12:00'],
  ];
  for (const [timezone, iso, input] of cases) {
    assert.equal(toZonedInput(iso, timezone), input, `${iso} en ${timezone}`);
    assert.equal(fromZonedInput(input, timezone), iso, `${input} en ${timezone}`);
  }
  assert.equal(zonedToUtc('2026-03-29', '12:00', 'Europe/Madrid').toISOString(), '2026-03-29T10:00:00.000Z');
  // Una hora que no existe (el reloj salta) se corre hacia adelante, sin cambiar de día.
  assert.equal(zonedToUtc('2026-03-08', '02:30', 'America/New_York').toISOString(), '2026-03-08T07:30:00.000Z');
  assert.equal(zonedToUtc('2026-03-29', '02:30', 'Europe/Madrid').toISOString(), '2026-03-29T01:30:00.000Z');
  assert.equal(zonedToUtc('2026-09-06', '00:30', 'America/Santiago').toISOString(), '2026-09-06T04:30:00.000Z');
  // Una hora que se repite (el reloj retrocede) toma el primer instante.
  assert.equal(zonedToUtc('2026-11-01', '01:30', 'America/New_York').toISOString(), '2026-11-01T05:30:00.000Z');
  assert.equal(zonedToUtc('2026-10-25', '02:30', 'Europe/Madrid').toISOString(), '2026-10-25T00:30:00.000Z');
  assert.equal(toZonedInput(null, 'Europe/Madrid'), '');
  assert.equal(fromZonedInput('', 'Europe/Madrid'), null);
});

test('una pieza nueva se normaliza igual venga de donde venga', () => {
  const ok = normalizeNewItem(
    { title: '  Hola ', format: 'video', scheduled_at: '2026-11-17T12:00:00-05:00', cta: 3, hook: ' Creencia corregida ', situation: 'Otra' },
    SQUAI_TAXONOMY,
  );
  assert.deepEqual(ok, {
    ok: true,
    item: {
      title: 'Hola',
      message: '',
      pillar: '',
      format: 'reel',
      service: '',
      funnel: '',
      cta: '',
      hook: 'Creencia corregida',
      situation: '',
      scheduled_at: '2026-11-17T17:00:00.000Z',
      first_comment: '',
      keep_visible: '',
      story_material: 'foto',
      voiceover: false,
    },
  });
  const bare = normalizeNewItem({ title: 'Sin más', scheduled_at: null }, SQUAI_TAXONOMY);
  assert.ok(bare.ok && bare.item.format === 'post' && bare.item.scheduled_at === null);
  const field = (input: unknown) => {
    const result = normalizeNewItem(input, SQUAI_TAXONOMY);
    return result.ok ? null : result.field;
  };
  assert.equal(field(null), 'title');
  assert.equal(field({ title: ' ' }), 'title');
  assert.equal(field({ title: 'x', format: 'Infografía' }), 'format');
  assert.equal(field({ title: 'x', scheduled_at: 'mañana' }), 'scheduled_at');
  assert.equal(field({ title: 'x', scheduled_at: 5 }), 'scheduled_at');
});

test('las vistas largas de un perfil se desplazan dentro de su propio contenedor', () => {
  const source = readFileSync(join(root, 'src/web/views/ProfileTaxonomy.tsx'), 'utf8');
  assert.match(source, /return \(\s*<div className="scroll">/, 'Taxonomía va dentro de .scroll para llegar a su último campo');
  const styles = readFileSync(join(root, 'src/web/styles.css'), 'utf8');
  assert.match(styles, /\.scroll \{[^}]*overflow-y: auto/);
  assert.match(styles, /:is\(input, select, textarea\):disabled/);
  assert.match(styles, /\[aria-invalid='true'\]/);
});
