import { nextRun, type RoutineCard, spokenDate, WEEKDAYS } from '../api.ts';
import { Icono } from './Icono.tsx';
import { Eleccion } from './Selector.tsx';
import { SelectorHora } from './SelectorHora.tsx';
import './Rutina.css';

/** Los días y la hora elegidos; `time` es null mientras lo escrito no es una hora. */
export type Rhythm = { days: number[]; time: string | null };

/** La semana, desde el lunes. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

type Props = { routine: RoutineCard; value: Rhythm; onChange: (value: Rhythm) => void };

/** Una rutina por confirmar: para qué es, y sus días y su hora, que se pueden corregir viendo cuándo correrá. */
export function Rutina({ routine: { profile, goal, timezone, enabled }, value: { days, time }, onChange }: Props) {
  const next = time ? nextRun(days, time, new Date(), timezone) : null;
  return (
    <div className="sq-rutina">
      <dl className="cuerpo">
        <dt>Perfil</dt>
        <dd>{profile}</dd>
        <dt>Objetivo</dt>
        <dd>{goal}</dd>
      </dl>
      <Eleccion label="Días">
        <div className="sq-rutina-dias" role="group" aria-label="Días">
          {WEEK.map((day) => {
            const on = days.includes(day);
            return (
              <button key={day} type="button" className="sq-rutina-dia" aria-pressed={on} onClick={() => onChange({ days: on ? days.filter((other) => other !== day) : [...days, day], time })}>
                {on && <Icono name="check" size={16} />}
                {WEEKDAYS[day]}
              </button>
            );
          })}
        </div>
      </Eleccion>
      <SelectorHora label="Hora" zone={timezone} required value={time} onChange={(picked) => onChange({ days, time: picked })} onInvalid={() => onChange({ days, time: null })} />
      <p className="cuerpo" role="status">
        {!days.length ? 'Elige al menos un día.' : !next ? 'Elige la hora.' : enabled ? `Próxima ejecución: ${spokenDate(next.toISOString(), timezone)}.` : 'Está en pausa: no corre hasta que la reanudes.'}
      </p>
    </div>
  );
}
