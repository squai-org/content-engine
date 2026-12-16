import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Operation, type TemplateChat, type TemplateConversation, type TemplateTurn } from '../api.ts';
import { Icon } from '../ui.tsx';

/** Cada cuánto se pregunta por un turno en curso, y cada cuánto se reintenta sin conexión. */
const POLL_MS = 1000;
const OFFLINE_MS = 3000;

const VERB: Record<Operation['op'], string> = {
  update: 'Cambia',
  create: 'Crea',
  delete: 'Borra',
  move: 'Mueve',
  group: 'Agrupa',
  ungroup: 'Desagrupa',
  replace: 'Recompone',
  'slide-create': 'Crea la lámina',
  'slide-delete': 'Borra la lámina',
  'slide-move': 'Mueve la lámina',
  'slide-update': 'Cambia la lámina',
  fields: 'Define',
  sample: 'Cambia la muestra de',
  'component-create': 'Crea el componente',
  'component-update': 'Cambia el componente',
  'component-delete': 'Borra el componente',
  override: 'Ajusta en su instancia',
};

/** Sobre qué actúa una operación, con los nombres de capa que conoce el editor. */
function target(operation: Operation, name: (id: string) => string): string {
  switch (operation.op) {
    case 'create':
      return operation.layer.name;
    case 'group':
      return operation.layers.map(name).join(', ');
    case 'replace':
      return 'toda la plantilla';
    case 'slide-create':
      return operation.slide.name ?? operation.slide.id;
    case 'slide-delete':
    case 'slide-move':
    case 'slide-update':
    case 'sample':
      return operation.slide;
    case 'fields':
      return 'los campos';
    case 'component-create':
      return operation.component.name;
    case 'component-update':
    case 'component-delete':
      return operation.component;
    case 'override':
      return name(operation.layer);
    default:
      return name(operation.layer);
  }
}

/** Lo que hace una propuesta, una línea por operación. */
function summary(operations: Operation[], name: (id: string) => string): string[] {
  return operations.map((operation) => `${VERB[operation.op]} ${target(operation, name)}`);
}

/** Lo que el editor pone en un turno: sobre qué revisión y selección se pide, y avisa cuál turno salió de ahí. */
export type TurnStart = { revision: number; selection: string[]; sent: (turn: number) => void };

/**
 * El chat de la plantilla: reanuda la conversación más reciente, deja empezar otra y muestra cada turno con su
 * progreso y su resultado. Las propuestas las aplica el editor (`onProposal` al llegar, `onApply` al revisarlas),
 * así comparten el borrador y el deshacer con el lienzo. Abrirlo no llama a Claude.
 */
