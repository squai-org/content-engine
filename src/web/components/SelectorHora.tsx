import { type KeyboardEvent, type ToggleEvent, useEffect, useId, useRef, useState } from 'react';
import { isTime } from '../api.ts';
import { Boton } from './Boton.tsx';
import { Etiqueta, helpId } from './Etiqueta.tsx';
import { Icono } from './Icono.tsx';
import { fit } from './Selector.tsx';
import './SelectorHora.css';

type Props = {
  label: string;
  /** "HH:MM", o `null` sin hora. */
  value: string | null;
  onChange: (value: string | null) => void;
  /** Se cerró, sin cancelar, con algo escrito que no es una hora: no se aplicó. */
  onInvalid?: () => void;
  disabled?: boolean;
  /** Sin etiqueta a la vista, para una fila que ya la nombra. */
  compact?: boolean;
  /** No se puede dejar sin hora. */
  required?: boolean;
  /** La zona horaria del reloj en que se lee la hora. */
  zone?: string;
  warning?: string;
  error?: string;
};

const range = (length: number) => Array.from({ length }, (_, index) => String(index).padStart(2, '0'));
const PARTS = [
  { at: 0, label: 'Horas', options: range(24) },
  { at: 1, label: 'Minutos', options: range(60) },
] as const;

/** La hora escrita como "HH:MM" o "HHMM": `null` si está vacía y `undefined` si no es una hora. */
function read(text: string): string | null | undefined {
  const typed = text.trim();
  if (!typed) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(typed) ?? /^(\d{2})(\d{2})$/.exec(typed);
  const time = match ? `${match[1].padStart(2, '0')}:${match[2]}` : '';
  return isTime(time) ? time : undefined;
}

/**
 * Elegir una hora escribiéndola o en las listas de horas y minutos. Se aplica con Aceptar, Enter o tocando fuera;
 * Cancelar y Escape dejan la que había. Lo que no es una hora nunca se aplica.
 */
