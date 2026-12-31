import { type KeyboardEvent, type ToggleEvent, useEffect, useRef, useState } from 'react';
import { BotonIcono } from './BotonIcono.tsx';
import { Icono, type IconoName } from './Icono.tsx';
import './MenuAcciones.css';
import { fit } from './Selector.tsx';

export type Accion = { label: string; icon: IconoName; onAct: () => void; destructive?: boolean; disabled?: boolean };

const WIDTH = 280;

/** Menú del kit con lo que se puede hacer además de lo principal. Lo que borra va al final, en su propio grupo. */
export function MenuAcciones({ label, actions }: { label: string; actions: Accion[] }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const trigger = () => anchor.current?.querySelector('button');
  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
  const place = () => menu.current && anchor.current && fit(menu.current, anchor.current, { width: WIDTH, room: actions.length * 48 + 16 });

  useEffect(() => {
    if (!open) return;
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, actions.length]);

  const toggled = ({ newState }: ToggleEvent<HTMLDivElement>) => {
    setOpen(newState === 'open');
    if (newState === 'open') items()[0]?.focus({ preventScroll: true });
    // Al tocar fuera, el foco solo se queda donde se tocó si ahí hay un control.
    else if (document.activeElement === document.body) trigger()?.focus();
  };
  const keys = (event: KeyboardEvent) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (event.key === 'Escape') {
      // Que no cierre también el panel que lo contiene.
      event.stopPropagation();
      event.preventDefault();
      menu.current?.hidePopover();
      trigger()?.focus();
    } else if (event.key === 'Tab') menu.current?.hidePopover();
    else if (next !== undefined) {
      event.preventDefault();
      all.at(next % all.length)?.focus();
    }
  };
  const groups = [actions.filter(({ destructive }) => !destructive), actions.filter(({ destructive }) => destructive)].filter(({ length }) => length);

  return (
    <span ref={anchor} className="sq-menu-acciones">
      <BotonIcono icon="puntos" label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => menu.current?.togglePopover()} />
      <div ref={menu} popover="auto" role="menu" aria-label={label} className="sq-acciones" onBeforeToggle={(event) => event.newState === 'open' && place()} onToggle={toggled} onKeyDown={keys}>
        {groups.map((group) => (
          <div key={group[0].label} role="group" className="sq-acciones-grupo">
            {group.map(({ label, icon, destructive, disabled, onAct }) => (
              <button
                key={label}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={`sq-accion${destructive ? ' sq-accion-destructiva' : ''}`}
                disabled={disabled}
                onClick={() => {
                  menu.current?.hidePopover();
                  trigger()?.focus({ preventScroll: true });
                  onAct();
                }}
              >
                <Icono name={icon} size={20} />
                {label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </span>
  );
}
