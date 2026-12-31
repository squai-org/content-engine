import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Lo que una vista pide al abrirse. `value` es null hasta que responde el servidor, así un vacío no se confunde con una
 * carga. `load` va con `useCallback`: al cambiar, lo anterior deja de verse. `every`: cada cuántos milisegundos se repite.
 */
export function useCarga<T>(load: () => Promise<T>, every?: number) {
  const [state, setState] = useState<{ of: () => Promise<T>; value: T } | null>(null);
  const [failure, setFailure] = useState<{ of: () => Promise<T>; message: string } | null>(null);
  /** Una respuesta de lo que ya no se pide no pisa la de ahora. */
  const current = useRef(load);
  current.current = load;

  const reload = useCallback(
    () =>
      load().then(
        (value) => {
          if (current.current !== load) return;
          setState({ of: load, value });
          setFailure(null);
        },
        (error: Error) => {
          if (current.current === load) setFailure({ of: load, message: error.message });
        },
      ),
    [load],
  );

  useEffect(() => {
    void reload();
    if (!every) return;
    const timer = setInterval(reload, every);
    return () => clearInterval(timer);
  }, [reload, every]);

  const set = useCallback((change: (value: T) => T) => setState((now) => now && { ...now, value: change(now.value) }), []);

  return {
    value: state?.of === load ? state.value : null,
    error: failure?.of === load ? failure.message : '',
    reload,
    /** Vuelve a pedir desde el esqueleto, sin el error de antes. */
    retry: () => {
      setFailure(null);
      return reload();
    },
    /** Cambia lo que ya llegó, con lo que respondió una acción. */
    set,
  };
}
