import { useCallback, useEffect, useState } from 'react';
import { api, isBusy, type Job, JOB_LABEL, jobLabel, type Usage, usd } from '../api.ts';
import { Icon, useAutoScroll } from '../ui.tsx';
import { Conversation, clock, useConversation } from './Conversation.tsx';
import type { LogsScope } from './Logs.tsx';

type Props = {
  /** Abre la pieza en su ejecución. */
  onOpenRun: (itemId: string, jobId: string) => void;
  onChanged: () => void;
  onShowLogs: (scope: LogsScope) => void;
};

/** La Cola: lo que espera o corre y las ejecuciones del planner; las de una pieza se abren en su hilo. */
export function Queue({ onOpenRun, onChanged, onShowLogs }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState('');
  const [week, setWeek] = useState<Usage | null>(null);
  const loadJobs = useCallback(async () => {
    const [list, costs] = await Promise.all([api<Job[]>('/queue'), api<{ week: Usage }>('/costs')]);
    setJobs(list);
    setWeek(costs.week);
  }, []);

  useEffect(() => {
    loadJobs();
    const timer = setInterval(loadJobs, 4000);
    return () => clearInterval(timer);
  }, [loadJobs]);

  const { job, events, runs, error: loadError } = useConversation(selected);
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
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Cola</h1>
        <div className="spacer" />
        {week && <span className="muted">Esta semana {usd(week.cost_usd)}</span>}
        {(error || loadError) && <span className="error-text">{error || loadError}</span>}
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
      </header>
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
          {!jobs.length && <p className="empty">La Cola está vacía.</p>}
        </div>
        <div className="chat" ref={scroll.ref} onScroll={scroll.onScroll}>
          {job && <Conversation job={job} events={events} runs={runs} />}
          {!job && <p className="empty">Elige una ejecución del planner.</p>}
        </div>
      </div>
    </section>
  );
}
