import type { ComponentProps } from 'react';
import './Boton.css';

type Props = Omit<ComponentProps<'button'>, 'className'> & {
  /** El principal, uno por vista; `texto` para la acción de menor peso; `neutro` para lo demás. */
  tone?: 'principal' | 'neutro' | 'texto';
};

/** Botón del kit. */
export function Boton({ tone = 'neutro', type = 'button', ...props }: Props) {
  return <button {...props} type={type} className={`sq-boton sq-boton-${tone}`} />;
}
