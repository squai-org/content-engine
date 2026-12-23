import { type ComponentProps, useRef } from 'react';
import './Busqueda.css';
import { Icono } from './Icono.tsx';

type Props = Omit<ComponentProps<'input'>, 'className' | 'type' | 'value' | 'onChange' | 'ref'> & {
  /** Nombre del campo para lectores de pantalla. */
  'aria-label': string;
  value: string;
  onChange: (value: string) => void;
};

/** Campo de búsqueda del kit: filtra mientras se escribe y se borra con un botón. */
export function Busqueda({ value, onChange, ...props }: Props) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="sq-busqueda">
      <Icono name="buscar" />
      <input
        autoComplete="off"
        spellCheck={false}
        {...props}
        ref={input}
        className="sq-busqueda-campo"
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {value && (
        <button
          type="button"
          className="sq-busqueda-borrar"
          aria-label="Borrar búsqueda"
          onClick={() => {
            onChange('');
            input.current?.focus();
          }}
        >
          <Icono name="cerrar" />
        </button>
      )}
    </div>
  );
}
