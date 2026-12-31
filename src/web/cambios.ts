import { useEffect, useRef } from 'react';
import { appBase } from './api.ts';

/** Cuánto se espera para volver a conectar cuando el navegador deja de intentarlo, como tras un error del proxy. */
const RETRY_MS = 3000;

/**
 * Avisa cuando cambia el texto o la aprobación de una pieza, aunque sea en otra ventana. Si se corta, sigue desde el último
 * aviso que recibió; si el servidor ya no lo guarda, pide leer la pieza otra vez. Es un adelanto: quien lo usa la sigue
 * pidiendo cada tanto.
 */
export function useChanges(profile: string, item: string, onChange: () => void): void {
  const change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    let cursor: number | null = null;
    let source: EventSource;
    let timer: ReturnType<typeof setTimeout>;
    const open = () => {
      source = new EventSource(`${appBase}api/profiles/${profile}/changes${cursor === null ? '' : `?desde=${cursor}`}`);
      source.onmessage = ({ data, lastEventId }) => {
        // Uno repetido, o anterior a lo que ya se leyó, no dice nada nuevo.
        if (cursor !== null && Number(lastEventId) <= cursor) return;
        cursor = Number(lastEventId);
        if ((JSON.parse(data) as { item: string }).item === item) change.current();
      };
      source.addEventListener('releer', ({ lastEventId }) => {
        cursor = Number(lastEventId);
        change.current();
      });
      source.onerror = () => {
        if (source.readyState === EventSource.CLOSED) timer = setTimeout(open, RETRY_MS);
      };
    };
    open();
    return () => {
      clearTimeout(timer);
      source.close();
    };
  }, [profile, item]);
}
