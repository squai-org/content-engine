import { useCallback, useState } from 'react';
import { useCarga } from '../carga.ts';
import { Carga } from '../components/Carga.tsx';
import { api, isBusy, type Job, JOB_LABEL, jobLabel, usd } from '../api.ts';
import { Icon, useAutoScroll } from '../ui.tsx';
import { Conversation, clock, useConversation } from './Conversation.tsx';
import type { LogsScope } from './Logs.tsx';

type Props = {
  /** Abre la pieza en su ejecución. */
  onOpenRun: (itemId: string, jobId: string) => void;
  onChanged: () => void;
  onShowLogs: (scope: LogsScope) => void;
};

/** Lo que espera o corre en la cola y las ejecuciones del planner, para mantenimiento; las de una pieza se abren en su hilo. */
export function Ejecuciones({ onOpenRun, onChanged, onShowLogs }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api<Job[]>('/queue'), []);
  const { value: queue, error: queueError, reload: loadJobs, retry: retryJobs } = useCarga(load, 4000);
  const jobs = queue ?? [];

  const { job, events, runs, error: loadError, retry } = useConversation(selected);
  const scroll = useAutoScroll(events.length);

  async function act(path: string) {
    setError('');
    try {
      const result = await api<Job>(`/jobs/${selected}/${path}`, 'POST');
      await loadJobs();
      onChanged();
      if (path === 'rerun') setSelected(result.id);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  const busy = job ? isBusy(job.status) : false;

  return (
    <>
      {(job || error) && (
        <div className="toolbar">
          <div className="spacer" />
          {(error || (job && loadError)) && <span className="error-text">{error || loadError}</span>}
          {job && (
            <button type="button" onClick={() => onShowLogs({ job: job.id })}>
              <Icon name="doc" size={14} />
              Ver registros
            </button>
          )}
          {job && busy && (
            <button type="button" className="destructive" onClick={() => act('cancel')}>
              <Icon name="stop" size={12} />
              Cancelar
            </button>
          )}
          {job && !busy && (
            <button type="button" className="primary" onClick={() => act('rerun')}>
              <Icon name="refresh" size={14} />
              Reejecutar
            </button>
          )}
        </div>
      )}
      <div className="split wide-list">
        <div className="file-list">
          {jobs.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`run-item${entry.id === selected ? ' active' : ''}`}
              onClick={() => (entry.item_id ? onOpenRun(entry.item_id, entry.id) : setSelected(entry.id))}
            >
              <span className={`run-dot j-${entry.status}`} />
              <span className="list-main">
                <b>{entry.item_title ?? jobLabel(entry)}</b>
                <span className="muted">
                  {entry.item_title ? `${jobLabel(entry)} · ` : ''}
                  {entry.agent} · {clock(entry.created_at)}
                  {entry.cost_usd > 0 ? ` · ${usd(entry.cost_usd)}` : ''}
                </span>
              </span>
              <span className={`pill j-${entry.status}`}>{JOB_LABEL[entry.status]}</span>
            </button>
          ))}
          {!queue && <Carga label="Cargando las ejecuciones" error={queueError} onRetry={retryJobs} shape="lista" rows={6} />}
          {queue && !jobs.length && <p className="empty">No hay ejecuciones.</p>}
        </div>
        <div className="chat" ref={scroll.ref} onScroll={scroll.onScroll}>
          {job && <Conversation job={job} events={events} runs={runs} />}
          {!job &&
            (selected ? (
              <Carga label="Cargando la ejecución" error={loadError} onRetry={retry} shape="texto" rows={6} />
            ) : (
              <p className="empty">Elige una ejecución del planner.</p>
            ))}
        </div>
      </div>
    </>
  );
}
