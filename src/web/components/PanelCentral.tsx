import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { BotonIcono } from './BotonIcono.tsx';
import './PanelCentral.css';

type Props = {
  title: string;
  /** Qué se cierra, como «la pieza». */
  what: string;
  /** Abajo, con una sola principal. */
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
};

/**
 * Algo por dentro, en el lugar de la vista y sobre su misma superficie. La vista sigue debajo como estaba: al cerrarlo se
 * vuelve a ella, y el foco, a lo que lo abrió.
 */
export function PanelCentral({ title, what, actions, onClose, children }: Props) {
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
      <div className="sq-central-cabecera">
        <h2 className="titulo-3">{title}</h2>
        <BotonIcono icon="cerrar" label={`Cerrar ${what}`} onClick={onClose} />
      </div>
      <div className="sq-central-contenido">{children}</div>
      {actions && <div className="sq-central-acciones">{actions}</div>}
    </dialog>
  );
}
