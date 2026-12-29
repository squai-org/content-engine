// La lista de límites dice dónde está cada uno y por qué. Si el código cambia de nombre o alguien agrega uno sin motivo, falla.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const REASONS = ['Seguridad', 'Permiso', 'Costo', 'Técnico'];
const document = readFileSync('docs/limites-de-los-agentes.md', 'utf8').replaceAll('\r\n', '\n');
const [current, pending] = document.split('## Sin motivo de los cuatro');
const rows = (text: string) => [...text.matchAll(/^\| (?!Límite|---)(.+) \|$/gm)].map(([, row]) => row.split(' | '));

test('cada límite tiene uno de los cuatro motivos y está donde dice', () => {
  const listed = rows(current);
  assert.ok(listed.length > 25);
  for (const [limit, place, reason] of listed) {
    assert.ok(REASONS.some((valid) => reason?.startsWith(valid)), `${limit}: ${reason}`);
    exists(limit, place);
  }
});

test('lo que no tiene motivo está en la lista de pendientes, con su lugar', () => {
  assert.ok(rows(pending).length > 0);
  for (const [limit, place] of rows(pending)) exists(limit, place);
});

function exists(limit: string, place: string) {
  const [, file, name] = /^`([^`]+)` · `([^`]+)`$/.exec(place) ?? [];
  assert.ok(file, `${limit}: ${place}`);
  assert.ok(readFileSync(file, 'utf8').toLowerCase().includes(name.toLowerCase()), `${limit}: ${name} no está en ${file}`);
}

test('todo tope con nombre de los módulos que hablan con los agentes está en la lista', () => {
  const files = ['agents', 'claude', 'laminas', 'recientes', 'queue', 'assignments', 'chat', 'memory-run', 'memory-notes', 'memory-facts'];
  // No limitan a un agente: recortan lo que se registra o se muestra, son datos del proveedor, o van en la fila de otro del mismo módulo.
  const other = ['MAX_RESULT_CHARS', 'MAX_READING_CHARS', 'CANCEL_WAIT_MS', 'MAX_TITLE', 'MAX_REFS', 'MAX_PUBLISHED', 'MAX_PIECES', 'MAX_WORK', 'ASSIGNMENT_MINUTES', 'TURN_MINUTES', 'MAX_FORGOTTEN', 'QUIET_MS', 'MAX_WAIT_MS', 'MAX_MEASURED', 'SHORT_CACHE_MINUTES', 'LONG_CACHE_MINUTES'];
  for (const file of files) {
    const source = readFileSync(`src/server/${file}.ts`, 'utf8');
    for (const [, name] of source.matchAll(/^(?:export )?const ([A-Z][A-Z_]+) = [\d(]/gm)) {
      assert.ok(document.includes(`\`${name}\``) || other.includes(name), `${name} de ${file}.ts no está en docs/limites-de-los-agentes.md`);
    }
  }
});
