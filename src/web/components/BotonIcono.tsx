import type { ComponentProps } from 'react';
import './BotonIcono.css';
import { Icono, type IconoName } from './Icono.tsx';

type Props = Omit<ComponentProps<'button'>, 'className' | 'title' | 'aria-label' | 'children'> & { icon: IconoName; label: string; mirrored?: boolean };

/** Botón de ícono del kit: redondo, con su nombre para quien no lo ve y en su Tooltip (`Ayuda`). */
export const BotonIcono = ({ icon, label, mirrored, type = 'button', ...props }: Props) => (
  <button {...props} type={type} className={`sq-icono-boton${mirrored ? ' sq-icono-espejo' : ''}`} aria-label={label} data-ayuda={label}>
    <Icono name={icon} size={20} />
  </button>
);
