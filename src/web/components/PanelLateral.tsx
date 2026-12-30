import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icono } from './Icono.tsx';
import './PanelLateral.css';

/** Donde el panel y el contenido no caben lado a lado: el mismo corte con que el menú deja de ser columna. */
const NARROW = '(max-width: 900px)';

export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const query = matchMedia(NARROW);
    const update = () => setNarrow(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}

type Props = {
  title: string;
  /** Junto al título: el estado de lo que se mira. */
  badge?: ReactNode;
  /** Abajo, con una sola principal. */
  actions?: ReactNode;
  onClose: () => void;
  /** Vuelve a lo que se miraba antes en el mismo panel. */
  onBack?: () => void;
  /** Se abrió sin que la persona lo pidiera: el foco se queda donde estaba. */
  quiet?: boolean;
  children: ReactNode;
};

/**
 * Panel lateral del kit: el detalle de algo sin salir de la vista. Junto al contenido, que sigue usable; en pantallas
 * pequeñas, encima de él. Al abrir recibe el foco y al cerrar lo devuelve a lo que lo abrió.
 */
export function PanelLateral({ title, badge, actions, onClose, onBack, quiet = false, children }: Props) {
  const panel = useRef<HTMLDialogElement>(null);
  const narrow = useNarrow();
  const opener = useRef<Element>(null);

  useLayoutEffect(() => {
    opener.current = document.activeElement;
    const node = panel.current;
    return () => {
      if (quiet && !node?.contains(document.activeElement)) return;
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    if (narrow) node.showModal();
    // `show()` siempre mueve el foco; el atributo, no.
    else if (quiet) node.open = true;
    else node.show();
    if (!quiet) node.focus({ preventScroll: true });
    return () => node.close();
  }, [narrow]);

  return (
    <dialog
      ref={panel}
      className="sq-panel"
      aria-label={title}
      tabIndex={-1}
      onCancel={(event) => {
        if (event.target !== panel.current) return;
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        // Con una lista abierta, Escape cierra la lista. En pantallas pequeñas ya lo atiende `onCancel`.
        if (event.key !== 'Escape' || narrow || panel.current?.querySelector(':popover-open')) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <div className={`sq-panel-cabecera${onBack ? ' sq-panel-con-volver' : ''}`}>
        {onBack && (
          <button type="button" className="sq-panel-cerrar" aria-label="Volver" onClick={onBack}>
            <Icono name="volver" size={20} />
          </button>
        )}
        <h2 className="titulo-3">{title}</h2>
        {badge}
        <button type="button" className="sq-panel-cerrar" aria-label="Cerrar panel" onClick={onClose}>
          <Icono name="cerrar" size={20} />
        </button>
      </div>
      <div className="sq-panel-contenido">{children}</div>
      {actions && <div className="sq-panel-acciones">{actions}</div>}
    </dialog>
  );
}
