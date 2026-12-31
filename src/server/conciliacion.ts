/**
 * Qué envíos de una base no conoce otra. Sirve antes de reanudar un solo programador (que dos instalaciones no publiquen
 * lo mismo) y antes de arrancar un respaldo, que no sabe lo que salió después de hacerse y lo repetiría. No abre la app
 * ni habla con las redes: solo compara dos `content.db`.
 */
import type { DatabaseSync } from 'node:sqlite';

/** Lo que ya salió, o pudo salir. */
const SENT = ['publicada', 'por-comprobar', 'publicando'];
const WAITING = ['programada', 'esperando-reconexion'];

type Row = Record<string, string | number | null>;
/** El destino de una pieza en una base. */
export type Send = { item: string; title: string; profile: string; network: string; status: string; at: string | null; link: string | null; id: string | null };
export type Comparison = {
  /** Salió, o pudo salir, en `current` y `other` lo tiene por enviar: lo repetiría. */
  repeated: Send[];
  /** Los dos lo van a enviar. */
  both: Send[];
  /** Se le pidió a la red y no se sabe si salió, en cualquiera de las dos. */
  uncertain: Send[];
  /** Ejecuciones en cola o corriendo de cada una. */
  running: { current: number; other: number };
};

const keyOf = ({ item, profile, network }: Send) => `${item} ${profile}/${network}`;

/** Los destinos con envío hecho o pendiente. Una base de antes no tiene todas las columnas. */
function sends(db: DatabaseSync): Send[] {
  const items = new Map((db.prepare('SELECT * FROM items').all() as Row[]).map((row) => [row.id, row]));
  return (db.prepare('SELECT * FROM publications').all() as Row[]).flatMap((row) => {
    const item = items.get(row.item_id);
    if (!item) return [];
    const waits = WAITING.includes(String(row.status)) && !row.withdrawn && (item.status === 'aprobada' || item.status === 'publicando');
    if (!waits && !SENT.includes(String(row.status))) return [];
    return [{
      item: String(row.item_id), title: String(item.title), profile: String(row.profile_id), network: String(row.network), status: String(row.status),
      at: (waits ? item.scheduled_at : row.published_at ?? row.updated_at) as string | null, link: row.permalink as string | null, id: (row.external_id ?? null) as string | null,
    }];
  });
}

const running = (db: DatabaseSync) => Number((db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running')").get() as Row).n);

export function compare(current: DatabaseSync, other: DatabaseSync): Comparison {
  const [mine, theirs] = [sends(current), sends(other)];
  const pending = new Set(theirs.filter(({ status }) => WAITING.includes(status)).map(keyOf));
  return {
    repeated: mine.filter((send) => SENT.includes(send.status) && pending.has(keyOf(send))),
    both: mine.filter((send) => WAITING.includes(send.status) && pending.has(keyOf(send))),
    uncertain: [...new Map([...theirs, ...mine].filter(({ status }) => status === 'por-comprobar' || status === 'publicando').map((send) => [keyOf(send), send])).values()],
    running: { current: running(current), other: running(other) },
  };
}

/** Le anota a `other`, detenida, lo que salió en `current` y ella iba a repetir. Las dos con el mismo esquema: es para un respaldo. */
export function settleSends(current: DatabaseSync, other: DatabaseSync): Send[] {
  const { repeated } = compare(current, other);
  const copy = (table: string, where: string, ids: string[], columns: string[]) => {
    const row = current.prepare(`SELECT ${columns.join(', ')} FROM ${table} WHERE ${where}`).get(...ids) as Row;
    other.prepare(`UPDATE ${table} SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE ${where}`).run(...columns.map((column) => row[column]), ...ids);
  };
  other.exec('BEGIN IMMEDIATE');
  try {
    for (const { item, profile, network } of repeated) {
      copy('publications', 'item_id = ? AND profile_id = ? AND network = ?', [item, profile, network],
        ['status', 'permalink', 'error', 'attempts', 'updated_at', 'published_account', 'published_at', 'external_id', 'submission', 'assets', 'copy', 'first_comment', 'copy_version']);
      copy('items', 'id = ?', [item], ['status', 'error', 'scheduled_at', 'finished_at', 'updated_at']);
    }
    other.exec('COMMIT');
  } catch (error) {
    other.exec('ROLLBACK');
    throw error;
  }
  return repeated;
}
