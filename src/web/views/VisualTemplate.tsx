import { Fragment, type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  ApiError,
  applyOperations,
  childrenOf,
  compileDocument,
  copyLayer,
  findLayer,
  freshLayerId,
  type Geometry,
  IMAGE_FITS,
  inProfile,
  type Layer,
  type LayerChanges,
  type LayerPlace,
  type LayerType,
  mainSlide,
  type Operation,
  SHAPES,
  SLIDE_FIELDS,
  type SvgNode,
  type SvgTag,
  svgMarkup,
  type TemplateDocument,
  type TemplatePreview,
  type TemplateTurn,
  type TextLayer,
  type Value,
  type VisualTemplateState,
} from '../api.ts';
import { Icon, Segmented } from '../ui.tsx';
import { TemplateCanvas } from './TemplateCanvas.tsx';
import { TemplateChatPanel } from './TemplateChat.tsx';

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
const TYPE_LABEL: Record<LayerType, string> = {
  text: 'Texto',
  image: 'Imagen',
  shape: 'Forma',
  container: 'Contenedor',
  svg: 'SVG',
  group: 'Grupo',
};
/** Cuánto espera el autoguardado a que termine una ráfaga de cambios del panel: van juntos, como una intervención. */
const AUTOSAVE_MS = 400;
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2];
/** Cuánto se corre una copia respecto de su original, para que se vea. */
const DUPLICATE_OFFSET = 24;
const STARTER_SVG: SvgNode = {
  tag: 'svg',
  attributes: { viewBox: '0 0 100 100' },
  children: [{ tag: 'path', attributes: { d: 'M50 5 61 38h34L67 58l11 34-28-20-28 20 11-34L5 38h34Z', fill: '#222222' } }],
};

/** Una capa nueva de `type`, centrada en su padre, con un id libre del documento. */
function newLayer(type: Exclude<LayerType, 'group'>, document: TemplateDocument, parent: { width: number; height: number }): Layer {
  const [width, height] = { text: [600, 160], image: [480, 480], shape: [320, 320], container: [600, 400], svg: [240, 240] }[type];
  const geometry = { x: Math.round((parent.width - width) / 2), y: Math.round((parent.height - height) / 2), width, height, rotation: 0 };
  const base = { id: freshLayerId(document, TYPE_LABEL[type]), name: TYPE_LABEL[type], geometry };
  switch (type) {
    case 'text':
      return {
        ...base,
        type,
        content: { text: 'Texto' },
        style: { color: { brand: 'texto' }, font: { brand: 'fuente' }, size: 64, weight: 400, align: 'left' },
      };
    case 'image':
      return { ...base, type, fit: 'cover' };
    case 'shape':
      return { ...base, type, shape: 'rect', fill: '#d9d9d9', radius: 0 };
    case 'container':
      return { ...base, type, fill: '#f2f2f2', radius: 24, children: [] };
    case 'svg':
      return { ...base, type, svg: STARTER_SVG };
  }
}

/** Lee un SVG pegado como árbol de nodos; qué etiquetas y atributos se admiten lo decide `applyOperations`. */
function svgFromMarkup(markup: string): SvgNode {
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
  if (parsed.querySelector('parsererror')) throw new Error('El SVG no se pudo leer: revisa el marcado.');
  const walk = (element: Element): SvgNode => {
    const children = [...element.childNodes].flatMap((node): (SvgNode | string)[] => {
      if (node.nodeType === Node.ELEMENT_NODE) return [walk(node as Element)];
      return node.nodeType === Node.TEXT_NODE && node.textContent?.trim() ? [node.textContent] : [];
    });
    const attributes = Object.fromEntries([...element.attributes].map((attribute) => [attribute.name, attribute.value]));
    return { tag: element.tagName as SvgTag, attributes, ...(children.length > 0 && { children }) };
  };
  return walk(parsed.documentElement);
}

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

/** El id del padre de una capa: una lámina o una capa, que comparten el espacio de ids. */
const parentOf = (place: LayerPlace) => place.parent.id;

