import { type KeyboardEvent, type MouseEvent, type ReactNode, type ToggleEvent, useEffect, useId, useRef, useState } from 'react';
import { Boton } from './Boton.tsx';
import { Busqueda } from './Busqueda.tsx';
import { Icono, type IconoName } from './Icono.tsx';
import './Selector.css';

export type Option = { value: string; label: string; icon?: IconoName; /** Lo que dice el botón al elegirla, si la opción se explica más en la lista. */ short?: string };

type Props = {
  /** Qué se elige. Es el nombre accesible, junto con lo elegido. */
  label: string;
  value: string;
  /** `null` mientras cargan. */
  options: Option[] | null;
  onChange: (value: string) => void;
  /** Muestra solo el ícono de la opción elegida. */
  compact?: boolean;
  disabled?: boolean;
  /** Por qué no se pudieron cargar las opciones. */
  error?: string;
  /** Al abrir la lista, y al reintentar tras un error. */
  onLoad?: () => Promise<void>;
};

/** Con más opciones que estas, la lista lleva búsqueda. */
const SEARCH_FROM = 8;
/** Ancho máximo de un menú del kit, y lo que se separa del borde de la pantalla. */
const WIDTH = 280;
const EDGE = 8;
const GAP = 4;

/** Un texto para buscar en él: sin tildes ni mayúsculas. */
export const plain = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/**
 * Pone la lista junto al botón, donde quepa. Va en la capa superior del navegador (`popover`), así que ningún contenedor
 * la recorta ni la tapa; solo hay que ajustarla a la pantalla.
 */
export function fit(list: HTMLElement, button: HTMLElement, { width: max = WIDTH, gap = GAP, room = 240 } = {}) {
  const { left, right, top, bottom } = button.getBoundingClientRect();
  const screen = document.documentElement.clientWidth;
  // Con el teclado del teléfono abierto solo se ve una parte de la página.
  const visible = window.visualViewport?.height ?? window.innerHeight;
  const width = Math.min(max, screen - 2 * EDGE);
  const start = left + width <= screen - EDGE ? left : right - width;
  const below = visible - bottom - gap - EDGE;
  const above = top - gap - EDGE;
  const under = below >= room || below >= above;
  list.style.width = `${width}px`;
  list.style.left = `${Math.max(EDGE, Math.min(start, screen - EDGE - width))}px`;
  list.style.top = under ? `${bottom + gap}px` : 'auto';
  list.style.bottom = under ? 'auto' : `${window.innerHeight - top + gap}px`;
  list.style.maxHeight = `${under ? below : above}px`;
}

