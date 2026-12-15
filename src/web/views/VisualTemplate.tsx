import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  ApiError,
  applyOperations,
  compileDocument,
  inProfile,
  type LayerChanges,
  SLIDE_FIELDS,
  type TemplateDocument,
  type TemplatePreview,
  type TextLayer,
  type Value,
  type VisualTemplateState,
} from '../api.ts';
import { Frame, Icon, Segmented } from '../ui.tsx';

/** La vista previa de un HTML de plantilla con los tokens de `profile` (sin él, de squai) y contenido de muestra. */
export function usePreview(content: string, service: string, delay: number, profile?: string) {
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!content) {
      setPreview(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      api<TemplatePreview>('/templates/preview', 'POST', { content, service, profile })
        .then((result) => {
          if (!live) return;
          setPreview(result);
          setError('');
        })
        .catch((failure) => live && setError((failure as Error).message));
    }, delay);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [content, service, delay, profile]);
  return { preview, error };
}

const FIELD_LABEL: Record<(typeof SLIDE_FIELDS)[number], string> = {
  kicker: 'Antetítulo',
  title: 'Título',
  body: 'Texto de apoyo',
  note: 'Nota',
  source: 'Fuente',
};
/** Cuánto espera el autoguardado a que termine una ráfaga de cambios: van juntos, como una intervención. */
const AUTOSAVE_MS = 400;

const layersOf = (document: TemplateDocument): TextLayer[] =>
  document.formats[0].variants[0].slides[0].layers.filter((layer): layer is TextLayer => layer.type === 'text');

/** Las variables de la marca del perfil: las de su `tokens.css`. */
function useBrandTokens(profile?: string): string[] {
  const [tokens, setTokens] = useState<string[]>([]);
  useEffect(() => {
    api<{ content: string }>(inProfile('/files/templates/tokens.css', profile))
      .then((file) => setTokens([...file.content.matchAll(/--([a-z0-9-]+)\s*:/g)].map((match) => match[1])))
      .catch(() => setTokens([]));
  }, [profile]);
  return tokens;
}

/** Junta dos cambios de una capa: lo último gana, propiedad por propiedad. */
function merge(first: LayerChanges | undefined, next: LayerChanges): LayerChanges {
  return {
    ...first,
    ...next,
    ...((first?.geometry || next.geometry) && { geometry: { ...first?.geometry, ...next.geometry } }),
    ...((first?.style || next.style) && { style: { ...first?.style, ...next.style } }),
  };
}

function ValueInput({
  label,
  value,
  tokens,
  fallback,
  local,
  onChange,
}: {
  label: string;
  value: Value<string>;
  tokens: string[];
  /** El valor propio con que empieza la propiedad al dejar de heredar de la marca. */
  fallback: string;
  local: (value: string, onChange: (next: string) => void) => React.ReactNode;
  onChange: (next: Value<string>) => void;
}) {
  const brand = typeof value === 'string' ? '' : value.brand;
  return (
    <label className="row">
      <span>{label}</span>
      <select
        aria-label={`${label}: origen`}
        value={brand}
        onChange={(event) => onChange(event.target.value ? { brand: event.target.value } : fallback)}
      >
        <option value="">Propio</option>
        {[...new Set([...tokens, ...(brand ? [brand] : [])])].map((token) => (
          <option key={token} value={token}>
            Marca: {token}
          </option>
        ))}
      </select>
      {typeof value === 'string' && local(value, onChange)}
    </label>
  );
}

