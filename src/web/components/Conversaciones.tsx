import { useEffect, useState } from 'react';
import { api, type ConversationSummary } from '../api.ts';
import { Esqueleto } from './Esqueleto.tsx';
import { Icono } from './Icono.tsx';

/** Cuántas se ven antes de pedirlas todas. */
const FIRST = 6;

const STATUS: Record<ConversationSummary['status'], string> = { pendiente: 'En curso', fallido: 'Sin respuesta', respondido: '' };

/** Las conversaciones que la persona abrió aparte de Estudio. Se vuelven a pedir cuando cambia algo de `changes`. */
/** null mientras no llega la primera respuesta. */
export function useConversations(profile: string | null, ...changes: unknown[]): ConversationSummary[] | null {
  const [known, setKnown] = useState<{ profile: string; threads: ConversationSummary[] } | null>(null);
  useEffect(() => {
    if (!profile) return;
    let live = true;
    api<ConversationSummary[]>(`/profiles/${profile}/conversations`)
      .then((threads) => live && setKnown({ profile, threads }))
      // Un corte de red deja las que ya se veían.
      .catch(() => live && setKnown((now) => (now?.profile === profile ? now : { profile, threads: [] })));
    return () => {
      live = false;
    };
  }, [profile, ...changes]);
  return known && known.profile === profile ? known.threads : null;
}

type Props = {
  profile: string;
  /** La que está abierta. */
  current?: string;
  /** Al cambiar, la lista se vuelve a pedir. */
  pulse: unknown;
  onThread: (id: string) => void;
};

/** Los chats de un perfil, dentro de su carpeta del menú. */
export function Conversaciones({ profile, current, pulse, onThread }: Props) {
  const threads = useConversations(profile, pulse, current);
  const [all, setAll] = useState(false);
  if (!threads) return <Esqueleto label="Cargando los chats" shape="lista" rows={2} />;
  return (
    <>
      {threads.slice(0, all ? undefined : FIRST).map(({ id, title, status }) => (
        <button key={id} type="button" className="sq-menu-item sq-menu-chat" title={title} aria-current={id === current ? 'page' : undefined} onClick={() => onThread(id)}>
          <Icono name="chat" />
          <span className="sq-menu-texto">{title}</span>
          {STATUS[status] && <span className="sq-menu-nota nota">{STATUS[status]}</span>}
        </button>
      ))}
      {threads.length > FIRST && (
        <button type="button" className="sq-menu-item sq-menu-chat" aria-expanded={all} onClick={() => setAll(!all)}>
          <span className="sq-menu-texto">{all ? 'Ver menos' : `Ver los ${threads.length}`}</span>
        </button>
      )}
    </>
  );
}
