import type { DatabaseSync } from 'node:sqlite';
import type { AttemptClose, Job } from './domain.ts';

/**
 * Los intentos de cada ejecución: cuándo pudo empezar, cuándo empezó, cómo cerró y cuántas respuestas se le pidieron a un
 * agente. Sobrevive a la rotación de `jobs`, por eso guarda de qué trabajo es. No guarda textos, tampoco el de un error.
 */
export const ATTEMPTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS job_attempts (
  job_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  work TEXT NOT NULL,
  action TEXT NOT NULL,
  ready_at TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  close TEXT,
  asked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (job_id, attempt)
);
CREATE INDEX IF NOT EXISTS job_attempts_work ON job_attempts (work);
CREATE INDEX IF NOT EXISTS job_attempts_at ON job_attempts (started_at);
`;

/** `asked`: cuántas respuestas se pidieron. Si hay menos filas en `agent_runs`, de las que faltan no se sabe nada. */
export type AttemptRow = {
  job_id: string; attempt: number; work: string; action: Job['action']; ready_at: string; started_at: string; ended_at: string | null; close: AttemptClose | null; asked: number;
};

export function createAttempts(db: DatabaseSync, now: () => string) {
  return {
    /** Empieza el intento en curso de esa ejecución. Si el anterior lo cortó un reinicio, esperaba desde entonces. */
    open(job: Job, work: string): void {
      db.prepare(
        `INSERT INTO job_attempts (job_id, attempt, work, action, ready_at, started_at)
         VALUES (?1, ?2, ?3, ?4, MAX(?5, COALESCE((SELECT ended_at FROM job_attempts WHERE job_id = ?1 AND attempt = ?2 - 1), '')), ?6)`,
      ).run(job.id, job.attempts, work, job.action, job.run_after, job.started_at ?? now());
    },
    asked(job: Job): void {
      db.prepare('UPDATE job_attempts SET asked = asked + 1 WHERE job_id = ? AND attempt = ?').run(job.id, job.attempts);
    },
    close(job: Job, close: AttemptClose): void {
      db.prepare('UPDATE job_attempts SET close = ?, ended_at = ? WHERE job_id = ? AND attempt = ?').run(close, now(), job.id, job.attempts);
    },
    /** Al arrancar: lo que quedó abierto lo cortó el reinicio. `ended_at` es cuándo se notó, no cuándo se cortó. */
    interrupted(): void {
      db.prepare("UPDATE job_attempts SET close = 'reinicio', ended_at = ? WHERE close IS NULL").run(now());
    },
    ofWork: (work: string): AttemptRow[] => db.prepare('SELECT * FROM job_attempts WHERE work = ? ORDER BY started_at, rowid').all(work) as unknown as AttemptRow[],
  };
}
