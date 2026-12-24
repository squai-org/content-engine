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
  children: ReactNode;
};

/**
 * Panel lateral del kit: el detalle de algo sin salir de la vista. Junto al contenido, que sigue usable; en pantallas
 * pequeñas, encima de él. Al abrir recibe el foco y al cerrar lo devuelve a lo que lo abrió.
 */
export function PanelLateral({ title, badge, actions, onClose, children }: Props) {
  const panel = useRef<HTMLDialogElement>(null);
  const narrow = useNarrow();
  const opener = useRef<Element>(null);

  useLayoutEffect(() => {
    opener.current = document.activeElement;
    return () => {
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    if (narrow) node.showModal();
    else node.show();
    node.focus({ preventScroll: true });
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
      <div className="sq-panel-cabecera">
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
