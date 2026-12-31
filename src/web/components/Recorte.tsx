import { useState } from 'react';
import { opening } from '../writing.ts';
import { Boton } from './Boton.tsx';

/** Un texto que puede ser largo: se ve su comienzo y se abre entero en su sitio. */
export function Recorte({ text, start = opening(text), what }: { text: string; /** Lo que se ve sin abrirlo. */ start?: string; /** De qué es, para quien no ve lo de al lado. */ what?: string }) {
  const [open, setOpen] = useState(false);
  const cut = start !== text.trim();
  return (
    <>
      <p className="sq-recorte cuerpo">{open ? text.trim() : start}</p>
      {cut && (
        <span className="sq-recorte-mas">
          <Boton tone="texto" aria-expanded={open} aria-label={what && `${open ? 'Ver menos' : 'Ver completo'}: ${what}`} onClick={() => setOpen(!open)}>
            {open ? 'Ver menos' : 'Ver completo'}
          </Boton>
        </span>
      )}
    </>
  );
}
