import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Routine } from './domain.ts';

/** Las rutinas de cada perfil: cuándo despierta el coordinador y para qué. Solo nacen y cambian con una confirmación. */
export const ROUTINES_SCHEMA = `
CREATE TABLE IF NOT EXISTS routines (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  name TEXT NOT NULL,
  goal TEXT NOT NULL,
  days TEXT NOT NULL,
  time TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  since TEXT NOT NULL,
  conversation_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS routines_profile ON routines (profile_id);
`;

type Row = Record<string, unknown>;
type Settings = Pick<Routine, 'name' | 'goal' | 'days' | 'time'>;

const toRoutine = (row: Row) => ({ ...row, days: JSON.parse(String(row.days)), enabled: !!row.enabled }) as unknown as Routine;

export function createRoutines(db: DatabaseSync, now: () => string) {
  const read = (where: string, ...values: string[]) =>
    (db.prepare(`SELECT * FROM routines WHERE ${where} ORDER BY rowid`).all(...values) as Row[]).map(toRoutine);
  return {
    list: (profile: string): Routine[] => read('profile_id = ?', profile),
    /** La rutina, solo si es de ese perfil. */
    get: (profile: string, id: string): Routine | null => read('id = ? AND profile_id = ?', id, profile)[0] ?? null,
    active: (): Routine[] => read('enabled = 1'),

    create(profile: string, { name, goal, days, time }: Settings): string {
      const id = randomUUID();
      const at = now();
      db.prepare('INSERT INTO routines (id, profile_id, name, goal, days, time, since, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, profile, name, goal, JSON.stringify(days), time, at, at,
      );
      return id;
    },
    /** Lo que ya pasó con el horario anterior no vuelve a tocar con el nuevo. */
    change(id: string, { name, goal, days, time }: Settings): void {
      db.prepare('UPDATE routines SET name = ?, goal = ?, days = ?, time = ?, since = ? WHERE id = ?').run(name, goal, JSON.stringify(days), time, now(), id);
    },
    /** Al reanudar, lo que tocaba durante la pausa no se recupera. */
    enable(id: string, enabled: boolean): void {
      db.prepare('UPDATE routines SET enabled = ?, since = ? WHERE id = ? AND enabled <> ?').run(enabled ? 1 : 0, now(), id, enabled ? 1 : 0);
    },
    /** Ya corrió: guarda el hilo donde habla el coordinador. */
    ran(id: string, conversation: string): void {
      db.prepare('UPDATE routines SET since = ?, conversation_id = ? WHERE id = ?').run(now(), conversation, id);
    },
  };
}
