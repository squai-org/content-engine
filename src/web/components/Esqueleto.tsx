import './Esqueleto.css';

/** Esqueleto del kit: reserva la forma de lo que viene. `label` lo dice para quien no lo ve. */
export const Esqueleto = ({ label, rows = 3, shape = 'filas' }: { label: string; rows?: number; shape?: 'filas' | 'pieza' }) => (
  <div className={`sq-esqueleto sq-esqueleto-${shape}`} role="status" aria-busy="true" aria-label={label}>
    {shape === 'pieza' ? (
      <i />
    ) : (
      Array.from({ length: rows }, (_, row) => (
        <div key={row}>
          <i />
          <span>
            <i />
            <i />
          </span>
        </div>
      ))
    )}
  </div>
);
