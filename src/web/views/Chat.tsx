import { useEffect, useRef, useState } from 'react';
import { type Activity, api, appBase, type ConversationSummary, type ConversationView, type CopyRef } from '../api.ts';
import { Boton } from '../components/Boton.tsx';
import { ChatSurface, Composer, Fallo, Messages } from '../components/Chat.tsx';
import { Conversaciones } from '../components/Conversaciones.tsx';
import { Icono } from '../components/Icono.tsx';
import { PanelLateral, useNarrow } from '../components/PanelLateral.tsx';
import { type Momento, type OpenPiece, working } from '../components/Tarjetas.tsx';
import { PanelTrabajo } from '../components/Trabajo.tsx';
import { Visor } from '../components/Visor.tsx';
import { useDraft } from '../drafts.ts';
import { openProposal } from '../publicaciones.ts';
import { useWorkPanel } from '../panel-trabajo.ts';

const POLL_MS = 1000;
/** Cuántos mensajes trae un hilo al abrirse, y cuántos más cada vez que se piden anteriores. */
const PAGE = 60;

/** El hilo guardado. Mientras espera una respuesta o un encargo lo vuelve a pedir, también después de recargar o de un corte de red. */
function useThread(url: string | null) {
  const [thread, setThread] = useState<ConversationView | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  const waiting = thread?.messages.at(-1)?.status === 'pendiente';
  const polling = waiting || !!thread?.messages.some(({ cards }) => cards.some(working));

  useEffect(() => {
    if (!url) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll(from: string) {
      try {
        const next = await api<ConversationView>(from);
        if (!live) return;
        setThread(next);
        setError('');
      } catch (failure) {
        if (!live) return;
        setError((failure as Error).message);
      }
      if (polling) timer = setTimeout(poll, POLL_MS, from);
    }
    poll(url);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [url, round, polling]);

  return { thread, setThread, error, setError, waiting, reload: () => setRound((value) => value + 1) };
}

/**
 * Cómo va la respuesta de un mensaje, por una conexión que avisa cada cambio. Es un adelanto: si se corta, el navegador la
 * reintenta y mientras tanto vale lo que trae el hilo cada vez que se pide.
 */
function useActivity(path: string | null, message: number | undefined, onEnd: () => void): Activity | null {
  const [seen, setSeen] = useState<{ message: number; activity: Activity } | null>(null);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    if (!path || message === undefined) return;
    const source = new EventSource(`${appBase}api${path}/messages/${message}/activity`);
    source.onmessage = ({ data }) => setSeen({ message, activity: JSON.parse(data) as Activity });
    source.onerror = () => setSeen(null);
    source.addEventListener('fin', () => {
      source.close();
      end.current();
    });
    return () => {
      source.close();
      setSeen(null);
    };
  }, [path, message]);
  return seen && seen.message === message ? seen.activity : null;
}

/** Cambia cuando algo del hilo avanza. */
const pulseOf = (thread: ConversationView | null) => thread?.messages.flatMap(({ cards }) => cards.map(({ id, status }) => `${id}:${status}`)).join() ?? '';

type Props = {
  profile: string;
  timezone: string;
  thread?: string;
  /** Es la conversación fija del perfil. */
  main: boolean;
  /** Las demás conversaciones: donde no cabe el menú se abren desde aquí. */
  threads: ConversationSummary[];
  /** El mensaje que se busca en el hilo. */
  message?: number;
  /** La pieza abierta al lado. */
  piece?: string;
  onPiece: (item: string) => void;
  onClosePiece: () => void;
  /** El trabajo abierto al lado: su id, o `lista`. */
  work?: string;
  onWork: (work: string) => void;
  onCloseWork: () => void;
  onThread: (id: string) => void;
  onNew: () => void;
  /** A dónde lleva la flecha. Sin él no hay flecha. */
  back?: string;
  onBack: () => void;
  onOpen: (item: string) => void;
};

