import { type ReactNode, useLayoutEffect, useRef } from 'react';
import './Dialogo.css';

type Props = {
  title: string;
  /** El nombre del diálogo, si no es lo que dice su título. */
  label?: string;
  /** El más ancho que admite el kit, 560 px. */
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
};

/** Diálogo del kit. El navegador atrapa el foco, lo devuelve al cerrar y cierra con Escape. */
export function Dialogo({ title, label = title, wide, onClose, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Se cierra al desmontarse: esperar al evento `close`, que llega después, deja un diálogo cerrado que impide reabrir.
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={wide ? 'sq-dialogo sq-dialogo-ancho' : 'sq-dialogo'}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // El aviso de un cierre anterior llega tarde: si ya se volvió a abrir, no cuenta.
      onClose={() => dialog.current && !dialog.current.open && onClose()}
      // Que Escape no llegue a la ventana que lo contiene, que también se cierra con él.
      onKeyDown={(event) => event.key === 'Escape' && event.stopPropagation()}
    >
      <h2 className="titulo-3">{title}</h2>
      {children}
    </dialog>
  );
}
