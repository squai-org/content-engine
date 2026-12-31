import type { DatabaseSync } from 'node:sqlite';
import type { ResearchBudget, ResearchSource } from './domain.ts';

/**
 * El avance de una investigación con una lista fija de fuentes: qué se leyó de cada una y cuánto se ha gastado. Cuelga de
 * su encargo, que es de un solo perfil. Nada de aquí se lee sin haber encontrado antes ese encargo.
 */
export const RESEARCH_SCHEMA = `
CREATE TABLE IF NOT EXISTS source_research (
  assignment_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  limit_usd REAL NOT NULL,
  limit_seconds REAL NOT NULL,
  limit_attempts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS research_sources (
  assignment_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  position INTEGER NOT NULL,
  url TEXT NOT NULL,
  origin TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente',
  title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  cut INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  attempt_id INTEGER,
  PRIMARY KEY (assignment_id, revision, position)
);
CREATE TABLE IF NOT EXISTS research_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  job_id TEXT NOT NULL,
  position INTEGER,
  status TEXT NOT NULL,
  reserved_usd REAL NOT NULL,
  cost_usd REAL,
  reserved_seconds REAL NOT NULL,
  seconds REAL,
  started_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS research_attempts_assignment ON research_attempts (assignment_id);
`;

export type NewSource = Pick<ResearchSource, 'url' | 'origin'>;
export type SourceRow = ResearchSource & { position: number; text: string };
export type Limits = Pick<ResearchBudget, 'limit_usd' | 'limit_seconds' | 'limit_attempts'>;
/** Un paso reservado: solo mientras siga abierto puede confirmar lo suyo. */
export type Attempt = { id: number; reserved_usd: number; reserved_seconds: number };
/** Por qué no empieza otro paso. `incierto`: el servidor se cortó en plena llamada y no se sabe cuánto gastó. */
export type Refusal = 'ajeno' | 'incierto' | 'intentos' | 'tiempo' | 'costo';
/** Lo que se sabe de una fuente después de intentar leerla. */
export type Reading = { title: string; text: string; cut: boolean } | { reason: string };

type Row = Record<string, unknown>;
type Research = Limits & { revision: number };

const cents = (value: number) => Math.round(value * 10_000) / 10_000;

