/** Qué envíos no saben el uno del otro dos bases, y cómo se pone al día un respaldo (#230). */
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { compare, type Comparison, settleSends } from '../src/server/conciliacion.ts';
import { createStore, type Store } from '../src/server/db.ts';
import type { Network, Publication, Status } from '../src/server/domain.ts';

type Sent = Partial<Record<Network, Publication['status'] | 'retirada'>>;

const put = (store: Store, id: string, status: Status, sent: Sent) => {
  for (const [network, value] of Object.entries(sent) as [Network, Publication['status'] | 'retirada'][]) {
    if (value === 'retirada') store.updatePublication(id, 'squai', network, { withdrawn: true });
    else store.updatePublication(id, 'squai', network, { status: value, ...(value === 'publicada' && { permalink: `https://${network}.test/1`, external_id: '1' }) });
  }
  store.setStatus(id, status, null);
};

/** Una pieza con dos destinos en un respaldo, y lo que pasó después en la base de ahora. */
function twins(before: [Status, Sent], after: (store: Store, id: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'ce-conciliar-'));
  const [now, backup] = ['ahora.db', 'respaldo.db'].map((name) => join(dir, name));
  const open = () => createStore(now, () => new Date('2027-01-05T15:00:00Z'));
  let store = open();
  const { id } = store.createItem({ title: 'Pieza', format: 'post', scheduled_at: '2027-01-05T15:00:00.000Z' }, [{ profile_id: 'squai', network: 'instagram' }, { profile_id: 'squai', network: 'linkedin' }]);
  put(store, id, ...before);
  store.close();
  copyFileSync(now, backup);
  store = open();
  after(store, id);
  store.close();
  const [current, other] = [new DatabaseSync(now), new DatabaseSync(backup)];
  const state = () => ({
    item: (other.prepare('SELECT status FROM items').get() as { status: string }).status,
    ...Object.fromEntries((other.prepare('SELECT network, status FROM publications').all() as { network: string; status: string }[]).map(({ network, status }) => [network, status])),
  });
  return { current, other, state };
}
const counts = ({ running: _, ...found }: Comparison) => Object.fromEntries(Object.entries(found).filter(([, list]) => list.length).map(([name, list]) => [name, list.map(({ network }) => network).toSorted()]));

const WAITING: [Status, Sent] = ['aprobada', {}];
const CASES: { name: string; before: [Status, Sent]; after: [Status, Sent]; found: object; settled: object }[] = [
  { name: 'salieron los dos', before: WAITING, after: ['publicada', { instagram: 'publicada', linkedin: 'publicada' }], found: { unknownToOther: ['instagram', 'linkedin'] }, settled: { item: 'publicada', instagram: 'publicada', linkedin: 'publicada' } },
  { name: 'uno salió y el otro falló', before: WAITING, after: ['error', { instagram: 'publicada', linkedin: 'error' }], found: { unknownToOther: ['instagram'], onlyOther: ['linkedin'] }, settled: { item: 'error', instagram: 'publicada', linkedin: 'error' } },
  { name: 'uno estaba por comprobar y el otro esperaba, y salieron', before: ['error', { instagram: 'por-comprobar' }], after: ['publicada', { instagram: 'publicada', linkedin: 'publicada' }], found: { unknownToOther: ['instagram', 'linkedin'] }, settled: { item: 'publicada', instagram: 'publicada', linkedin: 'publicada' } },
  { name: 'el respaldo se hizo a mitad del envío', before: ['publicando', { instagram: 'publicando' }], after: ['publicada', { instagram: 'publicada', linkedin: 'publicada' }], found: { unknownToOther: ['instagram', 'linkedin'] }, settled: { item: 'publicada', instagram: 'publicada', linkedin: 'publicada' } },
  { name: 'se pidió y no se sabe si salió', before: WAITING, after: ['error', { instagram: 'por-comprobar' }], found: { unknownToOther: ['instagram'], both: ['linkedin'], uncertain: ['instagram'] }, settled: { item: 'error', instagram: 'por-comprobar', linkedin: 'programada' } },
  { name: 'volvió a revisión', before: WAITING, after: ['revision', {}], found: { onlyOther: ['instagram', 'linkedin'] }, settled: { item: 'revision', instagram: 'programada', linkedin: 'programada' } },
  { name: 'se retiró un destino', before: WAITING, after: ['aprobada', { linkedin: 'retirada' }], found: { both: ['instagram'], onlyOther: ['linkedin'] }, settled: { item: 'aprobada', instagram: 'programada', linkedin: 'programada' } },
  { name: 'se aprobó y salió después', before: ['revision', {}], after: ['publicada', { instagram: 'publicada', linkedin: 'publicada' }], found: { unknownToOther: ['instagram', 'linkedin'] }, settled: { item: 'publicada', instagram: 'publicada', linkedin: 'publicada' } },
];

