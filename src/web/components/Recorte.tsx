import { useState } from 'react';
import { Boton } from './Boton.tsx';

/** Lo que cabe sin que la tarjeta pida desplazarse. */
const LETTERS = 240;
const LINES = 3;

/** El comienzo de un texto largo: sus primeras líneas y, si aun así no cabe, hasta la última palabra que quepa. Uno corto va entero. */
export function opening(text: string, lines = 1): string {
  const whole = text.trim();
  if (whole.length <= LETTERS && whole.split('\n').length <= LINES) return whole;
  const start = whole.split('\n').filter((line) => line.trim()).slice(0, lines).join('\n');
  return start.length <= LETTERS ? start : `${start.slice(0, LETTERS).replace(/\s+\S*$/, '')}…`;
}

/** Un texto hecho de frases, una por línea: todas, sin que una sola llene la tarjeta. Si son muchas faltan las de en medio, porque la última dice a qué llega. */
const STATEMENTS = 8;
export function statements(text: string): string {
  const all = text.trim().split('\n').map((line) => (line.length > LETTERS ? opening(line) : line));
  return (all.length > STATEMENTS ? [...all.slice(0, STATEMENTS - 2), '…', all.at(-1)] : all).join('\n');
}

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
