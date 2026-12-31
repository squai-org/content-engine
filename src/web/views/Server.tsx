import { useCallback, useEffect, useState } from 'react';
import { Carga } from '../components/Carga.tsx';
import { type AgentSummary, api, duration, type ServerSnapshot, type Usage, usd } from '../api.ts';
import { Icon, Ring, Segmented, Sparkline } from '../ui.tsx';
import { Actualizaciones } from './Actualizaciones.tsx';
import { Ejecuciones } from './Ejecuciones.tsx';
import { Logs, type LogsScope } from './Logs.tsx';

const GB = 1024 ** 3;

function size(bytes: number): string {
  if (bytes >= 1024 * GB) return `${(bytes / (1024 * GB)).toFixed(2)} TB`;
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function uptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  return days > 0 ? `${days} d ${hours} h` : `${hours} h ${Math.floor((seconds % 3600) / 60)} min`;
}

function Machine() {
  const [data, setData] = useState<ServerSnapshot | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api<ServerSnapshot>('/server'));
    } catch (failure) {
      setError((failure as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  if (!data)
    return (
      <div className="scroll">
        <Carga label="Cargando el estado de la máquina" error={error} onRetry={load} shape="lista" rows={5} />
      </div>
    );

  const { limits, disk } = data;
  const egressLimit = limits.egressTb * 1024 * GB;
  const other = Math.max(0, disk.used - disk.media - disk.workspace - disk.database);
  const parts = [
    { label: 'Piezas y videos', bytes: disk.media, tone: 'purple' },
    { label: 'Documentos y templates', bytes: disk.workspace, tone: 'orange' },
    { label: 'Base de datos', bytes: disk.database, tone: 'teal' },
    { label: 'Sistema y otros', bytes: other, tone: 'gray' },
  ];

  return (
    <div className="scroll">
      {data.warnings.map((warning) => (
        <p key={warning} className="banner error">
          {warning}
        </p>
      ))}
      <div className="rings">
        <Ring
          value={data.cpu.used}
          tone="blue"
          label="Procesador"
          detail={`${data.cpu.cores} de ${limits.ocpu} núcleos gratuitos`}
        />
        <Ring
          value={data.memory.used / data.memory.total}
          tone="green"
          label="Memoria"
          detail={`${size(data.memory.used)} de ${size(data.memory.total)}`}
        />
        <Ring
          value={disk.used / disk.total}
          tone="purple"
          label="Disco"
          detail={`${size(disk.used)} de ${size(disk.total)}`}
        />
        <Ring
          value={data.egress.bytes / egressLimit}
          tone="orange"
          label="Tráfico del mes"
          detail={`${size(data.egress.bytes)} de ${limits.egressTb} TB`}
        />
      </div>

      <div className="list-section">
        <h2>Procesador, últimas 24 horas</h2>
        <div className="panel">
          <Sparkline values={data.history.map((sample) => sample.cpu)} tone="blue" />
        </div>
      </div>

      <div className="list-section">
        <h2>En qué se usa el disco</h2>
        <div className="panel">
          <div className="bar">
            {parts.map((part) => (
              <i
                key={part.label}
                style={{ flexGrow: Math.max(part.bytes, disk.total / 400), background: `var(--${part.tone})` }}
              />
            ))}
            <i className="free" style={{ flexGrow: disk.total - disk.used }} />
          </div>
          <div className="legend">
            {parts.map((part) => (
              <span key={part.label}>
                <i style={{ background: `var(--${part.tone})` }} />
                {part.label} <b>{size(part.bytes)}</b>
              </span>
            ))}
            <span>
              <i className="free" />
              Libre <b>{size(disk.total - disk.used)}</b>
            </span>
          </div>
        </div>
      </div>

      <div className="list-section">
        <h2>Capa gratuita de Oracle</h2>
        <div className="list">
          {[
            ['Cómputo', `${limits.ocpu} OCPU y ${limits.memoryGb} GB de memoria`, `Esta máquina: ${data.cpu.cores} núcleos y ${size(data.memory.total)}`],
            ['Almacenamiento', `${limits.storageGb} GB en total entre discos`, `Disco de esta máquina: ${size(disk.total)}`],
            ['Tráfico de salida', `${limits.egressTb} TB al mes`, `Este mes: ${size(data.egress.bytes)}`],
          ].map(([name, limit, current]) => (
            <div key={name} className="list-row static">
              <Icon name="check" size={16} />
              <span className="list-main">
                <b>{name}</b>
                <span className="muted">Gratis hasta {limit}</span>
              </span>
              <span className="muted">{current}</span>
            </div>
          ))}
        </div>
        <p className="muted note">
          Los agentes corren de uno en uno y se pausan si quedan menos de 2 GB libres. Encendido hace{' '}
          {uptime(data.uptime)} · {data.jobsToday} ejecuciones en las últimas 24 horas.
        </p>
      </div>
    </div>
  );
}

/** Qué hizo cada agente en los últimos días. Se consulta al abrirla, no se refresca sola. */
function Agents() {
  const [data, setData] = useState<{ days: number; agents: AgentSummary[] } | null>(null);
  const [week, setWeek] = useState<Usage | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    api<{ week: Usage }>('/costs').then((costs) => setWeek(costs.week), () => {});
    api<{ days: number; agents: AgentSummary[] }>('/server/agents').then(setData, (failure: Error) => setError(failure.message));
  }, []);
  useEffect(load, [load]);

  if (!data)
    return (
      <div className="scroll">
        <Carga label="Cargando los agentes" error={error} onRetry={load} shape="lista" rows={5} />
      </div>
    );
  if (!data.agents.length) return <p className="empty">Todavía no hay respuestas de agentes en los últimos {data.days} días.</p>;
  return (
    <div className="scroll">
      <div className="list-section">
        <h2>Últimos {data.days} días</h2>
        <div className="list">
          {data.agents.map(({ agent, runs, failed, retries, cost_usd, median_ms, cached, rebuilt }) => (
            <div key={agent} className="list-row static">
              <Icon name="agent" size={16} />
              <span className="list-main">
                <b>{agent}</b>
                <span className="muted">
                  {[
                    `${runs} ${runs === 1 ? 'respuesta' : 'respuestas'}`,
                    failed ? `${failed} sin terminar` : 'todas terminadas',
                    `lo normal es ${duration(median_ms)}`,
                    `${Math.round(cached * 100)} % leído de caché`,
                    ...(rebuilt ? [`${rebuilt} ${rebuilt === 1 ? 'sesión rehecha' : 'sesiones rehechas'}`] : []),
                    ...(retries ? [`${retries} ${retries === 1 ? 'reintento' : 'reintentos'} de Claude`] : []),
                  ].join(' · ')}
                </span>
              </span>
              <span className="muted">{usd(cost_usd)}</span>
            </div>
          ))}
        </div>
        {week && <p className="muted note">Esta semana, entre todos: {usd(week.cost_usd)}.</p>}
        <p className="muted note">El costo es el que estima Claude Code. El detalle de cada respuesta está en su ejecución.</p>
      </div>
    </div>
  );
}

type Tab = 'maquina' | 'ejecuciones' | 'agentes' | 'actualizaciones' | 'registros';

export function Server({ logs, ...runs }: { logs?: LogsScope } & Parameters<typeof Ejecuciones>[0]) {
  const [tab, setTab] = useState<Tab>(logs ? 'registros' : 'maquina');
  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Servidor</h1>
        <div className="spacer" />
        <Segmented
          value={tab}
          options={[
            { value: 'maquina', label: 'Máquina' },
            { value: 'ejecuciones', label: 'Ejecuciones' },
            { value: 'agentes', label: 'Agentes' },
            { value: 'actualizaciones', label: 'Actualizaciones' },
            { value: 'registros', label: 'Registros' },
          ]}
          onChange={setTab}
        />
      </header>
      {tab === 'maquina' ? <Machine /> : tab === 'ejecuciones' ? <Ejecuciones {...runs} /> : tab === 'agentes' ? <Agents /> : tab === 'actualizaciones' ? <Actualizaciones /> : <Logs scope={logs} />}
    </section>
  );
}
