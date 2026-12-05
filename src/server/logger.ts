import type { Store } from './db.ts';
import type { LogLevel } from './domain.ts';

type Refs = { item_id?: string; job_id?: string; request_id?: string; details?: Record<string, unknown> };

/**
 * Los registros del servidor: cada evento sale por la salida estándar como una línea JSON y queda
 * guardado en la tabla `logs` para consultarlo desde la web (los de más de 30 días se borran con `prune`).
 */
export function createLogger(store: Store, write: (line: string) => void = (line) => console.log(line)) {
  function record(level: LogLevel, event: string, message: string, refs: Refs = {}): void {
    const entry = store.addLog(level, event, message, refs);
    write(JSON.stringify({ ...entry, id: undefined }));
  }

  return {
    info: (event: string, message: string, refs?: Refs) => record('info', event, message, refs),
    warn: (event: string, message: string, refs?: Refs) => record('warn', event, message, refs),
    error: (event: string, message: string, refs?: Refs) => record('error', event, message, refs),
    prune: () => store.pruneLogs(),
  };
}

export type Logger = ReturnType<typeof createLogger>;
