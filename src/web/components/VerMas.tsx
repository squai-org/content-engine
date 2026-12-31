import type { ReactNode } from 'react';
import './VerMas.css';

type Props = {
  children: ReactNode;
  /** Si lo demás ya se ve, donde el mismo enlace lo vuelve a guardar. */
  expanded?: boolean;
  onClick: () => void;
};

/** Enlace para ver lo que no cabe de entrada. */
export const VerMas = ({ children, expanded, onClick }: Props) => (
  <button type="button" className="sq-ver-mas etiqueta" aria-expanded={expanded} onClick={onClick}>
    {children}
  </button>
);
