import { useEffect, useMemo, useRef, useState } from 'react';
import type { CarouselSource } from '../../server/carousel-source.ts';
import { api, inProfile } from '../api.ts';
import { editLayer, layerSetting, mapCarousel, type CarouselLayer } from '../carousel-map.ts';
import { Icon, Segmented } from '../ui.tsx';
import { History } from './History.tsx';
import { usePreview } from './VisualTemplate.tsx';

type Props = { name: string; profile?: string; services: string[]; initialService: string; onClose: () => void };

// El iframe tiene un origen opaco. Solo puede indicar la capa seleccionada, nunca guardar ni publicar.
const bridge = `<style>[data-ce-layer]:hover{cursor:pointer} [data-ce-selected]{outline:4px solid #6757ff!important;outline-offset:5px}</style>
<script>
(() => {
  function select(index) {
    const el = document.querySelector('[data-ce-layer="' + index + '"]');
    if (!el) return;
    document.querySelector('[data-ce-selected]')?.removeAttribute('data-ce-selected');
    el.setAttribute('data-ce-selected', '');
    const style = getComputedStyle(el);
    parent.postMessage({type:'carousel-selection', index, size:parseFloat(style.fontSize)}, '*');
  }
  addEventListener('click', event => {
    event.preventDefault();
    const el = event.target.closest('[data-ce-layer]');
    if (el) select(Number(el.dataset.ceLayer));
  }, true);
  addEventListener('message', event => {
    if (event.source === parent && Number.isInteger(event.data?.layer)) select(event.data.layer);
  });
})();
</script>`;

function Properties({ layer, size, sample, onSample, onApply }: {
  layer: CarouselLayer;
  size?: number;
  sample?: string;
  onSample: (value: string | undefined) => void;
  onApply: (css: Record<string, string>, text?: string) => void;
}) {
  const [styles, setStyles] = useState<Record<string, string>>({});
  const change = (key: string, value: string) => setStyles(old => ({ ...old, [key]: value }));
  const [text, setText] = useState(layer.text?.value);
  const input = (label: string, property: string, min: number, max: number, placeholder = '') => (
    <label className="field">
      <span>{label}</span>
      <input type="number" placeholder={placeholder} min={min} max={max} step="any" defaultValue={layerSetting(layer, property).replace(/px$/, '')}
        onChange={event => change(property, event.target.value ? event.target.value + 'px' : '')} />
    </label>
  );
  return (
    <form className="carousel-properties" onSubmit={event => {
      event.preventDefault();
      onApply(styles, text);
    }}>
      <h2>{layer.name}</h2>
      {layer.field && (
        <label className="field">
          <span>Texto de prueba · {'{{' + layer.field + '}}'}</span>
          <textarea value={sample ?? ''} placeholder="Solo para esta vista previa"
            onChange={e => onSample(e.target.value || undefined)} />
          <small className="muted">El productor completará este campo en cada pieza.</small>
        </label>
      )}
      {layer.text && <label className="field"><span>Texto fijo</span><textarea value={text} onChange={e => setText(e.target.value)} /></label>}
      {layer.tag !== 'svg' && <>
        {input('Tamaño de letra (px)', 'font-size', 1, 1000, size ? String(size) : 'Automático')}
        <small className="muted">Fijar un tamaño sustituye el ajuste automático. Vacía el valor para recuperarlo.</small>
        <label className="field"><span>Alineación</span>
          <select defaultValue={layerSetting(layer, 'text-align')} onChange={e => change('text-align', e.target.value)}>
            <option value="">Del diseño</option>
            <option value="left">Izquierda</option><option value="center">Centro</option><option value="right">Derecha</option>
          </select>
        </label>
      </>}
      <div className="row">
        <label className="field"><span>Color</span><input type="color" defaultValue={layerSetting(layer, 'color') || undefined} onChange={e => change('color', e.target.value)} /></label>
        <label className="field"><span>Fondo</span><input type="color" defaultValue={layerSetting(layer, 'background-color') || undefined} onChange={e => change('background-color', e.target.value)} /></label>
      </div>
      {input('Espacio interno (px)', 'padding', 0, 1000)}
      {input('Ancho (px)', 'width', 1, 4000)}
      <button className="primary" type="submit" disabled={!Object.keys(styles).length && text === layer.text?.value}>Aplicar cambios</button>
    </form>
  );
}

