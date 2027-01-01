import type { DatabaseSync } from 'node:sqlite';
import type { PieceReport } from './domain.ts';

/**
 * Lo que se pidió en cada versión de una pieza y lo que contó quien la hizo. Va aparte de las versiones y de su carpeta para
 * que siga ahí cuando se borran, al salir la pieza en todos sus destinos.
 */
export const PIECE_REPORTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS piece_reports (
  item_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  asked TEXT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (item_id, version)
);
`;

export function createPieceReports(db: DatabaseSync, now: () => string) {
  return {
    /** Guarda el informe de una versión. El primero que se guarda es el que vale. */
    keep(item: string, { version, asked, text }: Pick<PieceReport, 'version' | 'asked' | 'text'>, at = now()): void {
      db.prepare('INSERT OR IGNORE INTO piece_reports (item_id, version, asked, text, created_at) VALUES (?, ?, ?, ?, ?)').run(item, version, asked, text, at);
    },
    /** Los de una pieza, del más nuevo al más viejo. */
    of: (item: string): PieceReport[] =>
      (db.prepare('SELECT version, asked, text, created_at AS at FROM piece_reports WHERE item_id = ? ORDER BY version DESC').all(item) as unknown as PieceReport[]).map((row) => ({ ...row })),
  };
}
