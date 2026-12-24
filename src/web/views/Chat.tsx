import { useEffect, useState } from 'react';
import { api, type ConversationView } from '../api.ts';
import { Boton } from '../components/Boton.tsx';
import { ChatSurface, Composer, Fallo, Messages } from '../components/Chat.tsx';
import { Icono } from '../components/Icono.tsx';
import { working } from '../components/Tarjetas.tsx';
import { useDraft } from '../drafts.ts';

const POLL_MS = 1000;

/** El hilo guardado. Mientras espera una respuesta o un encargo lo vuelve a pedir, también después de recargar o de un corte de red. */
function useThread(path: string | null) {
  const [thread, setThread] = useState<ConversationView | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  const waiting = thread?.messages.at(-1)?.status === 'pendiente';
  const polling = waiting || !!thread?.messages.some(({ cards }) => cards.some(working));

  useEffect(() => {
    if (!path) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll(url: string) {
      try {
        const next = await api<ConversationView>(url);
        if (!live) return;
        setThread(next);
        setError('');
      } catch (failure) {
        if (!live) return;
        setError((failure as Error).message);
      }
      if (polling) timer = setTimeout(poll, POLL_MS, url);
    }
    poll(path);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [path, round, polling]);

  return { thread, setThread, error, setError, waiting, reload: () => setRound((value) => value + 1) };
}

type Props = {
  profile: string;
  thread?: string;
  /** El mensaje que se busca en el hilo. */
  message?: number;
  onThread: (id: string) => void;
  onNew: () => void;
  /** A dónde lleva la flecha, y su nombre. */
  back: string;
  onBack: () => void;
  onOpen: (item: string) => void;
};

/** Un hilo del perfil, o uno nuevo mientras no se envía el primer mensaje. */
export function Chat({ profile, thread: id, message: target, onThread, onNew, back, onBack, onOpen }: Props) {
  const path = id ? `/profiles/${profile}/conversations/${id}` : null;
  const { thread, setThread, error, setError, waiting, reload } = useThread(path);
  const draft = useDraft(profile, id);
  const last = thread?.messages.at(-1);

  async function act(action: 'retry' | 'stop', message: number) {
    try {
      setThread(await api<ConversationView>(`${path}/messages/${message}/${action}`, 'POST'));
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  return (
    <ChatSurface
      follow={last ? `${last.id}-${last.status}` : ''}
      target={thread?.messages.some((entry) => entry.id === target) ? target : undefined}
      header={
        <header className="sq-chat-cabecera">
          <button type="button" className="sq-chat-volver" aria-label={`Volver a ${back}`} onClick={onBack}>
            <Icono name="volver" size={20} />
          </button>
          <h1 className="titulo-3">{thread?.title ?? (id ? 'Conversación' : 'Chat nuevo')}</h1>
          {id && (
            <Boton tone="texto" onClick={onNew}>
              Nuevo chat
            </Boton>
          )}
        </header>
      }
      composer={
        (thread || !id) && (
          <Composer
            profile={profile}
            thread={id}
            draft={draft}
            onStop={waiting && last ? () => act('stop', last.id) : undefined}
            onSent={(sent) => (id ? setThread(sent) : onThread(sent.id))}
          />
        )
      }
    >
      {error && (
        <Fallo action="Actualizar" onAction={reload}>
          {error}
        </Fallo>
      )}
      {thread && <Messages thread={thread} onOpen={onOpen} onRetry={(message) => act('retry', message)} onChanged={reload} />}
      {id && !thread && !error && (
        <p className="sq-chat-espera cuerpo" role="status">
          Cargando la conversación…
        </p>
      )}
      {!id && (
        <div className="sq-chat-vacio cuerpo">
          <h2 className="titulo-3">Sin mensajes</h2>
          <p>Pide una idea o pregunta por los pendientes, las fechas o el estado de una pieza de este perfil.</p>
        </div>
      )}
    </ChatSurface>
  );
}
