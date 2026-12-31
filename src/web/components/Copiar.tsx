import { useEffect, useRef, useState } from 'react';
import { Boton } from './Boton.tsx';
import { Icono } from './Icono.tsx';

/** Copia un texto y dice que lo hizo. */
export function Copiar({ text, label, disabled }: { text: string; /** Qué se copia, para quien no lo ve. */ label: string; disabled?: boolean }) {
  const [state, setState] = useState<'' | 'copiado' | 'fallo'>('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const say = (next: 'copiado' | 'fallo') => {
    setState(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(''), 2000);
  };
  const done = state === 'copiado';
  return (
    <>
      <Boton
        aria-label={`Copiar ${label}`}
        disabled={disabled}
        onClick={() =>
          navigator.clipboard.writeText(text).then(
            () => say('copiado'),
            () => say('fallo'),
          )
        }
      >
        <Icono name={done ? 'check' : 'copiar'} />
        {done ? 'Copiado' : state ? 'No se pudo' : 'Copiar'}
      </Boton>
      <span className="sq-chat-oculto" role="status">
        {done ? 'Copiado' : state ? 'No se pudo copiar' : ''}
      </span>
    </>
  );
}
