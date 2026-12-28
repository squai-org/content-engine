import type { DatabaseSync } from 'node:sqlite';
import type { Spec } from './domain.ts';
import { readSpec } from './preproduccion.ts';

/**
 * Lo que rodea a las notas de cada perfil: los hechos que esperan entrar en ellas, lo que la persona quitó, y cada vez que
 * Claude las ordenó. Las notas son archivos del workspace.
 */
export const MEMORY_SCHEMA = `
CREATE TABLE IF NOT EXISTS memory_facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL,
  item_id TEXT,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL,
  at TEXT NOT NULL,
  noted_at TEXT
);
CREATE INDEX IF NOT EXISTS memory_facts_waiting ON memory_facts (profile_id) WHERE noted_at IS NULL;
CREATE TABLE IF NOT EXISTS memory_drafts (
  item_id TEXT PRIMARY KEY,
  spec TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS memory_forgotten (
  profile_id TEXT NOT NULL,
  text TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (profile_id, text)
);
CREATE TABLE IF NOT EXISTS memory_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  changes TEXT NOT NULL,
  at TEXT NOT NULL,
  undone_at TEXT
);
CREATE TABLE IF NOT EXISTS memory_state (
  profile_id TEXT PRIMARY KEY,
  epoch INTEGER NOT NULL DEFAULT 0,
  tried_at TEXT,
  failed INTEGER NOT NULL DEFAULT 0
);
`;

/** Qué pasó con una pieza o con lo publicado. */
export type FactKind = 'correccion' | 'aprobada' | 'descartada' | 'metricas';
export type Fact = { id: number; item_id: string | null; kind: FactKind; detail: Record<string, unknown>; at: string };
/** Una nota antes y después de un orden; null si no existía o si se retiró. */
export type NoteChange = { name: string; before: string | null; after: string | null };
export type Batch = { id: number; summary: string; changes: NoteChange[]; at: string; undone_at: string | null };
/** Desde cuándo y hasta cuándo hay hechos sin anotar, y cómo salió el último intento. */
export type Waiting = { profile_id: string; first: string; last: string; tried_at: string | null; failed: boolean };

type Row = Record<string, unknown>;

