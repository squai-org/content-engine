import './Etiqueta.css';
import { Icono } from './Icono.tsx';

type Props = {
  /** El id del control que nombra. */
  field: string;
  label: string;
  /** Lo que ayuda a llenarlo: empieza con un verbo y no pasa de 75 caracteres. */
  help?: string;
  /** El control ya dice su nombre a quien no lo ve: aquí solo se muestra. */
  silent?: boolean;
  className?: string;
};

/** El id de la ayuda de un campo, para su `aria-describedby`. */
export const helpId = (field: string, help?: string) => (help ? `${field}-ayuda` : undefined);

/**
 * El nombre de un campo. Su ayuda no ocupa sitio debajo: `Ayuda` la muestra sobre la etiqueta, y el ícono avisa que la hay.
 * Quien usa un lector de pantalla la oye en el campo.
 */
export function Etiqueta({ field, label, help, silent, className = 'etiqueta' }: Props) {
  const helped = help ? { 'data-ayuda': help, 'data-campo': field } : {};
  const name = `${className}${help ? ' sq-etiqueta-ayuda' : ''}`;
  const content = (
    <>
      {label}
      {help && <Icono name="info" />}
    </>
  );
  return (
    <>
      {silent ? (
        <span {...helped} className={name} aria-hidden="true">
          {content}
        </span>
      ) : (
        <label {...helped} className={name} htmlFor={field}>
          {content}
        </label>
      )}
      {help && (
        <span id={helpId(field, help)} hidden>
          {help}
        </span>
      )}
    </>
  );
}
