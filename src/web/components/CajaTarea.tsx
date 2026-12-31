import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';
import './CajaTarea.css';
import { Icono } from './Icono.tsx';

const newKey = () => crypto.randomUUID();

type Props = {
  /** Qué se escribe aquí: es el nombre del campo y lo que dice mientras está vacío. */
  label: string;
  onSend: (text: string, key: string) => Promise<unknown>;
  /** Detiene lo que está en marcha. Con texto escrito, el botón envía. */
  onStop?: () => void;
};

/** La caja de una tarea: la del chat, sin adjuntos ni citas. Si el envío falla, lo escrito se queda. */
export function CajaTarea({ label, onSend, onStop }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  /** Reintentar el mismo texto no lo envía dos veces. */
  const key = useRef(newKey());
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  useLayoutEffect(() => {
    const node = area.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${node.scrollHeight}px`;
  }, [text]);
  async function send(event?: FormEvent) {
    event?.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    setFailure('');
    try {
      await onSend(text.trim(), key.current);
      key.current = newKey();
      setText('');
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    setBusy(false);
  }
  const stops = !!onStop && !text.trim();
  return (
    <form className="sq-caja" onSubmit={send}>
      {failure && (
        <p className="sq-caja-error cuerpo" role="alert">
          {failure}
        </p>
      )}
      <textarea
        ref={area}
        rows={1}
        maxLength={4000}
        aria-label={label}
        placeholder={label}
        value={text}
        readOnly={busy}
        onChange={(event) => {
          key.current = newKey();
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          // En un teclado táctil, Intro es la única forma de cambiar de línea.
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || matchMedia('(pointer: coarse)').matches) return;
          event.preventDefault();
          send();
        }}
      />
      {stops ? (
        <button type="button" className="sq-caja-boton sq-caja-detener" aria-label="Detener" title="Detener" onClick={onStop}>
          <Icono name="detener" />
        </button>
      ) : (
        <button type="submit" className="sq-caja-boton" aria-label="Enviar a la tarea" title="Enviar" disabled={!text.trim() || busy}>
          <Icono name="enviar" size={20} />
        </button>
      )}
    </form>
  );
}
