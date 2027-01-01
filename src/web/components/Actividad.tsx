import { type ReactNode, useEffect, useId, useState } from 'react';
import type { Activity, ActivityStep, WorkHelper } from '../api.ts';
import { Markdown } from '../ui.tsx';
import { closeMarkdown, spent } from '../writing.ts';
import { Icono } from './Icono.tsx';
import { Giro, Progreso } from './Progreso.tsx';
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

type Hechos = {
  steps: ActivityStep[];
  /** Llega después, de quien escribió un texto que se encargó aquí. */
  notes?: string[];
  /** Quienes ayudaron. Cada uno es una línea más, que se abre por dentro. */
  helpers?: WorkHelper[];
  onHelper?: (id: string) => void;
};

const HELPER_ICON: Record<WorkHelper['status'], ReactNode> = {
  'en-curso': <Giro />,
  hecho: <Icono name="check" />,
  fallido: <Icono name="alerta" />,
  detenido: <Icono name="detener" />,
};

/** Alguien que ayudó: cómo va y cuánto lleva o tardó. */
function Ayuda({ helper: { id, title, status, now, seconds }, onOpen }: { helper: WorkHelper; onOpen?: (id: string) => void }) {
  const live = status === 'en-curso';
  const elapsed = useElapsed(seconds, live);
  return (
    <li className={status === 'fallido' ? 'sq-actividad-fallido' : undefined}>
      <button type="button" className="sq-actividad-ayuda" onClick={() => onOpen?.(id)}>
        {HELPER_ICON[status]}
        <span>
          <span className="sq-actividad-quien">{title}</span>
          {live && now && `: ${now}`}
        </span>
        <span className="sq-actividad-tiempo" aria-hidden={live}>{spent(elapsed)}</span>
        <Icono name="derecha" />
      </button>
    </li>
  );
}

/**
 * Lo que ya hizo, en el orden en que pasó: lo que dijo y los pasos que dio, con lo que encontró. El que está en curso se lee
 * arriba.
 */
export function Hecho({ steps, notes = [], helpers = [], onHelper }: Hechos) {
  const over = steps.filter(({ status }) => status !== 'en-curso');
  if (!over.length && !notes.length && !helpers.length) return null;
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
      {helpers.map((helper) => <Ayuda key={helper.id} helper={helper} onOpen={onHelper} />)}
    </ul>
  );
}

/** El trabajo ya cerrado, en una línea que se abre, y la raya que lo separa de lo que contestó. */
export function Trabajado({ seconds, ...done }: Hechos & { seconds: number }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const { steps, notes, helpers } = done;
  if (!steps.length && !notes?.length && !helpers?.length) return null;
  return (
    <div className="sq-actividad" aria-live="off">
      <button type="button" className="sq-actividad-abrir" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
        Trabajó {spent(Math.max(seconds, 1))}
        {!!helpers?.length && ` con ${helpers.length === 1 ? '1 subagente' : `${helpers.length} subagentes`}`}
        <Icono name="abajo" />
      </button>
      <div className="sq-actividad-raya" />
      <div id={panel} hidden={!open}>
        {open && <Hecho {...done} />}
      </div>
    </div>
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
  if (status === 'respondido') return <Trabajado seconds={seconds} steps={steps} notes={notes} />;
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
