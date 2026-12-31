import type { ComponentProps } from 'react';
import './Boton.css';

type Props = Omit<ComponentProps<'button'>, 'className'> & {
  /** El principal, uno por vista; `texto` para la acción de menor peso; `destructivo` nunca como principal; `neutro` para lo demás. */
  tone?: 'principal' | 'neutro' | 'texto' | 'destructivo';
  /** El pequeño, de 32 px, junto a una fila. */
  size?: 'normal' | 'pequeno';
};

/** Botón del kit. */
export function Boton({ tone = 'neutro', size = 'normal', type = 'button', ...props }: Props) {
  return <button {...props} type={type} className={`sq-boton sq-boton-${tone}${size === 'pequeno' ? ' sq-boton-pequeno' : ''}`} />;
}