/** Elegir una opción de una lista. La elección se aplica al momento; Escape o tocar fuera la dejan como estaba. */
export function Selector({ label, value, options, onChange, compact, disabled, error, onLoad }: Props) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  /** La opción resaltada: solo aparece al usar el teclado o al buscar. */
  const [active, setActive] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const byKeyboard = useRef(false);

  const selected = options?.find((option) => option.value === value);
  const searchable = (options?.length ?? 0) >= SEARCH_FROM;
  const shown = (options ?? []).filter((option) => plain(option.label).includes(plain(query.trim())));
  const optionId = (option: string) => `${id}-${option}`;

  useEffect(() => {
    if (!open) return;
    const place = () => popup.current && button.current && fit(popup.current, button.current);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
    };
  }, [open]);

  /** El foco entra en la búsqueda o, si no hay, en la lista. */
  const enter = () => {
    const list = popup.current?.querySelector<HTMLElement>('[role="listbox"]');
    (popup.current?.querySelector('input') ?? list)?.focus();
    list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  };
  // También si las opciones llegan con el menú ya abierto.
  const loaded = options !== null;
  useEffect(() => {
    if (popup.current?.matches(':popover-open')) enter();
  }, [loaded, searchable]);

  useEffect(() => {
    if (active !== null) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, id]);

  const beforeToggle = (event: ToggleEvent<HTMLDivElement>) => {
    if (event.newState !== 'open' || !button.current) return;
    fit(event.currentTarget, button.current);
    setQuery('');
    setActive(byKeyboard.current ? value : null);
    onLoad?.();
  };

  const toggle = (event: ToggleEvent<HTMLDivElement>) => {
    setOpen(event.newState === 'open');
    if (event.newState === 'open') enter();
    // Al tocar fuera, el foco solo se queda donde se tocó si ahí hay un control.
    else if (document.activeElement === document.body) button.current?.focus();
  };

  const choose = (option: string) => {
    popup.current?.hidePopover();
    if (option !== value) onChange(option);
  };

  const retry = async () => {
    setRetrying(true);
    await onLoad?.();
    setRetrying(false);
  };

  const search = (text: string) => {
    setQuery(text);
    const first = (options ?? []).find((option) => plain(option.label).includes(plain(text.trim())));
    setActive(text.trim() && first ? first.value : null);
  };

  const keys = (event: KeyboardEvent<HTMLElement>) => {
    const typing = event.target instanceof HTMLInputElement;
    if (!typing && !(event.target as HTMLElement).matches('[role="listbox"]')) return;
    const at = shown.findIndex((option) => option.value === (active ?? value));
    const last = shown.length - 1;
    let next: number;
    if (event.key === 'ArrowDown') next = Math.min(at + 1, last);
    else if (event.key === 'ArrowUp') next = at < 0 ? last : Math.max(at - 1, 0);
    else if (event.key === 'Home' && !typing) next = 0;
    else if (event.key === 'End' && !typing) next = last;
    else if (event.key === 'Enter' || (event.key === ' ' && !typing)) {
      event.preventDefault();
      if (active !== null) choose(active);
      return;
    } else return;
    event.preventDefault();
    if (shown[next]) setActive(shown[next].value);
  };

  const list = {
    'aria-controls': `${id}-lista`,
    'aria-activedescendant': active === null ? undefined : optionId(active),
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`sq-selector${compact ? ' sq-selector-compacto' : ''}`}
        aria-label={`${label}: ${selected?.short ?? selected?.label ?? (error ? 'sin cargar' : 'cargando')}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-busy={options === null && !error}
        popoverTarget={id}
        disabled={disabled}
        // `detail` es 0 cuando el clic viene del teclado.
        onClickCapture={(event: MouseEvent) => {
          byKeyboard.current = event.detail === 0;
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          byKeyboard.current = true;
          // Con el menú recién abierto con un clic, el foco todavía puede estar aquí.
          if (!popup.current?.matches(':popover-open')) popup.current?.showPopover();
          setActive(value);
          enter();
        }}
      >
        {selected?.icon && <Icono name={selected.icon} size={20} />}
        {!compact && <span className="sq-selector-valor">{selected?.short ?? selected?.label ?? (error ? 'Sin cargar' : 'Cargando…')}</span>}
        {!compact && (
          <span className="sq-selector-flecha">
            <Icono name="abajo" />
          </span>
        )}
      </button>
      <div
        ref={popup}
        id={id}
        popover="auto"
        className="sq-selector-menu"
        onBeforeToggle={beforeToggle}
        onToggle={toggle}
        onKeyDown={keys}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next && next !== button.current && !event.currentTarget.contains(next)) event.currentTarget.hidePopover();
        }}
      >
        {error && (
          <div className="sq-selector-error" role="alert">
            <Icono name="alerta" size={20} />
            <span>{error}</span>
            <Boton disabled={retrying} onClick={retry}>
              {retrying ? 'Cargando…' : 'Reintentar'}
            </Boton>
          </div>
        )}
        {options === null && !error && (
          <p className="sq-selector-aviso" role="status">
            Cargando…
          </p>
        )}
        {searchable && (
          <Busqueda
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            {...list}
            aria-label={`Buscar ${label.toLowerCase()}`}
            placeholder="Buscar por nombre"
            value={query}
            onChange={search}
          />
        )}
        {options && (
          <div {...(searchable ? {} : list)} id={`${id}-lista`} className="sq-selector-lista" role="listbox" aria-label={label} tabIndex={-1}>
            {shown.map((option) => (
              <div
                key={option.value}
                id={optionId(option.value)}
                role="option"
                aria-selected={option.value === value}
                className="sq-selector-opcion"
                data-active={option.value === active || undefined}
                onClick={() => choose(option.value)}
              >
                {option.icon && <Icono name={option.icon} />}
                <span className="sq-selector-valor">{option.label}</span>
                {option.value === value && <Icono name="check" />}
              </div>
            ))}
          </div>
        )}
        {options && shown.length === 0 && (
          <p className="sq-selector-aviso" role="status">
            Sin resultados
          </p>
        )}
      </div>
    </>
  );
}

/** Un selector con su nombre a la vista. */
export const Eleccion = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="sq-eleccion"><span className="etiqueta" aria-hidden="true">{label}</span>{children}</div>
);
