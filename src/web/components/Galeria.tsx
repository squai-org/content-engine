import { type CSSProperties, useEffect, useId, useRef, useState } from 'react';
import { appBase, type Format, FORMAT_LABEL, FORMATS, isVideo, isVideoFormat, type ItemView, type Network, NETWORK_LABEL, type Status, STATUS_LABEL } from '../api.ts';
import { BotonIcono } from './BotonIcono.tsx';
import { Boton } from './Boton.tsx';
import { dayAndTime, FORMAT_ICON, networksOf } from './Ficha.tsx';
import './Galeria.css';
import { Icono, type IconoName } from './Icono.tsx';
import type { Tono } from './Insignia.tsx';
import { fit } from './Selector.tsx';

/** Los estados en los que una pieza de solo texto todavía no tiene nada que ver. */
const UNWRITTEN: Status[] = ['idea', 'preproduccion', 'esperando-material', 'produciendo'];

/** Si ya hay algo que ver de la pieza: su imagen o su video o, si es solo texto, una versión escrita. */
export const created = ({ assets, format, status }: ItemView) => assets.length > 0 || (format === 'texto' && !UNWRITTEN.includes(status));

/** Cómo va lo que todavía no sale. Lo publicado no lleva señal. */
const STATE: Partial<Record<Status, [IconoName, Tono]>> = {
  idea: ['idea', 'neutra'],
  aprobada: ['reloj', 'programada'],
  publicando: ['reloj', 'acento'],
  revision: ['ojo', 'advertencia'],
  preproduccion: ['ojo', 'advertencia'],
  'esperando-material': ['subir', 'advertencia'],
  ajustes: ['repetir', 'neutra'],
  produciendo: ['repetir', 'neutra'],
  error: ['alerta', 'error'],
};

export type Filtros = { formats: Format[]; networks: Network[] };
export const SIN_FILTROS: Filtros = { formats: [], networks: [] };
export const filtered = (items: ItemView[], { formats, networks }: Filtros) =>
  items.filter((item) => (!formats.length || formats.includes(item.format)) && (!networks.length || networksOf(item).some((network) => networks.includes(network))));

