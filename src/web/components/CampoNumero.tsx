import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import './Campo.css';
import './CampoNumero.css';
import { Icono } from './Icono.tsx';

type Props = {
  label: string;
  help: string;
  value: number;
  min?: number;
  max?: number;
  /** Guarda el número. Si falla, el campo lo conserva y dice por qué. */
  onSave: (value: number) => Promise<unknown>;
};

/** Número del kit: un entero que se escribe o se sube y se baja de a uno. Se guarda solo, al salir del campo o al tocar − y +. */
export function CampoNumero({ label, help, value, min = 1, max, onSave }: Props) {
  const id = useId();
  /** Lo que se escribe; null mientras el campo muestra lo guardado. */
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState('');
  const shown = text ?? String(value);
  const number = shown.trim() === '' ? NaN : Number(shown);
  const valid = Number.isInteger(number) && number >= min && (max === undefined || number <= max);
  const range = max === undefined ? `Escribe un número entero desde ${min}.` : `Escribe un número entero entre ${min} y ${max}.`;
  const error = valid ? failure : range;

  const save = async (next: number) => {
    setFailure('');
    try {
      await onSave(next);
      setText((current) => (current === String(next) ? null : current));
      setSaved(true);
    } catch (problem) {
      setFailure((problem as Error).message);
    }
  };
  const settle = () => {
    if (valid && number !== value) void save(number);
    else if (valid) setText(null);
  };
  const step = (by: number) => {
    const next = Math.min(max ?? Infinity, Math.max(min, (valid ? number : value) + by));
    setText(String(next));
    void save(next);
  };

  // Si se cierra la vista mientras se escribe, lo escrito se guarda igual.
  const now = useRef(settle);
  now.current = text === null ? () => {} : settle;
  useEffect(() => () => now.current(), []);

  return (
    <div className={`sq-campo${error ? ' sq-campo-error' : ''}`}>
      <label htmlFor={id} className="etiqueta">
        {label}
      </label>
      <div className="sq-numerico">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          className="sq-numerico-valor"
          min={min}
          max={max}
          step={1}
          value={shown}
          aria-invalid={!!error || undefined}
          aria-describedby={`${id}-pie`}
          onChange={({ target }) => {
            setText(target.value);
            setSaved(false);
            setFailure('');
          }}
          onBlur={settle}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
        <button type="button" className="sq-numerico-paso" aria-label={`Restar 1: ${label}`} disabled={valid && number <= min} onClick={() => step(-1)}>
          <Icono name="menos" />
        </button>
        <button type="button" className="sq-numerico-paso" aria-label={`Sumar 1: ${label}`} disabled={valid && max !== undefined && number >= max} onClick={() => step(1)}>
          <Icono name="mas" />
        </button>
      </div>
      <div id={`${id}-pie`} className="sq-campo-pie nota">
        <span role={error ? 'alert' : undefined}>{error || help}</span>
        <span role="status">{saved ? 'Guardado' : ''}</span>
      </div>
    </div>
  );
}
