import './Esqueleto.css';

/**
 * La forma de lo que viene: `filas` con miniatura, una `lista` de renglones, `tarjetas`, un `texto`, los `campos` de un
 * formulario, los `ajustes` con su control a la derecha, una `pieza` o un `chip` de la agenda.
 */
export type Forma = 'filas' | 'lista' | 'tarjetas' | 'texto' | 'campos' | 'ajustes' | 'pieza' | 'chip';

type Props = {
  /** Lo dice para quien no lo ve. */
  label: string;
  rows?: number;
  shape?: Forma;
};

/** Esqueleto del kit: reserva la forma de lo que viene. */
export const Esqueleto = ({ label, rows = 3, shape = 'filas' }: Props) => (
  <div className={`sq-esqueleto sq-esqueleto-${shape}`} role="status" aria-busy="true" aria-label={label}>
    {shape === 'pieza' || shape === 'chip' ? (
      <i />
    ) : (
      Array.from({ length: rows }, (_, row) => (
        <div key={row}>
          {(shape === 'filas' || shape === 'tarjetas') && <i />}
          {shape === 'texto' ? (
            <i />
          ) : (
            <span>
              <i />
              <i />
            </span>
          )}
          {shape === 'ajustes' && <i />}
        </div>
      ))
    )}
  </div>
);
