import type { DatabaseSync } from 'node:sqlite';
import type { CopyReport, CopyText, CopyVersion, Figure, Network, Publication } from './domain.ts';

/**
 * Las versiones del texto de cada canal de una pieza. `publications` lleva el texto de trabajo y dice cuál versión es;
 * aquí quedan todas, también las que ya no están en uso. Qué se puede cambiar y cuándo lo decide `lifecycle.ts`.
 */
export const COPY_SCHEMA = `
CREATE TABLE IF NOT EXISTS copy_versions (
  item_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  network TEXT NOT NULL,
  number INTEGER NOT NULL,
  copy TEXT NOT NULL,
  first_comment TEXT NOT NULL,
  base INTEGER,
  author TEXT NOT NULL,
  request TEXT NOT NULL DEFAULT '',
  assignment_id TEXT,
  figures TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (item_id, profile_id, network, number)
);
CREATE INDEX IF NOT EXISTS copy_versions_assignment ON copy_versions (assignment_id);
CREATE TABLE IF NOT EXISTS copy_reports (
  item_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  network TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  reading TEXT NOT NULL,
  report TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (item_id, profile_id, network, fingerprint)
);
`;

type Row = Record<string, unknown>;
export type NewCopy = CopyText & Pick<CopyVersion, 'base' | 'author' | 'request' | 'assignment_id'> & { figures?: Figure[] };
/** `inherited`: las declaró quien escribió una versión anterior, no la que se mira. */
export type Declared = { figures: Figure[]; inherited: boolean } | null;
type Destination = Pick<Publication, 'item_id' | 'profile_id' | 'network'>;

const HERE = 'item_id = ? AND profile_id = ? AND network = ?';
const key = ({ item_id, profile_id, network }: Destination) => [item_id, profile_id, network] as const;

/** Lo escrito antes de guardar versiones es la primera de su canal. */
export function firstCopies(db: DatabaseSync, item = ''): void {
  db.prepare(
    `INSERT INTO copy_versions (item_id, profile_id, network, number, copy, first_comment, author, created_at)
     SELECT item_id, profile_id, network, 1, copy, first_comment, 'agente', updated_at FROM publications
     WHERE copy_version IS NULL AND copy != '' AND (?1 = '' OR item_id = ?1)`,
  ).run(item);
  db.prepare("UPDATE publications SET copy_version = 1 WHERE copy_version IS NULL AND copy != '' AND (?1 = '' OR item_id = ?1)").run(item);
}

export function createCopies(db: DatabaseSync, now: () => string) {
  const versions = (where: string, ...values: string[]): (CopyVersion & { item_id: string })[] =>
    (db.prepare(`SELECT * FROM copy_versions WHERE ${where} ORDER BY created_at, rowid`).all(...values) as Row[])
      .map((row) => ({ ...row, figures: row.figures ? JSON.parse(String(row.figures)) : null }) as unknown as CopyVersion & { item_id: string });

  const find = (destination: Destination, number: number) => versions(HERE, ...key(destination)).find((version) => version.number === number) ?? null;

  return {
    ofItem: (item: string): CopyVersion[] => versions('item_id = ?', item).map(({ item_id: _item, ...version }) => version),
    ofAssignment: (assignment: string): (CopyVersion & { item_id: string }) | null => versions('assignment_id = ?', assignment)[0] ?? null,
    find,

    /** Si otra versión partió de esta: entonces ya no se reescribe. */
    continued: (destination: Destination, number: number): boolean => versions(HERE, ...key(destination)).some(({ base }) => base === number),

    /** Guarda una versión nueva sin ponerla en uso y devuelve su número. */
    add(destination: Destination, { copy, first_comment, base, author, request, assignment_id, figures }: NewCopy): number {
      firstCopies(db, destination.item_id);
      const { last } = db.prepare(`SELECT COALESCE(MAX(number), 0) AS last FROM copy_versions WHERE ${HERE}`).get(...key(destination)) as { last: number };
      db.prepare(
        `INSERT INTO copy_versions (item_id, profile_id, network, number, copy, first_comment, base, author, request, assignment_id, figures, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(...key(destination), last + 1, copy, first_comment, base, author, request, assignment_id, figures ? JSON.stringify(figures) : null, now());
      return last + 1;
    },

    /** Las cifras declaradas de una versión. Un cambio a mano conserva las de la versión de la que partió: `inherited`. */
    declared(destination: Destination, number: number | null): Declared {
      const saved = versions(HERE, ...key(destination));
      let version = saved.find((entry) => entry.number === number);
      for (let inherited = false; version; inherited = true) {
        if (version.figures) return { figures: version.figures, inherited };
        const { base, number: from } = version;
        version = base === null || base >= from ? undefined : saved.find((entry) => entry.number === base);
      }
      return null;
    },

    /** El último informe de esa misma lectura: el mismo texto y cuenta con los mismos documentos. */
    lastReport(destination: Destination, reading: string): CopyReport | null {
      const row = db.prepare(`SELECT report FROM copy_reports WHERE ${HERE} AND reading = ? ORDER BY rowid DESC LIMIT 1`).get(...key(destination), reading) as Row | undefined;
      return row ? (JSON.parse(String(row.report)) as CopyReport) : null;
    },

    keepReport(destination: Destination, reading: string, report: CopyReport): void {
      db.prepare('INSERT OR REPLACE INTO copy_reports (item_id, profile_id, network, fingerprint, reading, report, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(...key(destination), report.fingerprint, reading, JSON.stringify(report), now());
    },

    /** Reescribe una versión que la persona todavía está escribiendo. */
    rewrite(destination: Destination, number: number, { copy, first_comment }: CopyText): void {
      db.prepare(`UPDATE copy_versions SET copy = ?, first_comment = ? WHERE ${HERE} AND number = ?`).run(copy, first_comment, ...key(destination), number);
      db.prepare(`UPDATE publications SET copy = ?, first_comment = ?, updated_at = ? WHERE ${HERE}`).run(copy, first_comment, now(), ...key(destination));
    },

    /** Pone una versión como texto de trabajo del canal. Con `withdraw`, en el mismo paso retira su aprobación. */
    use(destination: Destination, number: number, withdraw: boolean): void {
      const version = find(destination, number) as CopyVersion;
      db.prepare(`UPDATE publications SET copy = ?, first_comment = ?, copy_version = ?, withdrawn = MAX(withdrawn, ?), updated_at = ? WHERE ${HERE}`).run(
        version.copy, version.first_comment, number, withdraw ? 1 : 0, now(), ...key(destination),
      );
    },
  };
}
