import { useEffect, useRef, useState } from 'react';
import { api, type ConversationView, type CopyRef } from '../api.ts';
import { Boton } from '../components/Boton.tsx';
import { ChatSurface, Composer, Fallo, Messages } from '../components/Chat.tsx';
import { Icono } from '../components/Icono.tsx';
import { useNarrow } from '../components/PanelLateral.tsx';
import { type OpenPiece, working } from '../components/Tarjetas.tsx';
import { Visor } from '../components/Visor.tsx';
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
  timezone: string;
  thread?: string;
  /** El mensaje que se busca en el hilo. */
  message?: number;
  /** La pieza abierta al lado. */
  piece?: string;
  onPiece: (item: string) => void;
  onClosePiece: () => void;
  onThread: (id: string) => void;
  onNew: () => void;
  /** A dónde lleva la flecha, y su nombre. */
  back: string;
  onBack: () => void;
  onOpen: (item: string) => void;
};

/** Un hilo del perfil, o uno nuevo mientras no se envía el primer mensaje. */
export function Chat({ profile, timezone, thread: id, message: target, piece, onPiece, onClosePiece, onThread, onNew, back, onBack, onOpen }: Props) {
  const path = id ? `/profiles/${profile}/conversations/${id}` : null;
  const { thread, setThread, error, setError, waiting, reload } = useThread(path);
  const draft = useDraft(profile, id);
  const last = thread?.messages.at(-1);
  const narrow = useNarrow();
  const [copy, setCopy] = useState<CopyRef | null>(null);
  const [slide, setSlide] = useState<number>();
  /** Pide el foco para la caja; si el visor tapa el chat, espera a que se cierre. */
  const [focus, setFocus] = useState(0);
  const asked = useRef(false);
  useEffect(() => {
    if (piece || !asked.current) return;
    asked.current = false;
    setFocus((value) => value + 1);
  }, [piece]);

  // Un texto o una lámina se revisa junto al chat. Lo demás todavía se abre en su ventana.
  const open: OpenPiece = (item, version, seen) => {
    if (!version && !seen) return onOpen(item);
    setCopy(version ?? null);
    setSlide(seen);
    onPiece(item);
  };

  function ask(item: string, title: string, version?: CopyRef, seen?: number) {
    draft.change(({ refs }) => ({ refs: [...refs.filter((ref) => ref.id !== item), { id: item, title, ...(version && { copy: version }), ...(seen && { slide: seen }) }] }));
    if (!narrow) return setFocus((value) => value + 1);
    asked.current = true;
    onClosePiece();
  }

  async function act(action: 'retry' | 'stop', message: number) {
    try {
      setThread(await api<ConversationView>(`${path}/messages/${message}/${action}`, 'POST'));
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  return (
    <>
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
            focus={focus}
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
      {thread && <Messages thread={thread} onOpen={open} onRetry={(message) => act('retry', message)} onChanged={reload} />}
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
    {piece && (
      <Visor
        key={`${piece}/${copy ? `${copy.profile_id}/${copy.network}/${copy.number}` : ''}/${slide ?? ''}`}
        item={piece}
        profile={profile}
        timezone={timezone}
        target={copy}
        slide={slide}
        pulse={thread?.messages.flatMap(({ cards }) => cards.map(({ id: card, status }) => `${card}:${status}`)).join() ?? ''}
        onClose={onClosePiece}
        onAsk={(title, version, seen) => ask(piece, title, version, seen)}
        onOpen={() => {
          // En pantallas pequeñas el visor taparía la pieza.
          if (narrow) onClosePiece();
          onOpen(piece);
        }}
      />
    )}
    </>
  );
}
