import { useCallback, useEffect, useState } from 'react';
import { api, BRAND_CATEGORIES, BRAND_GUIDES, type BrandCategory, type BrandDocument, type BrandEntry, type BrandState, inProfile, parseBrandPatch } from '../api.ts';
import { Icon } from '../ui.tsx';
import { ProposalChat } from './ProposalChat.tsx';

const CATEGORY_LABEL: Record<BrandCategory, string> = {
  color: 'Colores',
  tipografia: 'Tipografías',
  forma: 'Formas',
  logo: 'Logos',
  espaciado: 'Espaciado',
  borde: 'Bordes',
  sombra: 'Sombras',
  degradado: 'Degradados',
  textura: 'Texturas',
  composicion: 'Composición',
  fotografia: 'Estilo fotográfico',
};

const STARTER: Record<BrandCategory, string> = {
  color: '#000000',
  tipografia: "'Inter', sans-serif",
  forma: '16px',
  logo: '',
  espaciado: '24px',
  borde: '1px solid #000000',
  sombra: '0 4px 12px rgba(0,0,0,.2)',
  degradado: 'linear-gradient(135deg, #000000, #ffffff)',
  textura: 'repeating-linear-gradient(45deg, #0001 0 2px, transparent 2px 8px)',
  composicion: '',
  fotografia: '',
};

/** De dónde viene un valor: lo que el editor muestra junto a cada uno. */
function originOf(entry: BrandEntry): string {
  if (entry.origin === 'tokens') return 'Del tokens.css anterior';
  if (entry.origin === 'claude') return entry.reference ? `Propuesto por Claude desde ${entry.reference}` : 'Propuesto por Claude';
  return 'Manual';
}

/**
 * El editor de la marca de un perfil (ADR 0003): la lámina de muestra con el borrador aplicado, sus valores por
 * categoría con la procedencia de cada uno y su propio chat con Claude, que propone la marca desde un manual o
 * una imagen. Cada guardado y cada propuesta aplicada es una intervención que se deshace de una vez. Publicar
 * la deja en el `tokens.css` del perfil para los usos futuros. Abrirlo no llama a Claude.
 */