export function createMemory(db: DatabaseSync, now: () => string) {
  const toBatch = (row: Row) => ({ ...row, changes: JSON.parse(String(row.changes)) }) as unknown as Batch;

  return {
    /** Aprobar otra vez lo mismo no es otro hecho. */
    record(profile: string, item: string | null, kind: FactKind, detail: Record<string, unknown>): void {
      const last = db.prepare('SELECT detail FROM memory_facts WHERE profile_id = ? AND item_id = ? AND kind = ? ORDER BY id DESC LIMIT 1').get(profile, item, kind) as Row | undefined;
      if (last?.detail === JSON.stringify(detail)) return;
      db.prepare('INSERT INTO memory_facts (profile_id, item_id, kind, detail, at) VALUES (?, ?, ?, ?, ?)').run(profile, item, kind, JSON.stringify(detail), now());
    },
    /** Los hechos que faltan por anotar, del más viejo al más nuevo. */
    facts: (profile: string, limit: number): Fact[] =>
      (db.prepare('SELECT id, item_id, kind, detail, at FROM memory_facts WHERE profile_id = ? AND noted_at IS NULL ORDER BY id LIMIT ?').all(profile, limit) as Row[])
        .map((row) => ({ ...row, detail: JSON.parse(String(row.detail)) }) as unknown as Fact),
    /** Lo que escribió el agente en una preproducción, hasta que la persona la aprueba o la descarta. */
    keepDraft: (item: string, spec: Spec) =>
      void db.prepare('INSERT INTO memory_drafts (item_id, spec) VALUES (?, ?) ON CONFLICT DO UPDATE SET spec = excluded.spec').run(item, JSON.stringify(spec)),
    takeDraft(item: string): Spec | null {
      const row = db.prepare('DELETE FROM memory_drafts WHERE item_id = ? RETURNING spec').get(item) as Row | undefined;
      return row ? readSpec(String(row.spec)) : null;
    },
    lastFact: (profile: string, kind: FactKind): string | null =>
      (db.prepare('SELECT MAX(at) AS at FROM memory_facts WHERE profile_id = ? AND kind = ?').get(profile, kind) as { at: string | null }).at,
    /** Si el perfil tiene o tuvo esa pieza. */
    knows: (profile: string, item: string): boolean =>
      !!db.prepare('SELECT 1 FROM items WHERE id = ?1 AND profile_id = ?2 UNION SELECT 1 FROM memory_facts WHERE item_id = ?1 AND profile_id = ?2').get(item, profile),
    waiting: (): Waiting[] =>
      (db.prepare(`SELECT f.profile_id, MIN(f.at) AS first, MAX(f.at) AS last, s.tried_at, COALESCE(s.failed, 0) AS failed
        FROM memory_facts f LEFT JOIN memory_state s ON s.profile_id = f.profile_id WHERE f.noted_at IS NULL GROUP BY f.profile_id`).all() as Row[])
        .map((row) => ({ ...row, failed: row.failed === 1 }) as unknown as Waiting),
    tried: (profile: string, failed: boolean) =>
      void db.prepare('INSERT INTO memory_state (profile_id, tried_at, failed) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET tried_at = excluded.tried_at, failed = excluded.failed').run(profile, now(), failed ? 1 : 0),

    /** Lo que la persona quitó de la memoria o de los aprendizajes. */
    forget(profile: string, texts: string[]): void {
      const insert = db.prepare('INSERT INTO memory_forgotten (profile_id, text, at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at');
      for (const text of texts) if (text.trim()) insert.run(profile, text.trim(), now());
    },
    /** Lo que la persona volvió a escribir deja de estar quitado. */
    recall(profile: string, texts: string[]): void {
      const remove = db.prepare('DELETE FROM memory_forgotten WHERE profile_id = ? AND text = ?');
      for (const text of texts) remove.run(profile, text);
    },
    forgotten: (profile: string): string[] =>
      (db.prepare('SELECT text FROM memory_forgotten WHERE profile_id = ? ORDER BY at DESC, rowid DESC').all(profile) as Row[]).map(({ text }) => String(text)),

    /** Cambia cuando algo sale de la memoria: una conversación que lo recibió no se retoma. */
    epoch: (profile: string): number => Number((db.prepare('SELECT epoch FROM memory_state WHERE profile_id = ?').get(profile) as Row | undefined)?.epoch ?? 0),
    advance: (profile: string) => void db.prepare('INSERT INTO memory_state (profile_id, epoch) VALUES (?, 1) ON CONFLICT DO UPDATE SET epoch = epoch + 1').run(profile),

    /** Guarda un orden y da por anotados los hechos que recibió. */
    settle(profile: string, facts: Fact[], batch: { summary: string; changes: NoteChange[] } | null): void {
      db.exec('BEGIN IMMEDIATE');
      try {
        const noted = db.prepare('UPDATE memory_facts SET noted_at = ? WHERE id = ?');
        for (const { id } of facts) noted.run(now(), id);
        if (batch) db.prepare('INSERT INTO memory_batches (profile_id, summary, changes, at) VALUES (?, ?, ?, ?)').run(profile, batch.summary, JSON.stringify(batch.changes), now());
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    /** Las veces que Claude ordenó las notas, de la más nueva a la más vieja. */
    batches: (profile: string, limit = 10): Batch[] =>
      (db.prepare('SELECT id, summary, changes, at, undone_at FROM memory_batches WHERE profile_id = ? ORDER BY id DESC LIMIT ?').all(profile, limit) as Row[]).map(toBatch),
    batch(profile: string, id: number): Batch | null {
      const row = db.prepare('SELECT id, summary, changes, at, undone_at FROM memory_batches WHERE profile_id = ? AND id = ?').get(profile, id) as Row | undefined;
      return row ? toBatch(row) : null;
    },
    undone: (id: number) => void db.prepare('UPDATE memory_batches SET undone_at = ? WHERE id = ?').run(now(), id),
  };
}