export default function CarouselEditor({ name, profile, services, initialService, onClose }: Props) {
  const path = '/carousels/' + encodeURIComponent(name);
  const [saved, setSaved] = useState<CarouselSource>();
  const [source, setSource] = useState('');
  const [undo, setUndo] = useState<string[]>([]);
  const [redo, setRedo] = useState<string[]>([]);
  const [mode, setMode] = useState<'lienzo' | 'codigo'>('lienzo');
  const [history, setHistory] = useState(false);
  const [service, setService] = useState(initialService);
  const [slide, setSlide] = useState(0);
  const [selection, select] = useState<{ index: number; size?: number }>({ index: -1 });
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  const { layers, marked } = useMemo(() => mapCarousel(source, samples), [source, samples]);
  const { preview, error: previewError } = usePreview(marked, service, 200, profile);
  const selected = layers[selection.index];
  const dirty = !!saved && source !== saved.content;

  useEffect(() => {
    api<CarouselSource>(inProfile(path, profile)).then(state => {
      setSaved(state);
      setSource(state.content);
    }).catch(e => setError(e.message));
  }, [path, profile]);

  useEffect(() => {
    function receive(event: MessageEvent) {
      const message = event.data;
      if (event.source !== frame.current?.contentWindow || message?.type !== 'carousel-selection' ||
          !Number.isInteger(message.index) || !layers[message.index]) return;
      select({ index: message.index, size: Number.isFinite(message.size) ? message.size : undefined });
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [layers]);

  useEffect(() => {
    const container = stage.current;
    if (!container || !preview) return;
    const observer = new ResizeObserver(([entry]) => {
      setScale(Math.min(1, entry.contentRect.width / preview.width, entry.contentRect.height / preview.height));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [preview, mode]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const change = (value: string) => {
    if (value === source) return;
    setUndo(old => [...old.slice(-49), source]);
    setRedo([]);
    setSource(value);
    setNotice('');
  };
  const persist = async (publish: boolean) => {
    if (!saved || busy) return;
    if (publish && !window.confirm('¿Publicar este borrador en ' + name + '? Se usará en las próximas piezas. La versión anterior quedará en el historial.')) return;
    setBusy(true);
    setError('');
    try {
      const state = await api<CarouselSource>(inProfile(path + (publish ? '/publish' : '/draft'), profile),
        publish ? 'POST' : 'PUT', { revision: saved.revision, base: saved.base, content: source });
      setSaved(state);
      setNotice(publish ? 'Versión publicada' : 'Borrador guardado');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const page = preview?.slides[slide];
  return (
    <section className="view">
      <header className="toolbar">
        <button type="button" className="round" aria-label="Volver" disabled={busy}
          onClick={() => { if (!dirty || window.confirm('¿Salir sin guardar los cambios del borrador?')) onClose(); }}>
          <Icon name="left" size={14} />
        </button>
        <h1 className="title file">{name}</h1>
        <Segmented value={mode} options={[{ value: 'lienzo', label: 'Lienzo' }, { value: 'codigo', label: 'Código' }]} onChange={setMode} />
        <div className="spacer" />
        <button disabled={!undo.length || busy} onClick={() => {
          setRedo([...redo, source]); setSource(undo.at(-1)!); setUndo(undo.slice(0, -1)); setNotice('');
        }}>Deshacer</button>
        <button disabled={!redo.length || busy} onClick={() => {
          setUndo([...undo, source]); setSource(redo.at(-1)!); setRedo(redo.slice(0, -1)); setNotice('');
        }}>Rehacer</button>
        <button disabled={!saved || busy} onClick={() => setHistory(true)}>Historial</button>
        <button disabled={!dirty || busy || !source.trim()} onClick={() => void persist(false)}>Guardar borrador</button>
        <button className="primary" disabled={!saved || busy || dirty || saved.stale || saved.active === source || !page || !!previewError}
          onClick={() => void persist(true)}>Publicar versión</button>
      </header>
      {(error || previewError) && <p role="alert" className="banner error">{error || previewError}</p>}
      {saved?.stale && <p className="banner working">El original cambió desde que guardaste este borrador. Compara ambas versiones antes de guardar cambios.</p>}
      {saved && <div className="carousel-bar">
        <span role="status" className="muted">{notice || (dirty ? 'Cambios sin guardar' : source === saved.active ? 'Versión activa' : 'Borrador sin publicar')}</span>
        {services.length > 0 && <select aria-label="Servicio" value={service} onChange={e => setService(e.target.value)}>
          {services.map(value => <option key={value}>{value}</option>)}
        </select>}
        <nav aria-label="Láminas" className="row">
          {preview?.slides.map((_, index) => (
            <button key={index} aria-label={'Lámina ' + (index + 1)} aria-pressed={slide === index} onClick={() => setSlide(index)}>
              {index === 0 ? 'Portada' : index === preview.slides.length - 1 ? 'Cierre' : index + 1}
            </button>
          ))}
        </nav>
        <div className="spacer" />
        {source !== saved.active && <button disabled={busy} onClick={() => change(saved.active)}>Cargar versión activa</button>}
        {saved.original !== saved.active && <button disabled={busy} onClick={() => change(saved.original)}>Cargar original</button>}
      </div>}
      <div className={'template-work ' + (mode === 'codigo' ? 'with-code' : 'with-side')}>
        {mode === 'codigo' && <textarea className="editor" aria-label="HTML del carrusel" spellCheck={false} disabled={busy || !saved}
          value={source} onChange={e => { change(e.target.value); select({ index: -1 }); }} />}
        <div ref={stage} className="carousel-stage">
          {preview && page && <div className="frame" style={{ width: preview.width * scale, height: preview.height * scale }}>
            <iframe ref={frame} title="Lienzo del carrusel" sandbox="allow-scripts" referrerPolicy="no-referrer"
              width={preview.width} height={preview.height} style={{ transform: 'scale(' + scale + ')' }}
              srcDoc={page + bridge}
              onLoad={() => frame.current?.contentWindow?.postMessage({ layer: selection.index }, '*')} />
          </div>}
        </div>
        {mode === 'lienzo' && <aside className="template-side" inert={busy}>
          <label className="field"><span>Capa</span>
            <select value={selection.index} onChange={event => {
              const index = Number(event.target.value);
              select({ index });
              frame.current?.contentWindow?.postMessage({ layer: index }, '*');
            }}>
              <option value={-1} disabled>Selecciona una capa</option>
              {layers.map((entry, index) => <option key={index} value={index}>{entry.name} · {entry.tag}</option>)}
            </select>
          </label>
          {selected ? (
            <Properties key={selection.index + ':' + source} layer={selected} size={selection.size} sample={samples[selected.field ?? '']}
              onSample={value => {
                const updated = { ...samples };
                if (value === undefined) delete updated[selected.field!];
                else updated[selected.field!] = value;
                setSamples(updated);
              }}
              onApply={(css, text) => change(editLayer(source, selected, css, text))} />
          ) : <p className="muted">Selecciona texto o un gráfico en el lienzo. Los cambios de estilo se aplican a todas las láminas que usan esa capa.</p>}
        </aside>}
      </div>
      {history && <History kind="templates" name={name} profile={profile} dirty={dirty} onClose={() => setHistory(false)} onRestored={onClose} />}
    </section>
  );
}
