import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type Activity, api, appBase, type ConversationView } from '../api.ts';
import { Boton } from '../components/Boton.tsx';
import { ChatSurface, Composer, Fallo, Messages } from '../components/Chat.tsx';
import { BotonIcono } from '../components/BotonIcono.tsx';
import { Registro } from '../components/Registro.tsx';
import { ContenidoDeSkill } from '../components/ContenidoDeSkill.tsx';
import { Esqueleto } from '../components/Esqueleto.tsx';
import type { OpenPiece } from '../components/Tarjetas.tsx';
import { Vacio } from '../components/Vacio.tsx';
import { useDraft } from '../drafts.ts';
import { useThread } from '../hilo.ts';

/** Cuántos mensajes trae un hilo al abrirse, y cuántos más cada vez que se piden anteriores. */
const PAGE = 60;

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
const pulseOf = (thread: ConversationView | null) => thread?.messages.flatMap(({ cards }) => cards.map(({ id, status, piece }) => `${id}:${status}:${piece?.status ?? ''}`)).join() ?? '';

/** Lo que el hilo le da a lo que se ve en su lugar. */
export type Hilo = { thread: ConversationView | null; pulse: string; reload: () => void };

type Props = {
  profile: string;
  thread?: string;
  /** Es la conversación fija del perfil. */
  main: boolean;
  /** El mensaje que se busca en el hilo. */
  message?: number;
  /** La cabecera, con el nombre del hilo y lo que va antes de él. */
  header: (title: string, before?: ReactNode) => ReactNode;
  /** Al cambiar, el hilo se vuelve a leer: alguien escribió en él desde Producción. */
  changes: number;
  /** Algo del hilo avanzó. */
  onPulse: (pulse: string) => void;
  /** Lo que se ve en el lugar del hilo, como una pieza. El hilo sigue debajo, como estaba. */
  center: (hilo: Hilo) => ReactNode;
  onOpen: OpenPiece;
  /** El trabajo abierto en el panel. */
  work?: string;
  onWork: (work: string) => void;
  onThread: (id: string) => void;
  /** Vuelve al Calendario, si se vino de allí. */
  onBack?: () => void;
};

/** Un hilo del perfil, o uno nuevo mientras no se envía el primer mensaje. */
export function Chat({ profile, thread: id, main, message: linked, header, changes, onPulse, center, onOpen, work, onWork, onThread, onBack }: Props) {
  const path = id ? `/profiles/${profile}/conversations/${id}` : null;
  const [count, setCount] = useState(PAGE);
  /** El mensaje que se pidió ver desde el registro del hilo. */
  const [sought, setSought] = useState<number>();
  useEffect(() => setSought(undefined), [linked]);
  const target = sought ?? linked;
  const query = `?ultimos=${count}${target ? `&mensaje=${target}` : ''}`;
  const { thread, setThread, error, setError, waiting, reload } = useThread(path && path + query, changes);
  const draft = useDraft(profile, id);
  const last = thread?.messages.at(-1);
  const live = useActivity(path, waiting ? last?.id : undefined, reload);
  const activity = live ?? last?.activity;
  const pulse = pulseOf(thread);
  useEffect(() => onPulse(pulse), [pulse]);
  /** La skill propuesta cuyo contenido se está leyendo. Lo que se abra en el centro va en su lugar. */
  const [skill, setSkill] = useState<{ proposal: string; name: string } | null>(null);

  /** Lleva al mensaje. Uno que no está cargado se pide, y la vista va a él cuando llega. */
  function show(message: number) {
    const found = document.querySelector<HTMLElement>(`[data-message="${message}"]`);
    if (!found) return setSought(message);
    found.scrollIntoView({ block: 'center' });
    found.focus({ preventScroll: true });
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
      header={header(
        thread?.title ?? (main ? 'Estudio' : id ? 'Conversación' : 'Chat nuevo'),
        onBack && <BotonIcono icon="volver" label="Volver a Calendario" onClick={onBack} />,
      )}
      composer={
        (thread || !id) && (
          <Composer
            profile={profile}
            thread={id}
            draft={draft}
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
      {thread?.record && <Registro record={thread.record} onMessage={show} onOpen={onOpen} />}
      {thread && thread.earlier > 0 && (
        <div className="sq-chat-antes">
          <Boton tone="texto" onClick={() => setCount(thread.messages.length + PAGE)}>
            Ver mensajes anteriores
          </Boton>
        </div>
      )}
      {thread && <Messages thread={thread} live={live} work={work ?? null} onWork={onWork} onOpen={onOpen} onSkill={(proposal, name) => setSkill({ proposal, name })} onRetry={(message) => act('retry', message)} onChanged={reload} />}
      {thread && !thread.messages.length && (
        <Vacio icon="chat" title="Sin mensajes">
          Pide una pieza, una idea o un cambio, o pregunta por lo que está pendiente en este perfil.
        </Vacio>
      )}
      {id && !thread && !error && <Esqueleto label="Cargando la conversación" />}
      {!id && (
        <Vacio icon="chat" title="Sin mensajes">
          Pide una idea o pregunta por los pendientes, las fechas o el estado de una pieza de este perfil.
        </Vacio>
      )}
    </ChatSurface>
    {center({ thread, pulse, reload }) || (skill && <ContenidoDeSkill profile={profile} {...skill} onClose={() => setSkill(null)} />)}
    </>
  );
}