/** Un hilo del perfil, o uno nuevo mientras no se envía el primer mensaje. */
export function Chat({ profile, timezone, thread: id, main, threads, message: target, piece, onPiece, onClosePiece, work, onWork, onCloseWork, onThread, onNew, back, onBack, onOpen }: Props) {
  const path = id ? `/profiles/${profile}/conversations/${id}` : null;
  const [count, setCount] = useState(PAGE);
  const query = `?ultimos=${count}${target ? `&mensaje=${target}` : ''}`;
  const { thread, setThread, error, setError, waiting, reload } = useThread(path && path + query);
  const draft = useDraft(profile, id);
  const last = thread?.messages.at(-1);
  const live = useActivity(path, waiting ? last?.id : undefined, reload);
  const activity = live ?? last?.activity;
  const narrow = useNarrow();
  const panel = useWorkPanel(profile, pulseOf(thread), work, { waits: main, onWork, onCloseWork });
  const [listing, setListing] = useState(false);
  const [copy, setCopy] = useState<CopyRef | null>(null);
  const [slide, setSlide] = useState<number>();
  const [moment, setMoment] = useState<Momento>();
  /** Pide el foco para la caja; si el visor tapa el chat, espera a que se cierre. */
  const [focus, setFocus] = useState(0);
  const asked = useRef(false);
  useEffect(() => {
    if (piece || !asked.current) return;
    asked.current = false;
    setFocus((value) => value + 1);
  }, [piece]);

  // Una publicación, un texto, una lámina o un instante se revisa junto al chat. Lo demás todavía se abre en su ventana.
  const open: OpenPiece = (item, version, seen, beside, watched) => {
    if (!version && !seen && !beside && !watched) return onOpen(item);
    setCopy(version ?? null);
    setSlide(seen);
    setMoment(watched);
    onPiece(item);
  };

  function ask(item: string, title: string, version?: CopyRef, seen?: number, watched?: Momento) {
    draft.change(({ refs }) => ({ refs: [...refs.filter((ref) => ref.id !== item), { id: item, title, name: refs.find((ref) => ref.id === item)?.name, ...(version && { copy: version }), ...(seen && { slide: seen }), ...(watched && { version: watched.version, second: watched.at }) }] }));
    if (!narrow) return setFocus((value) => value + 1);
    asked.current = true;
    onClosePiece();
  }

  async function act(action: 'retry' | 'stop', message: number) {
    try {
      setThread(await api<ConversationView>(`${path}/messages/${message}/${action}${query}`, 'POST'));
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  return (
    <>
    <ChatSurface
      follow={last ? `${last.id}-${last.status}-${waiting && activity ? [activity.text, activity.steps].map(({ length }) => length) : ''}` : ''}
      start={thread?.messages[0]?.id}
      target={thread?.messages.some((entry) => entry.id === target) ? target : undefined}
      header={
        <header className="sq-chat-cabecera">
          {back && (
            <button type="button" className="sq-chat-volver" aria-label={`Volver a ${back}`} onClick={onBack}>
              <Icono name="volver" size={20} />
            </button>
          )}
          <h1 className="titulo-3">{thread?.title ?? (main ? 'Principal' : id ? 'Conversación' : 'Chat nuevo')}</h1>
          {/* Donde cabe, las dos cosas están en el menú. */}
          {narrow && main && (
            <Boton tone="texto" aria-expanded={listing} onClick={() => setListing(true)}>
              Conversaciones
            </Boton>
          )}
          {narrow && !main && id && (
            <Boton tone="texto" onClick={onNew}>
              Nuevo chat
            </Boton>
          )}
          <Boton aria-expanded={panel.open && !piece} onClick={panel.toggle}>
            {panel.active ? `Trabajo · ${panel.active}` : panel.waits ? `Te esperan · ${panel.waits}` : 'Trabajo'}
          </Boton>
        </header>
      }
      composer={
        (thread || !id) && (
          <Composer
            profile={profile}
            thread={id}
            draft={draft}
            focus={focus}
            query={query}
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
      {thread && thread.earlier > 0 && (
        <div className="sq-chat-antes">
          <Boton tone="texto" onClick={() => setCount(thread.messages.length + PAGE)}>
            Ver mensajes anteriores
          </Boton>
        </div>
      )}
      {thread && <Messages thread={thread} live={live} piece={piece} work={piece ? null : panel.selected} onWork={onWork} onOpen={open} onRetry={(message) => act('retry', message)} onChanged={reload} />}
      {thread && !thread.messages.length && (
        <div className="sq-chat-vacio cuerpo">
          <h2 className="titulo-3">Sin mensajes</h2>
          <p>Pide una pieza, una idea o un cambio, o pregunta por lo que está pendiente en este perfil.</p>
        </div>
      )}
      {id && !thread && !error && (
        <div className="sq-chat-mensajes" role="status" aria-busy="true" aria-label="Cargando la conversación">
          <span className="sq-chat-hueco" />
          <span className="sq-chat-hueco" />
          <span className="sq-chat-hueco" />
        </div>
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
        key={`${piece}/${copy ? `${copy.profile_id}/${copy.network}/${copy.number}` : ''}/${slide ?? ''}/${moment ? `${moment.version}@${moment.at}` : ''}`}
        item={piece}
        profile={profile}
        timezone={timezone}
        target={copy}
        slide={slide}
        moment={moment}
        proposal={thread && openProposal(thread.messages, piece)}
        onConfirmed={reload}
        pulse={pulseOf(thread)}
        onClose={onClosePiece}
        onAsk={(title, version, seen, watched) => ask(piece, title, version, seen, watched)}
        onOpen={() => {
          // En pantallas pequeñas el visor taparía la pieza.
          if (narrow) onClosePiece();
          onOpen(piece);
        }}
      />
    )}
    {listing && narrow && (
      <PanelLateral title="Conversaciones" onClose={() => setListing(false)}>
        <div className="nav-list">
          <Conversaciones threads={threads} onThread={onThread} onNew={onNew} />
        </div>
      </PanelLateral>
    )}
    {!piece && panel.open && (
      <PanelTrabajo
        {...panel.shown}
        profile={profile}
        timezone={timezone}
        onOpenPiece={(item, version) => {
          // En pantallas pequeñas el panel taparía la pieza.
          if (narrow && !version) panel.close();
          open(item, version);
        }}
        onThread={onThread}
        onChanged={() => {
          panel.reload();
          reload();
        }}
      />
    )}
    </>
  );
}
