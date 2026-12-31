import type { DatabaseSync } from 'node:sqlite';
import type { AgentRun, AgentSummary, ModelCall } from './domain.ts';

/**
 * Cómo respondió cada agente: una fila por respuesta, que se escribe una vez, al terminar. No guarda textos: esos están en
 * los eventos de la ejecución.
 */
export const AGENT_RUNS_SCHEMA = `
CREATE TABLE IF NOT EXISTS agent_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  at TEXT NOT NULL,
  agent TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT NOT NULL,
  version TEXT NOT NULL,
  session TEXT NOT NULL,
  reason TEXT NOT NULL,
  ok INTEGER NOT NULL,
  retries INTEGER NOT NULL,
  cost_usd REAL NOT NULL,
  duration_ms INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  calls TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_runs_job ON agent_runs (job_id);
CREATE INDEX IF NOT EXISTS agent_runs_at ON agent_runs (at);
`;

/** Las llamadas que se guardan de una respuesta, desde la más reciente: el tope de turnos de un agente deja muchas menos. */
const MAX_CALLS = 300;

/** Una llamada como lista de números: en objetos ocuparía cinco veces más. */
const pack = ({ at_ms, input, cache_read, cache_write, helper }: ModelCall) => [at_ms, input, cache_read, cache_write, ...(helper ? [1] : [])];
const unpack = ([at_ms, input, cache_read, cache_write, helper]: number[]): ModelCall => ({ at_ms, input, cache_read, cache_write, ...(helper ? { helper: true as const } : {}) });

type Row = Record<string, unknown>;
const toRun = ({ ok, calls, ...row }: Row) => ({ ...row, ok: ok === 1, calls: (JSON.parse(String(calls)) as number[][]).map(unpack) }) as unknown as AgentRun;

export function createAgentRuns(db: DatabaseSync, now: () => string) {
  return {
    add(jobId: string, run: Omit<AgentRun, 'id' | 'job_id' | 'at'>): void {
      db.prepare(
        `INSERT INTO agent_runs (job_id, at, agent, requested, model, effort, version, session, reason, recovered, ok, retries, cost_usd, duration_ms, output_tokens, calls)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        jobId, now(), run.agent, run.requested, run.model, run.effort, run.version, run.session, run.reason, run.recovered, run.ok ? 1 : 0, run.retries, run.cost_usd,
        Math.round(run.duration_ms), run.output_tokens, JSON.stringify(run.calls.slice(-MAX_CALLS).map(pack)),
      );
    },

    /** Las respuestas de una ejecución, en orden. */
    of(jobId: string): AgentRun[] {
      return (db.prepare('SELECT * FROM agent_runs WHERE job_id = ? ORDER BY id').all(jobId) as Row[]).map(toRun);
    },

    /** Qué hizo cada agente desde `sinceIso`, del que más gastó al que menos. */
    summary(sinceIso: string): AgentSummary[] {
      const runs = (db.prepare('SELECT * FROM agent_runs WHERE at >= ?').all(sinceIso) as Row[]).map(toRun);
      return [...new Set(runs.map(({ agent }) => agent))]
        .map((agent) => {
          const own = runs.filter((run) => run.agent === agent);
          const total = (value: (run: AgentRun) => number) => own.reduce((sum, run) => sum + value(run), 0);
          const calls = own.flatMap((run) => run.calls);
          const read = calls.reduce((sum, { input, cache_read, cache_write }) => sum + input + cache_read + cache_write, 0);
          const times = own.map(({ duration_ms }) => duration_ms).sort((a, b) => a - b);
          return {
            agent,
            runs: own.length,
            failed: total(({ ok }) => (ok ? 0 : 1)),
            retries: total(({ retries }) => retries),
            cost_usd: total(({ cost_usd }) => cost_usd),
            median_ms: times[Math.floor(times.length / 2)],
            cached: read ? calls.reduce((sum, { cache_read }) => sum + cache_read, 0) / read : 0,
            rebuilt: total(({ session }) => (session === 'rehecha' ? 1 : 0)),
          };
        })
        .sort((a, b) => b.cost_usd - a.cost_usd);
    },
  };
}
