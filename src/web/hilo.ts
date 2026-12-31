/** Un hilo guardado, y lo que se dijo en él de una pieza. */
import { useEffect, useState } from 'react';
import { api, type Card, type ConversationView } from './api.ts';
import { working } from './components/Tarjetas.tsx';
import { underway } from './envios.ts';

const POLL_MS = 1000;
/** Lo que sale a las redes cambia más despacio. */
const SENDING_MS = 4000;

/**
 * El hilo guardado. Mientras espera una respuesta, un encargo o un envío lo vuelve a pedir, también después de recargar o de un corte
 * de red. `pulse`: al cambiar lo pide de inmediato, porque alguien escribió en él desde otro lado.
 */
export function useThread(url: string | null, pulse?: unknown) {
  const [thread, setThread] = useState<ConversationView | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  const waiting = thread?.messages.at(-1)?.status === 'pendiente';
  const has = (what: (card: Card) => boolean) => !!thread?.messages.some(({ cards }) => cards.some((card) => what(card)));
  const polling = waiting || has(working) ? POLL_MS : has(underway) ? SENDING_MS : null;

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
      if (polling) timer = setTimeout(poll, polling, from);
    }
    poll(url);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [url, round, polling, pulse]);

  return { thread, setThread, error, setError, waiting, reload: () => setRound((value) => value + 1) };
}

export type Message = ConversationView['messages'][number];

/** Lo que la persona dijo citando una pieza y lo que se le respondió, desde lo más reciente. */
export function exchangesAbout(messages: Message[], piece: string, last = 3): { said: Message; reply: Message | null }[] {
  return messages
    .flatMap((said, index) => {
      if (said.author !== 'persona' || !said.refs.some(({ kind, id }) => kind === 'pieza' && id === piece)) return [];
      const next = messages[index + 1];
      return [{ said, reply: next?.author === 'coordinador' ? next : null }];
    })
    .slice(-last);
}
