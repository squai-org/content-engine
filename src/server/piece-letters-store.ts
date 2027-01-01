import type { DatabaseSync } from 'node:sqlite';
import type { PieceLetter } from './domain.ts';

/** Lo que la persona le escribe a quien ya entregó una pieza, y lo que responde. `version`: la que tenía la pieza al escribirlo. */
export const PIECE_LETTERS_SCHEMA = `
CREATE TABLE IF NOT EXISTS piece_letters (
  key TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  job_id TEXT NOT NULL,
  text TEXT NOT NULL,
  status TEXT NOT NULL,
  answer TEXT,
  changes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS piece_letters_item ON piece_letters (item_id);
`;

type Row = Omit<PieceLetter, 'changes'> & { changes: number; item_id: string };

export function createPieceLetters(db: DatabaseSync, now: () => string) {
  const read = (where: string, value: string) =>
    (db.prepare(`SELECT key, item_id, version, text, status, answer, changes, created_at AS at FROM piece_letters WHERE ${where} ORDER BY rowid`).all(value) as unknown as Row[])
      .map(({ changes, ...row }) => ({ ...row, changes: !!changes }));
  return {
    add: ({ key, item_id, version, job_id, text }: { key: string; item_id: string; version: number; job_id: string; text: string }): void => {
      db.prepare("INSERT INTO piece_letters (key, item_id, version, job_id, text, status, created_at) VALUES (?, ?, ?, ?, ?, 'pendiente', ?)").run(key, item_id, version, job_id, text, now());
    },
    /** Las de una pieza, en orden. */
    of: (item: string): PieceLetter[] => read('item_id = ?', item).map(({ item_id: _, ...letter }) => letter),
    /** La que atiende una ejecución, con su pieza. */
    ofJob: (job: string): (PieceLetter & { item_id: string }) | null => read('job_id = ?', job)[0] ?? null,
    answer: (key: string, answer: string, changes: boolean): void => {
      db.prepare("UPDATE piece_letters SET status = 'respondido', answer = ?, changes = ? WHERE key = ?").run(answer, Number(changes), key);
    },
    /** Respondió, pero el cambio que pedía ya no se pudo hacer. */
    unapplied: (key: string, answer: string): void => {
      db.prepare("UPDATE piece_letters SET status = 'sin-aplicar', answer = ? WHERE key = ?").run(answer, key);
    },
    /** La ejecución que responde ahora en una pieza. */
    attending: (item: string): string | null => {
      const row = db.prepare("SELECT job_id FROM piece_letters WHERE item_id = ? AND status = 'pendiente'").get(item) as { job_id: string } | undefined;
      return row?.job_id ?? null;
    },
    fail: (key: string): void => {
      db.prepare("UPDATE piece_letters SET status = 'fallido' WHERE key = ? AND status = 'pendiente'").run(key);
    },
  };
}
