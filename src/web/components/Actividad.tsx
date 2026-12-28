import { type ReactNode, useEffect, useId, useState } from 'react';
import type { Activity, ActivityStep } from '../api.ts';
import { Markdown } from '../ui.tsx';
import { closeMarkdown, spent } from '../writing.ts';
import { Icono } from './Icono.tsx';
import { Progreso } from './Progreso.tsx';
import './Actividad.css';

/** Los segundos del servidor, contados aquí entre un aviso y otro. */
function useElapsed(seconds: number, live: boolean): number {
  const [count, setCount] = useState({ since: seconds, more: 0 });
  useEffect(() => {
    if (!live) return;
    const start = performance.now();
    const timer = setInterval(() => setCount({ since: seconds, more: Math.floor((performance.now() - start) / 1000) }), 1000);
    return () => clearInterval(timer);
  }, [seconds, live]);
  return count.since === seconds ? seconds + count.more : seconds;
}

/** Los pasos que ya terminaron, con lo que encontraron. El que está en curso se lee arriba. */
function Pasos({ steps }: { steps: ActivityStep[] }) {
  const over = steps.filter(({ status }) => status !== 'en-curso');
  if (!over.length) return null;
  return (
    <ul className="sq-actividad-pasos cuerpo" aria-label="Pasos">
      {over.map(({ id, text, status }) => (
        <li key={id} className={status === 'fallido' ? 'sq-actividad-fallido' : undefined}>
          <Icono name={status === 'fallido' ? 'alerta' : 'check'} />
          {text}
        </li>
      ))}
    </ul>
  );
}

const Razones = ({ thoughts }: { thoughts: string[] }) => (
  <div className="sq-actividad-razones cuerpo">
    {thoughts.map((thought, index) => (
      <p key={index}>{thought}</p>
    ))}
  </div>
);

/** Algo que se abre y se cierra. `peek` es lo que asoma mientras está cerrado. */
function Plegable({ label, peek, children }: { label: (open: boolean) => string; peek?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <>
      <button type="button" className="sq-chat-ver" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
        {label(open)}
        <Icono name="abajo" size={14} />
      </button>
      {!open && peek}
      <div id={panel} className="sq-actividad-detalle" hidden={!open}>
        {open && children}
      </div>
    </>
  );
}

const Razonamiento = ({ thoughts, live }: { thoughts: string[]; live: boolean }) =>
  thoughts.length > 0 && (
    <Plegable
      label={(open) => (open ? 'Ocultar el razonamiento' : 'Ver el razonamiento')}
      peek={
        live && (
          <div className="sq-actividad-asomo cuerpo" aria-hidden="true">
            <p>{thoughts.at(-1)}</p>
          </div>
        )
      }
    >
      <Razones thoughts={thoughts} />
    </Plegable>
  );

type Props = { activity: Activity; status: 'pendiente' | 'respondido' | 'fallido' };

/**
 * Cómo se responde un mensaje: en vivo mientras espera, plegado cuando ya hay respuesta y con el punto en que quedó si no la
 * hubo. Quien usa un lector oye solo qué hace ahora; lo demás lo recorre si quiere.
 */
export function Actividad({ activity: { now, steps, thoughts, text, seconds }, status }: Props) {
  const live = status === 'pendiente';
  const elapsed = useElapsed(seconds, live);
  if (status === 'respondido') {
    if (!steps.length && !thoughts.length) return null;
    const what = steps.length ? `${steps.length} ${steps.length === 1 ? 'paso' : 'pasos'}` : 'Razonamiento';
    return (
      <div className="sq-actividad" aria-live="off">
        <Plegable label={() => (seconds ? `${what} en ${spent(seconds)}` : what)}>
          <Pasos steps={steps} />
          {thoughts.length > 0 && <Razones thoughts={thoughts} />}
        </Plegable>
      </div>
    );
  }
  return (
    <div className="sq-actividad" aria-live="off">
      <div className="sq-actividad-ahora cuerpo">
        <p role={live ? 'status' : undefined}>{live ? now : `Quedó en: ${now}`}</p>
        {live && elapsed > 0 && (
          <span className="sq-actividad-tiempo nota" aria-hidden="true">
            {spent(elapsed)}
          </span>
        )}
      </div>
      {live && <Progreso />}
      <Pasos steps={steps} />
      <Razonamiento thoughts={thoughts} live={live && !text} />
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
