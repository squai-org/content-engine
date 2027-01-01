import type { DatabaseSync } from 'node:sqlite';
import type { ProviderSession } from './domain.ts';

/** Las sesiones del proveedor que continúa el agente de una pieza: una optimización que puede faltar, nunca la única copia del trabajo. */
export const SESSIONS_SCHEMA = `
CREATE TABLE IF NOT EXISTS piece_sessions (
  item_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  session_id TEXT NOT NULL,
  context TEXT NOT NULL,
  spent_usd REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (item_id, profile_id, agent)
);
`;

/** De quién es una sesión. Sin los tres datos no se encuentra: ninguna pasa a otra pieza ni a otro perfil. */
export type SessionOwner = { item_id: string; profile_id: string; agent: string };

/** Con qué se abrió una sesión. Empieza por cuántas veces se quitó algo de la memoria del perfil, para saber si recuerda algo de eso. */
export const contextMark = (epoch: number, fingerprint: string): string => `${epoch}:${fingerprint}`;
/** Si se abrió antes de la última vez que se quitó algo de la memoria. De las de antes de esta marca no se sabe. */
export const remembersRemoved = (epoch: number, { context }: Pick<ProviderSession, 'context'>): boolean => (context.includes(':') ? !context.startsWith(contextMark(epoch, '')) : epoch > 0);

const OWNED = 'item_id = ? AND profile_id = ? AND agent = ?';
const key = ({ item_id, profile_id, agent }: SessionOwner) => [item_id, profile_id, agent];

export function createSessions(db: DatabaseSync, now: () => string) {
  return {
    get(owner: SessionOwner): ProviderSession | null {
      const row = db.prepare(`SELECT session_id AS id, context, spent_usd FROM piece_sessions WHERE ${OWNED}`).get(...key(owner));
      return row ? ({ ...row } as ProviderSession) : null;
    },

    /** Guarda la sesión en curso. La que se retoma conserva lo que ya costó. */
    open(owner: SessionOwner, { id, context, spent_usd }: ProviderSession): void {
      db.prepare(
        `INSERT INTO piece_sessions (item_id, profile_id, agent, session_id, context, spent_usd, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (item_id, profile_id, agent) DO UPDATE SET session_id = excluded.session_id, context = excluded.context, spent_usd = excluded.spent_usd, updated_at = excluded.updated_at`,
      ).run(...key(owner), id, context, spent_usd, now());
    },

    spend(owner: SessionOwner, usd: number): void {
      db.prepare(`UPDATE piece_sessions SET spent_usd = spent_usd + ?, updated_at = ? WHERE ${OWNED}`).run(usd, now(), ...key(owner));
    },

    forget(owner: SessionOwner): void {
      db.prepare(`DELETE FROM piece_sessions WHERE ${OWNED}`).run(...key(owner));
    },

    /** Las de una pieza que terminó o que volvió a una versión anterior. */
    forgetPiece(item_id: string): void {
      db.prepare('DELETE FROM piece_sessions WHERE item_id = ?').run(item_id);
    },
  };
}
