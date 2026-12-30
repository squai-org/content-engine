import { useEffect, useState } from 'react';
import { api, type ConversationSummary, FORMAT_LABEL, type ItemView, type Pending, type Profile, STATUS_LABEL } from '../api.ts';
import { Boton } from '../components/Boton.tsx';
import { ChatSurface, Composer, Fallo } from '../components/Chat.tsx';
import { MAX_REFS } from '../components/Menciones.tsx';
import { useDraft } from '../drafts.ts';
import { Thumb } from '../ui.tsx';
import './Principal.css';

/** Cuántos pendientes se ven antes de pedirlos todos. */
const FIRST = 5;

const THREAD_STATUS: Record<ConversationSummary['status'], string> = {
  pendiente: 'Respuesta en curso',
  fallido: 'Sin respuesta',
  respondido: '',
};

type Props = {
  profile: string;
  /** Las piezas de la app: cuando cambian, los pendientes se vuelven a pedir. */
  items: ItemView[];
  timezone: string;
  onThread: (id: string) => void;
  onNew: () => void;
  onOpen: (item: string) => void;
};

/** Lo que espera a la persona en el perfil activo y sus conversaciones. */
export function Principal({ profile, items, timezone, onThread, onNew, onOpen }: Props) {
  const [home, setHome] = useState<{ name: string; pending: Pending[]; threads: ConversationSummary[] } | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  const [all, setAll] = useState(false);
  const draft = useDraft(profile);

  useEffect(() => {
    let live = true;
    Promise.all([
      api<Profile>(`/profiles/${profile}`),
      api<Pending[]>(`/profiles/${profile}/pending`),
      api<ConversationSummary[]>(`/profiles/${profile}/conversations`),
    ])
      .then(([{ name }, pending, threads]) => {
        if (!live) return;
        setHome({ name, pending, threads });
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
  const shown = home?.pending.slice(0, all ? undefined : FIRST) ?? [];
  const proposals = home?.threads.filter(({ proposal }) => proposal) ?? [];
  const threads = home?.threads.filter(({ proposal }) => !proposal) ?? [];

  return (
    <ChatSurface composer={home && <Composer profile={profile} draft={draft} onSent={({ id }) => onThread(id)} />}>
      <div className="sq-principal">
        <div className="sq-principal-titulo">
          <h1 className="titulo-1">{home ? `Hoy en ${home.name}` : 'Principal'}</h1>
          <Boton onClick={onNew}>Nuevo chat</Boton>
        </div>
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
            {shown.length + proposals.length === 0 && <p className="cuerpo sq-principal-nada">No hay piezas que esperen por ti.</p>}
            <ul className="sq-principal-lista">
              {proposals.map((thread) => (
                <li key={thread.id} className="sq-principal-fila">
                  <button type="button" className="sq-principal-abrir" onClick={() => onThread(thread.id)}>
                    <span className="sq-principal-texto">
                      <span className="cuerpo-grande">{thread.title}</span>
                      <span className="cuerpo sq-principal-apoyo">{`Responder al coordinador · ${when(thread.updated_at)}`}</span>
                    </span>
                    <span className="sq-principal-insignia">Rutina</span>
                  </button>
                </li>
              ))}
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
                  <Boton
                    tone="texto"
                    aria-label={`Citar ${item.title}`}
                    disabled={refs.length >= MAX_REFS || refs.some(({ id }) => id === item.id)}
                    onClick={() => draft.change({ refs: [...refs, { id: item.id, title: item.title }] })}
                  >
                    Citar
                  </Boton>
                </li>
              ))}
            </ul>
            {home.pending.length > FIRST && (
              <Boton tone="texto" aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? 'Ver menos' : `Ver los ${home.pending.length} pendientes`}
              </Boton>
            )}
          </section>
        )}
        {threads.length > 0 && (
          <section aria-labelledby="sq-conversaciones">
            <h2 id="sq-conversaciones" className="titulo-3">
              Conversaciones
            </h2>
            <ul className="sq-principal-lista">
              {threads.map((thread) => (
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
