import { type ReactNode, useLayoutEffect, useRef } from 'react';
import './Dialogo.css';

type Props = { title: string; onClose: () => void; children: ReactNode };

/** Diálogo del kit. El navegador atrapa el foco, lo devuelve al cerrar y cierra con Escape. */
export function Dialogo({ title, onClose, children }: Props) {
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
      className="sq-dialogo"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
    >
      <h2 className="titulo-3">{title}</h2>
      {children}
    </dialog>
  );
}
