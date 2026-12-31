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

/** Reintentar un envío que falló es aprobarlo otra vez, también si la pieza ya estaba aprobada por otro canal. */
const RETRIED = "(OLD.status = 'error' AND NEW.status = 'programada')";

const prune = `DELETE FROM copy_changes WHERE id <= (SELECT MAX(id) FROM copy_changes) - ${KEEP};`;

/**
 * Anota el cambio de los canales que cumplen `where` y les pone su número como revisión: nunca se repite, tampoco si el
 * canal se quita y vuelve.
 */
const revise = (where: string) => `
  INSERT INTO copy_changes (owner, item_id, profile_id, network)
    SELECT items.profile_id, items.id, publications.profile_id, publications.network FROM publications JOIN items ON items.id = publications.item_id WHERE ${where};
  UPDATE publications SET revision = COALESCE((SELECT MAX(id) FROM copy_changes AS change
    WHERE change.item_id = publications.item_id AND change.profile_id = publications.profile_id AND change.network = publications.network), revision)
    WHERE ${where};
  ${prune}`;

const SAME = 'publications.item_id = NEW.item_id AND publications.profile_id = NEW.profile_id AND publications.network = NEW.network';

/** La aprobación también está en el estado de la pieza. Mientras publica un canal, los demás siguen aprobados. */
const approved = (row: 'NEW' | 'OLD') => `(${row}.status IN ('aprobada', 'publicando'))`;
/** Los canales que salen, o dejan de salir, cuando la pieza se aprueba o deja de estarlo: ni los retirados, ni los que ya salieron o fallaron. */
const AFFECTED = "publications.item_id = NEW.id AND publications.withdrawn = 0 AND publications.status IN ('programada', 'esperando-reconexion')";

/** Con las columnas de `publications` ya completas. Se rehacen al abrir, por si cambió lo que miran. */
export function watchCopies(db: DatabaseSync): void {
  db.exec(`
DROP TRIGGER IF EXISTS copy_added;
DROP TRIGGER IF EXISTS copy_changed;
DROP TRIGGER IF EXISTS copy_removed;
DROP TRIGGER IF EXISTS copy_approved;
CREATE TRIGGER copy_added AFTER INSERT ON publications BEGIN ${revise(SAME)} END;
CREATE TRIGGER copy_changed AFTER UPDATE OF ${WATCHED.join(', ')}, status ON publications
  WHEN ${WATCHED.map((column) => `OLD.${column} IS NOT NEW.${column}`).join(' OR ')} OR ${RETRIED} BEGIN ${revise(SAME)} END;
CREATE TRIGGER copy_approved AFTER UPDATE OF status ON items
  WHEN ${approved('OLD')} <> ${approved('NEW')} BEGIN ${revise(AFFECTED)} END;
-- De una pieza que se está borrando no queda nada que anotar.
CREATE TRIGGER copy_removed AFTER DELETE ON publications BEGIN
  INSERT INTO copy_changes (owner, item_id, profile_id, network)
    SELECT profile_id, id, OLD.profile_id, OLD.network FROM items WHERE id = OLD.item_id;
  ${prune} END;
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