export function createResearch(db: DatabaseSync, now: () => string) {
  function transaction<T>(run: () => T): T {
    if (db.isTransaction) return run();
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const find = (assignment: string) => (db.prepare('SELECT * FROM source_research WHERE assignment_id = ?').get(assignment) as unknown as Research | undefined) ?? null;

  function sources(assignment: string): SourceRow[] {
    const rows = db.prepare(
      `SELECT s.* FROM research_sources s JOIN source_research r ON r.assignment_id = s.assignment_id AND r.revision = s.revision
       WHERE s.assignment_id = ? ORDER BY s.position`,
    ).all(assignment) as Row[];
    return rows.map(({ position, url, origin, status, title, text, cut, reason }) => ({ position, url, origin, status, title, text, reason, cut: cut === 1 }) as SourceRow);
  }

  function budget(assignment: string): ResearchBudget {
    const { limit_usd, limit_seconds, limit_attempts } = find(assignment) as Research;
    const { attempts, spent, held, seconds } = db.prepare(
      `SELECT COUNT(*) AS attempts, COALESCE(SUM(cost_usd), 0) AS spent,
         COALESCE(SUM(CASE WHEN cost_usd IS NULL THEN reserved_usd END), 0) AS held,
         COALESCE(SUM(COALESCE(seconds, reserved_seconds)), 0) AS seconds
       FROM research_attempts WHERE assignment_id = ?`,
    ).get(assignment) as { attempts: number; spent: number; held: number; seconds: number };
    return {
      limit_usd, limit_seconds, limit_attempts, attempts, seconds,
      spent_usd: cents(spent),
      held_usd: cents(held),
      left_usd: cents(Math.max(0, limit_usd - spent - held)),
      over_usd: cents(Math.max(0, spent - limit_usd)),
    };
  }

  /** Qué se le acabó al encargo, si algo se le acabó. */
  function exhausted(assignment: string): Exclude<Refusal, 'ajeno' | 'incierto'> | null {
    const { limit_attempts, limit_seconds, attempts, seconds, left_usd } = budget(assignment);
    return attempts >= limit_attempts ? 'intentos' : seconds >= limit_seconds ? 'tiempo' : left_usd <= 0 ? 'costo' : null;
  }

  /**
   * Cierra un intento y anota lo que gastó, una sola vez. Sin costo conocido, lo reservado sigue contando; si se conoce
   * después de cerrado, lo reemplaza. true si el intento seguía vigente: solo entonces su resultado vale.
   */
  function settle(attempt: Attempt, status: 'confirmado' | 'fallido', cost: number | null): boolean {
    return transaction(() => {
      const row = db.prepare('SELECT * FROM research_attempts WHERE id = ?').get(attempt.id) as Row;
      const open = row.status === 'abierto';
      const seconds = Math.min(attempt.reserved_seconds, Math.max(0, (Date.parse(now()) - Date.parse(String(row.started_at))) / 1000));
      db.prepare(
        "UPDATE research_attempts SET status = ?, seconds = COALESCE(seconds, ?), cost_usd = ? WHERE id = ? AND (status = 'abierto' OR cost_usd IS NULL)",
      ).run(cost === null ? 'incierto' : open ? status : 'descartado', seconds, cost, attempt.id);
      return open && !!db.prepare("SELECT 1 FROM assignments WHERE id = ? AND job_id = ? AND status = 'pendiente'").get(String(row.assignment_id), String(row.job_id));
    });
  }

  return {
    /** Fija la lista de un encargo nuevo y todo lo que puede gastar, contando lo que se retome. */
    open(assignment: string, list: NewSource[], { limit_usd, limit_seconds, limit_attempts }: Limits): void {
      transaction(() => {
        db.prepare('INSERT INTO source_research (assignment_id, revision, limit_usd, limit_seconds, limit_attempts) VALUES (?, 1, ?, ?, ?)').run(assignment, limit_usd, limit_seconds, limit_attempts);
        const insert = db.prepare('INSERT INTO research_sources (assignment_id, revision, position, url, origin) VALUES (?, 1, ?, ?, ?)');
        list.forEach(({ url, origin }, index) => insert.run(assignment, index + 1, url, origin));
      });
    },

    has: (assignment: string): boolean => find(assignment) !== null,
    sources,
    budget,
    exhausted,

    /** La fuente que lee ahora esa ejecución, si lee una. */
    reading(job: string): string | null {
      const row = db.prepare(
        `SELECT s.url FROM research_attempts t JOIN research_sources s
           ON s.assignment_id = t.assignment_id AND s.revision = t.revision AND s.position = t.position
         WHERE t.job_id = ? AND t.status = 'abierto' ORDER BY t.id DESC LIMIT 1`,
      ).get(job) as { url: string } | undefined;
      return row?.url ?? null;
    },

    /**
     * La persona lo retoma. Una aclaración abre otra revisión con la misma lista, y conserva lo que ya se leyó. Si no se
     * pudo leer ninguna fuente, se vuelven a intentar todas.
     */
    resume(assignment: string, clarified: boolean): void {
      const found = find(assignment);
      if (!found) return;
      if (clarified) {
        db.prepare(
          `INSERT INTO research_sources (assignment_id, revision, position, url, origin, status, title, text, cut, reason, attempt_id)
           SELECT assignment_id, revision + 1, position, url, origin, status, title, text, cut, reason, attempt_id FROM research_sources WHERE assignment_id = ? AND revision = ?`,
        ).run(assignment, found.revision);
        db.prepare('UPDATE source_research SET revision = revision + 1 WHERE assignment_id = ?').run(assignment);
      }
      if (sources(assignment).every(({ status }) => status === 'inaccesible')) {
        db.prepare(
          "UPDATE research_sources SET status = 'pendiente', reason = '' WHERE assignment_id = ?1 AND revision = (SELECT revision FROM source_research WHERE assignment_id = ?1)",
        ).run(assignment);
      }
    },

    /**
     * Reserva el siguiente paso, o dice por qué no se puede. Solo lo consigue la ejecución vigente del encargo. Un intento
     * que quedó abierto ya no confirma nada: si llamaba a Claude, lo que reservó sigue contando.
     * `position`: la fuente que se lee; null al sintetizar, que es lo único que cuesta. `call_usd`: el tope de esa llamada.
     */
    start(assignment: string, job: string, position: number | null, { call_usd, call_seconds }: { call_usd: number; call_seconds: number }): Attempt | Refusal {
      return transaction(() => {
        if (!db.prepare("SELECT 1 FROM assignments WHERE id = ? AND job_id = ? AND status = 'pendiente'").get(assignment, job)) return 'ajeno';
        const cut = db.prepare("SELECT id, job_id, reserved_usd, reserved_seconds FROM research_attempts WHERE assignment_id = ? AND status = 'abierto'").all(assignment) as unknown as (Attempt & { job_id: string })[];
        for (const attempt of cut) settle(attempt, 'fallido', attempt.reserved_usd ? null : 0);
        // La misma ejecución vuelve a empezar solo si el servidor se cortó: nadie decidió gastar otra vez.
        if (cut.some(({ job_id, reserved_usd }) => job_id === job && reserved_usd > 0)) return 'incierto';
        const over = exhausted(assignment);
        if (over) return over;
        const { limit_seconds, seconds, left_usd } = budget(assignment);
        const reserved_usd = position === null ? Math.min(call_usd, left_usd) : 0;
        const reserved_seconds = Math.min(call_seconds, limit_seconds - seconds);
        const { lastInsertRowid } = db.prepare(
          `INSERT INTO research_attempts (assignment_id, revision, job_id, position, status, reserved_usd, reserved_seconds, started_at)
           VALUES (?1, (SELECT revision FROM source_research WHERE assignment_id = ?1), ?2, ?3, 'abierto', ?4, ?5, ?6)`,
        ).run(assignment, job, position, reserved_usd, reserved_seconds, now());
        return { id: Number(lastInsertRowid), reserved_usd, reserved_seconds };
      });
    },

    settle,

    /** Guarda lo leído y cierra el intento, juntos. Lo que trae un intento que ya no es el vigente se descarta. */
    confirm(attempt: Attempt, reading: Reading): boolean {
      return transaction(() => {
        if (!settle(attempt, 'confirmado', 0)) return false;
        const saved = 'reason' in reading ? { status: 'inaccesible', title: '', text: '', cut: false, ...reading } : { status: 'leida', reason: '', ...reading };
        const { changes } = db.prepare(
          `UPDATE research_sources SET status = ?, title = ?, text = ?, cut = ?, reason = ?, attempt_id = ?6
           WHERE status = 'pendiente' AND (assignment_id, revision, position) = (SELECT assignment_id, revision, position FROM research_attempts WHERE id = ?6)`,
        ).run(saved.status, saved.title, saved.text, saved.cut ? 1 : 0, saved.reason, attempt.id);
        return changes === 1;
      });
    },

    /** Una fuente que ya no está autorizada: lo que se leyó de ella tampoco se usa. */
    withdraw(assignment: string, position: number, reason: string): void {
      db.prepare(
        `UPDATE research_sources SET status = 'inaccesible', title = '', text = '', cut = 0, reason = ?3
         WHERE assignment_id = ?1 AND position = ?2 AND revision = (SELECT revision FROM source_research WHERE assignment_id = ?1)`,
      ).run(assignment, position, reason);
    },
  };
}
