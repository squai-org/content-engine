import { useCallback, useEffect, useState } from 'react';
import { api, type LogEntry, type LogLevel, LOG_LEVELS, logLine } from '../api.ts';

const LEVEL_LABEL: Record<LogLevel, string> = { info: 'Info', warn: 'Aviso', error: 'Error' };
const LIMITS = [100, 200, 500, 1000];
const DAY_MS = 24 * 60 * 60 * 1000;

type Filters = { level: string; q: string; item: string; job: string; from: string; to: string; limit: string };

/** Los filtros como query string. Los días se leen en la hora local de quien mira. */
function queryOf(filters: Filters): string {
  const params = new URLSearchParams();
  for (const key of ['level', 'q', 'item', 'job', 'limit'] as const) {
    if (filters[key].trim()) params.set(key, filters[key].trim());
  }
  if (filters.from) params.set('from', new Date(`${filters.from}T00:00`).toISOString());
  if (filters.to) params.set('to', new Date(new Date(`${filters.to}T00:00`).getTime() + DAY_MS).toISOString());
  return params.toString();
}

function clock(iso: string): string {
  return new Date(iso).toLocaleString('es', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/** Los registros de una pieza o de una ejecución, que es lo que abre "Ver registros". */
export type LogsScope = { item?: string; job?: string };

export function Logs({ scope }: { scope?: LogsScope }) {
  const [filters, setFilters] = useState<Filters>({
    level: '',
    q: '',
    item: scope?.item ?? '',
    job: scope?.job ?? '',
    from: '',
    to: '',
    limit: '200',
  });
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const query = queryOf(filters);

  const load = useCallback(async () => {
    try {
      setEntries(await api<LogEntry[]>(`/logs?${query}`));
      setError('');
    } catch (failure) {
      setError((failure as Error).message);
    }
  }, [query]);

  useEffect(() => {
    const first = setTimeout(load, 250);
    const timer = setInterval(load, 15000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  const set = (key: keyof Filters) => (value: string) => setFilters((current) => ({ ...current, [key]: value }));

  async function copy() {
    await navigator.clipboard.writeText((entries ?? []).map(logLine).join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="scroll">
      <div className="log-filters">
        <select aria-label="Nivel" value={filters.level} onChange={(event) => set('level')(event.target.value)}>
          <option value="">Todos los niveles</option>
          {LOG_LEVELS.map((level) => (
            <option key={level} value={level}>
              {LEVEL_LABEL[level]}
            </option>
          ))}
        </select>
        <input
          aria-label="Texto"
          placeholder="Buscar texto"
          value={filters.q}
          onChange={(event) => set('q')(event.target.value)}
        />
        <input
          aria-label="Pieza"
          placeholder="Pieza (id)"
          value={filters.item}
          onChange={(event) => set('item')(event.target.value)}
        />
        <input
          aria-label="Ejecución"
          placeholder="Ejecución (id)"
          value={filters.job}
          onChange={(event) => set('job')(event.target.value)}
        />
        <input aria-label="Desde" type="date" value={filters.from} onChange={(event) => set('from')(event.target.value)} />
        <input aria-label="Hasta" type="date" value={filters.to} onChange={(event) => set('to')(event.target.value)} />
        <select aria-label="Límite" value={filters.limit} onChange={(event) => set('limit')(event.target.value)}>
          {LIMITS.map((limit) => (
            <option key={limit} value={limit}>
              {limit} registros
            </option>
          ))}
        </select>
        <button type="button" className="primary" disabled={!entries?.length} onClick={copy}>
          {copied ? 'Copiado' : 'Copiar para depurar'}
        </button>
      </div>
      {error && <p className="banner error">{error}</p>}
      {entries && !entries.length && <p className="empty">No hay registros con estos filtros.</p>}
      {!!entries?.length && (
        <div className="list">
          {entries.map((entry) => (
            <details key={entry.id} className={`log-row ${entry.level}`}>
              <summary>
                <span className="muted">{clock(entry.at)}</span>
                <b className="log-level">{LEVEL_LABEL[entry.level]}</b>
                <span className="log-event">{entry.event}</span>
                <span className="log-message">{entry.message}</span>
              </summary>
              <pre className="log-detail">{logLine(entry)}</pre>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
