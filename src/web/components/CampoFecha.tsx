import { type KeyboardEvent, type ToggleEvent, useEffect, useId, useRef, useState } from 'react';
import { Etiqueta, helpId } from './Etiqueta.tsx';
import { Icono } from './Icono.tsx';
import { fit, Selector } from './Selector.tsx';
import './CampoFecha.css';

type Props = {
  label: string;
  /** El día civil elegido, `YYYY-MM-DD`, o null sin fecha. */
  value: string | null;
  onChange: (value: string | null) => void;
  /** Se escribió algo que no es una fecha disponible: no se aplicó y el campo conserva la que tenía. */
  onInvalid?: () => void;
  /** El día de hoy en la zona de quien lo usa: se marca y, sin `past`, los anteriores no se pueden elegir. */
  today: string;
  /** Para consultar lo que ya pasó: admite también días anteriores. */
  past?: boolean;
  disabled?: boolean;
};

/** Los días civiles se cuentan en UTC: así ni la zona del navegador ni el horario de verano los mueven. */
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (day: string, days: number) => {
  const date = utc(day);
  date.setUTCDate(date.getUTCDate() + days);
  return iso(date);
};
/** El mismo día de otro mes o, si ese mes es más corto, su último día. */
const addMonths = (day: string, months: number) => {
  const date = utc(day);
  const number = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(number, last));
  return iso(date);
};
const weekday = (day: string) => (utc(day).getUTCDay() + 6) % 7;

/** Se lee en la etiqueta. */
const HELP = 'Escribe la fecha como DD/MM/AAAA.';
const written = (day: string) => day.split('-').reverse().join('/');
/** El día que dice `DD/MM/AAAA`, o null si no es una fecha que exista. */
function read(text: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
  if (!match) return null;
  const day = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return !Number.isNaN(utc(day).getTime()) && iso(utc(day)) === day ? day : null;
}

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es', { timeZone: 'UTC', ...options });
const fullName = format({ day: 'numeric', month: 'long', year: 'numeric' });
const monthName = format({ month: 'short' });
const MONTHS = Array.from({ length: 12 }, (_, month) => ({
  value: String(month + 1).padStart(2, '0'),
  label: monthName.format(new Date(Date.UTC(2000, month, 1))),
}));
const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
/** Cuántos años ofrece el menú, desde el actual o, con `past`, hasta él; con las flechas y escribiendo se llega más lejos hacia delante. */
const YEARS = 6;
const WIDTH = 328;
const HEIGHT = 420;

/** En una pantalla pequeña el calendario es una hoja que sube desde abajo; la pone el CSS. */
function place(popup: HTMLElement, anchor: HTMLElement) {
  if (window.matchMedia('(max-width: 600px)').matches) popup.removeAttribute('style');
  else fit(popup, anchor, { width: WIDTH, room: HEIGHT });
}

