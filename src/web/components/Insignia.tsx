import type { ReactNode } from 'react';
import './Insignia.css';

export type Tono = 'neutra' | 'acento' | 'programada' | 'exito' | 'advertencia' | 'error';

/** Etiqueta de estado del kit. La palabra dice el estado; el color solo lo acompaña. */
export function Insignia({ tone = 'neutra', children }: { tone?: Tono; children: ReactNode }) {
  return <span className={`sq-insignia sq-insignia-${tone}`}>{children}</span>;
}
