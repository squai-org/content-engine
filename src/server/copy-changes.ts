/**
 * La revisión de escritura del texto de cada canal y el registro de sus cambios. La base de datos los lleva sola, en la
 * misma escritura: ninguna entrada puede cambiar un texto o su aprobación sin dejarlo dicho.
 */
import type { DatabaseSync } from 'node:sqlite';

/** Cuántos cambios se guardan. Quien se quedó más atrás vuelve a leer lo que mira. */
const KEEP = 1000;

export const COPY_CHANGES_SCHEMA = `
CREATE TABLE IF NOT EXISTS copy_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  item_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  network TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS copy_changes_owner ON copy_changes (owner, id);
`;

/** Lo que cambia la revisión: el texto en uso y si está aprobado, para qué salida y qué cuenta. */
const WATCHED = ['copy', 'first_comment', 'copy_version', 'withdrawn', 'assets', 'approved_account'];

/** Anota el cambio de un canal. De una pieza que se está borrando no queda nada que anotar. */
const note = (row: 'NEW' | 'OLD') => `
  INSERT INTO copy_changes (owner, item_id, profile_id, network)
    SELECT profile_id, id, ${row}.profile_id, ${row}.network FROM items WHERE id = ${row}.item_id;
  DELETE FROM copy_changes WHERE id <= (SELECT MAX(id) FROM copy_changes) - ${KEEP};`;

/** La revisión es el número del cambio: nunca se repite, tampoco si el canal se quita y vuelve. */
const revise = `
  UPDATE publications SET revision = (SELECT MAX(id) FROM copy_changes)
    WHERE item_id = NEW.item_id AND profile_id = NEW.profile_id AND network = NEW.network;`;

/** Con las columnas de `publications` ya completas. Se rehacen al abrir, por si cambió lo que miran. */
export function watchCopies(db: DatabaseSync): void {
  db.exec(`
DROP TRIGGER IF EXISTS copy_added;
DROP TRIGGER IF EXISTS copy_changed;
DROP TRIGGER IF EXISTS copy_removed;
CREATE TRIGGER copy_added AFTER INSERT ON publications BEGIN ${note('NEW')} ${revise} END;
CREATE TRIGGER copy_changed AFTER UPDATE OF ${WATCHED.join(', ')} ON publications
  WHEN ${WATCHED.map((column) => `OLD.${column} IS NOT NEW.${column}`).join(' OR ')} BEGIN ${note('NEW')} ${revise} END;
CREATE TRIGGER copy_removed AFTER DELETE ON publications BEGIN ${note('OLD')} END;
`);
}

/** Dónde cambió algo, sin decir qué. */
export type CopyChange = { id: number; item_id: string; profile_id: string; network: string };

export function createCopyChanges(db: DatabaseSync) {
  return {
    /** El último cambio, de cualquier perfil. */
    last: (): number => Number((db.prepare('SELECT COALESCE(MAX(id), 0) AS last FROM copy_changes').get() as { last: number }).last),

    /** Los cambios en las piezas del perfil después de `cursor`, en orden; null si entre medio pudo haber otros que ya no están. */
    after(owner: string, cursor: number): CopyChange[] | null {
      const { first, last } = db.prepare('SELECT COALESCE(MIN(id), 1) AS first, COALESCE(MAX(id), 0) AS last FROM copy_changes').get() as { first: number; last: number };
      if (cursor > last || cursor < first - 1) return null;
      return db.prepare('SELECT id, item_id, profile_id, network FROM copy_changes WHERE owner = ? AND id > ? ORDER BY id').all(owner, cursor) as CopyChange[];
    },
  };
}