export function TemplateChatPanel({
  path,
  selection,
  blocked,
  revision,
  name,
  begin,
  onProposal,
  onApply,
  onClearSelection,
}: {
  path: (suffix?: string) => string;
  /** Las capas seleccionadas, con su nombre: a ellas se limita el pedido. */
  selection: { id: string; name: string }[];
  /** Por qué no se puede pedir ahora (guardando, en conflicto); vacío si se puede. */
  blocked: string;
  /** La revisión guardada del borrador: si no es la de una propuesta, esta está en conflicto. */
  revision: number;
  name: (id: string) => string;
  begin: () => TurnStart;
  onProposal: (turn: TemplateTurn) => void;
  onApply: (turn: TemplateTurn) => void;
  onClearSelection: () => void;
}) {
  const [chats, setChats] = useState<TemplateChat[]>([]);
  const [chat, setChat] = useState<string | null>(null);
  const [turns, setTurns] = useState<TemplateTurn[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [sending, setSending] = useState(false);
  /** Los turnos en curso que vio esta sesión: al terminar con una propuesta, el editor decide si la aplica. */
  const watching = useRef(new Set<number>());
  const proposal = useRef(onProposal);
  proposal.current = onProposal;
  const end = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (id: string) => {
      const data = await api<TemplateConversation>(path(`/chats/${id}`));
      setTurns(data.turns);
      for (const turn of data.turns) {
        if (turn.status === 'running') watching.current.add(turn.id);
        else if (watching.current.delete(turn.id) && turn.status === 'proposed') proposal.current(turn);
      }
      return data.turns;
    },
    [path],
  );

  // Al abrir, la conversación más reciente de la plantilla.
  useEffect(() => {
    let live = true;
    api<TemplateChat[]>(path('/chats'))
      .then((list) => {
        if (!live) return;
        setChats(list);
        setChat(list[0]?.id ?? null);
      })
      .catch((failure) => live && setError((failure as Error).message));
    return () => {
      live = false;
    };
  }, [path]);

  // Mientras Claude responde se pregunta por el turno; sin conexión se reintenta, y el turno sigue en el servidor.
  const running = turns.some((turn) => turn.status === 'running');
  useEffect(() => {
    if (!chat) {
      setTurns([]);
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const list = await load(chat);
        if (!live) return;
        setOffline(false);
        if (list.some((turn) => turn.status === 'running')) timer = setTimeout(poll, POLL_MS);
      } catch {
        if (!live) return;
        setOffline(true);
        timer = setTimeout(poll, OFFLINE_MS);
      }
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [chat, load, running]);

  // Una propuesta aplicada o descartada cambia el borrador: se relee el estado de los turnos.
  const pending = turns.some((turn) => turn.status === 'proposed');
  useEffect(() => {
    if (chat && pending) load(chat).catch(() => setOffline(true));
  }, [revision]);

  // Con llaves: en Chromium reciente scrollIntoView devuelve una promesa, que React tomaría por la limpieza.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns.length, running]);

  const send = async () => {
    const request = draft.trim();
    if (!request || blocked || running || sending) return;
    setSending(true);
    try {
      const start = begin();
      let id = chat;
      if (!id) {
        const created = await api<TemplateChat>(path('/chats'), 'POST');
        id = created.id;
        setChats((list) => [{ ...created, title: request }, ...list]);
        setChat(id);
      }
      const turn = await api<TemplateTurn>(path(`/chats/${id}/turns`), 'POST', { request, revision: start.revision, selection: start.selection });
      start.sent(turn.id);
      watching.current.add(turn.id);
      setTurns((list) => [...list, turn]);
      setDraft('');
      setError('');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSending(false);
    }
  };

  const act = async (turn: TemplateTurn, action: 'cancel' | 'discard') => {
    try {
      await api<TemplateTurn>(path(`/turns/${turn.id}/${action}`), 'POST');
      watching.current.delete(turn.id);
      if (chat) await load(chat);
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  const fresh = () => {
    setChat(null);
    setTurns([]);
    setError('');
  };

  return (
    <aside className="visual-chat" aria-label="Chat de la plantilla">
      <div className="chat-bar">
        <h2>Chat</h2>
        <div className="spacer" />
        <button type="button" onClick={fresh} disabled={!chat || running}>
          Nueva conversación
        </button>
      </div>
      {chats.length > 0 && (
        <select aria-label="Conversación" value={chat ?? ''} disabled={running} onChange={(event) => setChat(event.target.value || null)}>
          {!chat && <option value="">Conversación nueva</option>}
          {chats.map((each) => (
            <option key={each.id} value={each.id}>
              {each.title || 'Sin pedidos'}
            </option>
          ))}
        </select>
      )}
      <div className="chat-turns" aria-live="polite">
        {!turns.length && (
          <p className="muted">
            Pídele a Claude un cambio. Con capas seleccionadas, cambia solo esas; sin selección, puede rehacer toda la plantilla.
          </p>
        )}
        {turns.map((turn) => (
          <div key={turn.id} className="chat-turn">
            <div className="msg user">
              <span>{turn.request}</span>
              <span className="chat-scope">{turn.selection.length ? `Sobre: ${turn.selection.map(name).join(', ')}` : 'Sobre: toda la plantilla'}</span>
            </div>
            {turn.status === 'running' ? (
              <div className="msg assistant chat-progress" role="status">
                <span className="typing">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="muted">{turn.progress || 'Claude está respondiendo…'}</span>
                <button type="button" onClick={() => void act(turn, 'cancel')}>
                  Cancelar
                </button>
              </div>
            ) : turn.status === 'failed' || turn.status === 'cancelled' ? (
              <div className="msg failure">
                <b>{turn.status === 'cancelled' ? 'Cancelado' : 'No se pudo'}</b>
                {turn.error && <span>{turn.error}</span>}
                <span>El borrador no cambió.</span>
              </div>
            ) : (
              <div className="msg assistant">
                <p>{turn.reply}</p>
                {turn.operations.length > 0 && (
                  <ul className="chat-ops">
                    {summary(turn.operations, name).map((line, index) => (
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                )}
                {turn.status === 'proposed' && (
                  <div className="chat-review">
                    <p className={turn.revision === revision ? 'muted' : 'banner warning'}>
                      {turn.revision === revision
                        ? 'Propuesta sin aplicar.'
                        : 'El borrador cambió mientras Claude respondía: no se aplicó para no pisar tus cambios. Revísala y aplícala sobre el borrador actual o descártala.'}
                    </p>
                    <button type="button" className="primary" disabled={!!blocked} onClick={() => onApply(turn)}>
                      Aplicar
                    </button>
                    <button type="button" onClick={() => void act(turn, 'discard')}>
                      Descartar
                    </button>
                  </div>
                )}
                {turn.status === 'applied' && <p className="muted">Aplicada. Deshacer la revierte de una vez.</p>}
                {turn.status === 'discarded' && <p className="muted">Descartada.</p>}
              </div>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>
      {offline && <p className="banner warning">Sin conexión con el servidor. Reintentando… Claude sigue respondiendo.</p>}
      {error && <p className="banner error">{error}</p>}
      <div className="chat-compose">
        <span className="chat-scope">
          {selection.length ? `Sobre: ${selection.map((layer) => layer.name).join(', ')}` : 'Sobre: toda la plantilla'}
          {selection.length > 0 && (
            <button type="button" className="round" aria-label="Pedir sobre toda la plantilla" onClick={onClearSelection}>
              <Icon name="close" size={12} />
            </button>
          )}
        </span>
        <textarea
          aria-label="Pedido para Claude"
          placeholder={selection.length ? 'Hazlo más grande…' : 'Crea una portada con…'}
          value={draft}
          rows={3}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        {blocked && <span className="muted">{blocked}</span>}
        <button type="button" className="primary" disabled={!draft.trim() || !!blocked || running || sending} onClick={() => void send()}>
          <Icon name="send" size={14} />
          Enviar
        </button>
      </div>
    </aside>
  );
}
