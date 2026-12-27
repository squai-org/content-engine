import type { ReactNode } from 'react';
import './Casilla.css';
import { Icono } from './Icono.tsx';

type Props = { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; children: ReactNode };

/** Casilla del kit. Toda la fila se puede pulsar. */
export function Casilla({ checked, disabled, onChange, children }: Props) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} disabled={disabled} className="sq-casilla" onClick={() => onChange(!checked)}>
      <span className="sq-casilla-cuadro">{checked && <Icono name="check" size={12} stroke={3} />}</span>
      <span>{children}</span>
    </button>
  );
}
