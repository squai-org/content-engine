import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { BotonIcono } from './BotonIcono.tsx';
import './PanelCentral.css';

type Props = {
  title: string;
  /** Qué se cierra, como «la pieza». */
  what: string;
  /** Junto a cerrar, lo que se puede hacer además de lo principal. */
  tools?: ReactNode;
  /** Lo que se vino a ver, en grande. Los datos quedan a su lado; donde no caben, debajo. */
  main?: ReactNode;
  /** Solo lo principal, sin los datos al lado. */
  wide?: boolean;
  /** Abajo, con una sola principal. */
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
};

/**
 * Algo por dentro, en el lugar de la vista y sobre su misma superficie. La vista sigue debajo como estaba: al cerrarlo se
 * vuelve a ella, y el foco, a lo que lo abrió.
 */
export function PanelCentral({ title, what, tools, main, wide, actions, onClose, children }: Props) {
  const panel = useRef<HTMLDialogElement>(null);
  // Antes de que se tape la vista: lo que se tapa pierde el foco.
  const opener = useRef(document.activeElement);
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
    return () => {
      // La vista vuelve a verse cuando este panel ya no está.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus({ preventScroll: true });
      });
    };
  }, []);
  return (
    <dialog
      ref={panel}
      open
      className="sq-central"
      aria-label={title}
      tabIndex={-1}
      onKeyDown={(event) => {
        // Con una lista abierta, Escape cierra la lista.
        if (event.key !== 'Escape' || panel.current?.querySelector(':popover-open')) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <div className={`sq-central-marco${main ? ' sq-central-con-obra' : ''}${main && wide ? ' sq-central-amplia' : ''}`}>
        <div className="sq-central-cabecera">
          <h2 className="titulo-3">{title}</h2>
          {tools}
          <BotonIcono icon="cerrar" label={`Cerrar ${what}`} onClick={onClose} />
        </div>
        <div className="sq-central-cuerpo sq-central-desplaza">
          {main && <div className="sq-central-obra">{main}</div>}
          <div className="sq-central-contenido sq-central-desplaza">{children}</div>
        </div>
        {actions && <div className="sq-central-acciones">{actions}</div>}
      </div>
    </dialog>
  );
}
