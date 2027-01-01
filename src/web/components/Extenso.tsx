import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import './Extenso.css';
import { VerMas } from './VerMas.tsx';

/** Lo que puede sobrar sin recortarlo: un enlace para ver dos líneas ocuparía casi lo mismo. */
const SPARE = 40;

/** Un texto de cualquier largo: se ve el principio y el resto se abre en su sitio. */
export function Extenso({ children, lines }: { children: ReactNode; /** Las que se ven de entrada. */ lines: 4 | 8 }) {
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const inside = box.current?.firstElementChild;
    if (!inside) return;
    // El panel se ensancha y el texto cambia de alto.
    const watch = new ResizeObserver(() => setLong(inside.scrollHeight > lines * 20 + SPARE));
    watch.observe(inside);
    return () => watch.disconnect();
  }, [lines]);
  return (
    <>
      <div ref={box} className={long && !open ? `sq-extenso sq-extenso-${lines}` : undefined}>
        <div>{children}</div>
      </div>
      {long && <VerMas expanded={open} onClick={() => setOpen(!open)}>{open ? 'Ver menos' : 'Ver más'}</VerMas>}
    </>
  );
}