function ValueInput({
  label,
  value,
  tokens,
  fallback,
  none,
  local,
  onChange,
}: {
  label: string;
  value: Value<string> | null;
  tokens: string[];
  /** El valor propio con que empieza la propiedad al dejar de heredar de la marca. */
  fallback: string;
  /** Si la propiedad admite no tener valor (un contenedor sin relleno). */
  none?: boolean;
  local: (value: string, onChange: (next: string) => void) => React.ReactNode;
  onChange: (next: Value<string> | null) => void;
}) {
  const brand = value !== null && typeof value !== 'string' ? value.brand : '';
  return (
    <label className="row">
      <span>{label}</span>
      <select
        aria-label={`${label}: origen`}
        value={value === null ? '-' : brand}
        onChange={(event) => onChange(event.target.value === '-' ? null : event.target.value ? { brand: event.target.value } : fallback)}
      >
        {none && <option value="-">Sin relleno</option>}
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

const colorInput = (label: string) => (value: string, set: (next: string) => void) => (
  <input type="color" aria-label={label} value={value} onChange={(event) => set(event.target.value)} />
);

/** Las propiedades de una capa de texto: qué muestra y cómo. */
function TextPanel({ layer, tokens, onChange }: { layer: TextLayer; tokens: string[]; onChange: (changes: LayerChanges) => void }) {
  const { style, content } = layer;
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
      <h2>Texto</h2>
      <div className="group">
        <ValueInput
          label="Color"
          value={style.color}
          tokens={tokens}
          fallback="#000000"
          local={colorInput('Color propio')}
          onChange={(color) => color !== null && onChange({ style: { color } })}
        />
        <ValueInput
          label="Fuente"
          value={style.font}
          tokens={tokens}
          fallback="Arial"
          local={(value, set) => <input aria-label="Fuente propia" value={value} onChange={(event) => set(event.target.value)} />}
          onChange={(font) => font !== null && onChange({ style: { font } })}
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

/** El SVG de la capa como marcado editable; se aplica al confirmar, en un solo paso. */
function SvgPanel({ svg, onApply }: { svg: SvgNode; onApply: (markup: string) => void }) {
  const [markup, setMarkup] = useState(() => svgMarkup(svg));
  useEffect(() => setMarkup(svgMarkup(svg)), [svg]);
  return (
    <>
      <h2>SVG</h2>
      <p className="muted">Solo formas estáticas: sin scripts, estilos, enlaces ni HTML.</p>
      <textarea aria-label="Marcado SVG" className="svg-markup" rows={6} value={markup} onChange={(event) => setMarkup(event.target.value)} />
      <button type="button" onClick={() => onApply(markup)}>
        Aplicar SVG
      </button>
    </>
  );
}

/** Las propiedades de la capa seleccionada: las de toda capa y las de su tipo. */
function LayerPanel({
  layer,
  tokens,
  onChange,
  onAlign,
  onSvg,
}: {
  layer: Layer;
  tokens: string[];
  onChange: (changes: LayerChanges) => void;
  onAlign: (edge: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => void;
  onSvg: (markup: string) => void;
}) {
  const { geometry } = layer;
  const geometryRow = (label: string, key: keyof Geometry) => (
    <NumberRow label={label} value={geometry[key]} onChange={(next) => onChange({ geometry: { [key]: next } })} />
  );
  return (
    <>
      <h2>{TYPE_LABEL[layer.type]}</h2>
      <div className="group">
        <label className="row">
          <span>Nombre</span>
          <input aria-label="Nombre de la capa" value={layer.name} onChange={(event) => onChange({ name: event.target.value })} />
        </label>
      </div>
      <h2>Posición y tamaño</h2>
      <div className="group">
        {geometryRow('X', 'x')}
        {geometryRow('Y', 'y')}
        {geometryRow('Ancho', 'width')}
        {geometryRow('Alto', 'height')}
        {geometryRow('Rotación', 'rotation')}
      </div>
      <div className="align-row" role="group" aria-label="Alinear en su padre">
        {(
          [
            ['left', 'Izquierda'],
            ['center', 'Centro'],
            ['right', 'Derecha'],
            ['top', 'Arriba'],
            ['middle', 'Medio'],
            ['bottom', 'Abajo'],
          ] as const
        ).map(([edge, label]) => (
          <button key={edge} type="button" onClick={() => onAlign(edge)} aria-label={`Alinear: ${label}`}>
            {label}
          </button>
        ))}
      </div>
      {layer.type === 'text' && <TextPanel layer={layer} tokens={tokens} onChange={onChange} />}
      {(layer.type === 'shape' || layer.type === 'container') && (
        <>
          <h2>Relleno</h2>
          <div className="group">
            {layer.type === 'shape' && (
              <label className="row">
                <span>Forma</span>
                <select aria-label="Forma" value={layer.shape} onChange={(event) => onChange({ shape: event.target.value as (typeof SHAPES)[number] })}>
                  {SHAPES.map((shape) => (
                    <option key={shape} value={shape}>
                      {shape === 'rect' ? 'Rectángulo' : 'Elipse'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <ValueInput
              label="Relleno"
              value={layer.fill}
              tokens={tokens}
              fallback="#d9d9d9"
              none={layer.type === 'container'}
              local={colorInput('Relleno propio')}
              onChange={(fill) => onChange({ fill })}
            />
            <NumberRow label="Radio" value={layer.radius} onChange={(radius) => onChange({ radius })} />
          </div>
        </>
      )}
      {layer.type === 'image' && (
        <>
          <h2>Imagen</h2>
          <div className="group">
            <label className="row">
              <span>Recurso</span>
              <input
                aria-label="Recurso"
                placeholder="recurso:<id>-v<n>"
                value={layer.resource ?? ''}
                onChange={(event) => onChange({ resource: event.target.value.trim() || null })}
              />
            </label>
            <label className="row">
              <span>Ajuste</span>
              <select aria-label="Ajuste" value={layer.fit} onChange={(event) => onChange({ fit: event.target.value as (typeof IMAGE_FITS)[number] })}>
                <option value="cover">Cubrir</option>
                <option value="contain">Contener</option>
              </select>
            </label>
          </div>
        </>
      )}
      {layer.type === 'svg' && <SvgPanel svg={layer.svg} onApply={onSvg} />}
    </>
  );
}

/** El árbol de capas, de la de arriba a la de abajo, con sus marcas de oculta y bloqueada. */
function LayerTree({
  layers,
  depth,
  selection,
  onSelect,
  onToggle,
}: {
  layers: Layer[];
  depth: number;
  selection: string[];
  onSelect: (id: string, add: boolean) => void;
  onToggle: (layer: Layer, flag: 'locked' | 'hidden') => void;
}) {
  return layers.toReversed().map((layer) => (
    <Fragment key={layer.id}>
      <div className="layer-row" style={{ paddingLeft: 6 + depth * 16 }}>
        <button
          type="button"
          className="layer-name"
          aria-pressed={selection.includes(layer.id)}
          onClick={(event) => onSelect(layer.id, event.shiftKey)}
        >
          <span className="muted">{TYPE_LABEL[layer.type]}</span> {layer.name}
        </button>
        <button
          type="button"
          className={layer.hidden ? 'flag on' : 'flag'}
          aria-pressed={!!layer.hidden}
          aria-label={`Ocultar ${layer.name}`}
          onClick={() => onToggle(layer, 'hidden')}
        >
          <Icon name="eye" size={14} />
        </button>
        <button
          type="button"
          className={layer.locked ? 'flag on' : 'flag'}
          aria-pressed={!!layer.locked}
          aria-label={`Bloquear ${layer.name}`}
          onClick={() => onToggle(layer, 'locked')}
        >
          <Icon name="lock" size={14} />
        </button>
      </div>
      <LayerTree layers={childrenOf(layer)} depth={depth + 1} selection={selection} onSelect={onSelect} onToggle={onToggle} />
    </Fragment>
  ));
}

function when(iso: string): string {
  return new Date(iso).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * El editor de una plantilla visual. Cada gesto del lienzo o acción sobre las capas es una intervención: se
 * aplica en el acto, se guarda en el borrador como operaciones contra su revisión y es un paso de deshacer.
 * Las ediciones del panel que llegan en ráfaga (escribir un número) se juntan en una sola. Deshacer y rehacer
 * guardan el documento anterior como otra intervención. «Publicar versión» lo deja activo para el productor.
 */
export function VisualTemplateEditor({ name, profile, service, onClose }: { name: string; profile?: string; service: string; onClose: () => void }) {
  const [saved, setSaved] = useState<VisualTemplateState | null>(null);
  const [document, setDocument] = useState<TemplateDocument | null>(null);
  /** La selección: las capas sobre las que actúan el lienzo, las acciones y las propiedades. */
  const [selection, setSelection] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [invalid, setInvalid] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState('');
  const [history, setHistory] = useState(false);
  const [tab, setTab] = useState<'lienzo' | 'codigo'>('lienzo');
  const [zoom, setZoom] = useState(0.5);
  const [steps, setSteps] = useState({ undo: 0, redo: 0 });
  const tokens = useBrandTokens(profile);
  const revision = useRef(0);
  const current = useRef<TemplateDocument | null>(null);
  const past = useRef<TemplateDocument[]>([]);
  const future = useRef<TemplateDocument[]>([]);
  /**
   * Intervenciones por guardar, en orden: se envían de a una contra la revisión que dejó la anterior. Una
   * propuesta de Claude va por su turno, para que el servidor la deje registrada como aplicada.
   */
  const outbox = useRef<({ operations: Operation[] } | { turn: number })[]>([]);
  /** El documento que se veía al pedirle algo a Claude, por turno: si sigue igual al llegar la propuesta, se aplica sola. */
  const asked = useRef(new Map<number, TemplateDocument>());
  /** La intervención abierta por una ráfaga del panel, por capa. */
  const burst = useRef<Map<string, LayerChanges> | null>(null);
  const sending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const path = useCallback((suffix = '') => inProfile(`/visual-templates/${name}${suffix}`, profile), [name, profile]);
  const html = document ? compileDocument(document) : '';
  const { preview, error: previewError } = usePreview(html, service, 250, profile);

  const show = (next: TemplateDocument) => {
    current.current = next;
    setDocument(next);
  };
  const count = () => setSteps({ undo: past.current.length, redo: future.current.length });

  const accept = useCallback((state: VisualTemplateState, replace: boolean) => {
    setSaved(state);
    revision.current = state.revision;
    if (replace) {
      current.current = state.document;
      setDocument(state.document);
    }
  }, []);

  /** Olvida lo pendiente y el historial de deshacer: el borrador cambió por fuera de esta sesión. */
  const forget = useCallback(() => {
    clearTimeout(timer.current);
    outbox.current = [];
    burst.current = null;
    past.current = [];
    future.current = [];
    setSteps({ undo: 0, redo: 0 });
  }, []);

  const load = useCallback(async () => {
    forget();
    setConflict('');
    setInvalid('');
    accept(await api<VisualTemplateState>(path()), true);
  }, [accept, forget, path]);

  useEffect(() => {
    load().catch((failure) => setError((failure as Error).message));
    return () => clearTimeout(timer.current);
  }, [load]);

  /** Envía las intervenciones pendientes, una a la vez, para no escribir sobre una revisión vieja. */
  const flush = useCallback(async () => {
    if (sending.current) return;
    const next = outbox.current.shift();
    if (!next) {
      setSaving(!!burst.current);
      return;
    }
    sending.current = true;
    try {
      const [suffix, body] = 'turn' in next ? [`/turns/${next.turn}/apply`, {}] : ['/draft', { operations: next.operations }];
      accept(await api<VisualTemplateState>(path(suffix), 'POST', { revision: revision.current, ...body }), false);
      setError('');
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) setConflict(failure.message);
      else setError((failure as Error).message);
      outbox.current = [];
    } finally {
      sending.current = false;
      void flush();
    }
  }, [accept, path]);

  const closeBurst = () => {
    clearTimeout(timer.current);
    const open = burst.current;
    burst.current = null;
    if (open?.size) outbox.current.push({ operations: [...open].map(([layer, changes]) => ({ op: 'update', layer, changes })) });
  };

  /**
   * Aplica una intervención y la deja por guardar: un paso de deshacer. `typing` la suma a la ráfaga abierta del
   * panel, que se cierra tras `AUTOSAVE_MS` sin cambios. Devuelve si el documento la aceptó.
   */
  const intervene = (operations: Operation[], typing = false, turn?: number): boolean => {
    const before = current.current;
    if (!before || conflict) return false;
    let next: TemplateDocument;
    try {
      next = applyOperations(before, operations);
    } catch (failure) {
      setInvalid((failure as Error).message);
      return false;
    }
    setInvalid('');
    if (typing) {
      if (!burst.current) {
        past.current.push(before);
        future.current = [];
        burst.current = new Map();
      }
      for (const operation of operations) {
        if (operation.op === 'update') burst.current.set(operation.layer, merge(burst.current.get(operation.layer), operation.changes));
      }
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        closeBurst();
        void flush();
      }, AUTOSAVE_MS);
    } else {
      closeBurst();
      past.current.push(before);
      future.current = [];
      outbox.current.push(turn === undefined ? { operations } : { turn });
      void flush();
    }
    count();
    setSaving(true);
    show(next);
    return true;
  };

  /** Deshacer o rehacer: el documento guardado en `from` vuelve como una intervención más. */
  const travel = (from: MutableRefObject<TemplateDocument[]>, to: MutableRefObject<TemplateDocument[]>) => {
    const present = current.current;
    if (!present || conflict) return;
    closeBurst();
    const target = from.current.pop();
    if (!target) return;
    to.current.push(present);
    outbox.current.push({ operations: [{ op: 'replace', document: target }] });
    count();
    setSaving(true);
    show(target);
    setSelection((ids) => ids.filter((id) => findLayer(target, id)));
    void flush();
  };
  /** La propuesta de Claude como una intervención del editor: un paso de deshacer, con la vista al instante. */
  const applyTurn = (turn: TemplateTurn) => {
    if (intervene(turn.operations, false, turn.id)) setSelection((ids) => ids.filter((id) => current.current && findLayer(current.current, id)));
  };
  /** Llegó una propuesta pedida en esta sesión: se aplica sola si el borrador no cambió mientras Claude respondía. */
  const proposed = (turn: TemplateTurn) => {
    if (asked.current.get(turn.id) === current.current && revision.current === turn.revision) applyTurn(turn);
  };
  const undo = () => travel(past, future);
  const redo = () => travel(future, past);

  const places = document ? selection.map((id) => findLayer(document, id)).filter((place): place is LayerPlace => !!place) : [];
  const single = places.length === 1 ? places[0] : null;

  const add = (type: Exclude<LayerType, 'group'>) => {
    if (!document) return;
    const host = single?.layer.type === 'container' ? single.layer : null;
    const layer = newLayer(type, document, host?.geometry ?? document.formats[0]);
    if (intervene([{ op: 'create', parent: host?.id ?? mainSlide(document).id, layer }])) setSelection([layer.id]);
  };
  const remove = () => {
    if (places.length && intervene(places.map((place) => ({ op: 'delete', layer: place.layer.id })))) setSelection([]);
  };
  const duplicate = () => {
    if (!document || !places.length) return;
    let working = document;
    const operations: Operation[] = [];
    for (const place of places) {
      const copy = copyLayer(working, place.layer);
      copy.geometry = { ...copy.geometry, x: copy.geometry.x + DUPLICATE_OFFSET, y: copy.geometry.y + DUPLICATE_OFFSET };
      const operation: Operation = { op: 'create', parent: parentOf(place), index: (findLayer(working, place.layer.id)?.index ?? 0) + 1, layer: copy };
      working = applyOperations(working, [operation]);
      operations.push(operation);
    }
    if (intervene(operations)) setSelection(operations.map((operation) => (operation.op === 'create' ? operation.layer.id : '')));
  };
  const group = () => {
    if (!document || !places.length) return;
    const id = freshLayerId(document, 'grupo');
    if (intervene([{ op: 'group', layers: selection, id, name: 'Grupo' }])) setSelection([id]);
  };
  const ungroup = () => {
    if (single?.layer.type !== 'group') return;
    const children = single.layer.children.map((child) => child.id);
    if (intervene([{ op: 'ungroup', layer: single.layer.id }])) setSelection(children);
  };
  const reorder = (delta: number) => {
    if (!single) return;
    const index = Math.min(Math.max(single.index + delta, 0), single.siblings.length - 1);
    if (index !== single.index) intervene([{ op: 'move', layer: single.layer.id, parent: parentOf(single), index }]);
  };
  const toggle = (layer: Layer, flag: 'locked' | 'hidden') => intervene([{ op: 'update', layer: layer.id, changes: { [flag]: !layer[flag] } }]);
  const align = (edge: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => {
    if (!single || !document) return;
    const parent = 'geometry' in single.parent ? single.parent.geometry : document.formats[0];
    const { width, height } = single.layer.geometry;
    const position = {
      left: { x: 0 },
      center: { x: (parent.width - width) / 2 },
      right: { x: parent.width - width },
      top: { y: 0 },
      middle: { y: (parent.height - height) / 2 },
      bottom: { y: parent.height - height },
    }[edge];
    intervene([{ op: 'update', layer: single.layer.id, changes: { geometry: position } }]);
  };
  const choose = (id: string, add: boolean) => {
    if (!add || !document) return setSelection([id]);
    const siblings = findLayer(document, id)?.siblings ?? [];
    const same = selection.every((each) => siblings.some((layer) => layer.id === each));
    setSelection(selection.includes(id) ? selection.filter((each) => each !== id) : same ? [...selection, id] : [id]);
  };

  // Atajos del lienzo; dentro de un campo de texto, el teclado es del campo.
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, select, [contenteditable]') || tab !== 'lienzo') return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const action =
      command && key === 'z'
        ? event.shiftKey
          ? redo
          : undo
        : command && key === 'y'
          ? redo
          : command && key === 'd'
            ? duplicate
            : command && key === 'g'
              ? event.shiftKey
                ? ungroup
                : group
              : !command && (event.key === 'Delete' || event.key === 'Backspace')
                ? remove
                : event.key === 'Escape'
                  ? () => setSelection([])
                  : null;
    if (!action) return;
    event.preventDefault();
    action();
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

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

  const act = async (suffix: string, body: object) => {
    try {
      accept(await api<VisualTemplateState>(path(suffix), 'POST', { revision: revision.current, ...body }), true);
      setError('');
      return true;
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) setConflict(failure.message);
      else setError((failure as Error).message);
      return false;
    }
  };

  const restore = async (version: number) => {
    if (!saved.published && !window.confirm(`El borrador tiene cambios sin publicar. ¿Reemplazarlo por la versión ${version}?`)) return;
    if (await act('/restore', { version })) forget();
  };

  const status = saving
    ? 'Guardando borrador…'
    : saved.active === null
      ? 'Borrador guardado, sin publicar: el productor todavía no la usa.'
      : saved.published
        ? `Versión ${saved.active} activa.`
        : `Borrador con cambios sin publicar. El productor usa la versión ${saved.active}.`;

  const zoomTo = (step: number) => {
    const index = ZOOMS.findIndex((level) => level >= zoom - 0.001);
    setZoom(ZOOMS[Math.min(Math.max(index + step, 0), ZOOMS.length - 1)]);
  };

  return (
    <section className="view">
      <header className="toolbar">
        <button
          type="button"
          className="round"
          aria-label="Volver"
          onClick={() => {
            if (saving && !window.confirm('Hay cambios guardándose. ¿Salir?')) return;
            onClose();
          }}
        >
          <Icon name="left" size={14} />
        </button>
        <h1 className="title file">{name}</h1>
        <span className="tag">Plantilla visual</span>
        <div className="spacer" />
        <span className="muted" role="status">
          {status}
        </span>
        <button type="button" onClick={undo} disabled={!steps.undo || !!conflict} title="Deshacer (Ctrl+Z)">
          Deshacer
        </button>
        <button type="button" onClick={redo} disabled={!steps.redo || !!conflict} title="Rehacer (Ctrl+Shift+Z)">
          Rehacer
        </button>
        <button type="button" onClick={() => setHistory(!history)} aria-pressed={history}>
          <Icon name="clock" size={14} />
          Versiones
        </button>
        <button type="button" className="primary" disabled={saved.published || saving || !!conflict} onClick={() => void act('/publish', {})}>
          Publicar versión
        </button>
      </header>
      <div className="visual-editor">
        <TemplateChatPanel
          path={path}
          selection={places.map((place) => ({ id: place.layer.id, name: place.layer.name }))}
          blocked={conflict ? 'Recarga el borrador para seguir.' : saving ? 'Guardando el borrador…' : ''}
          revision={saved.revision}
          name={(id) => findLayer(document, id)?.layer.name ?? id}
          begin={() => {
            const from = current.current as TemplateDocument;
            return { revision: revision.current, selection, sent: (turn) => asked.current.set(turn, from) };
          }}
          onProposal={proposed}
          onApply={applyTurn}
          onClearSelection={() => setSelection([])}
        />
        <div className="visual-center">
          <div className="visual-bar">
            <Segmented
              value={tab}
              options={[
                { value: 'lienzo', label: 'Lienzo' },
                { value: 'codigo', label: 'Código' },
              ]}
              onChange={setTab}
            />
            {tab === 'lienzo' && (
              <>
                <div className="spacer" />
                <span className="muted">Añadir</span>
                {(['text', 'image', 'shape', 'container', 'svg'] as const).map((type) => (
                  <button key={type} type="button" onClick={() => add(type)} aria-label={`Añadir ${TYPE_LABEL[type].toLowerCase()}`}>
                    {TYPE_LABEL[type]}
                  </button>
                ))}
                <div className="spacer" />
                <button type="button" className="round" aria-label="Alejar" onClick={() => zoomTo(-1)}>
                  <Icon name="minus" size={14} />
                </button>
                <span className="zoom" aria-label="Zoom">
                  {Math.round(zoom * 100)} %
                </span>
                <button type="button" className="round" aria-label="Acercar" onClick={() => zoomTo(1)}>
                  <Icon name="plus" size={14} />
                </button>
              </>
            )}
          </div>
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
          {previewError && <p className="banner error">{previewError}</p>}
          {tab === 'lienzo' ? (
            <div className="canvas-scroll">
              <TemplateCanvas
                document={document}
                page={preview?.slides[0] ?? null}
                zoom={zoom}
                selection={selection}
                onSelect={setSelection}
                onGesture={(operations) => intervene(operations)}
              />
            </div>
          ) : (
            <div className="code-view">
              <h2>Documento</h2>
              <p className="muted">El original que se edita y se versiona. El lienzo y Claude lo cambian con operaciones.</p>
              <pre aria-label="Documento">{JSON.stringify(document, null, 2)}</pre>
              <h2>HTML generado</h2>
              <p className="muted">Lo que compilan la vista previa y la producción, con la marca y los campos por resolver.</p>
              <pre aria-label="HTML generado">{html}</pre>
            </div>
          )}
        </div>
        <aside className="template-side">
          {history ? (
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
                    <button type="button" onClick={() => void restore(version.number)} aria-label={`Restaurar la versión ${version.number}`}>
                      Restaurar
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <h2>Capas</h2>
              <div className="layer-actions">
                <button type="button" disabled={!places.length} onClick={duplicate}>
                  Duplicar
                </button>
                <button type="button" disabled={!places.length} onClick={remove}>
                  Borrar
                </button>
                <button type="button" disabled={!places.length} onClick={group}>
                  Agrupar
                </button>
                <button type="button" disabled={single?.layer.type !== 'group'} onClick={ungroup}>
                  Desagrupar
                </button>
                <button type="button" disabled={!single || single.index === single.siblings.length - 1} onClick={() => reorder(1)}>
                  Subir
                </button>
                <button type="button" disabled={!single || single.index === 0} onClick={() => reorder(-1)}>
                  Bajar
                </button>
              </div>
              <div className="layer-tree" aria-label="Capas">
                <LayerTree layers={mainSlide(document).layers} depth={0} selection={selection} onSelect={choose} onToggle={toggle} />
              </div>
              {single && (
                <LayerPanel
                  key={single.layer.id}
                  layer={single.layer}
                  tokens={tokens}
                  onChange={(changes) => intervene([{ op: 'update', layer: single.layer.id, changes }], true)}
                  onAlign={align}
                  onSvg={(markup) => {
                    try {
                      intervene([{ op: 'update', layer: single.layer.id, changes: { svg: svgFromMarkup(markup) } }]);
                    } catch (failure) {
                      setInvalid((failure as Error).message);
                    }
                  }}
                />
              )}
              {places.length > 1 && <p className="muted">{places.length} capas seleccionadas.</p>}
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
