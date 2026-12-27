import type { ReactNode } from 'react';
import './Enlace.css';
import { Icono } from './Icono.tsx';

/** Enlace del kit a una página de fuera: abre otra pestaña y lo dice. */
export function Enlace({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="sq-enlace" href={href} target="_blank" rel="noreferrer">
      {children}
      <Icono name="fuera" size={14} />
      <span className="sq-enlace-aviso"> (abre en otra pestaña)</span>
    </a>
  );
}
