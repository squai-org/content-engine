import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type SkillConversation, type SkillState, type SkillTurn, type TemplateChat } from '../api.ts';
import { Icon } from '../ui.tsx';

const POLL_MS = 1000;

/**
 * La sección Skills de una entrada del catálogo (ADR 0004): su borrador, lo que el catálogo diría de él, el
 * historial con restaurar, quién la usa y su propio chat con Claude, aparte del chat de las plantillas. Activar
 * crea una versión; las piezas aprobadas conservan la suya. Abrirla no llama a Claude.
 */
export function SkillEditor({ skill, onClose }: { skill: string; onClose: () => void }) {
  const [state, setState] = useState<SkillState | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const base = `/skills/${encodeURIComponent(skill)}`;

  const show = useCallback((next: SkillState) => {
    setState(next);
    setText(next.draft?.text ?? '');
    setError('');
  }, []);
  const run = async (path: string, method: string, body?: unknown) => {
    try {
      show(await api<SkillState>(`${base}${path}`, method, body));
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  useEffect(() => {
    api<SkillState>(base).then(show).catch((failure) => setError((failure as Error).message));
  }, [base, show]);

  const upload = async (file: File) => {
    const response = await fetch(`/api${base}/referencias?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
    if (!response.ok) return setError(((await response.json().catch(() => ({}))) as { error?: string }).error ?? 'No se pudo subir.');
    show(await api<SkillState>(base));
  };

  const draft = state?.draft ?? null;
  const dirty = !!draft && text !== draft.text;
  const impact = state?.impact;
  return (
    <section className="view" aria-label={`Skill ${skill}`}>
      <header className="toolbar">
        <button type="button" onClick={onClose}>
          Volver al catálogo
        </button>
        <h1 className="title">Skills · {skill}</h1>
        <span className="muted">{state?.active ? `Activa: v${state.active.version}` : 'Nueva: todavía no está en el catálogo'}</span>
        <div className="spacer" />
        {error && <span className="error-text">{error}</span>}
      </header>
      {state && (
        <div className="scroll skill-editor">
          <div className="skill-draft">
            {!draft ? (
              <button type="button" className="primary" onClick={() => void run('/borrador', 'POST')}>
                {state.active ? 'Editar como borrador' : 'Crear borrador'}
              </button>
            ) : (
              <>
                <h2>Borrador · revisión {draft.revision}{draft.restored_from ? ` · restaurado de la versión ${draft.restored_from}` : ''}</h2>
                <textarea aria-label="SKILL.md del borrador" className="catalog-text" rows={22} value={text} onChange={(event) => setText(event.target.value)} />
                <div className="toolbar">
                  <button type="button" disabled={!dirty} onClick={() => void run('/borrador', 'PUT', { text, revision: draft.revision })}>
                    Guardar borrador
                  </button>
                  <button type="button" className="primary" disabled={dirty} onClick={() => void run('/activar', 'POST', { revision: draft.revision })}>
                    Activar versión {state.preview?.version}
                  </button>
                  <button type="button" onClick={() => void run('/borrador', 'DELETE')}>
                    Descartar borrador
                  </button>
                </div>
                {state.preview && (
                  <div aria-label="Lo que diría el catálogo">
                    <p className="muted">
                      Se ofrecería en: {state.preview.executable.join(', ') || 'ningún formato'}
                    </p>
                    {state.preview.reasons.length > 0 && (
                      <ul className="error-text" aria-label="Motivos del borrador">
                        {state.preview.reasons.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </>
            )}
            {impact && (impact.preferences.length > 0 || impact.pending.length > 0 || impact.approved.length > 0) && (
              <div className="banner warning" aria-label="Impacto">
                <b>Activar una versión puede cambiar lo que usa:</b>
                {impact.preferences.length > 0 && <p>Preferencias de perfil: {impact.preferences.join(', ')}.</p>}
                {impact.pending.length > 0 && <p>Piezas sin aprobar: {impact.pending.join(', ')}.</p>}
                {impact.approved.length > 0 && <p>Las aprobadas conservan su versión: {impact.approved.join(', ')}.</p>}
              </div>
            )}
            <h2>Versiones</h2>
            {state.versions.length === 0 && <p className="muted">Sin versiones activadas.</p>}
            <ul>
              {state.versions.map((version) => (
                <li key={version.id}>
                  {version.id} · {new Date(version.at).toLocaleString()} · {version.origin}{' '}
                  {!version.deleted && (
                    <button type="button" onClick={() => void run('/restaurar', 'POST', { version: version.id, revision: draft?.revision })}>
                      Restaurar como borrador
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <h2>Videos de referencia</h2>
            <ul>
              {state.references.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
            <input type="file" accept="video/*" aria-label="Subir video de referencia" onChange={(event) => event.target.files?.[0] && void upload(event.target.files[0])} />
          </div>
          {draft && (
            <SkillChat base={base} revision={draft.revision} references={state.references} dirty={dirty} onApplied={show} />
          )}
        </div>
      )}
    </section>
  );
}

/** El chat de la skill: sus propias conversaciones, una a la vez, y propuestas que la persona aplica al borrador. */
function SkillChat({
  base,
  revision,
  references,
  dirty,
  onApplied,
}: {
  base: string;
  revision: number;
  references: string[];
  dirty: boolean;
  onApplied: (state: SkillState) => void;
}) {
  const [chats, setChats] = useState<TemplateChat[]>([]);
  const [chat, setChat] = useState<string | null>(null);
  const [turns, setTurns] = useState<SkillTurn[]>([]);
  const [request, setRequest] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<TemplateChat[]>(`${base}/chats`)
      .then((list) => {
        setChats(list);
        setChat(list[0]?.id ?? null);
      })
      .catch((failure) => setError((failure as Error).message));
  }, [base]);

  const running = turns.some((turn) => turn.status === 'running');
  useEffect(() => {
    if (!chat) return setTurns([]);
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const data = await api<SkillConversation>(`${base}/chats/${chat}`).catch(() => null);
      if (!live || !data) return;
      setTurns(data.turns);
      if (data.turns.some((turn) => turn.status === 'running')) timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [base, chat, running]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns.length]);

  const send = async () => {
    try {
      let id = chat;
      if (!id) {
        const created = await api<TemplateChat>(`${base}/chats`, 'POST');
        id = created.id;
        setChats((list) => [{ ...created, title: request }, ...list]);
        setChat(id);
      }
      const turn = await api<SkillTurn>(`${base}/chats/${id}/turns`, 'POST', { request, revision, reference: reference || null });
      setTurns((list) => [...list, turn]);
      setRequest('');
      setError('');
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  const act = async (turn: SkillTurn, action: 'apply' | 'discard' | 'cancel') => {
    try {
      if (action === 'apply') onApplied(await api<SkillState>(`${base}/turns/${turn.id}/apply`, 'POST', { revision }));
      else await api(`${base}/turns/${turn.id}/${action}`, 'POST');
      if (chat) setTurns((await api<SkillConversation>(`${base}/chats/${chat}`)).turns);
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  return (
    <aside className="visual-chat" aria-label="Chat de la skill">
      <div className="chat-bar">
        <h2>Chat de la skill</h2>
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
        {!turns.length && <p className="muted">Pídele a Claude que ajuste la skill o que proponga una desde un video de referencia.</p>}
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
                    <details>
                      <summary>Ver la skill propuesta</summary>
                      <pre className="catalog-text">{turn.proposal}</pre>
                    </details>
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
        <select aria-label="Video de referencia" value={reference} onChange={(event) => setReference(event.target.value)}>
          <option value="">Sin video de referencia</option>
          {references.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <textarea aria-label="Pedido para Claude" rows={3} value={request} placeholder="Propón una skill con el ritmo de este video…" onChange={(event) => setRequest(event.target.value)} />
        {dirty && <span className="muted">Guarda el borrador antes de pedirle algo a Claude.</span>}
        <button type="button" className="primary" disabled={!request.trim() || running || dirty} onClick={() => void send()}>
          <Icon name="send" size={14} />
          Enviar
        </button>
      </div>
    </aside>
  );
}
