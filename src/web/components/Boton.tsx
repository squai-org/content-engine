import type { ComponentProps } from 'react';
import './Boton.css';

type Props = Omit<ComponentProps<'button'>, 'className'> & {
  /** El principal, uno por vista; `neutro` para lo demás. */
  tone?: 'principal' | 'neutro';
};

/** Botón del kit. */
export function Boton({ tone = 'neutro', type = 'button', ...props }: Props) {
  return <button {...props} type={type} className={`sq-boton sq-boton-${tone}`} />;
}
