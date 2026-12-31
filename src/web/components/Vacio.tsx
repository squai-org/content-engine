import type { ReactNode } from 'react';
import { Icono, type IconoName } from './Icono.tsx';
import './Vacio.css';

type Props = {
  icon: IconoName;
  /** Dice cómo está: «Todavía no hay ideas». */
  title: string;
  /** Por qué está vacío y qué hacer. */
  children?: ReactNode;
  action?: ReactNode;
};

/** Estado vacío del kit. */
export const Vacio = ({ icon, title, children, action }: Props) => (
  <div className="sq-vacio">
    <span className="sq-vacio-icono">
      <Icono name={icon} size={36} />
    </span>
    <h3 className="titulo-3">{title}</h3>
    {children && <p className="cuerpo">{children}</p>}
    {action}
  </div>
);
