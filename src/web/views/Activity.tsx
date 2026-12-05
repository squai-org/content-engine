import { useCallback, useEffect, useState } from 'react';
import { ACTION_LABEL, api, isBusy, type Job, JOB_LABEL, type Usage, usd } from '../api.ts';
import { Icon, useAutoScroll } from '../ui.tsx';
import { Conversation, clock, useConversation } from './Conversation.tsx';

type Props = {
  selected: string | null;
  onSelect: (id: string | null) => void;
  onOpenItem: (id: string) => void;
  onChanged: () => void;
};

export function Activity({ selected, onSelect, onOpenItem, onChanged }: Props) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState('');
  const [week, setWeek] = useState<Usage | null>(null);
  const loadJobs = useCallback(async () => {
    const [list, costs] = await Promise.all([api<Job[]>('/jobs'), api<{ week: Usage }>('/costs')]);
    setJobs(list);
    setWeek(costs.week);
  }, []);

  useEffect(() => {
    loadJobs();
    const timer = setInterval(loadJobs, 4000);
    return () => clearInterval(timer);
  }, [loadJobs]);

  useEffect(() => {
    if (!selected && jobs[0]) onSelect(jobs[0].id);
  }, [selected, jobs, onSelect]);

  const { job, events, error: loadError } = useConversation(selected);
  const scroll = useAutoScroll(events.length);

  async function act(path: string) {
    setError('');
    try {
      const result = await api<Job>(`/jobs/${selected}/${path}`, 'POST');
      await loadJobs();
      onChanged();
      if (path === 'rerun') onSelect(result.id);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  const busy = job ? isBusy(job.status) : false;

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Actividad</h1>
        <div className="spacer" />
        {week && <span className="muted">Esta semana {usd(week.cost_usd)}</span>}
        {(error || loadError) && <span className="error-text">{error || loadError}</span>}
        {job?.item_id && job.item_title && (
          <button type="button" onClick={() => onOpenItem(job.item_id as string)}>
            <Icon name="eye" size={14} />
            Ver pieza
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
              onClick={() => onSelect(entry.id)}
            >
              <span className={`run-dot j-${entry.status}`} />
              <span className="list-main">
                <b>{entry.item_title ?? ACTION_LABEL[entry.action]}</b>
                <span className="muted">
                  {entry.item_title ? `${ACTION_LABEL[entry.action]} · ` : ''}
                  {entry.agent} · {clock(entry.created_at)}
                  {entry.cost_usd > 0 ? ` · ${usd(entry.cost_usd)}` : ''}
                </span>
              </span>
              <span className={`pill j-${entry.status}`}>{JOB_LABEL[entry.status]}</span>
            </button>
          ))}
          {!jobs.length && <p className="empty">Sin ejecuciones.</p>}
        </div>
        <div className="chat" ref={scroll.ref} onScroll={scroll.onScroll}>
          {job && <Conversation job={job} events={events} />}
          {!job && <p className="empty">Elige una ejecución.</p>}
        </div>
      </div>
    </section>
  );
}
