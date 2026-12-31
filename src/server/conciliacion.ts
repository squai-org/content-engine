/**
 * Qué envíos no saben el uno del otro dos `content.db`. Sirve antes de dejar un solo programador y antes de arrancar un
 * respaldo, que no sabe lo que salió ni lo que se canceló después de hacerse. No abre la app ni habla con las redes. Tolera
 * una base de una versión anterior, a la que le faltan columnas.
 */
import type { DatabaseSync } from 'node:sqlite';
import { isSent, type Network, type Publication, type Status } from './domain.ts';

type Row = Record<string, string | number | null>;
/** Un destino de una pieza, con lo que hace falta para reconocerlo. */
export type Destination = Pick<Publication, 'item_id' | 'profile_id' | 'network' | 'status' | 'permalink'> & { external_id: string | null; title: string; at: string | null; waits: boolean };
export type Comparison = {
  /** Salió, o pudo salir, en la de ahora, y la otra no lo sabe. */
  unknownToOther: Destination[];
  /** Lo mismo al revés. */
  unknownToCurrent: Destination[];
  /** Los dos lo enviarían: solo puede arrancar una. */
  both: Destination[];
  /** Solo la otra lo enviaría: en la de ahora se borró, se retiró o volvió a revisión, o nunca existió. */
  onlyOther: Destination[];
  /** Se le pidió a la red y ninguna sabe si salió. */
  uncertain: Destination[];
  /** Ejecuciones en cola o corriendo. */
  running: { current: number; other: number };
};

const keyOf = ({ item_id, profile_id, network }: Destination) => `${item_id} ${profile_id}/${network}`;

function destinations(db: DatabaseSync): Map<string, Destination> {
  const items = new Map((db.prepare('SELECT * FROM items').all() as Row[]).map((row) => [row.id, row]));
  const found = (db.prepare('SELECT * FROM publications').all() as Row[]).flatMap((row): Destination[] => {
    const item = items.get(row.item_id);
    if (!item) return [];
    const status = row.status as Publication['status'];
    // Una pieza con error vuelve a aprobada cuando se resuelve el destino que falló, y entonces sale lo que esperaba.
    const goes = (['aprobada', 'publicando', 'error'] as Status[]).includes(item.status as Status);
    return [{
      item_id: String(row.item_id), profile_id: String(row.profile_id), network: row.network as Network, status, title: String(item.title),
      permalink: row.permalink as string | null, external_id: (row.external_id ?? null) as string | null,
      at: (isSent({ status }) ? row.published_at ?? row.updated_at : item.scheduled_at) as string | null,
      waits: goes && !row.withdrawn && (status === 'programada' || status === 'esperando-reconexion'),
    }];
  });
  return new Map(found.map((destination) => [keyOf(destination), destination]));
}

/** Lo que `known` tiene enviado y `other`, con ese mismo destino, no. */
const missing = (known: Map<string, Destination>, other: Map<string, Destination>) =>
  [...known].flatMap(([key, sent]) => {
    const twin = other.get(key);
    return isSent(sent) && twin && twin.status !== 'publicada' && twin.status !== sent.status ? [sent] : [];
  });

const running = (db: DatabaseSync) => Number((db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running')").get() as Row).n);

export function compare(current: DatabaseSync, other: DatabaseSync): Comparison {
  const [here, there] = [destinations(current), destinations(other)];
  const waiting = [...there].filter(([, { waits }]) => waits);
  const unsure = ({ status }: Destination) => status === 'por-comprobar' || status === 'publicando';
  return {
    unknownToOther: missing(here, there),
    unknownToCurrent: missing(there, here),
    both: waiting.filter(([key]) => here.get(key)?.waits).map(([, destination]) => destination),
    onlyOther: waiting.filter(([key]) => { const twin = here.get(key); return !twin || (!twin.waits && !isSent(twin)); }).map(([, destination]) => destination),
    uncertain: [...new Map([...there, ...here])].filter(([key, destination]) => unsure(destination) && there.get(key)?.status !== 'publicada' && here.get(key)?.status !== 'publicada').map(([, destination]) => destination),
    running: { current: running(current), other: running(other) },
  };
}

/** De qué conversación salió la pieza: un respaldo puede no tenerla. */
const OWN = ['conversation_id', 'message_id'];
const columnsOf = (db: DatabaseSync, table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(({ name }) => name);

/**
 * Pone en un respaldo detenido de la misma instalación las piezas cuyos envíos cambiaron después de hacerlo, enteras: con todos
 * sus destinos y textos, porque el estado de la pieza sale de todos ellos. La que ya no existe vuelve a revisión, sin salir.
 */
export function settleSends(current: DatabaseSync, other: DatabaseSync): Destination[] {
  const { unknownToOther, onlyOther } = compare(current, other);
  const changed = [...unknownToOther, ...onlyOther];
  const copy = (table: string, key: string, id: string) => {
    const kept = columnsOf(other, table);
    const columns = columnsOf(current, table).filter((column) => kept.includes(column) && !OWN.includes(column));
    if (!columns.length) return;
    const rows = current.prepare(`SELECT ${columns.join(', ')} FROM ${table} WHERE ${key} = ?`).all(id) as Row[];
    if (table === 'items') {
      for (const row of rows) other.prepare(`UPDATE items SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE id = ?`).run(...columns.map((column) => row[column]), id);
      return;
    }
    other.prepare(`DELETE FROM ${table} WHERE ${key} = ?`).run(id);
    const insert = other.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
    for (const row of rows) insert.run(...columns.map((column) => row[column]));
  };
  other.exec('BEGIN IMMEDIATE');
  try {
    for (const id of new Set(changed.map(({ item_id }) => item_id))) {
      if (!current.prepare('SELECT 1 FROM items WHERE id = ?').get(id)) {
        other.prepare("UPDATE items SET status = 'revision' WHERE id = ?").run(id);
        continue;
      }
      copy('items', 'id', id);
      copy('publications', 'item_id', id);
      copy('copy_versions', 'item_id', id);
    }
    other.exec('COMMIT');
  } catch (error) {
    other.exec('ROLLBACK');
    throw error;
  }
  return changed;
}
