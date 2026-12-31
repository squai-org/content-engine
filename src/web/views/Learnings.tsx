import { useCallback, useState } from 'react';
import { useCarga } from '../carga.ts';
import { Carga } from '../components/Carga.tsx';
import {
  api,
  ApiError,
  FORMAT_LABEL,
  FORMATS,
  inProfile,
  type Learning,
  type LearningScope,
} from '../api.ts';
import { Selector } from '../components/Selector.tsx';
import { Icon } from '../ui.tsx';

type Props = { onOpen: (itemId: string) => void; profile: string };

/** `services`: los servicios del perfil a los que puede apuntar un aprendizaje. */
type Listing = { learnings: Learning[]; limit: number; services: string[] };
/** Lo que responde el servidor cuando no se puede aprobar: un duplicado que fusionar o el tope. */
type Conflict = { id: number; error: string; duplicate?: Learning };
type Draft = { text: string; scope: string };

function scopeLabel(scope: LearningScope): string {
  if (scope.kind === 'formato') return `Formato ${FORMAT_LABEL[scope.value as keyof typeof FORMAT_LABEL] ?? scope.value}`;
  if (scope.kind === 'servicio') return `Servicio ${scope.value}`;
  return 'Global';
}

/** Las opciones de alcance: global, cada formato y cada servicio, como `kind:value`. */
function scopeOptions(services: string[]): { value: string; label: string }[] {
  return [
    { value: 'global:', label: 'Global' },
    ...FORMATS.map((format) => ({ value: `formato:${format}`, label: `Formato ${FORMAT_LABEL[format]}` })),
    ...services.map((service) => ({ value: `servicio:${service}`, label: `Servicio ${service}` })),
  ];
}

const keyOf = (scope: LearningScope) => `${scope.kind}:${scope.value}`;

/**
 * Los aprendizajes del perfil: los que propuso el revisor esperan aprobación (con alcance), edición o descarte;
 * los aprobados se inyectan hasta que se promueven a una base o skill, o se archivan.
 */
