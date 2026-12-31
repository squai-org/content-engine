import { type ReactNode, useEffect, useRef } from 'react';
import { BotonIcono } from './BotonIcono.tsx';
import './PanelLateral.css';

type Props = {
  title: string;
  /** Junto al título: el estado de lo que se mira. */
  badge?: ReactNode;
  /** Entre el título y lo que se desplaza. */
  filters?: ReactNode;
  /** Abajo, siempre a la vista. */
  footer?: ReactNode;
  onClose: () => void;
  /** Vuelve a lo que se miraba antes en el mismo panel. */
  onBack?: () => void;
  /** Al cambiar, si ya se leía el final, sigue en él. */
  follow?: string;
  children: ReactNode;
};

/** Panel lateral del kit: una columna junto al contenido, que sigue usable. Donde no cabe al lado, va encima. */
export function PanelLateral({ title, badge, filters, footer, onClose, onBack, follow, children }: Props) {
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const node = content.current;
    if (node && follow !== undefined && stick.current) node.scrollTop = node.scrollHeight;
  }, [follow]);
  return (
    <aside
      className="sq-panel"
      aria-label={title}
      onKeyDown={(event) => {
        // Con una lista abierta, Escape cierra la lista.
        if (event.key !== 'Escape' || event.currentTarget.querySelector(':popover-open')) return;
        event.stopPropagation();
        (onBack ?? onClose)();
      }}
    >
      <div className={`sq-panel-cabecera${onBack ? ' sq-panel-con-volver' : ''}`}>
        {onBack && <BotonIcono icon="volver" label="Volver" onClick={onBack} />}
        <h2 className={onBack ? 'subtitulo' : 'titulo-3'} title={title}>{title}</h2>
        {badge}
        <span className="sq-panel-cierra">
          <BotonIcono icon="cerrar" label="Cerrar panel" onClick={onClose} />
        </span>
      </div>
      {filters}
      <div
        ref={content}
        className="sq-panel-contenido"
        onScroll={({ currentTarget: node }) => {
          stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40;
        }}
      >
        {children}
      </div>
      {footer && <div className="sq-panel-pie">{footer}</div>}
    </aside>
  );
}
