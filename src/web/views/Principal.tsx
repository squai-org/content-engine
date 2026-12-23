import { useEffect, useState } from 'react';
import { api, type ConversationSummary, FORMAT_LABEL, type ItemView, type Pending, type Profile, STATUS_LABEL } from '../api.ts';
import { ChatSurface, Composer, Fallo } from '../components/Chat.tsx';
import { useDraft } from '../drafts.ts';
import { Thumb } from '../ui.tsx';
import './Principal.css';

/** Cuántos pendientes se ven antes de pedirlos todos. */
const FIRST = 5;
const MAX_REFS = 10;

const THREAD_STATUS: Record<ConversationSummary['status'], string> = {
  pendiente: 'Preparando la respuesta',
  fallido: 'Sin respuesta',
  respondido: '',
};

type Props = {
  profile: string;
  /** Las piezas de la app: cuando cambian, los pendientes se vuelven a pedir. */
  items: ItemView[];
  timezone: string;
  onProfile: (id: string) => void;
  onThread: (id: string) => void;
  onNew: () => void;
  onOpen: (item: string) => void;
};

/** Lo que espera a la persona en el perfil activo y sus conversaciones. */
export function Principal({ profile, items, timezone, onProfile, onThread, onNew, onOpen }: Props) {
  const [home, setHome] = useState<{ profiles: Profile[]; pending: Pending[]; threads: ConversationSummary[] } | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  const [all, setAll] = useState(false);
  const draft = useDraft(profile);

  useEffect(() => {
    let live = true;
    Promise.all([
      api<Profile[]>('/profiles'),
      api<Pending[]>(`/profiles/${profile}/pending`),
      api<ConversationSummary[]>(`/profiles/${profile}/conversations`),
    ])
      .then(([profiles, pending, threads]) => {
        if (!live) return;
        setHome({ profiles, pending, threads });
        setError('');
      })
      .catch((failure: Error) => {
        if (live) setError(failure.message);
      });
    return () => {
      live = false;
    };
  }, [profile, items, round]);

  const when = (iso: string) =>
    new Intl.DateTimeFormat('es', { timeZone: timezone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  const { refs } = draft.draft;
  const name = home?.profiles.find(({ id }) => id === profile)?.name;
  const shown = home?.pending.slice(0, all ? undefined : FIRST) ?? [];

  return (
    <ChatSurface composer={home && <Composer profile={profile} draft={draft} onSent={({ id }) => onThread(id)} />}>
      <div className="sq-principal">
        <div className="sq-principal-titulo">
          <h1 className="titulo-1">{name ? `Hoy en ${name}` : 'Principal'}</h1>
          <button type="button" className="sq-chat-boton sq-chat-boton-neutro" onClick={onNew}>
            Nuevo chat
          </button>
        </div>
        {home && home.profiles.length > 1 && (
          <div className="sq-principal-perfiles" role="group" aria-label="Perfil activo">
            {home.profiles.map((option) => (
              <button key={option.id} type="button" className="sq-principal-perfil" aria-pressed={option.id === profile} onClick={() => onProfile(option.id)}>
                {option.name}
              </button>
            ))}
          </div>
        )}
        {error && (
          <Fallo action="Actualizar" onAction={() => setRound(round + 1)}>
            {error}
          </Fallo>
        )}
        {!home && !error && (
          <div className="sq-principal-lista" role="status" aria-busy="true" aria-label="Cargando pendientes">
            <span className="sq-principal-hueco" />
            <span className="sq-principal-hueco" />
          </div>
        )}
        {home && (
          <section aria-labelledby="sq-pendientes">
            <h2 id="sq-pendientes" className="titulo-3">
              Pendientes
            </h2>
            {shown.length === 0 && <p className="cuerpo sq-principal-nada">No hay piezas que esperen por ti.</p>}
            <ul className="sq-principal-lista">
              {shown.map(({ reason, item }) => (
                <li key={item.id} className="sq-principal-fila">
                  <button type="button" className="sq-principal-abrir" onClick={() => onOpen(item.id)}>
                    <Thumb item={item} className="sq-principal-imagen" />
                    <span className="sq-principal-texto">
                      <span className="cuerpo-grande">{item.title}</span>
                      <span className="cuerpo sq-principal-apoyo">
                        {[reason, FORMAT_LABEL[item.format], item.scheduled_at && when(item.scheduled_at)].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className={`sq-principal-insignia${item.status === 'error' ? ' sq-principal-insignia-error' : ''}`}>{STATUS_LABEL[item.status]}</span>
                  </button>
                  <button
                    type="button"
                    className="sq-chat-boton"
                    aria-label={`Citar ${item.title}`}
                    disabled={refs.length >= MAX_REFS || refs.some(({ id }) => id === item.id)}
                    onClick={() => draft.change({ refs: [...refs, { id: item.id, title: item.title }] })}
                  >
                    Citar
                  </button>
                </li>
              ))}
            </ul>
            {home.pending.length > FIRST && (
              <button type="button" className="sq-chat-boton" aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? 'Ver menos' : `Ver los ${home.pending.length} pendientes`}
              </button>
            )}
          </section>
        )}
        {home && home.threads.length > 0 && (
          <section aria-labelledby="sq-conversaciones">
            <h2 id="sq-conversaciones" className="titulo-3">
              Conversaciones
            </h2>
            <ul className="sq-principal-lista">
              {home.threads.map((thread) => (
                <li key={thread.id} className="sq-principal-fila">
                  <button type="button" className="sq-principal-abrir" onClick={() => onThread(thread.id)}>
                    <span className="sq-principal-texto">
                      <span className="cuerpo-grande">{thread.title}</span>
                      <span className="cuerpo sq-principal-apoyo">{[THREAD_STATUS[thread.status], when(thread.updated_at)].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </ChatSurface>
  );
}