/** Los filtros de la galería, en un menú: solo los tipos y las redes que hay. */
export function Filtrar({ items, value, onChange }: { items: ItemView[]; value: Filtros; onChange: (value: Filtros) => void }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const active = value.formats.length + value.networks.length;
  const place = () => panel.current && anchor.current && fit(panel.current, anchor.current, { width: 288, room: 260 });
  const flip = <T,>(list: T[], one: T) => (list.includes(one) ? list.filter((each) => each !== one) : [...list, one]);
  const chip = (label: string, on: boolean, act: () => void) => (
    <button key={label} type="button" className="sq-filtros-opcion" aria-pressed={on} onClick={act}>
      {on && <Icono name="check" />}
      {label}
    </button>
  );
  const formats = FORMATS.filter((format) => value.formats.includes(format) || items.some((item) => item.format === format));
  const networks = (Object.keys(NETWORK_LABEL) as Network[]).filter((network) => value.networks.includes(network) || items.some((item) => networksOf(item).includes(network)));

  useEffect(() => {
    if (!open) return;
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  return (
    <span ref={anchor} className={active ? 'sq-filtrar sq-filtrar-activo' : 'sq-filtrar'}>
      <BotonIcono icon="filtro" label={active ? `Filtrar: ${active} ${active === 1 ? 'activo' : 'activos'}` : 'Filtrar'} aria-haspopup="dialog" aria-expanded={open} popoverTarget={id} />
      <div
        ref={panel}
        id={id}
        popover="auto"
        role="dialog"
        aria-label="Filtros"
        className="sq-filtros"
        onBeforeToggle={(event) => event.newState === 'open' && place()}
        onToggle={(event) => setOpen(event.newState === 'open')}
      >
        <div role="group" aria-label="Tipo">
          <span className="etiqueta">Tipo</span>
          <div className="sq-filtros-opciones">{formats.map((format) => chip(FORMAT_LABEL[format], value.formats.includes(format), () => onChange({ ...value, formats: flip(value.formats, format) })))}</div>
        </div>
        {networks.length > 0 && (
          <div role="group" aria-label="Red">
            <span className="etiqueta">Red</span>
            <div className="sq-filtros-opciones">{networks.map((network) => chip(NETWORK_LABEL[network], value.networks.includes(network), () => onChange({ ...value, networks: flip(value.networks, network) })))}</div>
          </div>
        )}
        {active > 0 && (
          <Boton tone="texto" size="pequeno" onClick={() => onChange(SIN_FILTROS)}>
            Borrar filtros
          </Boton>
        )}
      </div>
    </span>
  );
}

/** Cuándo sale o cuándo salió. */
const dateOf = ({ scheduled_at, status, updated_at }: ItemView) => scheduled_at ?? (status === 'publicada' ? updated_at : null);

/** Las proporciones ya medidas: al volver a la galería nada cambia de sitio mientras cargan las imágenes. */
const measured = new Map<string, number>();

type TejaProps = { item: ItemView; timezone: string; /** De qué perfil es, donde se ven los de todos. */ owned: boolean; onOpen: (item: string) => void };

/** Una pieza, tal como se ve y sin recortarla. El título y la fecha salen al pasar por ella o con el foco. */
function Teja({ item, timezone, owned, onOpen }: TejaProps) {
  const { id, title, format, status } = item;
  const [asset] = item.assets;
  const [ratio, setRatio] = useState(() => measured.get(asset) ?? (isVideoFormat(format) || format === 'story' ? 9 / 16 : 4 / 5));
  const [broken, setBroken] = useState(false);
  // La proporción de cada formato es la habitual: si la pieza tiene otra, manda la suya.
  const measure = (width: number, height: number) => {
    if (!width || !height) return;
    measured.set(asset, width / height);
    setRatio(width / height);
  };
  const source = `${appBase}media/${asset}`;
  const state = STATE[status];
  const at = dateOf(item);
  const date = at ? dayAndTime(at, timezone) : 'Sin fecha';
  const seen = asset && !broken;
  return (
    <button
      type="button"
      className={`sq-teja${seen ? '' : ' sq-teja-texto'}`}
      style={{ '--sq-proporcion': ratio } as CSSProperties}
      data-item={id}
      aria-label={[title, FORMAT_LABEL[format], STATUS_LABEL[status], owned && item.owner, date].filter(Boolean).join(', ')}
      onClick={() => onOpen(id)}
    >
      {!seen ? (
        <span className="titulo-3">{title}</span>
      ) : isVideo(asset) ? (
        <video src={`${source}#t=2.5`} muted playsInline preload="metadata" onLoadedMetadata={({ currentTarget }) => measure(currentTarget.videoWidth, currentTarget.videoHeight)} onError={() => setBroken(true)} />
      ) : (
        <img src={source} alt="" loading="lazy" onLoad={({ currentTarget }) => measure(currentTarget.naturalWidth, currentTarget.naturalHeight)} onError={() => setBroken(true)} />
      )}
      {state && (
        <span className={`sq-teja-sello sq-teja-estado sq-tono-${state[1]}`}>
          <Icono name={state[0]} />
        </span>
      )}
      {format !== 'post' && (
        <span className="sq-teja-sello sq-teja-tipo">
          <Icono name={FORMAT_ICON[format]} />
        </span>
      )}
      <span className="sq-teja-datos">
        {seen && <span className="etiqueta">{title}</span>}
        <span className="nota">{owned ? `${item.owner} · ${date}` : date}</span>
      </span>
    </button>
  );
}

/** Cuántas piezas se suman cada vez que se llega al final. */
export const TANDA = 24;

type Props = Omit<TejaProps, 'item'> & {
  items: ItemView[];
  /** Cuántas se dibujan: las demás aparecen al bajar. */
  shown: number;
  onMore: () => void;
};

/** Las piezas creadas, en grande: primero lo que está por salir y luego lo publicado, de lo más reciente a lo más viejo. */
export function Galeria({ items, shown, onMore, ...tile }: Props) {
  const end = useRef<HTMLDivElement>(null);
  const published = items.filter(({ status }) => status === 'publicada').sort((a, b) => (dateOf(b) ?? '').localeCompare(dateOf(a) ?? ''));
  // Lo que todavía no tiene fecha va después de lo que ya la tiene.
  const ahead = items.filter(({ status }) => status !== 'publicada').sort((a, b) => (dateOf(a) ?? '9').localeCompare(dateOf(b) ?? '9') || b.updated_at.localeCompare(a.updated_at));
  const more = items.length > shown;

  useEffect(() => {
    if (!more || !end.current) return;
    // Se adelanta una pantalla dentro de lo que se desplaza.
    const watch = new IntersectionObserver((seen) => seen.some(({ isIntersecting }) => isIntersecting) && onMore(), { root: end.current.closest('.sq-consulta-lado'), rootMargin: '800px 0px' });
    watch.observe(end.current);
    return () => watch.disconnect();
  }, [more, shown]);

  return (
    <>
      {([['Por salir', ahead, ahead.slice(0, shown)], ['Publicadas', published, published.slice(0, Math.max(0, shown - ahead.length))]] as const).map(
        ([name, all, some]) =>
          some.length > 0 && (
            <section key={name} className="sq-consulta-grupo" aria-label={name}>
              <h2 className="etiqueta">
                {name} <span className="sq-consulta-conteo">{all.length}</span>
              </h2>
              <div className="sq-galeria">
                {some.map((item) => (
                  <Teja key={item.id} item={item} {...tile} />
                ))}
              </div>
            </section>
          ),
      )}
      {more && <div ref={end} />}
    </>
  );
}
