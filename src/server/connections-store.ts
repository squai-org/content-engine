import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Account, Connection } from './domain.ts';

/** Las conexiones que se muestran en un hilo. `pending` guarda lo que autorizó la persona, con sus tokens, hasta que confirma la cuenta. */
export const CONNECTIONS_SCHEMA = `
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  network TEXT NOT NULL,
  state TEXT UNIQUE,
  state_until INTEGER NOT NULL DEFAULT 0,
  pending TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (message_id, network)
);
CREATE INDEX IF NOT EXISTS connections_conversation ON connections (conversation_id);
`;

type Row = Record<string, unknown>;
type Origin = Pick<Connection, 'profile_id' | 'conversation_id' | 'message_id' | 'network'>;

const toConnection = (row: Row) => ({ ...row, pending: row.pending ? JSON.parse(String(row.pending)) : null }) as unknown as Connection;

export function createConnections(db: DatabaseSync, now: () => string) {
  const find = (where: string, ...values: (string | number)[]) =>
    (db.prepare(`SELECT * FROM connections WHERE ${where} ORDER BY rowid`).all(...values) as Row[]).map(toConnection);

  return {
    /** La conexión, solo si es de ese perfil. */
    get: (profile: string, id: string): Connection | null => find('id = ? AND profile_id = ?', id, profile)[0] ?? null,
    ofState: (state: string): Connection | null => find('state = ?', state)[0] ?? null,
    ofConversation: (conversation: string): Connection[] => find('conversation_id = ?', conversation),

    /** Una por mensaje y red: un turno que se repite devuelve la que ya abrió. */
    open({ profile_id, conversation_id, message_id, network }: Origin): Connection {
      db.prepare(
        `INSERT INTO connections (id, profile_id, conversation_id, message_id, network, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (message_id, network) DO NOTHING`,
      ).run(randomUUID(), profile_id, conversation_id, message_id, network, now());
      return find('message_id = ? AND network = ?', message_id, network)[0];
    },

    /** La persona sale a autorizar: `state` identifica su vuelta y sirve una vez, hasta `until`. */
    leave(id: string, state: string, until: number): void {
      db.prepare('UPDATE connections SET state = ?, state_until = ?, pending = NULL, error = NULL WHERE id = ?').run(state, until, id);
    },

    /** Gasta la vuelta. False si ya se había usado. */
    spend(state: string): boolean {
      return db.prepare('UPDATE connections SET state_until = 0 WHERE state = ? AND state_until > 0').run(state).changes === 1;
    },

    /** Con qué quedó la vuelta: las cuentas que esperan a la persona o por qué no se pudo. Sin nada, quedó resuelta. */
    settle(id: string, { pending = null, error = null }: Partial<Pick<Connection, 'pending' | 'error'>> = {}): void {
      db.prepare('UPDATE connections SET pending = ?, error = ? WHERE id = ?').run(pending && JSON.stringify(pending), error, id);
    },

    /** El canal cambió: lo que esperaba confirmación o avisaba de un intento, en cualquier hilo del perfil, ya no aplica. */
    reset(profile: string, network: Connection['network']): void {
      db.prepare('UPDATE connections SET pending = NULL, error = NULL WHERE profile_id = ? AND network = ?').run(profile, network);
    },
  };
}
