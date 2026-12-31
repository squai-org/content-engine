import { type ReactNode, useEffect, useRef, useState } from 'react';
import { api, isBusy, type Job, JOB_LABEL, jobLabel, usd } from '../api.ts';
import { Boton } from '../components/Boton.tsx';
import { Carga } from '../components/Carga.tsx';
import { Icono, IconoEstado } from '../components/Icono.tsx';
import { Mensaje } from '../components/Mensaje.tsx';
import { Giro } from '../components/Progreso.tsx';
import { clock, Conversation, useConversation } from './Conversation.tsx';

const STATE: Partial<Record<Job['status'], [ReactNode, string]>> = {
  running: [<Giro />, 'sq-tono-acento'],
  done: [<IconoEstado name="exito" />, 'sq-tono-exito'],
  failed: [<IconoEstado name="error" />, 'sq-tono-error'],
};

type Props = {
  jobs: Job[];
  /** La ejecución abierta al entrar; si viene, se lleva a la vista. */
  initial: string | null;
  /** Ejecuta un cambio y recarga la pieza. */
  onAct: (action: () => Promise<unknown>) => void;
};

/** Las ejecuciones de una pieza: la lista y, al abrir una, su conversación. */
export function ItemRuns({ jobs, initial, onAct }: Props) {
  const [selected, setSelected] = useState<string | null>(initial);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (initial) list.current?.scrollIntoView({ block: 'start' });
  }, [initial]);
  const { job, events, runs, error, retry } = useConversation(selected);

  const rerun = () =>
    onAct(async () => {
      const next = await api<Job>(`/jobs/${selected}/rerun`, 'POST');
      setSelected(next.id);
    });

  return (
    <div className="sq-corridas" ref={list}>
      {jobs.map((entry) => {
        const [icon, tone] = STATE[entry.status] ?? [null, ''];
        const open = entry.id === selected;
        return [
          <button key={entry.id} type="button" className="sq-ayudante" aria-expanded={open} onClick={() => setSelected(open ? null : entry.id)}>
            <span className={`sq-ayudante-estado ${tone}`}>{icon}</span>
            <span className="sq-fila-texto">
              <span className="sq-fila-titulo etiqueta">{jobLabel(entry)}</span>
              <span className="sq-fila-linea nota">
                {[JOB_LABEL[entry.status], entry.agent, clock(entry.created_at), entry.cost_usd > 0 && usd(entry.cost_usd)].filter(Boolean).join(' · ')}
              </span>
            </span>
            <Icono name="derecha" />
          </button>,
          open && (
            <div key={`${entry.id}-dentro`} className="sq-corrida">
              {!job && <Carga label="Cargando la ejecución" error={error} onRetry={retry} shape="texto" />}
              {job && error && <Mensaje tone="error">{error}</Mensaje>}
              {job && <Conversation job={job} events={events} runs={runs} />}
              {job &&
                (isBusy(job.status) ? (
                  <Boton size="pequeno" onClick={() => onAct(() => api(`/jobs/${job.id}/cancel`, 'POST'))}>
                    Detener
                  </Boton>
                ) : (
                  <Boton size="pequeno" onClick={rerun}>
                    Volver a correr
                  </Boton>
                ))}
            </div>
          ),
        ];
      })}
    </div>
  );
}