/** Campo de fecha con calendario. Lo elegido en el calendario solo se aplica con Aceptar. */
export function CampoFecha({ label, value, onChange, onInvalid, today, past, disabled }: Props) {
  /** El primer día que se puede elegir. */
  const first = past ? `${Number(today.slice(0, 4)) - YEARS + 1}-01-01` : today;
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  /** Lo que se está escribiendo; null mientras el campo muestra el valor. */
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  /** El día que tiene el foco, y con él el mes a la vista. */
  const [cursor, setCursor] = useState(today);
  const [picked, setPicked] = useState<string | null>(null);
  const focusCursor = useRef(false);

  const month = cursor.slice(0, 7);
  const move = (day: string) => setCursor(day < first ? first : day);

  useEffect(() => {
    if (!open) return;
    const again = () => popup.current && box.current && place(popup.current, box.current);
    window.addEventListener('resize', again);
    window.visualViewport?.addEventListener('resize', again);
    return () => {
      window.removeEventListener('resize', again);
      window.visualViewport?.removeEventListener('resize', again);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !focusCursor.current) return;
    focusCursor.current = false;
    popup.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus();
  }, [open, cursor]);

  const commit = () => {
    if (text === null) return;
    const day = read(text);
    setText(null);
    if (!text.trim()) {
      if (value) onChange(null);
    }
    else if (!day || day < first) {
      setError(day ? (past ? `Elige una fecha desde el ${written(first)}.` : `${written(day)} ya pasó.`) : 'Escribe una fecha como DD/MM/AAAA.');
      onInvalid?.();
      return;
    }
    else if (day !== value) onChange(day);
    setError('');
  };

  const beforeToggle = (event: ToggleEvent<HTMLDivElement>) => {
    // Los menús de mes y año también avisan aquí al abrirse.
    if (event.target !== event.currentTarget || event.newState !== 'open' || !box.current) return;
    place(event.currentTarget, box.current);
    const available = value && value >= first ? value : null;
    setPicked(available);
    move(available ?? today);
    focusCursor.current = true;
  };

  const toggle = (event: ToggleEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    setOpen(event.newState === 'open');
    // Al tocar fuera, el foco solo se queda donde se tocó si ahí hay un control.
    if (event.newState === 'closed' && document.activeElement === document.body) trigger.current?.focus();
  };

  const close = () => {
    popup.current?.hidePopover();
    trigger.current?.focus();
  };

  const accept = () => {
    close();
    setError('');
    setText(null);
    if (picked && picked !== value) onChange(picked);
  };

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.key === 'Escape') {
      // Que no llegue a la ventana que lo contiene, que también se cierra con Escape.
      event.stopPropagation();
      // Dentro de un menú de mes o año, el navegador cierra solo ese menú.
      if (target.closest('[popover]') !== event.currentTarget) return;
      event.preventDefault();
      close();
      return;
    }
    if (!target.dataset.day) return;
    const months = event.shiftKey ? 12 : 1;
    const next = {
      ArrowLeft: () => addDays(cursor, -1),
      ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7),
      ArrowDown: () => addDays(cursor, 7),
      Home: () => addDays(cursor, -weekday(cursor)),
      End: () => addDays(cursor, 6 - weekday(cursor)),
      PageUp: () => addMonths(cursor, -months),
      PageDown: () => addMonths(cursor, months),
    }[event.key];
    if (!next) return;
    event.preventDefault();
    focusCursor.current = true;
    move(next());
  };

  /** Las semanas completas del mes a la vista, con los días vecinos que las rellenan. */
  const opening = `${month}-01`;
  const start = addDays(opening, -weekday(opening));
  const last = addDays(addMonths(opening, 1), -1);
  const days = Array.from({ length: (Math.floor((weekday(opening) + Number(last.slice(8)) - 1) / 7) + 1) * 7 }, (_, at) =>
    addDays(start, at),
  );

  const year = Number(month.slice(0, 4));
  const firstYear = Number(first.slice(0, 4));
  const years = Array.from({ length: Math.max(YEARS, year - firstYear + 1) }, (_, at) => {
    const option = String(firstYear + at);
    return { value: option, label: option };
  });
  const jump = (to: string) => move(addMonths(cursor, (Number(to.slice(0, 4)) - year) * 12 + Number(to.slice(5)) - Number(month.slice(5))));

  const arrow = (name: string, icon: 'izquierda' | 'derecha', months: number, blocked: boolean) => (
    <button
      type="button"
      className="sq-fecha-flecha"
      aria-label={name}
      // Sin `disabled`: el botón conserva el foco al llegar al límite.
      aria-disabled={blocked}
      onClick={() => !blocked && move(addMonths(cursor, months))}
    >
      <Icono name={icon} />
    </button>
  );

  /** Lo que va debajo del campo: solo lo que hay que atender. */
  const notice = error || (!disabled && !past && value && value < today ? 'La fecha ya pasó.' : '');

  return (
    <div className="sq-fecha">
      <Etiqueta field={`${id}-campo`} label={label} help={HELP} className="sq-fecha-etiqueta etiqueta" />
      <span ref={box} className="sq-fecha-caja">
        <input
          id={`${id}-campo`}
          className="sq-fecha-campo"
          inputMode="numeric"
          placeholder="DD/MM/AAAA"
          aria-describedby={`${helpId(`${id}-campo`, HELP)} ${id}-aviso`}
          aria-invalid={!!error}
          value={text ?? (value ? written(value) : '')}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            // Intro aplica lo escrito; no envía el formulario antes de que se vea la fecha.
            event.preventDefault();
            commit();
          }}
        />
        {error && (
          <span className="sq-fecha-aviso">
            <Icono name="alerta" />
          </span>
        )}
        <button
          ref={trigger}
          type="button"
          className="sq-fecha-abrir"
          aria-label={`Abrir calendario: ${label}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          popoverTarget={id}
        >
          <Icono name="calendario" size={20} />
        </button>
      </span>
      {notice && (
        <span id={`${id}-aviso`} className={`nota ${error ? 'sq-fecha-error' : 'sq-fecha-nota'}`} role={error ? 'alert' : undefined}>
          {notice}
        </span>
      )}
      <div
        ref={popup}
        id={id}
        popover="auto"
        role="dialog"
        aria-label={`Calendario: ${label}`}
        className="sq-fecha-calendario"
        onBeforeToggle={beforeToggle}
        onToggle={toggle}
        onKeyDown={keys}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next && next !== trigger.current && !event.currentTarget.contains(next)) event.currentTarget.hidePopover();
        }}
      >
        {open && (
          <>
            <div className="sq-fecha-cabecera">
              <div className="sq-fecha-salto">
                {arrow('Mes anterior', 'izquierda', -1, month <= first.slice(0, 7))}
                <Selector
                  label="Mes"
                  value={month.slice(5)}
                  options={MONTHS.filter((option) => `${year}-${option.value}` >= first.slice(0, 7))}
                  onChange={(option) => jump(`${year}-${option}`)}
                />
                {arrow('Mes siguiente', 'derecha', 1, false)}
              </div>
              <div className="sq-fecha-salto">
                {arrow('Año anterior', 'izquierda', -12, year <= firstYear)}
                <Selector label="Año" value={String(year)} options={years} onChange={(option) => jump(`${option}-${month.slice(5)}`)} />
                {arrow('Año siguiente', 'derecha', 12, false)}
              </div>
            </div>
            <div className="sq-fecha-dias">
              {WEEKDAYS.map((name, at) => (
                <span key={at} className="sq-fecha-semana nota" aria-hidden="true">
                  {name}
                </span>
              ))}
              {days.map((day) => (
                <button
                  key={day}
                  type="button"
                  className={`sq-fecha-dia${day.startsWith(month) ? '' : ' sq-fecha-dia-vecino'}`}
                  data-day={day}
                  tabIndex={day === cursor ? 0 : -1}
                  aria-label={fullName.format(utc(day))}
                  aria-pressed={day === picked}
                  aria-current={day === today ? 'date' : undefined}
                  disabled={day < first}
                  onClick={() => {
                    setPicked(day);
                    focusCursor.current = true;
                    setCursor(day);
                  }}
                >
                  {Number(day.slice(8))}
                </button>
              ))}
            </div>
            <div className="sq-fecha-acciones">
              <button type="button" className="sq-fecha-accion" onClick={close}>
                Cancelar
              </button>
              <button type="button" className="sq-fecha-accion" disabled={!picked} onClick={accept}>
                Aceptar
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
