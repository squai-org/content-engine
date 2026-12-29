import { useEffect, useRef, useState } from 'react';
import { api, isBusy, type Job, JOB_LABEL, jobLabel, usd } from '../api.ts';
import { Icon, useAutoScroll } from '../ui.tsx';
import { clock, Conversation, useConversation } from './Conversation.tsx';
import type { LogsScope } from './Logs.tsx';

type Props = {
  jobs: Job[];
  /** La ejecución abierta al entrar; si viene, la sección se lleva a la vista. */
  initial: string | null;
  /** Ejecuta un cambio y recarga la pieza. */
  onAct: (action: () => Promise<unknown>) => void;
  onShowLogs: (scope: LogsScope) => void;
};

/** El hilo de ejecuciones de una pieza: la lista y, al abrir una, su conversación. */
export function ItemRuns({ jobs, initial, onAct, onShowLogs }: Props) {
  const [selected, setSelected] = useState<string | null>(initial);
  const section = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (initial) section.current?.scrollIntoView({ block: 'start' });
  }, [initial]);
  const { job, events, runs } = useConversation(selected);
  const scroll = useAutoScroll(events.length);
  const busy = job ? isBusy(job.status) : false;

  const rerun = () =>
    onAct(async () => {
      const next = await api<Job>(`/jobs/${selected}/rerun`, 'POST');
      setSelected(next.id);
    });

  return (
    <div className="field item-runs" ref={section}>
      <span>Ejecuciones</span>
      <div className="run-list">
        {jobs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={`run-item${entry.id === selected ? ' active' : ''}`}
            onClick={() => setSelected(entry.id === selected ? null : entry.id)}
          >
            <span className={`run-dot j-${entry.status}`} />
            <span className="list-main">
              <b>{jobLabel(entry)}</b>
              <span className="muted">
                {entry.agent} · {clock(entry.created_at)}
                {entry.cost_usd > 0 ? ` · ${usd(entry.cost_usd)}` : ''}
              </span>
            </span>
            <span className={`pill j-${entry.status}`}>{JOB_LABEL[entry.status]}</span>
          </button>
        ))}
      </div>
      {job && (
        <>
          <div className="chat" ref={scroll.ref} onScroll={scroll.onScroll}>
            <Conversation job={job} events={events} runs={runs} />
          </div>
          <button type="button" onClick={() => onShowLogs({ job: job.id })}>
            <Icon name="doc" size={14} />
            Ver registros
          </button>
          {busy ? (
            <button
              type="button"
              className="destructive"
              onClick={() => onAct(() => api(`/jobs/${job.id}/cancel`, 'POST'))}
            >
              <Icon name="stop" size={12} />
              Cancelar
            </button>
          ) : (
            <button type="button" onClick={rerun}>
              <Icon name="refresh" size={14} />
              Volver a correr
            </button>
          )}
        </>
      )}
    </div>
  );
}
