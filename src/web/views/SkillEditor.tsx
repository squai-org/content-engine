import { useCallback, useEffect, useState } from 'react';
import { api, type SkillState } from '../api.ts';
import { ProposalChat } from './ProposalChat.tsx';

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
  const chatPath = useCallback((suffix: string) => base + suffix, [base]);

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
            <ProposalChat
              path={chatPath}
              title="Chat de la skill"
              revision={draft.revision}
              references={state.references}
              referenceLabel="Video de referencia"
              empty="Pídele a Claude que ajuste la skill o que proponga una desde un video de referencia."
              placeholder="Propón una skill con el ritmo de este video…"
              dirty={dirty}
              onApplied={show}
              proposal={(text) => (
                <details>
                  <summary>Ver la skill propuesta</summary>
                  <pre className="catalog-text">{text}</pre>
                </details>
              )}
            />
          )}
        </div>
      )}
    </section>
  );
}
