import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Activity, api, type ConversationView, instant } from '../api.ts';
import type { useDraft } from '../drafts.ts';
import { joinCards, type ThreadCard, writingNotes } from '../publicaciones.ts';
import { Markdown } from '../ui.tsx';
import { Actividad, Escribiendo } from './Actividad.tsx';
import { AttachButton, DraftAttachments, SentAttachments, useAttachments } from './Adjuntos.tsx';
import { Dictado } from './Dictado.tsx';
import { Icono } from './Icono.tsx';
import { DraftMentions, MentionMenu, useMentions } from './Menciones.tsx';
import { Mensaje } from './Mensaje.tsx';
import { ModeloDelMensaje, ModeloUsado } from './Modelo.tsx';
import { Publicacion } from './Publicacion.tsx';
import { type OpenPiece, type OpenSkill, Tarjeta } from './Tarjetas.tsx';
import './Chat.css';

/** Un problema que se queda a la vista hasta resolverse, con su salida. */
export const Fallo = ({ children, action, onAction }: { children: ReactNode; action?: string; onAction?: () => void }) => (
  <Mensaje tone="error" action={action && onAction ? { label: action, onAct: onAction } : undefined}>
    {children}
  </Mensaje>
);

type SurfaceProps = {
  header?: ReactNode;
  children: ReactNode;
  composer: ReactNode;
  /** Cambia con cada mensaje: la vista sigue el final mientras la persona no haya subido. Sin él, abre arriba. */
  follow?: string;
  /** El mensaje donde abre, en vez del final. */
  target?: number;
  /** El primer mensaje cargado: al traer anteriores, lo que se leía no se mueve. */
  start?: number;
};

/** El contenido se desplaza por detrás de la caja flotante, y al final deja libre justo el alto que ella ocupa. */
export function ChatSurface({ header, children, composer, follow, target, start }: SurfaceProps) {
  const feed = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const following = follow !== undefined;
  const stick = useRef(following);
  const [away, setAway] = useState(false);
  const sought = useRef<number>(undefined);

  const settle = () => {
    const node = feed.current;
    if (node && stick.current) node.scrollTop = node.scrollHeight;
  };
  /** El primer mensaje a la vista y a qué altura estaba: es lo que se lee, aunque el hilo cambie de ancho. */
  const anchor = useRef<{ node: Element; top: number }>(undefined);
  const width = useRef(0);
  const onScroll = () => {
    const node = feed.current;
    if (!node || !following) return;
    const { top } = node.getBoundingClientRect();
    const first = [...node.querySelectorAll('[data-message]')].find((entry) => entry.getBoundingClientRect().bottom > top);
    anchor.current = first && { node: first, top: first.getBoundingClientRect().top - top };
    stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40;
    setAway(!stick.current);
  };

  useLayoutEffect(() => {
    const found = target === sought.current ? null : feed.current?.querySelector<HTMLElement>(`[data-message="${target}"]`);
    if (!found) return settle();
    sought.current = target;
    stick.current = false;
    found.scrollIntoView({ block: 'center' });
    found.focus({ preventScroll: true });
    // Según dónde quedó: si el hilo cabe entero sigue al final y no ofrece bajar.
    onScroll();
  }, [follow, target]);
  /** Devuelve lo que se leía a la altura donde estaba. */
  const hold = () => {
    const node = feed.current;
    if (!node || stick.current || !anchor.current?.node.isConnected) return;
    node.scrollTop += anchor.current.node.getBoundingClientRect().top - node.getBoundingClientRect().top - anchor.current.top;
  };
  useLayoutEffect(hold, [start]);
  useLayoutEffect(() => {
    const [node, floating] = [feed.current, box.current];
    if (!node || !floating) return;
    const observer = new ResizeObserver(() => {
      node.style.setProperty('--sq-chat-caja', `${floating.offsetHeight}px`);
      // Al abrir o cerrar un panel al lado, el texto se reparte en otras líneas y lo leído se correría.
      if (width.current && node.clientWidth !== width.current) hold();
      width.current = node.clientWidth;
      settle();
    });
    observer.observe(floating);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="sq-chat">
      {header}
      <div className="sq-chat-marco">
        <div className="sq-chat-hilo" ref={feed} onScroll={onScroll}>
          <div className="sq-chat-ancho">{children}</div>
        </div>
        <div className="sq-chat-flota" ref={box}>
          {away && (
            <button
              type="button"
              className="sq-chat-final"
              onClick={() => {
                const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
                feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior });
              }}
            >
              <Icono name="abajo" />
              Ir al final
            </button>
          )}
          {composer}
        </div>
      </div>
    </div>
  );
}

