import { type ComponentProps, type KeyboardEvent, type ReactNode, type ToggleEvent, useEffect, useRef, useState } from 'react';
import { BotonIcono } from './BotonIcono.tsx';
import { Icono, type IconoName } from './Icono.tsx';
import './MenuAcciones.css';
import { fit } from './Selector.tsx';

export type Accion = {
  label: string;
  icon?: IconoName;
  onAct: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /** Es una opción de su grupo, y si es la elegida. */
  checked?: boolean;
};

type Props = {
  /** Qué abre, para quien no lo ve. */
  label: string;
  actions: Accion[] | Accion[][];
  /** Algo que saber antes de elegir. */
  note?: string;
  /** El botón que lo abre, si no es el de tres puntos. */
  trigger?: (props: Pick<ComponentProps<'button'>, 'aria-haspopup' | 'aria-expanded' | 'onClick'>) => ReactNode;
};

const WIDTH = 280;

/** Menú del kit: acciones, u opciones de las que se elige una. Cada lista va en su grupo, y lo que borra en el último. */
export function MenuAcciones({ label, actions, note, trigger }: Props) {
  const anchor = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const opener = () => anchor.current?.querySelector('button');
  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
  const all = actions.flat();
  const lists = Array.isArray(actions[0]) ? (actions as Accion[][]) : [all];
  const groups = [...lists.map((list) => list.filter(({ destructive }) => !destructive)), all.filter(({ destructive }) => destructive)].filter(({ length }) => length);
  const place = () => menu.current && anchor.current && fit(menu.current, anchor.current, { width: WIDTH, room: all.length * 48 + groups.length * 16 });

  useEffect(() => {
    if (!open) return;
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, all.length]);

  const toggled = ({ newState }: ToggleEvent<HTMLDivElement>) => {
    setOpen(newState === 'open');
    if (newState === 'open') items()[0]?.focus({ preventScroll: true });
    // Al tocar fuera, el foco solo se queda donde se tocó si ahí hay un control.
    else if (document.activeElement === document.body) opener()?.focus();
  };
  const keys = (event: KeyboardEvent) => {
    const options = items();
    const at = options.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (event.key === 'Escape') {
      // Que no cierre también el panel que lo contiene.
      event.stopPropagation();
      event.preventDefault();
      menu.current?.hidePopover();
      opener()?.focus();
    } else if (event.key === 'Tab') menu.current?.hidePopover();
    else if (next !== undefined) {
      event.preventDefault();
      options.at(next % options.length)?.focus();
    }
  };
  const props = { 'aria-haspopup': 'menu', 'aria-expanded': open, onClick: () => menu.current?.togglePopover() } as const;

  return (
    <span ref={anchor} className="sq-menu-acciones">
      {trigger ? trigger(props) : <BotonIcono icon="puntos" label={label} {...props} />}
      <div ref={menu} popover="auto" role="menu" aria-label={label} className="sq-acciones" onBeforeToggle={(event) => event.newState === 'open' && place()} onToggle={toggled} onKeyDown={keys}>
        {groups.map((group) => (
          <div key={group[0].label} role="group" className="sq-acciones-grupo">
            {group.map(({ label, icon, destructive, disabled, checked, onAct }) => (
              <button
                key={label}
                type="button"
                role={checked === undefined ? 'menuitem' : 'menuitemradio'}
                aria-checked={checked}
                tabIndex={-1}
                className={`sq-accion${destructive ? ' sq-accion-destructiva' : ''}`}
                disabled={disabled}
                onClick={() => {
                  menu.current?.hidePopover();
                  opener()?.focus({ preventScroll: true });
                  onAct();
                }}
              >
                {icon && <Icono name={icon} size={20} />}
                <span className="sq-accion-nombre">{label}</span>
                {checked && <Icono name="check" size={20} />}
              </button>
            ))}
          </div>
        ))}
        {note && <p className="sq-acciones-grupo sq-acciones-nota nota">{note}</p>}
      </div>
    </span>
  );
}