export function SelectorHora({ label, value, onChange, onInvalid, disabled, compact, required, zone, warning, error }: Props) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const discarded = useRef(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');

  const parsed = read(draft);
  const invalid = parsed === undefined || (required && parsed === null);
  const parts = parsed?.split(':');
  const help = zone ? `Escribe la hora como HH:MM, en la zona ${zone}.` : 'Escribe la hora como HH:MM.';
  /** El control que lleva la ayuda en su etiqueta: sin etiqueta a la vista, la hora que se escribe en el cuadro. */
  const helped = helpId(`${id}-${compact ? 'escrita' : 'campo'}`, help);

  const place = () => {
    const box = popup.current;
    if (!box || !button.current) return;
    // En pantallas pequeñas es una hoja que sube desde abajo: la coloca la hoja de estilos.
    if (window.matchMedia('(max-width: 600px), (max-height: 520px)').matches) box.removeAttribute('style');
    else fit(box, button.current, { gap: 8, room: 380 });
  };

  useEffect(() => {
    if (!open) return;
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  /** Deja a la vista la hora y el minuto elegidos. */
  const reveal = (block: ScrollLogicalPosition) =>
    popup.current?.querySelectorAll('[aria-selected="true"]').forEach((option) => option.scrollIntoView({ block }));

  useEffect(() => {
    if (open) reveal('nearest');
  }, [parsed]);

  const close = (discard: boolean) => {
    discarded.current = discard;
    popup.current?.hidePopover();
    button.current?.focus();
  };

  // `beforetoggle` llega antes que el clic de fuera que cierra: un "Guardar" ya ve la hora nueva.
  const beforeToggle = (event: ToggleEvent<HTMLDivElement>) => {
    if (event.newState === 'open') {
      discarded.current = false;
      setDraft(value ?? '');
      place();
    } else if (discarded.current) {
      return;
    } else if (invalid) {
      onInvalid?.();
    } else if (parsed !== value) {
      onChange(parsed ?? null);
    }
  };

  const toggle = (event: ToggleEvent<HTMLDivElement>) => {
    const opened = event.newState === 'open';
    setOpen(opened);
    if (!opened) return;
    // `toggle` llega después de abrir: si la persona ya está en una de las listas, quitarle el foco perdería sus teclas.
    if (popup.current?.contains(document.activeElement)) return reveal('center');
    // Con el dedo no se abre el teclado del teléfono hasta que se toca el campo.
    if (window.matchMedia('(pointer: coarse)').matches) popup.current?.focus();
    else popup.current?.querySelector('input')?.select();
    reveal('center');
  };

  const choose = (at: 0 | 1, option: string) => {
    const next = parts ? [...parts] : ['00', '00'];
    next[at] = option;
    setDraft(next.join(':'));
  };

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      // Sin esto, Escape cerraría también la ventana que contiene el campo.
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      if (!invalid) close(false);
    }
  };

  const listKeys = (event: KeyboardEvent<HTMLDivElement>, at: 0 | 1, options: string[]) => {
    const current = parts ? options.indexOf(parts[at]) : -1;
    const last = options.length - 1;
    let next: number;
    if (event.key === 'ArrowDown') next = Math.min(current + 1, last);
    else if (event.key === 'ArrowUp') next = current < 0 ? last : Math.max(current - 1, 0);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;
    event.preventDefault();
    choose(at, options[next]);
  };

  return (
    <div className={`sq-hora${compact ? ' sq-hora-compacto' : ''}`}>
      {!compact && <Etiqueta silent field={`${id}-campo`} label={label} help={help} className="sq-hora-etiqueta" />}
      <button
        ref={button}
        id={`${id}-campo`}
        type="button"
        className="sq-hora-campo"
        aria-label={`${label}: ${value ?? 'sin hora'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${helped} ${id}-aviso`}
        disabled={disabled}
        popoverTarget={id}
      >
        <span>{value ?? '--:--'}</span>
        <Icono name="reloj" />
      </button>
      <div id={`${id}-aviso`} className="sq-hora-aviso">
        {warning && <span role="status">{warning}</span>}
        {error && (
          <span role="alert" className="sq-hora-error">
            {error}
          </span>
        )}
      </div>
      <div
        ref={popup}
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        className="sq-hora-cuadro"
        onBeforeToggle={beforeToggle}
        onToggle={toggle}
        onKeyDown={keys}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next && next !== button.current && !event.currentTarget.contains(next)) popup.current?.hidePopover();
        }}
      >
        <div className="sq-hora-escribir">
          <Etiqueta field={`${id}-escrita`} label="Hora" help={compact ? help : undefined} />
          <input
            id={`${id}-escrita`}
            value={draft}
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
            placeholder="HH:MM"
            aria-invalid={invalid}
            aria-describedby={`${helped} ${id}-problema`}
            onChange={(event) => setDraft(event.target.value)}
          />
        </div>
        <p id={`${id}-problema`} className="sq-hora-nota sq-hora-error">
          {invalid && 'Escribe una hora entre 00:00 y 23:59.'}
        </p>
        <div className="sq-hora-columnas">
          {PARTS.map(({ at, label: part, options }) => (
            <div
              key={part}
              className="sq-hora-lista"
              role="listbox"
              aria-label={part}
              aria-activedescendant={parts ? `${id}-${at}-${parts[at]}` : undefined}
              tabIndex={0}
              onKeyDown={(event) => listKeys(event, at, options)}
            >
              {options.map((option) => (
                <div
                  key={option}
                  id={`${id}-${at}-${option}`}
                  role="option"
                  aria-selected={parts?.[at] === option}
                  className="sq-hora-opcion"
                  onClick={() => choose(at, option)}
                >
                  {option}
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="sq-hora-acciones">
          <Boton onClick={() => close(true)}>Cancelar</Boton>
          <Boton tone="principal" disabled={invalid} onClick={() => close(false)}>
            Aceptar
          </Boton>
        </div>
      </div>
    </div>
  );
}