type ComposerProps = {
  profile: string;
  /** El hilo donde escribe; sin él, el mensaje abre uno. */
  thread?: string;
  /** Qué parte del hilo se está viendo: enviar devuelve la misma. */
  query?: string;
  draft: ReturnType<typeof useDraft>;
  /** Con una respuesta en curso: la corta. Mientras tanto se puede escribir, pero no enviar. */
  onStop?: () => void;
  onSent: (thread: ConversationView) => void;
  /** Cada vez que cambia, se pone a escribir aquí. */
  focus?: number;
  /** Cómo se nombra la caja; mientras está vacía también lo dice. */
  label?: string;
  /** La pieza de la que se escribe: va citada aunque no se haya señalado nada de ella. */
  about?: { id: string; title: string };
};

/** Una sola superficie para lo citado, el texto y los botones. */
export function Composer({ profile, thread, query = '', draft: { draft, change, clear }, onStop, onSent, focus, label, about }: ComposerProps) {
  const box = useRef<HTMLFormElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const live = useRef(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [dictating, setDictating] = useState(false);
  const files = useAttachments({ profile, draft, change, box, locked: sending });
  const mentions = useMentions({ profile, draft, change, area, box, locked: sending });
  const ready = draft.text.trim() !== '' && !mentions.pasting && draft.attachments.every(({ state }) => state === 'listo') && !sending && !dictating && !onStop;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    const node = area.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${node.scrollHeight}px`;
  }, [draft.text]);

  async function send() {
    if (!ready) return;
    setSending(true);
    setError('');
    try {
      const base = `/profiles/${profile}/conversations`;
      const refs = mentions.toSend();
      const cited = about && !refs.some(({ id }) => id === about.id) ? [{ kind: 'pieza', id: about.id }, ...refs] : refs;
      const body = { text: draft.text, key: draft.key, refs: cited, attachments: files.toSend(), ...(draft.choice ? { choice: draft.choice } : {}) };
      const sent = await api<ConversationView>(thread ? `${base}/${thread}/messages${query}` : base, 'POST', body);
      clear();
      // Si la persona ya se fue a otro perfil o vista, el envío no la trae de vuelta.
      if (live.current) onSent(sent);
    } catch (failure) {
      setError(`No se envió. ${(failure as Error).message}`);
      await mentions.check();
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    if (focus) area.current?.focus();
  }, [focus]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (mentions.onKey(event)) return;
    // En un teclado táctil, Intro es la única forma de cambiar de línea.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || matchMedia('(pointer: coarse)').matches) return;
    event.preventDefault();
    send();
  };

  return (
    <form
      ref={box}
      className={`sq-chat-caja${files.dragging ? ' sq-chat-soltar' : ''}`}
      onPaste={(event) => {
        const text = event.clipboardData.getData('text/plain').trim();
        if (!event.clipboardData.files.length && mentions.onPaste(text, (link) => files.add([], [link]))) event.preventDefault();
        else files.onPaste(event);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {error && <Fallo>{error}</Fallo>}
      <DraftAttachments files={files} attachments={draft.attachments} locked={sending} onRemoved={() => area.current?.focus()} />
      <DraftMentions mentions={mentions} refs={draft.refs} locked={sending} onRemoved={() => area.current?.focus()} />
      <textarea
        ref={area}
        className="sq-chat-texto"
        rows={1}
        maxLength={8000}
        aria-label={label ?? 'Mensaje'}
        placeholder={files.dragging ? 'Suelta para adjuntar' : (label ?? 'Escribe un mensaje')}
        value={draft.text}
        readOnly={sending || mentions.pasting}
        onChange={(event) => change({ text: event.target.value })}
        onKeyDown={onKeyDown}
        {...mentions.field}
      />
      <MentionMenu mentions={mentions} />
      <ModeloDelMensaje choice={draft.choice} onChange={(choice) => change({ choice })} disabled={sending} />
      <div className="sq-chat-acciones">
        <AttachButton files={files} disabled={sending} />
        <Dictado
          disabled={sending}
          onBusy={setDictating}
          onText={(text) => {
            change((now) => ({ text: [now.text.trimEnd(), text].filter(Boolean).join(' ').slice(0, 8000) }));
            area.current?.focus();
          }}
        />
        {onStop ? (
          <button type="button" className="sq-chat-enviar sq-chat-detener" aria-label="Detener" onClick={onStop}>
            <Icono name="detener" />
          </button>
        ) : (
          <button type="submit" className="sq-chat-enviar" aria-label="Enviar" disabled={!ready}>
            <Icono name="enviar" size={20} />
          </button>
        )}
      </div>
    </form>
  );
}

type CardsProps = {
  cards: ThreadCard[];
  profile: string;
  /** El trabajo que está abierto en el panel. */
  work: string | null;
  onWork: (id: string) => void;
  onOpen: OpenPiece;
  onSkill: OpenSkill;
  /** Algo cambió desde una tarjeta: el hilo se vuelve a pedir. */
  onChanged: () => void;
};

/** Las tarjetas de un mensaje. Es una función y no un componente: en el hilo van al lado de los mensajes, sin nada en medio. */
export const cardsOf = ({ cards, profile, work, onWork, onOpen, onSkill, onChanged }: CardsProps) =>
  cards.map((card) =>
    card.type === 'publicacion' ? (
      <Publicacion key={card.id} card={card} profile={profile} onOpen={onOpen} onDone={onChanged} />
    ) : (
      <Tarjeta key={card.id} card={card} profile={profile} work={work} onWork={onWork} onOpen={onOpen} onSkill={onSkill} onDone={onChanged} />
    ),
  );

type MessagesProps = Omit<CardsProps, 'cards' | 'profile'> & {
  thread: ConversationView;
  /** Cómo va la respuesta del último mensaje, más al día que el hilo; sin ella vale la que trae él. */
  live: Activity | null;
  onRetry: (message: number) => void;
};

/** Los mensajes de un hilo. Solo el último se puede reintentar. */
export function Messages({ thread: { profile_id: profile, messages }, live, work, onWork, onOpen, onSkill, onRetry, onChanged }: MessagesProps) {
  const last = messages.at(-1);
  const cards = joinCards(messages);
  const notes = writingNotes(messages);
  return (
    <div role="log" aria-label="Mensajes" className="sq-chat-mensajes">
      {/* Mensajes y tarjetas son hermanos: al llegar la respuesta, la tarjeta que iba con la pregunta queda después de ella sin volver a crearse. */}
      {messages.flatMap((message) => {
        const waiting = message.status === 'pendiente';
        const activity = (waiting && message === last && live) || message.activity;
        return [
          <div key={message.id} className="sq-chat-turno">
            <div className={`sq-chat-mensaje sq-chat-de-${message.author}`} data-message={message.id} tabIndex={-1}>
              {message.author === 'rutina' ? <span className="etiqueta">Tocó la rutina</span> : <span className="sq-chat-oculto">{message.author === 'persona' ? 'Tú:' : 'Coordinador:'}</span>}
              {message.author !== 'coordinador' ? <p>{message.text}</p> : <Markdown source={message.text} />}
              <SentAttachments profile={profile} attachments={message.attachments} />
              {message.refs.length > 0 && (
                <ul className="sq-chat-citas" aria-label="Piezas citadas">
                  {message.refs.map((ref) => (
                    <li key={`${ref.id}-${ref.version}`}>
                      {ref.title === null ? (
                        <span className="sq-chat-cita nota">{ref.kind === 'recurso' ? 'Recurso no disponible' : 'Pieza no disponible'}</span>
                      ) : ref.kind === 'recurso' ? (
                        <span className="sq-chat-cita nota">
                          <span>{ref.title}</span>
                          <span className="sq-chat-version">Recurso</span>
                          <span className="sq-chat-version">Versión {ref.version}</span>
                        </span>
                      ) : (
                        <button type="button" className="sq-chat-cita nota" onClick={() => onOpen(ref.id, ref.copy, ref.slide, ref.second === undefined ? undefined : { version: ref.version, at: ref.second })}>
                          <span>{ref.title}</span>
                          {ref.slide && <span className="sq-chat-version">Lámina {ref.slide}</span>}
                          {ref.second !== undefined && <span className="sq-chat-version">En {instant(ref.second)}</span>}
                          {(ref.copy?.number ?? ref.version) > 0 && <span className="sq-chat-version">Versión {ref.copy?.number ?? ref.version}</span>}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {activity && <Actividad activity={activity} status={message.status} notes={notes.get(message.id)} />}
            {waiting && activity && <Escribiendo text={activity.text} />}
            <ModeloUsado choice={message.choice} ran={message.ran} waiting={waiting} />
          </div>,
          ...cardsOf({ cards: cards.get(message.id) ?? [], profile, work, onWork, onOpen, onSkill, onChanged }),
          message.status === 'fallido' && (
            <Fallo key={`fallo-${message.id}`} action={message === last ? 'Reintentar' : undefined} onAction={() => onRetry(message.id)}>
              {message.error}
            </Fallo>
          ),
        ];
      })}
    </div>
  );
}
