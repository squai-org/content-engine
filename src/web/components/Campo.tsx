import { type Dispatch, type KeyboardEvent, type SetStateAction, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Guardado } from '../guardado.ts';
import './Campo.css';
import { Etiqueta, helpId } from './Etiqueta.tsx';

type Props = {
  label: string;
  value: string;
  /** Guarda lo escrito. Si falla, el campo lo conserva y dice por qué. */
  onSave: (text: string) => Promise<unknown>;
  /** Dónde se anota mientras tenga algo sin guardar: lo que se haga después con la pieza lo espera. */
  guardado: Guardado;
  /** Dónde queda lo que se escribe, si quien lo usa lo conserva; null mientras el campo muestra lo guardado. */
  borrador?: readonly [string | null, Dispatch<SetStateAction<string | null>>];
  /** `linea`: una sola. `corto`: el mismo campo, que crece si lo escrito no cabe. `largo`: el Cajón de texto del kit. */
  kind?: 'linea' | 'corto' | 'largo';
  /** Lo más que admite la red: se cuenta a la vista. */
  max?: number;
  placeholder?: string;
  /** Sale en la etiqueta, no debajo. */
  help?: string;
  numeric?: boolean;
  disabled?: boolean;
  /** El nombre ya se lee encima: solo queda para quien no lo ve. */
  quiet?: boolean;
};

/** El alto del Cajón de texto: lo menos, lo más y lo que cambia cada flecha. */
const LOW = 96;
const HIGH = 360;
const STEP = 24;

/**
 * Campo del kit que se guarda solo al salir de él. Mientras se escribe, lo que llegue del servidor no lo cambia; y si se
 * cierra lo que lo contiene, lo escrito se guarda igual.
 */
export function Campo({ label, value, onSave, guardado, borrador, kind = 'linea', max, placeholder, help, numeric, disabled, quiet }: Props) {
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  /** Lo que se escribe; null mientras el campo muestra lo guardado. */
  const own = useState<string | null>(null);
  const [text, setText] = borrador ?? own;
  const [state, setState] = useState<'' | 'guardando' | 'guardado'>('');
  const [error, setError] = useState('');
  /** Lo que falló era de lo escrito: si ya no hay nada escrito, tampoco hay fallo. */
  const problem = text === null ? '' : error;
  const now = useRef({ text, value, onSave, setText });
  now.current = { text, value, onSave, setText };
  const saving = useRef<Promise<unknown> | null>(null);
  const shown = text ?? value;

  /** Guarda lo que falte y espera a que termine. */
  const flush = useRef(async (): Promise<void> => {
    // Lo que se escribió mientras se guardaba lo anterior va después.
    if (saving.current) await saving.current.catch(() => {});
    const { text: written, value: saved, onSave: save, setText } = now.current;
    if (written === null) return;
    if (written === saved) return setText(null);
    setState('guardando');
    setError('');
    const run = save(written);
    saving.current = run;
    try {
      await run;
      setText((current) => (current === written ? null : current));
      setState('guardado');
    } catch (failure) {
      setState('');
      setError((failure as Error).message);
      throw failure;
    } finally {
      saving.current = null;
    }
  });
  useEffect(() => {
    const save = flush.current;
    const forget = guardado.track(save);
    return () => {
      forget();
      const { text: written, value: saved, onSave: last } = now.current;
      if (written !== null && written !== saved && !saving.current) last(written).catch(() => {});
    };
  }, [guardado]);

  /** El alto que la persona le dio con la agarradera; sin él, crece con lo escrito. */
  const [height, setHeight] = useState<number | null>(null);
  const grip = useRef<{ y: number; height: number } | null>(null);
  const resize = (next: number) => setHeight(Math.max(LOW, Math.min(HIGH, next)));
  useLayoutEffect(() => {
    const node = area.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${height ?? node.scrollHeight}px`;
  }, [shown, height]);

  const props = {
    id,
    value: shown,
    placeholder,
    readOnly: disabled,
    'aria-invalid': !!problem || undefined,
    'aria-describedby': [helpId(id, help), `${id}-pie`].filter(Boolean).join(' '),
    onChange: ({ target }: { target: HTMLInputElement | HTMLTextAreaElement }) => {
      setText(target.value);
      setState('');
      setError('');
    },
    onBlur: () => void flush.current().catch(() => {}),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      // Escape termina de escribir y guarda; no cierra lo que contiene el campo.
      if (event.key !== 'Escape' && !(event.key === 'Enter' && kind === 'linea' && !event.nativeEvent.isComposing)) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.blur();
      event.currentTarget.closest('dialog')?.focus({ preventScroll: true });
    },
  };
  const over = max !== undefined && shown.length > max;
  return (
    <div className={`sq-campo${problem ? ' sq-campo-error' : ''}`}>
      <Etiqueta field={id} label={label} help={help} className={quiet ? 'sq-chat-oculto' : 'etiqueta'} />
      {kind === 'linea' ? (
        <input type="text" inputMode={numeric ? 'decimal' : undefined} className="sq-campo-caja" {...props} />
      ) : kind === 'corto' ? (
        <textarea ref={area} rows={1} className="sq-campo-caja" {...props} />
      ) : (
        <div className="sq-campo-cajon">
          <textarea ref={area} rows={4} className="sq-campo-largo" {...props} />
          <span
            className="sq-campo-asa"
            role="separator"
            aria-label={`Alto de ${label}`}
            aria-orientation="horizontal"
            aria-valuemin={LOW}
            aria-valuemax={HIGH}
            aria-valuenow={height ?? undefined}
            tabIndex={0}
            onPointerDown={(event) => {
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              grip.current = { y: event.clientY, height: area.current?.offsetHeight ?? LOW };
            }}
            onPointerMove={({ clientY }) => grip.current && resize(grip.current.height + clientY - grip.current.y)}
            onPointerUp={() => (grip.current = null)}
            onPointerCancel={() => (grip.current = null)}
            onKeyDown={(event) => {
              const step = { ArrowUp: -STEP, ArrowDown: STEP }[event.key];
              if (!step) return;
              event.preventDefault();
              resize((area.current?.offsetHeight ?? LOW) + step);
            }}
          />
        </div>
      )}
      <div id={`${id}-pie`} className="sq-campo-pie nota">
        <span role={problem ? 'alert' : undefined}>{problem}</span>
        <span role="status">{state === 'guardando' ? 'Guardando' : state === 'guardado' ? 'Guardado' : ''}</span>
        {max !== undefined && (
          <span className={over ? 'sq-campo-pasado' : undefined}>
            {shown.length} de {max.toLocaleString('es')}
          </span>
        )}
      </div>
    </div>
  );
}