export function Learnings({ onOpen, profile }: Props) {
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [promotion, setPromotion] = useState<Record<number, string>>({});
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [list, bases, skills] = await Promise.all([
      api<Listing>(inProfile('/aprendizajes', profile)),
      api<string[]>(inProfile('/files/bases', profile)),
      api<Record<string, string>>(inProfile('/file-scopes/skills', profile)),
    ]);
    // Una skill de General la leen todos los perfiles: lo aprendido con uno solo va a lo suyo.
    const targets = [
      ...bases.filter((name) => name !== 'aprendizajes.md').map((name) => `bases/${name}`),
      ...Object.keys(skills).filter((name) => skills[name] === 'perfil').map((name) => `skills/${name}`),
    ];
    return { listing: list, targets };
  }, [profile]);

  const { value, error: loadError, reload, retry } = useCarga(load);
  const listing: Listing = value?.listing ?? { learnings: [], limit: 0, services: [] };
  const targets = value?.targets ?? [];

  /** Corre la acción y recarga; el error queda a la vista, salvo un 409 que relanza para quien lo atiende. */
  async function act(run: () => Promise<unknown>) {
    setError('');
    try {
      await run();
      setConflict(null);
      await reload();
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) throw failure;
      setError((failure as Error).message);
    }
  }

  const draft = (learning: Learning): Draft =>
    drafts[learning.id] ?? { text: learning.text, scope: keyOf(learning.scope) };
  const setDraft = (learning: Learning, patch: Partial<Draft>) =>
    setDrafts((current) => ({ ...current, [learning.id]: { ...draft(learning), ...patch } }));

  async function approve(learning: Learning, extra: Record<string, unknown> = {}) {
    const { text, scope } = draft(learning);
    const [kind, ...value] = scope.split(':');
    const body = { text, scope: kind, value: value.join(':'), ...extra };
    await act(() => api(`/aprendizajes/${learning.id}/aprobar`, 'POST', body)).catch((failure) => {
      if (!(failure instanceof ApiError) || failure.status !== 409) throw failure;
      setError('');
      setConflict({ id: learning.id, error: failure.message, duplicate: failure.data.duplicate as Learning | undefined });
    });
  }

  const pending = listing.learnings.filter((learning) => learning.status === 'pendiente');
  const active = listing.learnings.filter((learning) => learning.status === 'aprobado');
  const closed = listing.learnings.filter((learning) => !['pendiente', 'aprobado'].includes(learning.status));
  const options = scopeOptions(listing.services);

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Aprendizajes</h1>
        <div className="spacer" />
        {(error || (value && loadError)) && <span className="error-text">{error || loadError}</span>}
        {value && (
          <span className="muted">
            {active.length} de {listing.limit} activos
          </span>
        )}
      </header>
      <div className="scroll">
        <p className="muted">
          El revisor propone un aprendizaje al aplicar ajustes. Solo los aprobados llegan a las piezas de este perfil que cubre su alcance; sin
          cifras, que van en las bases o en la ficha del servicio.
        </p>

        {!value ? (
          <Carga label="Cargando los aprendizajes" error={loadError} onRetry={retry} shape="lista" />
        ) : (
          <>
            <div className="list-section">
              <h2>
                Pendientes <span className="count">{pending.length}</span>
              </h2>
              {pending.map((learning) => (
                <div key={learning.id} className="learning">
                  <textarea
                    value={draft(learning).text}
                    aria-label="Aprendizaje"
                    onChange={(event) => setDraft(learning, { text: event.target.value })}
                  />
                  <LearningMetrics learning={learning} />
                  <div className="learning-actions">
                    {learning.item_id && (
                      <button type="button" onClick={() => onOpen(learning.item_id as string)}>
                        {learning.item_title ?? 'Pieza'}
                      </button>
                    )}
                    <div className="spacer" />
                    <Selector label="Alcance" value={draft(learning).scope} options={options} onChange={(scope) => setDraft(learning, { scope })} />
                    <button type="button" onClick={() => act(() => api(`/aprendizajes/${learning.id}/descartar`, 'POST'))}>
                      Descartar
                    </button>
                    <button type="button" className="primary" onClick={() => approve(learning)}>
                      <Icon name="check" size={12} />
                      Aprobar
                    </button>
                  </div>
                  {conflict?.id === learning.id && (
                    <div className="learning-conflict">
                      <span className="error-text">{conflict.error}</span>
                      {conflict.duplicate && (
                        <>
                          <span className="muted">Aprobado: {conflict.duplicate.text}</span>
                          <div className="learning-actions">
                            <div className="spacer" />
                            <button type="button" onClick={() => approve(learning, { ignoreDuplicate: true })}>
                              Aprobar aparte
                            </button>
                            <button
                              type="button"
                              className="primary"
                              onClick={() => approve(learning, { merge: conflict.duplicate?.id })}
                            >
                              Fusionar con este texto
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {!pending.length && <p className="empty">No hay aprendizajes pendientes.</p>}
            </div>

            <div className="list-section">
              <h2>
                Activos <span className="count">{active.length}</span>
              </h2>
              {active.map((learning) => (
                <div key={learning.id} className="learning">
                  <textarea
                    value={draft(learning).text}
                    aria-label="Aprendizaje"
                    onChange={(event) => setDraft(learning, { text: event.target.value })}
                  />
                  <LearningMetrics learning={learning} />
                  <div className="learning-actions">
                    <span className="pill">{scopeLabel(learning.scope)}</span>
                    <div className="spacer" />
                    {draft(learning).text !== learning.text && (
                      <button
                        type="button"
                        onClick={() =>
                          act(() => api(`/aprendizajes/${learning.id}`, 'PATCH', { text: draft(learning).text }))
                        }
                      >
                        Guardar
                      </button>
                    )}
                    <button type="button" onClick={() => act(() => api(`/aprendizajes/${learning.id}/archivar`, 'POST'))}>
                      Archivar
                    </button>
                    <Selector
                      label="Promover a"
                      value={promotion[learning.id] ?? ''}
                      options={[{ value: '', label: 'Elegir destino' }, ...targets.map((target) => ({ value: target, label: target }))]}
                      onChange={(target) => setPromotion((current) => ({ ...current, [learning.id]: target }))}
                    />
                    <button
                      type="button"
                      disabled={!promotion[learning.id]}
                      onClick={() => {
                        const [kind, name] = (promotion[learning.id] ?? '').split('/');
                        act(() => api(`/aprendizajes/${learning.id}/promover`, 'POST', { kind, name }));
                      }}
                    >
                      Promover
                    </button>
                  </div>
                </div>
              ))}
              {!active.length && <p className="empty">No hay aprendizajes activos.</p>}
            </div>

            {closed.length > 0 && (
              <div className="list-section">
                <h2>
                  Cerrados <span className="count">{closed.length}</span>
                </h2>
                {closed.map((learning) => (
                  <div key={learning.id} className="list-row static">
                    <span className="list-main">
                      <b>{learning.text}</b>
                      <span className="muted">
                        {scopeLabel(learning.scope)} · {learning.status}
                        {learning.promoted_to ? ` a ${learning.promoted_to}` : ''}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function LearningMetrics({ learning }: { learning: Learning }) {
  return Object.entries(learning.metrics ?? {}).map(([channel, entry]) => (
    <p key={channel} className="muted">
      {channel} · alcance {entry.reach ?? '—'} · {entry.shares ?? '—'} compartidos · {entry.comments} comentarios
    </p>
  ));
}