for (const { name, before, after, found, settled } of CASES) {
  test(`un respaldo no sabe lo que pasó después: ${name}`, () => {
    const { current, other, state } = twins(before, (store, id) => put(store, id, ...after));
    assert.deepEqual(counts(compare(current, other)), found);
    settleSends(current, other);
    assert.deepEqual(state(), settled);
    const left = compare(current, other);
    assert.deepEqual([left.unknownToOther, left.onlyOther], [[], []], 'ya no repite ni manda nada de más');
  });
}

test('una pieza que se borró después no sale del respaldo', () => {
  const { current, other, state } = twins(WAITING, (store, id) => store.deleteItem(id));
  assert.deepEqual(counts(compare(current, other)), { onlyOther: ['instagram', 'linkedin'] });
  settleSends(current, other);
  assert.equal(state().item, 'revision');
});

test('sin cambios, lo pendiente está en las dos y no se toca nada', () => {
  const { current, other, state } = twins(WAITING, () => {});
  assert.deepEqual(counts(compare(current, other)), { both: ['instagram', 'linkedin'] });
  assert.deepEqual(settleSends(current, other), []);
  assert.equal(state().item, 'aprobada');
});

test('lo que envió la otra también se ve, y se cuentan las ejecuciones de cada una', () => {
  const { current, other } = twins(WAITING, (store, id) => {
    put(store, id, 'publicada', { instagram: 'publicada', linkedin: 'publicada' });
    store.enqueue('produce', 'productor', id);
  });
  assert.deepEqual(counts(compare(other, current)), { unknownToCurrent: ['instagram', 'linkedin'] });
  assert.deepEqual(compare(current, other).running, { current: 1, other: 0 });
});

test('la versión del texto llega con el envío, y un respaldo de una versión anterior recibe lo que cabe', () => {
  const publish = (store: Store, id: string) => {
    const [publication] = store.listPublications(id);
    store.copies.use(publication, store.copies.add(publication, { copy: 'El que salió.', first_comment: '', base: null, author: 'persona', request: '', assignment_id: null }), false);
    put(store, id, 'publicada', { instagram: 'publicada', linkedin: 'publicada' });
  };
  const whole = twins(WAITING, publish);
  settleSends(whole.current, whole.other);
  const [{ copy }] = whole.other.prepare('SELECT v.copy FROM publications p JOIN copy_versions v ON v.item_id = p.item_id AND v.network = p.network AND v.number = p.copy_version').all() as { copy: string }[];
  assert.equal(copy, 'El que salió.');

  const old = twins(WAITING, publish);
  old.other.exec('ALTER TABLE publications DROP COLUMN external_id; ALTER TABLE publications DROP COLUMN submission; DROP TABLE copy_versions');
  settleSends(old.current, old.other);
  assert.deepEqual(old.state(), { item: 'publicada', instagram: 'publicada', linkedin: 'publicada' });
});
