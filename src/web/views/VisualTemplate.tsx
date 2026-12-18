import { History } from './History.tsx';
import { Fragment, type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  ApiError,
  applyOperations,
  type BlockContent,
  blockMarkup,
  type HtmlLayer,
  childrenOf,
  compileDocument,
  type ComponentMaster,
  copyLayer,
  copySlide,
  drawnLayers,
  FIELD_KINDS,
  type FieldDef,
  fieldsOf,
  fieldUses,
  findLayer,
  freshFieldId,
  freshLayerId,
  type Geometry,
  IMAGE_FITS,
  inProfile,
  type Profile,
  type InstanceLayer,
  type ItemView,
  type Layer,
  type LayerChanges,
  type LayerPlace,
  type LayerType,
  type Operation,
  type Override,
  pageOf,
  SHAPES,
  SLIDE_KIND_LABEL,
  SLIDE_KINDS,
  type SlideDesign,
  slideLabel,
  slidesOf,
  starterSlide,
  type SvgNode,
  type SvgTag,
  svgMarkup,
  type TemplateDocument,
  type TemplatePreview,
  type TemplateTurn,
  type TemplateOrigin,
  type TemplateWarning,
  type TextLayer,
  type Value,
  type VisualPreviewPage,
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

const KIND_LABEL: Record<FieldDef['kind'], string> = { texto: 'Texto', cta: 'CTA', imagen: 'Imagen' };
const TYPE_LABEL: Record<LayerType, string> = {
  text: 'Texto',
  image: 'Imagen',
  shape: 'Forma',
  container: 'Contenedor',
  svg: 'SVG',
  group: 'Grupo',
  instance: 'Instancia',
  html: 'Bloque HTML',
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
const STARTER_BLOCK: Pick<HtmlLayer, 'html' | 'css'> = {
  html: [{ tag: 'div', attributes: { class: 'bloque' }, children: ['Bloque HTML'] }],
  css: '.bloque { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; font-family: var(--fuente); font-size: 48px; color: var(--texto); }',
};

/** Una capa nueva de `type`, centrada en su padre, con un id libre del documento. */
function newLayer(type: Exclude<LayerType, 'group' | 'instance'>, document: TemplateDocument, parent: { width: number; height: number }): Layer {
  const [width, height] = { text: [600, 160], image: [480, 480], shape: [320, 320], container: [600, 400], svg: [240, 240], html: [600, 300] }[type];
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
    case 'html':
      return { ...base, type, ...structuredClone(STARTER_BLOCK) };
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

/**
 * Lee el marcado de un bloque como árbol de nodos, con el parser de HTML del navegador; qué etiquetas,
 * atributos y estilos se admiten lo decide `applyOperations`. Dentro de un SVG solo cuenta el texto con letras.
 */
function blockFromMarkup(markup: string): BlockContent[] {
  const body = new DOMParser().parseFromString(`<!doctype html><body>${markup}`, 'text/html').body;
  const walk = (node: Node, svg: boolean): BlockContent[] => {
    if (node.nodeType === Node.TEXT_NODE) return svg && !node.textContent?.trim() ? [] : [node.textContent ?? ''];
    if (node.nodeType !== Node.ELEMENT_NODE) return [];
    const element = node as Element;
    const inSvg = svg || element.localName === 'svg';
    const children = [...element.childNodes].flatMap((child) => walk(child, inSvg));
    const attributes = Object.fromEntries([...element.attributes].map((attribute) => [attribute.name, attribute.value]));
    return [{ tag: element.localName, attributes, ...(children.length > 0 && { children }) } as BlockContent];
  };
  return [...body.childNodes].flatMap((node) => walk(node, false));
}

/** Las variables de la marca del perfil, con su valor: las de su `tokens.css`. */
type BrandTokens = Record<string, string>;
function useBrandTokens(profile?: string): BrandTokens {
  const [tokens, setTokens] = useState<BrandTokens>({});
  useEffect(() => {
    api<{ content: string }>(inProfile('/files/templates/tokens.css', profile))
      .then((file) => setTokens(Object.fromEntries([...file.content.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]*);/g)].map((match) => [match[1], match[2].trim()]))))
      .catch(() => setTokens({}));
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

/**
 * Una propiedad con su procedencia: propia (sin vínculo), heredada de una variable de la marca o vinculada con
 * una excepción local. «Excepción local» deja un valor propio sin perder el vínculo; «Restaurar herencia» quita
 * solo esa excepción y la propiedad vuelve a seguir a la marca.
 */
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
  tokens: BrandTokens;
  /** El valor propio con que empieza la propiedad al dejar de heredar de la marca. */
  fallback: string;
  /** Si la propiedad admite no tener valor (un contenedor sin relleno). */
  none?: boolean;
  local: (value: string, onChange: (next: string) => void) => React.ReactNode;
  onChange: (next: Value<string> | null) => void;
}) {
  const linked = value !== null && typeof value !== 'string' ? value : null;
  const brand = linked?.brand ?? '';
  const own = typeof value === 'string' ? value : linked?.local;
  const origin = !linked
    ? value === null ? '' : 'Valor propio de la plantilla'
    : linked.local !== undefined
      ? `Excepción local sobre la marca (--${brand})`
      : brand in tokens ? `Hereda de la marca: --${brand} = ${tokens[brand]}` : `Hereda --${brand}, que falta en la marca del perfil`;
  return (
    <div className="row value-input">
      <span>{label}</span>
      <select
        aria-label={`${label}: origen`}
        value={value === null ? '-' : brand}
        onChange={(event) => onChange(event.target.value === '-' ? null : event.target.value ? { brand: event.target.value } : fallback)}
      >
        {none && <option value="-">Sin relleno</option>}
        <option value="">Propio</option>
        {[...new Set([...Object.keys(tokens), ...(brand ? [brand] : [])])].map((token) => (
          <option key={token} value={token}>
            Marca: {token}
          </option>
        ))}
      </select>
      {own !== undefined && local(own, (next) => onChange(linked ? { brand, local: next } : next))}
      {linked && linked.local === undefined && (
        <button type="button" onClick={() => onChange({ brand, local: /^#[0-9a-f]{6}$/i.test(tokens[brand] ?? '') || (!fallback.startsWith('#') && tokens[brand]) ? tokens[brand] : fallback })}>
          Excepción local
        </button>
      )}
      {linked?.local !== undefined && (
        <button type="button" onClick={() => onChange({ brand })}>
          Restaurar herencia
        </button>
      )}
      {origin && <small className="muted value-origin">{origin}</small>}
    </div>
  );
}

type Duplicated = VisualTemplateState & { warnings: { brand: string[]; resources: string[] } };

/**
 * «Copiar a otro perfil» (duplicar entre perfiles): una copia independiente y sin publicar del borrador en el perfil elegido, vinculada a
 * la marca de ese perfil. Muestra lo que el destino no tiene; el original y sus piezas no cambian.
 */
function DuplicateToProfile({ name, profile }: { name: string; profile?: string }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [copyName, setCopyName] = useState(name);
  const [result, setResult] = useState('');
  useEffect(() => {
    if (!open) return;
    api<Profile[]>('/profiles')
      .then((list) => {
        const others = list.filter((each) => each.id !== (profile ?? 'squai'));
        setProfiles(others);
        setTarget((current) => current || others[0]?.id || '');
      })
      .catch((failure) => setResult((failure as Error).message));
  }, [open, profile]);
  const duplicate = async () => {
    try {
      const copy = await api<Duplicated>(inProfile(`/visual-templates/${name}/duplicate`, profile), 'POST', { profile: target, name: copyName });
      const missing = [
        ...copy.warnings.brand.map((token) => `la variable de marca --${token}`),
        ...copy.warnings.resources.map((resource) => `el recurso «${resource}»`),
      ];
      setResult(`Copia «${copy.name}» creada en ${target}, sin publicar.${missing.length ? ` Falta en su marca o recursos: ${missing.join(', ')}.` : ' Todo quedó vinculado a su marca.'}`);
    } catch (failure) {
      setResult((failure as Error).message);
    }
  };
  return (
    <div className="duplicate-menu">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        Copiar a otro perfil
      </button>
      {open && (
        <div className="row" role="group" aria-label="Copiar a otro perfil">
          <select aria-label="Perfil destino" value={target} onChange={(event) => setTarget(event.target.value)}>
            {profiles.map((each) => (
              <option key={each.id} value={each.id}>
                {each.name}
              </option>
            ))}
          </select>
          <input aria-label="Nombre de la copia" value={copyName} onChange={(event) => setCopyName(event.target.value)} />
          <button type="button" className="primary" disabled={!target || !copyName.trim()} onClick={() => void duplicate()}>
            Crear copia
          </button>
          {result && <p role="status" className="banner working">{result}</p>}
        </div>
      )}
    </div>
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
function TextPanel({
  layer,
  fields,
  tokens,
  onChange,
}: {
  layer: TextLayer;
  fields: readonly FieldDef[];
  tokens: BrandTokens;
  onChange: (changes: LayerChanges) => void;
}) {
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
            onChange={(event) => onChange({ content: event.target.value ? { field: event.target.value } : { text: 'Texto' } })}
          >
            {fields
              .filter((field) => field.kind !== 'imagen')
              .map((field) => (
                <option key={field.id} value={field.id}>
                  Campo: {field.name}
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

/**
 * El código de un bloque HTML: su marcado y su CSS, que se aplican juntos en un solo paso. Lo que se escribe
 * queda aquí hasta aplicarlo o descartarlo; si el bloque cambia por otro lado y no hay nada sin aplicar, se
 * muestra lo nuevo.
 */
export function BlockPanel({ layer, onApply }: { layer: HtmlLayer; onApply: (changes: { html: BlockContent[]; css: string }) => boolean }) {
  const [markup, setMarkup] = useState(() => blockMarkup(layer.html));
  const [css, setCss] = useState(layer.css);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (dirty) return;
    setMarkup(blockMarkup(layer.html));
    setCss(layer.css);
  }, [layer.html, layer.css, dirty]);
  // Si el bloque no es válido, lo escrito queda para corregirlo.
  const apply = () => {
    if (onApply({ html: blockFromMarkup(markup), css })) setDirty(false);
  };
  return (
    <div className="block-code">
      <p className="muted">Código propio aislado en su caja: sin scripts, sin campos de la lámina y sin cargar nada de afuera. Usa las variables de la marca.</p>
      <label className="code-label">
        HTML de {layer.name}
        <textarea
          aria-label={`HTML de ${layer.name}`}
          className="svg-markup"
          spellCheck={false}
          rows={6}
          value={markup}
          onChange={(event) => {
            setMarkup(event.target.value);
            setDirty(true);
          }}
        />
      </label>
      <label className="code-label">
        CSS de {layer.name}
        <textarea
          aria-label={`CSS de ${layer.name}`}
          className="svg-markup"
          spellCheck={false}
          rows={5}
          value={css}
          onChange={(event) => {
            setCss(event.target.value);
            setDirty(true);
          }}
        />
      </label>
      <div className="layer-actions">
        <button type="button" disabled={!dirty} onClick={apply}>
          Aplicar bloque
        </button>
        <button
          type="button"
          disabled={!dirty}
          onClick={() => {
            setMarkup(blockMarkup(layer.html));
            setCss(layer.css);
            setDirty(false);
          }}
        >
          Descartar
        </button>
      </div>
    </div>
  );
}

/**
 * La pestaña Código: la fuente estructurada (el documento), los bloques HTML propios y el HTML generado. El
 * documento se edita como JSON y se aplica como una intervención; si no es JSON o no es un documento válido,
 * el borrador se queda en su última revisión válida y el aviso nombra la capa y el campo. Lo que se escribe
 * queda hasta aplicarlo; sin cambios por aplicar, muestra el documento que dejan el lienzo y el panel.
 */
function CodeTab({
  profile,
  document,
  html,
  origin,
  onReplace,
  onBlock,
  onInvalid,
}: {
  document: TemplateDocument;
  html: string;
  origin: TemplateOrigin | null;
  profile?: string;
  onReplace: (next: TemplateDocument) => boolean;
  onBlock: (layer: HtmlLayer, changes: { html: BlockContent[]; css: string }) => boolean;
  onInvalid: (message: string) => void;
}) {
  const [originalHistory, setOriginalHistory] = useState(false);
  const [source, setSource] = useState(() => JSON.stringify(document, null, 2));
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setSource(JSON.stringify(document, null, 2));
  }, [document, dirty]);
  const apply = () => {
    let parsed: TemplateDocument;
    try {
      parsed = JSON.parse(source) as TemplateDocument;
    } catch (failure) {
      onInvalid(`El documento no es JSON válido: ${(failure as Error).message}. El borrador sigue en su última revisión válida.`);
      return;
    }
    if (onReplace(parsed)) setDirty(false);
  };
  const blocks: HtmlLayer[] = [];
  const collect = (layers: Layer[]) => {
    for (const layer of layers) {
      if (layer.type === 'html') blocks.push(layer);
      collect(childrenOf(layer));
    }
  };
  for (const slide of slidesOf(document)) collect(slide.layers);
  for (const master of document.components ?? []) collect(master.layers);
  return (
    <div className="code-view">
      <h2>Documento</h2>
      <p className="muted">El original que se edita y se versiona: formato, medidas, láminas y capas. El lienzo y Claude lo cambian con operaciones.</p>
      <textarea
        aria-label="Documento"
        className="editor code-source"
        spellCheck={false}
        value={source}
        onChange={(event) => {
          setSource(event.target.value);
          setDirty(true);
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 's') {
            event.preventDefault();
            apply();
          }
        }}
      />
      <div className="layer-actions">
        <button type="button" className="primary" disabled={!dirty} onClick={apply}>
          Aplicar código
        </button>
        <button
          type="button"
          disabled={!dirty}
          onClick={() => {
            setSource(JSON.stringify(document, null, 2));
            setDirty(false);
          }}
        >
          Descartar cambios
        </button>
      </div>
      <h2>Bloques HTML</h2>
      {blocks.length === 0 && <p className="muted">Esta plantilla no tiene bloques HTML. Añade uno desde el lienzo.</p>}
      {blocks.map((layer) => (
        <BlockPanel key={layer.id} layer={layer} onApply={(changes) => onBlock(layer, changes)} />
      ))}
      <h2>HTML generado</h2>
      <p className="muted">Lo que compilan la vista previa y la producción, con la marca y los campos por resolver.</p>
      <pre aria-label="HTML generado">{html}</pre>
      {origin && (
        <>
          <h2>Original importado</h2>
          <p className="muted">{origin.template} tal como estaba al importarlo. El archivo sigue en Templates, sin cambios.</p>
          <button type="button" onClick={() => setOriginalHistory(true)}>Historial del original</button>
          {originalHistory && (
            <History kind="templates" name={origin.template} profile={profile} dirty={false}
              onClose={() => setOriginalHistory(false)} onRestored={() => setOriginalHistory(false)} />
          )}
          <pre aria-label="Original importado">{origin.html}</pre>
        </>
      )}
    </div>
  );
}

/** El informe de la importación: lo que pasó como capa nativa, lo que quedó como bloque opaco y lo que hay que revisar. */
const CHECK_GROUPS: { kind: TemplateWarning['kind']; title: string }[] = [
  { kind: 'medida', title: 'Medidas de los destinos' },
  { kind: 'margen', title: 'Márgenes y zonas seguras' },
  { kind: 'skill', title: 'Skills de generación' },
];

/**
 * Los avisos locales del borrador, cada tipo por separado: medidas que un destino no admite, capas fuera de una
 * zona segura (con «Corregir», que cambia solo el borrador) y skills que cambiaron desde la versión activa. Los
 * campos que faltan y los textos que no caben se ven en la vista previa de cada lámina. Ninguno llama a Claude.
 */
function ChecksPanel({ checks, onFix, onSelect }: { checks: TemplateWarning[]; onFix: (fix: Operation[]) => void; onSelect: (id: string) => void }) {
  if (!checks.length) return null;
  return (
    <div className="checks" aria-label="Avisos">
      {CHECK_GROUPS.map(({ kind, title }) => {
        const own = checks.filter((check) => check.kind === kind);
        if (!own.length) return null;
        return (
          <Fragment key={kind}>
            <h2>{title}</h2>
            {own.map((check) => (
              <p key={check.message} className="banner warning">
                {check.layer ? (
                  <button type="button" className="link" onClick={() => onSelect(check.layer as string)}>
                    {check.message}
                  </button>
                ) : (
                  check.message
                )}
                {check.fix && (
                  <button type="button" onClick={() => onFix(check.fix as Operation[])}>
                    Corregir
                  </button>
                )}
              </p>
            ))}
          </Fragment>
        );
      })}
    </div>
  );
}

function ImportPanel({ origin, onSelect }: { origin: TemplateOrigin; onSelect: (id: string) => void }) {
  const { native, opaque, attention } = origin.report;
  const row = (entry: TemplateOrigin['report']['native'][number]) => (
    <li key={entry.layer}>
      <button type="button" className="link" onClick={() => onSelect(entry.layer)}>
        {entry.name}
      </button>
      {entry.detail && <span className="muted"> · {entry.detail}</span>}
    </li>
  );
  return (
    <section className="import-report" aria-label="Importación">
      <h2>Importación</h2>
      <p className="muted">
        Copia de {origin.template}. {native.length} capas nativas, {opaque.length} bloques opacos, {attention.length} puntos por revisar.
      </p>
      {attention.length > 0 && (
        <>
          <h3>Requiere intervención</h3>
          <ul>
            {attention.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </>
      )}
      {opaque.length > 0 && (
        <>
          <h3>Bloques opacos</h3>
          <ul>{opaque.map(row)}</ul>
        </>
      )}
      <h3>Capas nativas</h3>
      <ul>{native.map(row)}</ul>
    </section>
  );
}

/** Las propiedades de la capa seleccionada: las de toda capa y las de su tipo. */
function LayerPanel({
  layer,
  fields,
  tokens,
  onChange,
  onAlign,
  onSvg,
  onBlock,
}: {
  layer: Layer;
  fields: readonly FieldDef[];
  tokens: BrandTokens;
  onChange: (changes: LayerChanges) => void;
  onAlign: (edge: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => void;
  onSvg: (markup: string) => void;
  onBlock: (changes: { html: BlockContent[]; css: string }) => boolean;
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
      {layer.type === 'text' && <TextPanel layer={layer} fields={fields} tokens={tokens} onChange={onChange} />}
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
              <span>Origen</span>
              <select
                aria-label="Origen de la imagen"
                value={layer.field ?? ''}
                onChange={(event) => onChange(event.target.value ? { field: event.target.value, resource: null } : { field: null })}
              >
                <option value="">Recurso del perfil</option>
                {fields
                  .filter((field) => field.kind === 'imagen')
                  .map((field) => (
                    <option key={field.id} value={field.id}>
                      Campo: {field.name}
                    </option>
                  ))}
              </select>
            </label>
            {!layer.field && (
              <label className="row">
                <span>Recurso</span>
                <input
                  aria-label="Recurso"
                  placeholder="recurso:<id>-v<n>"
                  value={layer.resource ?? ''}
                  onChange={(event) => onChange({ resource: event.target.value.trim() || null })}
                />
              </label>
            )}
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
      {layer.type === 'html' && (
        <>
          <h2>Bloque HTML</h2>
          <BlockPanel layer={layer} onApply={onBlock} />
        </>
      )}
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

/** Un texto que se edita en el campo y se guarda al salir de él, como una sola intervención. */
function Committed({ label, value, multiline, onCommit }: { label: string; value: string; multiline?: boolean; onCommit: (next: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft !== value && onCommit(draft);
  return multiline ? (
    <textarea aria-label={label} rows={2} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={commit} />
  ) : (
    <input aria-label={label} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => event.key === 'Enter' && commit()} />
  );
}

/** La lámina abierta: su tipo, su nombre, su fondo, su lugar y su contenido de muestra. */
function SlidePanel({
  slide,
  index,
  total,
  fields,
  sample,
  tokens,
  onChange,
  onSample,
  onDuplicate,
  onMove,
  onDelete,
}: {
  slide: SlideDesign;
  index: number;
  total: number;
  fields: readonly FieldDef[];
  sample: Record<string, string>;
  tokens: BrandTokens;
  onChange: (changes: { kind?: string; name?: string | null; background?: SlideDesign['background'] }) => void;
  onSample: (values: Record<string, string>) => void;
  onDuplicate: () => void;
  onMove: (index: number) => void;
  onDelete: () => void;
}) {
  const builtin = (SLIDE_KINDS as readonly string[]).includes(slide.kind ?? '');
  return (
    <>
      <h2>Lámina {index + 1}</h2>
      <div className="group">
        <label className="row">
          <span>Tipo</span>
          <select
            aria-label="Tipo de lámina"
            value={builtin ? slide.kind : slide.kind ? 'propio' : ''}
            onChange={(event) => {
              const kind = event.target.value;
              if (kind !== 'propio') return onChange({ kind, name: null });
              const name = window.prompt('Nombre del tipo de lámina propio');
              const id = name?.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
              if (name && id) onChange({ kind: id.slice(0, 40), name: name.trim() });
            }}
          >
            {!slide.kind && <option value="">Sin tipo</option>}
            {SLIDE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {SLIDE_KIND_LABEL[kind]}
              </option>
            ))}
            <option value="propio">{builtin || !slide.kind ? 'Propio…' : `Propio: ${slideLabel(slide)}`}</option>
          </select>
        </label>
        <label className="row">
          <span>Nombre</span>
          <Committed label="Nombre de la lámina" value={slide.name ?? ''} onCommit={(name) => onChange({ name: name.trim() || null })} />
        </label>
        <ValueInput
          label="Fondo"
          value={slide.background}
          tokens={tokens}
          fallback="#ffffff"
          local={colorInput('Fondo propio')}
          onChange={(background) => background !== null && onChange({ background })}
        />
      </div>
      <div className="layer-actions">
        <button type="button" onClick={onDuplicate}>
          Duplicar lámina
        </button>
        <button type="button" disabled={index === 0} onClick={() => onMove(index - 1)}>
          Antes
        </button>
        <button type="button" disabled={index === total - 1} onClick={() => onMove(index + 1)}>
          Después
        </button>
        <button type="button" disabled={total === 1} onClick={onDelete}>
          Borrar lámina
        </button>
      </div>
      <h2>Contenido de muestra</h2>
      <p className="muted">Solo para ver el diseño: el productor escribe el de cada pieza.</p>
      <div className="group">
        {fields.map((field) => (
          <label key={field.id} className="row">
            <span>{field.name}</span>
            <Committed
              label={`Muestra: ${field.name}`}
              value={sample[field.id] ?? ''}
              multiline={field.kind === 'texto'}
              onCommit={(text) => onSample({ ...sample, [field.id]: text })}
            />
          </label>
        ))}
      </div>
    </>
  );
}

/** Los campos dinámicos de la plantilla: nombre, tipo y si son obligatorios. */
function FieldsPanel({ document, onChange }: { document: TemplateDocument; onChange: (fields: FieldDef[]) => void }) {
  const fields = fieldsOf(document);
  const uses = fieldUses(document);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<FieldDef['kind']>('texto');
  const set = (id: string, changes: Partial<FieldDef>) => onChange(fields.map((field) => (field.id === id ? { ...field, ...changes } : field)));
  const unused = fields.filter((field) => field.required && !uses.has(field.id));
  return (
    <>
      <h2>Campos</h2>
      <p className="muted">Los completa el productor en cada lámina. Un obligatorio vacío se avisa en la vista previa.</p>
      <div className="field-list" aria-label="Campos">
        {fields.map((field) => (
          <div key={field.id} className="field-row">
            <Committed label={`Nombre del campo ${field.id}`} value={field.name} onCommit={(next) => next.trim() && set(field.id, { name: next.trim() })} />
            <span className="tag">{KIND_LABEL[field.kind]}</span>
            <label className="check">
              <input
                type="checkbox"
                aria-label={`Obligatorio: ${field.name}`}
                checked={field.required}
                onChange={(event) => set(field.id, { required: event.target.checked })}
              />
              Obligatorio
            </label>
            <button
              type="button"
              aria-label={`Quitar el campo ${field.name}`}
              title={uses.has(field.id) ? `Lo usan: ${uses.get(field.id)?.join(', ')}` : 'Quitar'}
              onClick={() => onChange(fields.filter((each) => each.id !== field.id))}
            >
              <Icon name="trash" size={12} />
            </button>
          </div>
        ))}
      </div>
      {unused.map((field) => (
        <p key={field.id} className="banner warning">
          El campo obligatorio «{field.name}» no aparece en ninguna lámina.
        </p>
      ))}
      <form
        className="field-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          onChange([...fields, { id: freshFieldId(document, name), name: name.trim(), kind, required: false }]);
          setName('');
        }}
      >
        <input aria-label="Nombre del campo nuevo" placeholder="Campo nuevo" value={name} onChange={(event) => setName(event.target.value)} />
        <select aria-label="Tipo del campo nuevo" value={kind} onChange={(event) => setKind(event.target.value as FieldDef['kind'])}>
          {FIELD_KINDS.map((each) => (
            <option key={each} value={each}>
              {KIND_LABEL[each]}
            </option>
          ))}
        </select>
        <button type="submit">Añadir campo</button>
      </form>
    </>
  );
}

/** El maestro abierto: su nombre y su tamaño, que toman todas sus instancias. */
function ComponentPanel({ master, uses, onChange, onDelete }: { master: ComponentMaster; uses: number; onChange: (changes: Partial<ComponentMaster>) => void; onDelete: () => void }) {
  return (
    <>
      <h2>Componente maestro</h2>
      <p className="muted">
        {uses === 1 ? '1 instancia vinculada' : `${uses} instancias vinculadas`}: cambiar sus capas las cambia todas y conserva sus ajustes locales.
      </p>
      <div className="group">
        <label className="row">
          <span>Nombre</span>
          <Committed label="Nombre del componente" value={master.name} onCommit={(name) => name.trim() && onChange({ name: name.trim() })} />
        </label>
        <NumberRow label="Ancho" value={master.width} onChange={(width) => onChange({ width })} />
        <NumberRow label="Alto" value={master.height} onChange={(height) => onChange({ height })} />
      </div>
      <button type="button" disabled={uses > 0} onClick={onDelete} title={uses ? 'Borra antes sus instancias' : undefined}>
        Borrar componente
      </button>
    </>
  );
}

/** Los ajustes locales de una instancia sobre las capas de su maestro: lo que no se ajusta sigue al maestro. */
function InstancePanel({
  layer,
  master,
  fields,
  onOverride,
  onOpen,
}: {
  layer: InstanceLayer;
  master: ComponentMaster | undefined;
  fields: readonly FieldDef[];
  onOverride: (target: string, changes: Override | null) => void;
  onOpen: () => void;
}) {
  if (!master) return null;
  const flat = (layers: Layer[]): Layer[] => layers.flatMap((each) => [each, ...flat(childrenOf(each))]);
  const targets = flat(master.layers).filter(
    (each) => each.type === 'text' || each.type === 'shape' || each.type === 'container',
  );
  return (
    <>
      <h2>Instancia de «{master.name}»</h2>
      <button type="button" onClick={onOpen}>
        Editar el maestro
      </button>
      {targets.map((target) => {
        const override = layer.overrides?.[target.id];
        return (
          <div key={target.id} className="group">
            <div className="row">
              <b>{target.name}</b>
              {override && (
                <button type="button" onClick={() => onOverride(target.id, null)} aria-label={`Volver al maestro: ${target.name}`}>
                  Volver al maestro
                </button>
              )}
            </div>
            {target.type === 'text' && (
              <>
                <label className="row">
                  <span>Contenido</span>
                  <select
                    aria-label={`Contenido de ${target.name}`}
                    value={override?.content ? ('field' in override.content ? override.content.field : '-') : ''}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (!value) return onOverride(target.id, null);
                      onOverride(target.id, { content: value === '-' ? { text: 'text' in target.content ? target.content.text : 'Texto' } : { field: value } });
                    }}
                  >
                    <option value="">Del maestro</option>
                    {fields
                      .filter((field) => field.kind !== 'imagen')
                      .map((field) => (
                        <option key={field.id} value={field.id}>
                          Campo: {field.name}
                        </option>
                      ))}
                    <option value="-">Texto propio</option>
                  </select>
                </label>
                {override?.content && 'text' in override.content && (
                  <label className="row">
                    <span>Texto</span>
                    <Committed label={`Texto propio de ${target.name}`} value={override.content.text} onCommit={(text) => onOverride(target.id, { content: { text } })} />
                  </label>
                )}
                <label className="row">
                  <span>Color</span>
                  <input
                    type="color"
                    aria-label={`Color propio de ${target.name}`}
                    value={typeof override?.style?.color === 'string' ? override.style.color : typeof target.style.color === 'string' ? target.style.color : '#000000'}
                    onChange={(event) => onOverride(target.id, { style: { color: event.target.value } })}
                  />
                </label>
              </>
            )}
            {(target.type === 'shape' || target.type === 'container') && (
              <label className="row">
                <span>Relleno</span>
                <input
                  type="color"
                  aria-label={`Relleno propio de ${target.name}`}
                  value={typeof override?.fill === 'string' ? override.fill : typeof target.fill === 'string' ? target.fill : '#000000'}
                  onChange={(event) => onOverride(target.id, { fill: event.target.value })}
                />
              </label>
            )}
          </div>
        );
      })}
    </>
  );
}

/** Con qué se llena la vista previa: la muestra, los casos extremos o una pieza del perfil. */
type PreviewSource = 'muestra' | 'corto' | 'extenso' | 'vacio' | `pieza:${string}`;

/** Una capa de texto que no cabe en su caja: cuánto se pasa y en qué lámina, para avisarlo en lugar de recortarlo. */
type Overflow = { page: number; layer: string; name: string; field: string; excess: number };

/** Mide en la página ya pintada qué textos se pasan de su caja. */
function measure(frame: HTMLIFrameElement, document: TemplateDocument, slide: string, page: number, fields: readonly FieldDef[]): Overflow[] {
  const sheet = pageOf(document, slide);
  const content = frame.contentDocument;
  if (!sheet || !content) return [];
  return drawnLayers(document, sheet.layers).flatMap((layer): Overflow[] => {
    if (layer.type !== 'text') return [];
    const element = content.querySelector<HTMLElement>(`[data-capa="${layer.id}"]`);
    if (!element) return [];
    const excess = Math.max(element.scrollHeight - element.clientHeight, element.scrollWidth - element.clientWidth);
    if (excess <= 1) return [];
    const shown = layer.content;
    const field = 'field' in shown ? (fields.find((each) => each.id === shown.field)?.name ?? shown.field) : 'texto fijo';
    return [{ page, layer: layer.id, name: layer.name, field, excess: Math.round(excess) }];
  });
}

/**
 * La vista previa: cada lámina llena con la muestra, textos cortos, extensos, sin datos o una pieza ya producida
 * (sin tocarla). Avisa los obligatorios vacíos y los textos que no caben: nada se recorta en silencio.
 */
function PreviewView({
  document,
  path,
  profile,
  service,
  aiTests,
  onAiTests,
  onSample,
  onGrow,
}: {
  document: TemplateDocument;
  path: (suffix: string) => string;
  profile?: string;
  service: string;
  /** Si el perfil activó las pruebas con IA: solo entonces se puede pedir un ejemplo a Claude. */
  aiTests: boolean;
  onAiTests: (enabled: boolean) => void;
  onSample: (operations: Operation[]) => void;
  onGrow: (layer: string, height: number) => void;
}) {
  const [source, setSource] = useState<PreviewSource>('muestra');
  const [pieces, setPieces] = useState<ItemView[]>([]);
  const [pages, setPages] = useState<VisualPreviewPage[]>([]);
  const [overflows, setOverflows] = useState<Overflow[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const piece = source.startsWith('pieza:') ? pieces.find((each) => each.id === source.slice('pieza:'.length)) : undefined;
  /** Pide a Claude, solo por esta acción, un ejemplo nuevo con las skills del productor: queda como muestra del borrador. */
  const sample = async () => {
    setBusy('Claude escribe un ejemplo…');
    try {
      onSample((await api<{ operations: Operation[] }>(path('/ai-sample'), 'POST', { document })).operations);
      setSource('muestra');
      setBusy('');
    } catch (failure) {
      setBusy('');
      setError((failure as Error).message);
    }
  };
  /** Reformula la lámina de la pieza que no cabe: el revisor la reescribe; el diseño no cambia. */
  const reformulate = async (slide: number) => {
    if (!piece) return;
    try {
      await api(`/items/${piece.id}/regenerate`, 'POST', { target: slide });
      setBusy(`La lámina ${slide} de «${piece.title}» se reformula: vuelve a revisión con el texto nuevo.`);
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  const { width, height } = document.formats[0];
  const scale = 260 / width;
  const fields = fieldsOf(document);

  useEffect(() => {
    api<ItemView[]>(inProfile('/items', profile))
      .then((items) => setPieces(items.filter((item) => item.profile_id === (profile ?? 'squai') && (item.spec?.slides.length ?? 0) > 0)))
      .catch(() => setPieces([]));
  }, [profile]);

  useEffect(() => {
    let live = true;
    const content = source.startsWith('pieza:') ? { item: source.slice('pieza:'.length) } : source;
    const timer = setTimeout(() => {
      api<{ pages: VisualPreviewPage[] }>(path('/preview'), 'POST', { document, content, service })
        .then((result) => {
          if (!live) return;
          setPages(result.pages);
          setOverflows([]);
          setError('');
        })
        .catch((failure) => live && setError((failure as Error).message));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [document, source, service, path]);

  const found = (index: number) => (event: React.SyntheticEvent<HTMLIFrameElement>) => {
    const frame = event.currentTarget;
    const page = pages[index];
    // Las fuentes cambian el largo de las líneas: se mide cuando terminan de cargar.
    void (frame.contentDocument?.fonts.ready ?? Promise.resolve()).then(() =>
      setOverflows((current) => [...current.filter((each) => each.page !== index), ...measure(frame, document, page.slide, index, fields)]),
    );
  };

  return (
    <div className="preview-view">
      <div className="visual-bar">
        <label className="row">
          <span>Contenido</span>
          <select aria-label="Contenido de la vista previa" value={source} onChange={(event) => setSource(event.target.value as PreviewSource)}>
            <option value="muestra">Muestra</option>
            <option value="corto">Textos cortos</option>
            <option value="extenso">Textos extensos</option>
            <option value="vacio">Sin datos</option>
            {pieces.map((piece) => (
              <option key={piece.id} value={`pieza:${piece.id}`}>
                Pieza: {piece.title}
              </option>
            ))}
          </select>
        </label>
        <span className="muted">La vista previa no guarda nada ni modifica la pieza.</span>
        <div className="spacer" />
        <label className="row" title="Ejemplos nuevos de Claude con las skills del productor, solo cuando los pides.">
          <input type="checkbox" checked={aiTests} onChange={(event) => onAiTests(event.target.checked)} />
          <span>Pruebas con IA</span>
        </label>
        {aiTests && (
          <button type="button" disabled={!!busy} onClick={() => void sample()}>
            Ejemplo con Claude
          </button>
        )}
      </div>
      {busy && <p className="banner" role="status">{busy}</p>}
      {error && <p className="banner error">{error}</p>}
      <div className="preview-pages">
        {pages.map((page, index) => {
          const own = overflows.filter((each) => each.page === index);
          const top = pageOf(document, page.slide)?.layers;
          return (
            <figure key={`${index}-${page.slide}`} className="preview-page" aria-label={page.label}>
              <figcaption>{page.label}</figcaption>
              <div style={{ width: width * scale, height: height * scale, overflow: 'hidden' }}>
                <iframe
                  title={page.label}
                  sandbox="allow-same-origin"
                  srcDoc={page.html}
                  width={width}
                  height={height}
                  style={{ transform: `scale(${scale})`, transformOrigin: '0 0', border: 0 }}
                  onLoad={found(index)}
                />
              </div>
              {page.missing.length > 0 && <p className="banner warning">Falta: {page.missing.join(', ')}.</p>}
              {own.map((each) => {
                const layer = top?.find((candidate) => candidate.id === each.layer);
                return (
                  <p key={each.layer} className="banner warning" role="alert">
                    «{each.name}» ({each.field}) no cabe: se pasa {each.excess} px. Reformula el texto o agranda la caja.
                    {layer && (
                      <button type="button" onClick={() => onGrow(layer.id, layer.geometry.height + each.excess)}>
                        Agrandar la caja
                      </button>
                    )}
                    {piece?.allowed.regenerate && (
                      <button type="button" onClick={() => void reformulate(index + 1)}>
                        Reformular la lámina {index + 1}
                      </button>
                    )}
                  </p>
                );
              })}
            </figure>
          );
        })}
      </div>
    </div>
  );
}

/** La página que muestra el lienzo: la lámina o el maestro con su contenido de muestra, la misma que compila la producción. */
function usePagePreview(path: (suffix: string) => string, document: TemplateDocument | null, page: string, service: string) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!document || !page) return;
    let live = true;
    const timer = setTimeout(() => {
      api<{ pages: VisualPreviewPage[] }>(path('/preview'), 'POST', { document, content: 'muestra', page, service })
        .then((result) => {
          if (!live) return;
          setHtml(result.pages[0]?.html ?? null);
          setError('');
        })
        .catch((failure) => live && setError((failure as Error).message));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [path, document, page, service]);
  return { html, error };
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
  const [tab, setTab] = useState<'lienzo' | 'vista' | 'codigo'>('lienzo');
  /** La lámina o el maestro que muestra el lienzo; vacío, la primera lámina. */
  const [pageId, setPageId] = useState('');
  const [zoom, setZoom] = useState(0.5);
  /** Si el lienzo muestra la zona segura de cada destino. */
  const [guides, setGuides] = useState(true);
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
  // La misma página mientras no cambie el documento: el lienzo recoloca sus cajas cuando cambia.
  const sheet = useMemo(() => (document ? (pageOf(document, pageId) ?? pageOf(document, slidesOf(document)[0].id)) : null), [document, pageId]);
  const { html: page, error: previewError } = usePagePreview(path, document, sheet?.id ?? '', service);
  const open = (id: string) => {
    setPageId(id);
    setSelection([]);
  };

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

  const add = (type: Exclude<LayerType, 'group' | 'instance'>) => {
    if (!document || !sheet) return;
    const host = single?.layer.type === 'container' ? single.layer : null;
    const layer = newLayer(type, document, host?.geometry ?? sheet);
    if (intervene([{ op: 'create', parent: host?.id ?? sheet.id, layer }])) setSelection([layer.id]);
  };
  /** Una instancia vinculada del maestro `component`, centrada en la página. */
  const place = (component: string) => {
    const master = document?.components?.find((each) => each.id === component);
    if (!document || !sheet || !master) return;
    const id = freshLayerId(document, master.name);
    const geometry = { x: Math.round((sheet.width - master.width) / 2), y: Math.round((sheet.height - master.height) / 2), width: master.width, height: master.height, rotation: 0 };
    if (intervene([{ op: 'create', parent: sheet.id, layer: { id, type: 'instance', name: master.name, component, geometry } }])) setSelection([id]);
  };
  /** Convierte la selección en un componente maestro y la deja en su lugar como su primera instancia. */
  const componentize = () => {
    if (!document || !places.length) return;
    const name = window.prompt('Nombre del componente', 'Componente');
    if (!name?.trim()) return;
    const layers = places.map((each) => each.layer);
    const [x, y] = [Math.min(...layers.map((layer) => layer.geometry.x)), Math.min(...layers.map((layer) => layer.geometry.y))];
    const width = Math.max(...layers.map((layer) => layer.geometry.x + layer.geometry.width)) - x;
    const height = Math.max(...layers.map((layer) => layer.geometry.y + layer.geometry.height)) - y;
    const component = freshLayerId(document, name);
    const master: ComponentMaster = {
      id: component,
      name: name.trim(),
      width: Math.round(width),
      height: Math.round(height),
      layers: layers.map((layer) => ({ ...layer, geometry: { ...layer.geometry, x: layer.geometry.x - x, y: layer.geometry.y - y } })),
    };
    const parent = parentOf(places[0]);
    const index = Math.min(...places.map((each) => each.index));
    const id = freshLayerId(document, `instancia-${component}`);
    const operations: Operation[] = [
      ...layers.map((layer): Operation => ({ op: 'delete', layer: layer.id })),
      { op: 'component-create', component: master },
      { op: 'create', parent, index, layer: { id, type: 'instance', name: master.name, component, geometry: { x, y, width, height, rotation: 0 } } },
    ];
    if (intervene(operations)) setSelection([id]);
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
    const parent = 'geometry' in single.parent ? single.parent.geometry : (sheet ?? document.formats[0]);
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

  if (!saved || !document || !sheet) {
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

  const publish = () => {
    const pending = saved.origin && saved.active === null ? saved.origin.report.attention.length : 0;
    if (pending && !window.confirm(`La importación dejó ${pending} puntos por revisar (ver Importación). ¿Publicar igual?`)) return;
    void act('/publish', {});
  };
  const block = (layer: HtmlLayer, changes: { html: BlockContent[]; css: string }) => intervene([{ op: 'update', layer: layer.id, changes }]);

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
        <DuplicateToProfile name={name} profile={profile} />
        <button type="button" onClick={() => setHistory(!history)} aria-pressed={history}>
          <Icon name="clock" size={14} />
          Versiones
        </button>
        <button type="button" className="primary" disabled={saved.published || saving || !!conflict} onClick={publish}>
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
                { value: 'vista', label: 'Vista previa' },
                { value: 'codigo', label: 'Código' },
              ]}
              onChange={setTab}
            />
            {tab === 'lienzo' && (
              <>
                <div className="spacer" />
                <span className="muted">Añadir</span>
                {(['text', 'image', 'shape', 'container', 'svg', 'html'] as const).map((type) => (
                  <button key={type} type="button" onClick={() => add(type)} aria-label={`Añadir ${TYPE_LABEL[type].toLowerCase()}`}>
                    {TYPE_LABEL[type]}
                  </button>
                ))}
                {(document.components?.length ?? 0) > 0 && (
                  <select aria-label="Añadir instancia" value="" onChange={(event) => place(event.target.value)}>
                    <option value="">Instancia…</option>
                    {document.components?.map((component) => (
                      <option key={component.id} value={component.id}>
                        {component.name}
                      </option>
                    ))}
                  </select>
                )}
                <div className="spacer" />
                <button type="button" aria-pressed={guides} onClick={() => setGuides(!guides)} title="La zona segura de cada destino">
                  Zonas seguras
                </button>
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
          {tab !== 'codigo' && (
            <nav className="page-strip" aria-label="Láminas">
              {slidesOf(document).map((slide, index) => (
                <button key={slide.id} type="button" aria-pressed={tab === 'lienzo' && sheet.id === slide.id} onClick={() => { open(slide.id); setTab('lienzo'); }}>
                  {index + 1}. {slideLabel(slide)}
                </button>
              ))}
              {document.formats[0].format === 'carrusel' && (
                <select
                  aria-label="Añadir lámina"
                  value=""
                  onChange={(event) => {
                    const kind = event.target.value;
                    if (!kind) return;
                    const name = kind === 'propio' ? window.prompt('Nombre del tipo de lámina propio')?.trim() : undefined;
                    if (kind === 'propio' && !name) return;
                    const slug = name?.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
                    const slide = starterSlide(document, slug || kind, name);
                    if (intervene([{ op: 'slide-create', slide }])) open(slide.id);
                  }}
                >
                  <option value="">+ Lámina…</option>
                  {SLIDE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {SLIDE_KIND_LABEL[kind]}
                    </option>
                  ))}
                  <option value="propio">Tipo propio…</option>
                </select>
              )}
              {document.components?.map((component) => (
                <button key={component.id} type="button" className="component-tab" aria-pressed={tab === 'lienzo' && sheet.id === component.id} onClick={() => { open(component.id); setTab('lienzo'); }}>
                  ◇ {component.name}
                </button>
              ))}
            </nav>
          )}
          {tab === 'vista' ? (
            <PreviewView
              document={document}
              path={path}
              profile={profile}
              service={service}
              aiTests={saved.ai_tests}
              onAiTests={(enabled) =>
                void api<{ enabled: boolean }>(`/profiles/${profile ?? 'squai'}/ai-tests`, 'PUT', { enabled })
                  .then((result) => setSaved((state) => state && { ...state, ai_tests: result.enabled }))
                  .catch((failure) => setError((failure as Error).message))
              }
              onSample={(operations) => intervene(operations)}
              onGrow={(layer, height) => intervene([{ op: 'update', layer, changes: { geometry: { height: Math.ceil(height) } } }])}
            />
          ) : tab === 'lienzo' ? (
            <div className="canvas-scroll">
              <TemplateCanvas
                document={document}
                sheet={sheet}
                page={page}
                zoom={zoom}
                selection={selection}
                guides={guides && sheet.kind === 'slide' ? saved.destinations : []}
                onSelect={setSelection}
                onGesture={(operations) => intervene(operations)}
              />
            </div>
          ) : (
            <CodeTab
              profile={profile}
              document={document}
              html={html}
              origin={saved.origin}
              onReplace={(next) => {
                if (!intervene([{ op: 'replace', document: next }])) return false;
                setSelection((ids) => ids.filter((id) => findLayer(next, id)));
                return true;
              }}
              onBlock={block}
              onInvalid={setInvalid}
            />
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
              <ChecksPanel
                checks={saved.checks}
                onFix={(fix) => intervene(fix)}
                onSelect={(id) => {
                  const slide = slidesOf(document).find((each) => each.layers.some((layer) => layer.id === id));
                  if (slide) setPageId(slide.id);
                  setTab('lienzo');
                  setSelection([id]);
                }}
              />
              {saved.origin && <ImportPanel origin={saved.origin} onSelect={(id) => setSelection([id])} />}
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
                <button type="button" disabled={!places.length || sheet.kind !== 'slide'} onClick={componentize}>
                  Crear componente
                </button>
              </div>
              <div className="layer-tree" aria-label="Capas">
                <LayerTree layers={sheet.layers} depth={0} selection={selection} onSelect={choose} onToggle={toggle} />
              </div>
              {single && (
                <LayerPanel
                  key={single.layer.id}
                  layer={single.layer}
                  fields={fieldsOf(document)}
                  tokens={tokens}
                  onChange={(changes) => intervene([{ op: 'update', layer: single.layer.id, changes }], true)}
                  onAlign={align}
                  onBlock={(changes) => block(single.layer as HtmlLayer, changes)}
                  onSvg={(markup) => {
                    try {
                      intervene([{ op: 'update', layer: single.layer.id, changes: { svg: svgFromMarkup(markup) } }]);
                    } catch (failure) {
                      setInvalid((failure as Error).message);
                    }
                  }}
                />
              )}
              {single?.layer.type === 'instance' && (
                <InstancePanel
                  layer={single.layer}
                  master={document.components?.find((component) => component.id === (single.layer as InstanceLayer).component)}
                  fields={fieldsOf(document)}
                  onOverride={(target, changes) => intervene([{ op: 'override', layer: single.layer.id, target, changes }])}
                  onOpen={() => open((single.layer as InstanceLayer).component)}
                />
              )}
              {places.length > 1 && <p className="muted">{places.length} capas seleccionadas.</p>}
              {!places.length && sheet.kind === 'slide' && (() => {
                const slides = slidesOf(document);
                const index = slides.findIndex((slide) => slide.id === sheet.id);
                const slide = slides[index];
                return (
                  <SlidePanel
                    key={slide.id}
                    slide={slide}
                    index={index}
                    total={slides.length}
                    fields={fieldsOf(document)}
                    sample={document.samples?.[slide.id] ?? {}}
                    tokens={tokens}
                    onChange={(changes) => intervene([{ op: 'slide-update', slide: slide.id, changes: changes as never }])}
                    onSample={(values) => intervene([{ op: 'sample', slide: slide.id, values }])}
                    onDuplicate={() => {
                      const copy = copySlide(document, slide);
                      const sample = document.samples?.[slide.id];
                      if (intervene([{ op: 'slide-create', slide: copy, index: index + 1, ...(sample && { sample }) }])) open(copy.id);
                    }}
                    onMove={(to) => intervene([{ op: 'slide-move', slide: slide.id, index: to }])}
                    onDelete={() => {
                      if (window.confirm(`¿Borrar la lámina ${index + 1}?`) && intervene([{ op: 'slide-delete', slide: slide.id }])) open('');
                    }}
                  />
                );
              })()}
              {!places.length && sheet.kind === 'component' && (() => {
                const master = document.components?.find((component) => component.id === sheet.id) as ComponentMaster;
                const uses = slidesOf(document).flatMap((slide) => drawnLayers(document, slide.layers)).filter((layer) => layer.type === 'instance' && layer.component === master.id).length;
                return (
                  <ComponentPanel
                    key={master.id}
                    master={master}
                    uses={uses}
                    onChange={(changes) => intervene([{ op: 'component-update', component: master.id, changes }])}
                    onDelete={() => intervene([{ op: 'component-delete', component: master.id }]) && open('')}
                  />
                );
              })()}
              {!places.length && <FieldsPanel document={document} onChange={(fields) => intervene([{ op: 'fields', fields }])} />}
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
