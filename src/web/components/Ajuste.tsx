import { createContext, type ReactNode, useContext, useEffect, useId, useRef, useState } from 'react';
import './Ajuste.css';

/** El ajuste que se buscó: su fila se resalta y queda a la vista. */
export const Hallado = createContext('');
/** Avisa que algo se guardó, para decirlo junto al título de la ventana. */
export const Guardado = createContext<() => void>(() => {});

type Props = {
  name: string;
  /** Qué hace, en una frase, o cómo está. */
  detail?: ReactNode;
  /** Por qué no se guardó. Se lee en el lugar de `detail`. */
  error?: string;
  /** El id de esa frase, para el control que la describe. */
  detailId?: string;
  /** Lo que va antes del nombre, como el ícono de una red. */
  before?: ReactNode;
  /** Donde la fila es angosta, su control baja y ocupa el ancho. */
  wide?: boolean;
  /** El control. */
  children?: ReactNode;
};

/** Un ajuste: qué es a la izquierda y su control a la derecha. */
export function Ajuste({ name, detail, error, detailId, before, wide, children }: Props) {
  const found = useContext(Hallado) === name;
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Si el mismo ajuste está en dos grupos se va al primero.
    const first = row.current?.closest('.sq-ajustes-detalle')?.querySelector('.sq-ajuste-hallado');
    if (found && first === row.current) row.current?.scrollIntoView({ block: 'center' });
  }, [found]);
  return (
    <div ref={row} className={`sq-ajuste${wide ? ' sq-ajuste-ancho' : ''}${found ? ' sq-ajuste-hallado' : ''}`}>
      {before}
      <div className="sq-ajuste-texto cuerpo">
        <span>{name}</span>
        {(error || detail) && (
          <span id={detailId} role={error ? 'alert' : undefined} className={error ? 'sq-ajuste-error' : undefined}>
            {error || detail}
          </span>
        )}
      </div>
      {children && <div className="sq-ajuste-control">{children}</div>}
    </div>
  );
}

/** Ajustes de lo mismo, con su título. `aside` va a la derecha del título. */
export function Grupo({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className="sq-ajustes-grupo" aria-labelledby={id}>
      <header>
        <h4 id={id} className="subtitulo">
          {title}
        </h4>
        {aside}
      </header>
      {children}
    </section>
  );
}

/** Guarda un ajuste al momento. Lo guardado se dice junto al título de la ventana; lo que falla, en su fila (`failed`). */
export function useGuardar() {
  const saved = useContext(Guardado);
  const [failure, setFailure] = useState<{ row: string; message: string } | null>(null);
  return {
    /** `quiet`: lo que se hizo no es guardar, así que no se dice. */
    save: async (row: string, act: () => Promise<unknown>, quiet = false) => {
      setFailure(null);
      try {
        await act();
        if (!quiet) saved();
      } catch (problem) {
        setFailure({ row, message: (problem as Error).message });
      }
    },
    failed: (row: string) => (failure?.row === row ? failure.message : ''),
  };
}
