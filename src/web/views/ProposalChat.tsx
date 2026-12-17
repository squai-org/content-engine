import { useEffect, useRef, useState } from 'react';
import { api, type SkillConversation, type SkillTurn, type TemplateChat } from '../api.ts';
import { Icon } from '../ui.tsx';

const POLL_MS = 1000;

/**
 * El chat de algo que se edita como un documento completo (una skill, la marca de un perfil): sus propias
 * conversaciones, una a la vez, con una referencia opcional, y propuestas completas que la persona aplica al
 * borrador o descarta. `proposal` muestra la propuesta.
 */
export function ProposalChat<S>({
  path,
  title,
  revision,
  references,
  referenceLabel,
  empty,
  placeholder,
  dirty,
  onApplied,
  proposal,
}: {
  /** La ruta de la API de lo que se edita para `suffix` (`/chats`, `/turns/3/apply`). */
  path: (suffix: string) => string;
  title: string;
  revision: number;
  references: string[];
  referenceLabel: string;
  empty: string;
  placeholder: string;
  dirty: boolean;
  onApplied: (state: S) => void;
  proposal: (text: string) => React.ReactNode;
}) {
  const [chats, setChats] = useState<TemplateChat[]>([]);
  const [chat, setChat] = useState<string | null>(null);
  const [turns, setTurns] = useState<SkillTurn[]>([]);
  const [request, setRequest] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<TemplateChat[]>(path(`/chats`))
      .then((list) => {
        setChats(list);
        setChat(list[0]?.id ?? null);
      })
      .catch((failure) => setError((failure as Error).message));
  }, [path]);

  const running = turns.some((turn) => turn.status === 'running');
  useEffect(() => {
    if (!chat) return setTurns([]);
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const data = await api<SkillConversation>(path(`/chats/${chat}`)).catch(() => null);
      if (!live || !data) return;
      setTurns(data.turns);
      if (data.turns.some((turn) => turn.status === 'running')) timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [path, chat, running]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns.length]);

  const send = async () => {
    try {
      let id = chat;
      if (!id) {
        const created = await api<TemplateChat>(path(`/chats`), 'POST');
        id = created.id;
        setChats((list) => [{ ...created, title: request }, ...list]);
        setChat(id);
      }
      const turn = await api<SkillTurn>(path(`/chats/${id}/turns`), 'POST', { request, revision, reference: reference || null });
      setTurns((list) => [...list, turn]);
      setRequest('');
      setError('');
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  const act = async (turn: SkillTurn, action: 'apply' | 'discard' | 'cancel') => {
    try {
      if (action === 'apply') onApplied(await api<S>(path(`/turns/${turn.id}/apply`), 'POST', { revision }));
      else await api(path(`/turns/${turn.id}/${action}`), 'POST');
      if (chat) setTurns((await api<SkillConversation>(path(`/chats/${chat}`))).turns);
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  return (
    <aside className="visual-chat" aria-label={title}>
      <div className="chat-bar">
        <h2>{title}</h2>
        <div className="spacer" />
        <button type="button" disabled={!chat || running} onClick={() => setChat(null)}>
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
        {!turns.length && <p className="muted">{empty}</p>}
        {turns.map((turn) => (
          <div key={turn.id} className="chat-turn">
            <div className="msg user">
              <span>{turn.request}</span>
              {turn.reference && <span className="chat-scope">Referencia: {turn.reference}</span>}
            </div>
            {turn.status === 'running' ? (
              <div className="msg assistant chat-progress" role="status">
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
                {turn.status === 'proposed' && turn.proposal && (
                  <div className="chat-review">
                    {proposal(turn.proposal)}
                    {turn.revision !== revision && <p className="banner warning">El borrador cambió desde el pedido: aplicarla reemplaza el borrador actual.</p>}
                    <button type="button" className="primary" disabled={dirty} onClick={() => void act(turn, 'apply')}>
                      Aplicar al borrador
                    </button>
                    <button type="button" onClick={() => void act(turn, 'discard')}>
                      Descartar
                    </button>
                  </div>
                )}
                {turn.status === 'applied' && <p className="muted">Aplicada al borrador.</p>}
                {turn.status === 'discarded' && <p className="muted">Descartada.</p>}
              </div>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>
      {error && <p className="banner error">{error}</p>}
      <div className="chat-compose">
        <select aria-label={referenceLabel} value={reference} onChange={(event) => setReference(event.target.value)}>
          <option value="">Sin referencia</option>
          {references.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <textarea aria-label="Pedido para Claude" rows={3} value={request} placeholder={placeholder} onChange={(event) => setRequest(event.target.value)} />
        {dirty && <span className="muted">Guarda el borrador antes de pedirle algo a Claude.</span>}
        <button type="button" className="primary" disabled={!request.trim() || running || dirty} onClick={() => void send()}>
          <Icon name="send" size={14} />
          Enviar
        </button>
      </div>
    </aside>
  );
}
