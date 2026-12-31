/** Cómo se reparten la ventana el menú, el centro y Producción, según lo que quepa y lo que la persona eligió. */
import { useEffect, useState } from 'react';
import { menuFolded, saveMenuFolded, saveTasksClosed, saveTasksWidth, tasksClosed, tasksWidth } from './preferences.ts';

/** `telefono`: una sola columna con pestañas abajo. `mediana`: el menú en íconos y Producción encima. `amplia`: los tres paneles. */
export type Tamano = 'telefono' | 'mediana' | 'amplia';
const PHONE = '(max-width: 600px)';
const MEDIUM = '(max-width: 1023px)';

const sizeNow = (): Tamano => (matchMedia(PHONE).matches ? 'telefono' : matchMedia(MEDIUM).matches ? 'mediana' : 'amplia');

export function useTamano(): Tamano {
  const [size, setSize] = useState(sizeNow);
  useEffect(() => {
    const queries = [matchMedia(PHONE), matchMedia(MEDIUM)];
    const update = () => setSize(sizeNow());
    for (const query of queries) query.addEventListener('change', update);
    return () => {
      for (const query of queries) query.removeEventListener('change', update);
    };
  }, []);
  return size;
}

/** Los anchos del UI Kit para el menú, completo y en íconos, y lo que separa los paneles. */
export const MENU = 264;
export const RAIL = 64;
const GAP = 12;
/** El ancho de Producción: lo normal, lo menos, lo más, y lo que siempre le queda al centro. */
const NORMAL = 400;
export const NARROWEST = 320;
const WIDEST = 640;
const CENTER = 400;

/** Lo más ancho que puede ser el panel sin dejar el centro sin sitio. */
export const widest = (total: number, menu: number) => Math.max(NARROWEST, Math.min(WIDEST, total - menu - 4 * GAP - CENTER));
export const fitted = (wanted: number, total: number, menu: number) => Math.round(Math.max(NARROWEST, Math.min(widest(total, menu), wanted)));

/**
 * El menú y el panel Producción de una ventana amplia. Lo que la persona elige se recuerda en este navegador. Mientras hay
 * una pieza abierta (`crowded`) el menú se pliega solo, para dejarle sitio, y desplegarlo vale hasta que se cierre.
 */
export function useDisposicion(size: Tamano, crowded: boolean) {
  const [folded, setFolded] = useState(menuFolded);
  const [kept, setKept] = useState(false);
  useEffect(() => setKept(false), [crowded]);
  const [closed, setClosed] = useState(tasksClosed);
  const [wanted, setWanted] = useState(() => tasksWidth() ?? NORMAL);
  const [total, setTotal] = useState(() => window.innerWidth);
  useEffect(() => {
    const update = () => setTotal(window.innerWidth);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const rail = size === 'mediana' || (size === 'amplia' && (crowded ? !kept : folded));
  const menu = rail ? RAIL : MENU;
  return {
    rail,
    fold: (value: boolean) => {
      if (crowded) return setKept(!value);
      setFolded(value);
      saveMenuFolded(value);
    },
    closed,
    close: (value: boolean) => {
      setClosed(value);
      saveTasksClosed(value);
    },
    width: fitted(wanted, total, menu),
    most: widest(total, menu),
    /** Mientras se arrastra no se guarda; sin ancho vuelve al normal. */
    resize: (width: number | null, keep = true) => {
      const next = fitted(width ?? NORMAL, total, menu);
      setWanted(next);
      if (keep) saveTasksWidth(width === null ? null : next);
    },
  };
}
