import type { ReactNode } from 'react';
import { type EstadoName, IconoEstado } from './Icono.tsx';
import './Mensaje.css';

type Props = {
  tone: EstadoName;
  children: ReactNode;
  /** Una sola, como botón de texto. */
  action?: { label: string; onAct: () => void; disabled?: boolean };
};

/** Mensaje en línea del kit: algo de lo que se está viendo, encima de ello y a la vista hasta que se resuelve. */
export function Mensaje({ tone, children, action }: Props) {
  return (
    <div className={`sq-mensaje sq-mensaje-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <IconoEstado name={tone} size={20} />
      <div className="sq-mensaje-texto cuerpo">{children}</div>
      {action && (
        <button type="button" className="sq-mensaje-accion etiqueta" disabled={action.disabled} onClick={action.onAct}>
          {action.label}
        </button>
      )}
    </div>
  );
}
