import { type ReactNode, useId, useState } from 'react';
import { Icono } from './Icono.tsx';
import './Acordeon.css';

export type Section = { key: string; title: string; content: ReactNode };

/** Acordeón del kit: secciones que empiezan cerradas y de las que se pueden abrir varias a la vez. */
export function Acordeon({ sections }: { sections: Section[] }) {
  const id = useId();
  const [open, setOpen] = useState<string[]>([]);
  return (
    <div className="sq-acordeon">
      {sections.map(({ key, title, content }, index) => {
        const shown = open.includes(key);
        return (
          <div key={key} className={`sq-acordeon-seccion${shown ? ' sq-acordeon-abierta' : ''}`}>
            <button
              type="button"
              id={`${id}-${index}-titulo`}
              className="sq-acordeon-cabecera subtitulo"
              aria-expanded={shown}
              aria-controls={`${id}-${index}`}
              onClick={() => setOpen(shown ? open.filter((each) => each !== key) : [...open, key])}
            >
              <span>{title}</span>
              <Icono name="abajo" />
            </button>
            <div id={`${id}-${index}`} role="region" aria-labelledby={`${id}-${index}-titulo`} className="sq-acordeon-contenido cuerpo-grande" hidden={!shown}>
              {content}
            </div>
          </div>
        );
      })}
    </div>
  );
}