export function BrandEditor({ profile, onClose }: { profile?: string; onClose: () => void }) {
  const [state, setState] = useState<BrandState | null>(null);
  const [entries, setEntries] = useState<BrandEntry[]>([]);
  const [undo, setUndo] = useState<BrandDocument[]>([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState<BrandCategory>('color');
  const path = useCallback((suffix: string) => inProfile(`/brand${suffix}`, profile), [profile]);

  const show = useCallback((next: BrandState) => {
    setState(next);
    setEntries(next.document.entries);
    setError('');
  }, []);
  useEffect(() => {
    api<BrandState>(path('')).then(show).catch((failure) => setError((failure as Error).message));
  }, [path, show]);

  const run = async (suffix: string, method: string, body: unknown, previous?: BrandDocument) => {
    try {
      const next = await api<BrandState>(path(suffix), method, body);
      if (previous) setUndo((stack) => [...stack, previous]);
      show(next);
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  if (!state) return <section className="view">{error ? <p className="banner error">{error}</p> : <p className="muted">Cargando la marca…</p>}</section>;

  const dirty = JSON.stringify(entries) !== JSON.stringify(state.document.entries);
  const save = () => run('/draft', 'PUT', { revision: state.revision, document: { schema: 1, entries } }, state.document);
  const back = () => {
    const previous = undo.at(-1);
    if (!previous) return;
    setUndo((stack) => stack.slice(0, -1));
    void run('/draft', 'PUT', { revision: state.revision, document: previous });
  };
  const change = (index: number, changes: Partial<BrandEntry>) =>
    setEntries((list) => list.map((entry, at) => (at === index ? { ...entry, ...changes, origin: 'manual', reference: undefined } : entry)));
  const upload = async (file: File) => {
    const response = await fetch(`/api${inProfile(`/brand/referencias?name=${encodeURIComponent(file.name)}`, profile)}`, { method: 'POST', body: file });
    if (!response.ok) return setError(((await response.json().catch(() => ({}))) as { error?: string }).error ?? 'No se pudo subir.');
    show(await api<BrandState>(path('')));
  };

  return (
    <section className="view" aria-label="Marca del perfil">
      <header className="toolbar">
        <button type="button" className="round" aria-label="Volver" onClick={onClose}>
          <Icon name="left" size={14} />
        </button>
        <h1 className="title">Marca</h1>
        <span className="tag">{state.revision === 0 ? 'Desde tokens.css' : state.published ? 'Publicada' : 'Borrador sin publicar'}</span>
        <div className="spacer" />
        {error && <span className="error-text">{error}</span>}
        <button type="button" disabled={!undo.length || dirty} onClick={back}>
          Deshacer
        </button>
        <button type="button" disabled={!dirty} onClick={() => setEntries(state.document.entries)}>
          Descartar cambios
        </button>
        <button type="button" disabled={!dirty} onClick={() => void save()}>
          Guardar borrador
        </button>
        <button type="button" className="primary" disabled={dirty || state.revision === 0 || state.published} onClick={() => void run('/publish', 'POST', { revision: state.revision })}>
          Publicar versión
        </button>
      </header>
      <div className="visual-editor">
        <ProposalChat<BrandState>
          path={path}
          title="Chat de la marca"
          revision={state.revision}
          references={state.references}
          referenceLabel="Manual o imagen de referencia"
          empty="Pídele a Claude que proponga la marca desde un manual o una imagen, o que ajuste un valor."
          placeholder="Propón la paleta y la tipografía desde el manual…"
          dirty={dirty}
          onApplied={(next) => {
            setUndo((stack) => [...stack, state.document]);
            show(next);
          }}
          proposal={(text) => {
            const patch = parseBrandPatch(JSON.parse(text));
            const before = new Map(state.document.entries.map((entry) => [entry.id, entry]));
            const removed = patch.remove.filter((id) => before.has(id));
            const changes = patch.set.filter((entry) => before.get(entry.id)?.value !== entry.value || before.get(entry.id)?.category !== entry.category);
            return (
              <details open={removed.length > 0}>
                <summary>
                  Ver los cambios propuestos ({changes.length} {changes.length === 1 ? 'valor' : 'valores'}
                  {removed.length ? `, borra ${removed.length}` : ''}). El resto de la marca no cambia.
                </summary>
                <ul>
                  {changes.map((entry) => (
                    <li key={entry.id}>
                      {before.has(entry.id) ? 'Cambia' : 'Agrega'} {CATEGORY_LABEL[entry.category]} · --{entry.id}: {entry.value}
                      {entry.reference ? ` (de ${entry.reference})` : ''}
                    </li>
                  ))}
                  {removed.map((id) => (
                    <li key={id} className="error-text">
                      Borra --{id}
                    </li>
                  ))}
                </ul>
              </details>
            );
          }}
        />
        <div className="visual-center">
          <iframe className="brand-board" title="Lámina de la marca" sandbox="" srcDoc={state.board} />
          <p className="muted">La lámina muestra el borrador guardado. Publicar cambia los usos futuros de las plantillas vinculadas; las piezas ya generadas no cambian.</p>
        </div>
        <aside className="template-side" aria-label="Valores de la marca">
          {BRAND_CATEGORIES.map((category) => {
            const list = entries.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.category === category);
            if (!list.length) return null;
            return (
              <section key={category}>
                <h2>{CATEGORY_LABEL[category]}</h2>
                {list.map(({ entry, index }) => (
                  <div key={index} className="brand-entry">
                    <input aria-label="Nombre de la variable" value={entry.id} onChange={(event) => change(index, { id: event.target.value })} />
                    <button type="button" aria-label={`Quitar ${entry.id}`} onClick={() => setEntries((all) => all.filter((_, at) => at !== index))}>
                      Quitar
                    </button>
                    {BRAND_GUIDES.includes(category) ? (
                      <textarea aria-label={`Valor de ${entry.id}`} rows={3} value={entry.value} onChange={(event) => change(index, { value: event.target.value })} />
                    ) : (
                      <input aria-label={`Valor de ${entry.id}`} value={entry.value} onChange={(event) => change(index, { value: event.target.value })} />
                    )}
                    {category === 'color' && /^#[0-9a-f]{6}$/i.test(entry.value) && (
                      <input type="color" aria-label={`Color de ${entry.id}`} value={entry.value} onChange={(event) => change(index, { value: event.target.value })} />
                    )}
                    <small className="muted">Procedencia: {originOf(entry)}</small>
                  </div>
                ))}
              </section>
            );
          })}
          <div className="brand-entry">
            <select aria-label="Categoría del valor nuevo" value={adding} onChange={(event) => setAdding(event.target.value as BrandCategory)}>
              {BRAND_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {CATEGORY_LABEL[category]}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                const taken = new Set(entries.map((entry) => entry.id));
                let id = adding;
                for (let n = 2; taken.has(id); n++) id = `${adding}-${n}` as BrandCategory;
                setEntries((list) => [...list, { id, category: adding, value: STARTER[adding], origin: 'manual' }]);
              }}
            >
              Agregar valor
            </button>
            <small className="muted">Un logo, textura o archivo de fuente es un recurso del perfil: recurso:&lt;id&gt;-v&lt;n&gt;.</small>
          </div>
          <h2>Referencias para el chat</h2>
          <ul>
            {state.references.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          <input type="file" accept=".pdf,.md,.txt,.html,.htm,image/png,image/jpeg,image/webp" aria-label="Subir manual o imagen de referencia" onChange={(event) => event.target.files?.[0] && void upload(event.target.files[0])} />
          <h2>Versiones</h2>
          {state.versions.length === 0 && <p className="muted">Sin versiones publicadas.</p>}
          <ul>
            {state.versions.map((version) => (
              <li key={version.number}>
                Versión {version.number} · {new Date(version.created_at).toLocaleString()}
                {version.restored_from ? ` · restaura la ${version.restored_from}` : ''}
                {version.number === state.active ? ' · activa' : ''}{' '}
                <button type="button" disabled={dirty} onClick={() => void run('/restore', 'POST', { revision: state.revision, version: version.number }, state.document)}>
                  Restaurar
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </section>
  );
}