function NumberRow({ label, value, onChange }: { label: string; value: number; onChange: (next: number) => void }) {
  return (
    <label className="row">
      <span>{label}</span>
      <input type="number" value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}

/** Las propiedades de la capa seleccionada. */
function LayerPanel({ layer, tokens, onChange }: { layer: TextLayer; tokens: string[]; onChange: (changes: LayerChanges) => void }) {
  const { geometry, style, content } = layer;
  const geometryRow = (label: string, key: keyof typeof geometry) => (
    <NumberRow label={label} value={geometry[key]} onChange={(next) => onChange({ geometry: { [key]: next } })} />
  );
  return (
    <>
      <h2>Contenido</h2>
      <div className="group">
        <label className="row">
          <span>Muestra</span>
          <select
            aria-label="Contenido"
            value={'field' in content ? content.field : ''}
            onChange={(event) =>
              onChange({ content: event.target.value ? { field: event.target.value as (typeof SLIDE_FIELDS)[number] } : { text: 'Texto' } })
            }
          >
            {SLIDE_FIELDS.map((field) => (
              <option key={field} value={field}>
                Campo: {FIELD_LABEL[field]}
              </option>
            ))}
            <option value="">Texto fijo</option>
          </select>
        </label>
        {'text' in content && (
          <label className="row">
            <span>Texto</span>
            <input aria-label="Texto fijo" value={content.text} onChange={(event) => onChange({ content: { text: event.target.value } })} />
          </label>
        )}
      </div>
      <h2>Posición y tamaño</h2>
      <div className="group">
        {geometryRow('X', 'x')}
        {geometryRow('Y', 'y')}
        {geometryRow('Ancho', 'width')}
        {geometryRow('Alto', 'height')}
        {geometryRow('Rotación', 'rotation')}
      </div>
      <h2>Texto</h2>
      <div className="group">
        <ValueInput
          label="Color"
          value={style.color}
          tokens={tokens}
          fallback="#000000"
          local={(value, set) => <input type="color" aria-label="Color propio" value={value} onChange={(event) => set(event.target.value)} />}
          onChange={(color) => onChange({ style: { color } })}
        />
        <ValueInput
          label="Fuente"
          value={style.font}
          tokens={tokens}
          fallback="Arial"
          local={(value, set) => <input aria-label="Fuente propia" value={value} onChange={(event) => set(event.target.value)} />}
          onChange={(font) => onChange({ style: { font } })}
        />
        <NumberRow label="Tamaño" value={style.size} onChange={(size) => onChange({ style: { size } })} />
        <label className="row">
          <span>Peso</span>
          <select value={style.weight} onChange={(event) => onChange({ style: { weight: Number(event.target.value) } })}>
            {[100, 200, 300, 400, 500, 600, 700, 800, 900].map((weight) => (
              <option key={weight} value={weight}>
                {weight}
              </option>
            ))}
          </select>
        </label>
        <div className="row">
          <span>Alineación</span>
          <Segmented
            value={style.align}
            options={[
              { value: 'left', label: 'Izquierda' },
              { value: 'center', label: 'Centro' },
              { value: 'right', label: 'Derecha' },
            ]}
            onChange={(align) => onChange({ style: { align } })}
          />
        </div>
      </div>
    </>
  );
}

function when(iso: string): string {
  return new Date(iso).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * El editor de una plantilla visual: cada cambio se aplica en el acto a la vista previa y se guarda en el
 * borrador como operaciones contra su revisión. «Publicar versión» lo deja activo para el productor.
 */
export function VisualTemplateEditor({ name, profile, service, onClose }: { name: string; profile?: string; service: string; onClose: () => void }) {
  const [saved, setSaved] = useState<VisualTemplateState | null>(null);
  const [document, setDocument] = useState<TemplateDocument | null>(null);
  /** La selección: la capa que muestran las propiedades. */
  const [selected, setSelected] = useState('');
  const [saving, setSaving] = useState(false);
  const [invalid, setInvalid] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState('');
  const [history, setHistory] = useState(false);
  const tokens = useBrandTokens(profile);
  const revision = useRef(0);
  const pending = useRef(new Map<string, LayerChanges>());
  const sending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const path = useCallback((suffix = '') => inProfile(`/visual-templates/${name}${suffix}`, profile), [name, profile]);

  const accept = useCallback((state: VisualTemplateState, replace: boolean) => {
    setSaved(state);
    revision.current = state.revision;
    if (replace) setDocument(state.document);
  }, []);

  const load = useCallback(async () => {
    pending.current.clear();
    setConflict('');
    setInvalid('');
    accept(await api<VisualTemplateState>(path()), true);
  }, [accept, path]);

  useEffect(() => {
    load().catch((failure) => setError((failure as Error).message));
    return () => clearTimeout(timer.current);
  }, [load]);

  /** Envía los cambios acumulados como una intervención; uno a la vez, para no escribir sobre una revisión vieja. */
  const flush = useCallback(async () => {
    if (sending.current || !pending.current.size) return;
    const operations = [...pending.current].map(([layer, changes]) => ({ op: 'update', layer, changes }));
    pending.current.clear();
    sending.current = true;
    try {
      accept(await api<VisualTemplateState>(path('/draft'), 'POST', { revision: revision.current, operations }), false);
      setError('');
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) setConflict(failure.message);
      else setError((failure as Error).message);
      pending.current.clear();
    } finally {
      sending.current = false;
      if (pending.current.size) void flush();
      else setSaving(false);
    }
  }, [accept, path]);

  if (!saved || !document) {
    return (
      <section className="view">
        <header className="toolbar">
          <button type="button" className="round" aria-label="Volver" onClick={onClose}>
            <Icon name="left" size={14} />
          </button>
          <h1 className="title file">{name}</h1>
        </header>
        <div className="scroll">{error ? <p className="banner error">{error}</p> : <p className="muted">Cargando…</p>}</div>
      </section>
    );
  }

  const layers = layersOf(document);
  const layer = layers.find((candidate) => candidate.id === selected) ?? layers[0];

  const change = (target: string, changes: LayerChanges) => {
    if (conflict) return;
    let next: TemplateDocument;
    try {
      next = applyOperations(document, [{ op: 'update', layer: target, changes }]);
    } catch (failure) {
      setInvalid((failure as Error).message);
      return;
    }
    setInvalid('');
    setDocument(next);
    pending.current.set(target, merge(pending.current.get(target), changes));
    setSaving(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_MS);
  };

  const act = async (suffix: string, body: object) => {
    try {
      accept(await api<VisualTemplateState>(path(suffix), 'POST', { revision: revision.current, ...body }), true);
      setError('');
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) setConflict(failure.message);
      else setError((failure as Error).message);
    }
  };

  const restore = (version: number) => {
    if (!saved.published && !window.confirm(`El borrador tiene cambios sin publicar. ¿Reemplazarlo por la versión ${version}?`)) return;
    void act('/restore', { version });
  };

  const status = saving
    ? 'Guardando borrador…'
    : saved.active === null
      ? 'Borrador guardado, sin publicar: el productor todavía no la usa.'
      : saved.published
        ? `Versión ${saved.active} activa.`
        : `Borrador con cambios sin publicar. El productor usa la versión ${saved.active}.`;

  return (
    <VisualWork
      name={name}
      profile={profile}
      service={service}
      html={compileDocument(document)}
      status={status}
      onClose={() => {
        if (saving && !window.confirm('Hay cambios guardándose. ¿Salir?')) return;
        onClose();
      }}
      actions={
        <>
          <button type="button" onClick={() => setHistory(!history)} aria-pressed={history}>
            <Icon name="clock" size={14} />
            Versiones
          </button>
          <button
            type="button"
            className="primary"
            disabled={saved.published || saving || !!conflict}
            onClick={() => void act('/publish', {})}
          >
            Publicar versión
          </button>
        </>
      }
      banners={
        <>
          {conflict && (
            <p className="banner warning">
              {conflict} Tu último cambio no se guardó.{' '}
              <button type="button" onClick={() => void load()}>
                Recargar
              </button>
            </p>
          )}
          {invalid && <p className="banner error">{invalid}</p>}
          {error && <p className="banner error">{error}</p>}
        </>
      }
      side={
        history ? (
          <>
            <h2>Versiones</h2>
            {saved.versions.length === 0 && <p className="muted">Todavía no hay versiones publicadas.</p>}
            <div className="list">
              {saved.versions.map((version) => (
                <div key={version.number} className="list-row">
                  <span className="list-main">
                    <b>
                      Versión {version.number}
                      {version.number === saved.active ? ' · activa' : ''}
                    </b>
                    <span className="muted">
                      {when(version.created_at)}
                      {version.restored_from ? ` · restaura la versión ${version.restored_from}` : ''}
                    </span>
                  </span>
                  <button type="button" onClick={() => restore(version.number)} aria-label={`Restaurar la versión ${version.number}`}>
                    Restaurar
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <h2>Capas</h2>
            <div className="list">
              {layers.map((candidate) => (
                <button
                  key={candidate.id}
                  type="button"
                  className="list-row"
                  aria-pressed={candidate.id === layer?.id}
                  onClick={() => setSelected(candidate.id)}
                >
                  <Icon name="doc" size={14} />
                  {candidate.name}
                </button>
              ))}
            </div>
            {layer && <LayerPanel layer={layer} tokens={tokens} onChange={(changes) => change(layer.id, changes)} />}
          </>
        )
      }
    />
  );
}

/** El marco del editor: barra, vista previa del HTML compilado y el panel lateral. */
function VisualWork({
  name,
  profile,
  service,
  html,
  status,
  onClose,
  actions,
  banners,
  side,
}: {
  name: string;
  profile?: string;
  service: string;
  html: string;
  status: string;
  onClose: () => void;
  actions: React.ReactNode;
  banners: React.ReactNode;
  side: React.ReactNode;
}) {
  const { preview, error } = usePreview(html, service, 250, profile);
  return (
    <section className="view">
      <header className="toolbar">
        <button type="button" className="round" aria-label="Volver" onClick={onClose}>
          <Icon name="left" size={14} />
        </button>
        <h1 className="title file">{name}</h1>
        <span className="tag">Plantilla visual</span>
        <div className="spacer" />
        <span className="muted" role="status">
          {status}
        </span>
        {actions}
      </header>
      <div className="template-work with-side">
        <div className="template-preview">
          {banners}
          {error && <p className="banner error">{error}</p>}
          {preview && (
            <div className="strip">
              <Frame html={preview.slides[0]} width={preview.width} height={preview.height} fit={560} />
            </div>
          )}
          <p className="muted note">Vista previa con contenido de muestra: la producción compila el mismo documento con el texto real.</p>
        </div>
        <aside className="template-side">{side}</aside>
      </div>
    </section>
  );
}
