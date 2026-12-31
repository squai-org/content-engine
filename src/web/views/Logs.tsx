import { useCallback, useEffect, useId, useState } from 'react';
import { Boton } from '../components/Boton.tsx';
import { Carga } from '../components/Carga.tsx';
import { CampoFecha } from '../components/CampoFecha.tsx';
import { Eleccion, Selector } from '../components/Selector.tsx';
import '../components/Campo.css';
import { api, DAY_MS, type LogEntry, type LogLevel, LOG_LEVELS, logLine } from '../api.ts';

const LEVEL_LABEL: Record<LogLevel, string> = { info: 'Info', warn: 'Aviso', error: 'Error' };
const LIMITS = [100, 200, 500, 1000];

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

/** El día de hoy de quien mira. */
const today = () => new Date().toLocaleDateString('en-CA');

function Filtro({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="sq-campo">
      <label className="etiqueta" htmlFor={id}>{label}</label>
      <input id={id} type="text" className="sq-campo-caja" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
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
        <Eleccion label="Nivel">
          <Selector
            label="Nivel"
            value={filters.level}
            options={[{ value: '', label: 'Todos los niveles' }, ...LOG_LEVELS.map((level) => ({ value: level, label: LEVEL_LABEL[level] }))]}
            onChange={set('level')}
          />
        </Eleccion>
        <Filtro label="Texto" value={filters.q} onChange={set('q')} />
        <Filtro label="Id de la pieza" value={filters.item} onChange={set('item')} />
        <Filtro label="Id de la ejecución" value={filters.job} onChange={set('job')} />
        <CampoFecha past label="Desde" value={filters.from || null} today={today()} onChange={(day) => set('from')(day ?? '')} />
        <CampoFecha past label="Hasta" value={filters.to || null} today={today()} onChange={(day) => set('to')(day ?? '')} />
        <Eleccion label="Cuántos">
          <Selector label="Cuántos" value={filters.limit} options={LIMITS.map((limit) => ({ value: String(limit), label: `${limit} registros` }))} onChange={set('limit')} />
        </Eleccion>
      </div>
      <div>
        <Boton tone="principal" disabled={!entries?.length} onClick={copy}>
          {copied ? 'Copiado' : 'Copiar para depurar'}
        </Boton>
      </div>
      {!entries && <Carga label="Cargando los registros" error={error} onRetry={load} shape="lista" rows={6} />}
      {entries && error && <p className="banner error">{error}</p>}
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
