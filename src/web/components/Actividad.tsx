import { useEffect, useId, useState } from 'react';
import type { Activity, ActivityStep } from '../api.ts';
import { Markdown } from '../ui.tsx';
import { closeMarkdown, spent } from '../writing.ts';
import { Icono } from './Icono.tsx';
import { Progreso } from './Progreso.tsx';
import './Actividad.css';

/** Los segundos del servidor, contados aquí entre un aviso y otro. */
export function useElapsed(seconds: number, live: boolean): number {
  const [count, setCount] = useState({ since: seconds, more: 0 });
  useEffect(() => {
    if (!live) return;
    const start = performance.now();
    const timer = setInterval(() => setCount({ since: seconds, more: Math.floor((performance.now() - start) / 1000) }), 1000);
    return () => clearInterval(timer);
  }, [seconds, live]);
  return count.since === seconds ? seconds + count.more : seconds;
}

/**
 * Lo que ya hizo, en el orden en que pasó: lo que dijo y los pasos que dio, con lo que encontró. El que está en curso se lee
 * arriba. `notes` llega después, de quien escribió un texto que se encargó aquí.
 */
export function Hecho({ steps, notes = [] }: { steps: ActivityStep[]; notes?: string[] }) {
  const over = steps.filter(({ status }) => status !== 'en-curso');
  if (!over.length && !notes.length) return null;
  return (
    <ul className="sq-actividad-hecho cuerpo" aria-label="Lo que hizo">
      {over.map(({ id, text, status }) =>
        status === 'nota' ? (
          <li key={id} className="sq-actividad-nota">
            {text}
          </li>
        ) : (
          <li key={id} className={status === 'fallido' ? 'sq-actividad-fallido' : undefined}>
            <Icono name={status === 'fallido' ? 'alerta' : 'check'} />
            {text}
          </li>
        ),
      )}
      {notes.map((note, index) => (
        <li key={`nota-${index}`} className="sq-actividad-nota">
          {note}
        </li>
      ))}
    </ul>
  );
}

type Props = { activity: Activity; status: 'pendiente' | 'respondido' | 'fallido'; notes?: string[] };

/**
 * El trabajo de la IA, separado de su respuesta: en vivo mientras espera, cerrado en una línea cuando ya hay respuesta y con
 * el punto en que quedó si no la hubo. Los pasos se recogen con la primera palabra de la respuesta. Quien usa un lector oye
 * solo qué hace ahora; lo demás lo recorre si quiere.
 */
export function Actividad({ activity: { now, steps, text, seconds }, status, notes }: Props) {
  const live = status === 'pendiente';
  const elapsed = useElapsed(seconds, live);
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (status === 'respondido') {
    if (!steps.length && !notes?.length) return null;
    return (
      <div className="sq-actividad" aria-live="off">
        <button type="button" className="sq-actividad-abrir" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
          Trabajó {spent(Math.max(seconds, 1))}
          <Icono name="abajo" />
        </button>
        <div className="sq-actividad-raya" />
        <div id={panel} hidden={!open}>
          {open && <Hecho steps={steps} notes={notes} />}
        </div>
      </div>
    );
  }
  return (
    <div className="sq-actividad" aria-live="off">
      <div className="sq-actividad-ahora cuerpo">
        <p role={live ? 'status' : undefined}>{live ? now : `Detenido en: ${now}`}</p>
        {elapsed > 0 && (
          <span className="sq-actividad-tiempo" aria-hidden={live}>
            {spent(elapsed)}
          </span>
        )}
      </div>
      {live ? <Progreso /> : <div className="sq-actividad-raya" />}
      {!text && <Hecho steps={steps} />}
    </div>
  );
}

/** La respuesta mientras se escribe. Con movimiento reducido aparece completa, cuando se guarda. */
export function Escribiendo({ text }: { text: string }) {
  if (!text || matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  return (
    <div className="sq-chat-mensaje sq-chat-de-coordinador sq-chat-escribiendo" aria-busy="true">
      <span className="sq-chat-oculto">Coordinador:</span>
      <Markdown source={closeMarkdown(text)} />
    </div>
  );
}
