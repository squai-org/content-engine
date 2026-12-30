import { useEffect, useState } from 'react';
import { api, type ConversationSummary } from '../api.ts';

/** Cuántas se ven antes de pedirlas todas. */
const FIRST = 6;

const STATUS: Record<ConversationSummary['status'], string> = { pendiente: 'En curso', fallido: 'Sin respuesta', respondido: '' };

/** Las conversaciones que la persona abrió aparte de Principal. Se vuelven a pedir cuando cambia algo de `changes`. */
export function useConversations(profile: string | null, ...changes: unknown[]): ConversationSummary[] {
  const [known, setKnown] = useState<{ profile: string; threads: ConversationSummary[] } | null>(null);
  useEffect(() => {
    if (!profile) return;
    let live = true;
    api<ConversationSummary[]>(`/profiles/${profile}/conversations`)
      .then((threads) => live && setKnown({ profile, threads }))
      // Un corte de red deja las que ya se veían.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [profile, ...changes]);
  return known && known.profile === profile ? known.threads : [];
}

type Props = {
  threads: ConversationSummary[];
  /** La que está abierta. */
  current?: string;
  onThread: (id: string) => void;
  onNew: () => void;
};

/** La lista del menú: la misma fila de las vistas, sin ícono. */
export function Conversaciones({ threads, current, onThread, onNew }: Props) {
  const [all, setAll] = useState(false);
  return (
    <>
      {threads.slice(0, all ? undefined : FIRST).map(({ id, title, status }) => (
        <button key={id} type="button" className={`nav-item${id === current ? ' active' : ''}`} aria-current={id === current ? 'page' : undefined} onClick={() => onThread(id)}>
          <span className="nav-label">{title}</span>
          {STATUS[status] && <span className="nav-note">{STATUS[status]}</span>}
        </button>
      ))}
      {threads.length > FIRST && (
        <button type="button" className="nav-item nav-quiet" aria-expanded={all} onClick={() => setAll(!all)}>
          <span className="nav-label">{all ? 'Ver menos' : `Ver las ${threads.length}`}</span>
        </button>
      )}
      <button type="button" className="nav-item nav-quiet" onClick={onNew}>
        <span className="nav-label">Nuevo chat</span>
      </button>
    </>
  );
}
