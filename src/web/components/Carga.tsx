import { Esqueleto, type Forma } from './Esqueleto.tsx';
import { Mensaje } from './Mensaje.tsx';

type Props = {
  /** Qué se está trayendo, para quien no ve el esqueleto. */
  label: string;
  /** Por qué no llegó. */
  error?: string;
  onRetry?: () => void;
  shape?: Forma;
  rows?: number;
};

/**
 * Lo que se ve en cualquier vista mientras no llega lo que pidió: el esqueleto o, si falló, el motivo con «Reintentar».
 * El contenido, y su vacío, se pintan solo con la respuesta.
 */
export const Carga = ({ label, error, onRetry, shape, rows }: Props) =>
  error ? (
    <Mensaje tone="error" action={onRetry && { label: 'Reintentar', onAct: onRetry }}>
      {error}
    </Mensaje>
  ) : (
    <Esqueleto label={label} shape={shape} rows={rows} />
  );
