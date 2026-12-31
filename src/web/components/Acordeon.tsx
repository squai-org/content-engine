import { type ReactNode, useState } from 'react';
import './Acordeon.css';
import { Icono } from './Icono.tsx';

type Props = {
  title: string;
  /** Un dato corto junto a la flecha, como cuántos hay. */
  fact?: string | number;
  /** Empieza abierta: se vino a ver algo de adentro. */
  opened?: boolean;
  children: ReactNode;
};

/** Una sección del Acordeón del kit. Lo de adentro no se monta hasta abrirla. */
export function Acordeon({ title, fact, opened = false, children }: Props) {
  const [open, setOpen] = useState(opened);
  return (
    <section className={`sq-acordeon${open ? ' sq-acordeon-abierto' : ''}`} aria-label={title}>
      <button type="button" className="sq-acordeon-titulo" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{title}</span>
        {fact !== undefined && <span className="sq-acordeon-dato cuerpo">{fact}</span>}
        <Icono name="abajo" size={20} />
      </button>
      {open && <div className="sq-acordeon-cuerpo">{children}</div>}
    </section>
  );
}
