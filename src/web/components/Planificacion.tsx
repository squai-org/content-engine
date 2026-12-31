import { useEffect, useRef, useState } from 'react';
import { api, type Planning, type PLANNING_NUMBERS, type ProfileIdentity, WEEKDAYS } from '../api.ts';
import { Boton } from './Boton.tsx';
import { BotonIcono } from './BotonIcono.tsx';
import { Carga } from './Carga.tsx';
import { CampoNumero } from './CampoNumero.tsx';
import { Icono } from './Icono.tsx';
import { Mensaje } from './Mensaje.tsx';
import './Planificacion.css';
import { Eleccion, Selector } from './Selector.tsx';
import { SelectorHora } from './SelectorHora.tsx';

type NumberKey = 'pieces' | (typeof PLANNING_NUMBERS)[number];

/** Los números de la planificación, por lo que cambian. */
const GROUPS: { title: string; numbers: { key: NumberKey; label: string; help: string }[] }[] = [
  {
    title: 'Piezas',
    numbers: [
      { key: 'pieces', label: 'Piezas por semana', help: 'Cuántas ideas propone el planner si la estrategia no dice otra cosa.' },
      { key: 'max_pieces', label: 'Máximo de piezas', help: 'Tope por planificación, aunque la estrategia pida más.' },
      { key: 'recent_titles', label: 'Títulos recientes', help: 'Cuántos recibe el planner para no repetirlos.' },
      { key: 'piece_slots', label: 'Huecos por pieza', help: 'Cuántos horarios libres recibe para ubicar una pieza que nace del material.' },
    ],
  },
  {
    title: 'Rendimiento e informe',
    numbers: [
      { key: 'performance_days', label: 'Días del rendimiento', help: 'Cuántos días mira hacia atrás el rendimiento reciente.' },
      { key: 'performance_ranking', label: 'Mejores y peores', help: 'Cuántas piezas van en cada lista del rendimiento.' },
      { key: 'performance_min_sample', label: 'Muestra mínima', help: 'Con menos piezas medidas, el rendimiento avisa que la muestra es chica.' },
      { key: 'report_days', label: 'Días del informe', help: 'Cuántos días mira hacia atrás el informe semanal.' },
    ],
  },
];

/** La semana, desde el lunes. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
type Slot = Planning['slots'][number];
const sameSlot = (one: Slot, other: Slot) => one.weekday === other.weekday && one.time === other.time;

type Props = { profile: ProfileIdentity; timezone: string; onSaved?: () => void };

/** Cuántas piezas planifica un perfil, en qué horarios, y los números del planner y del análisis. Cada cambio se guarda solo. */
export function Planificacion({ profile, timezone, onSaved }: Props) {
  const path = `/profiles/${profile.id}/planning`;
  const [planning, setPlanning] = useState<Planning | null>(null);
  const [slot, setSlot] = useState<Slot>({ weekday: 1, time: '12:00' });
  const [error, setError] = useState('');
  const [problem, setProblem] = useState('');
  const [repeated, setRepeated] = useState(false);
  const adding = useRef<HTMLButtonElement>(null);
  /** Lo último que respondió el servidor, y el guardado en curso: cada cambio sale después del anterior y sobre lo que dejó. */
  const latest = useRef<Planning | null>(null);
  const saving = useRef<Promise<unknown>>(Promise.resolve());

  const show = (next: Planning) => {
    latest.current = next;
    setPlanning(next);
  };
  const load = () => {
    setError('');
    api<Planning>(path).then(show, (failure: Error) => setError(failure.message));
  };
  useEffect(load, [path]);

  const save = (change: (current: Planning) => Partial<Planning>) => {
    const run = saving.current.then(async () => {
      const current = latest.current as Planning;
      show(await api<Planning>(path, 'PUT', { ...current, ...change(current) }));
      onSaved?.();
    });
    saving.current = run.catch(() => {});
    return run;
  };
  const saveSlots = (change: (slots: Slot[]) => Slot[]) => {
    setProblem('');
    save(({ slots }) => ({ slots: change(slots) })).catch((failure: Error) => setProblem(failure.message));
  };

  const choose = (next: Slot) => {
    setSlot(next);
    setRepeated(false);
  };
  const add = () => {
    const taken = (slots: Slot[] = []) => slots.some((other) => sameSlot(slot, other));
    setRepeated(taken(latest.current?.slots));
    // Dos toques seguidos no lo agregan dos veces.
    if (!taken(latest.current?.slots)) saveSlots((slots) => (taken(slots) ? slots : [...slots, slot]));
  };
  const remove = (entry: Slot) => {
    setRepeated(false);
    // El botón desaparece con su fila: el foco sigue en la sección.
    adding.current?.focus();
    saveSlots((slots) => slots.filter((other) => !sameSlot(entry, other)));
  };

  if (error) return <Mensaje tone="error" action={{ label: 'Reintentar', onAct: load }}>{error}</Mensaje>;
  if (!planning) return <Carga label="Cargando la planificación" shape="campos" />;

  return (
    <div className="sq-planificacion">
      {GROUPS.map(({ title, numbers }) => (
        <section key={title} className="sq-planificacion-grupo" aria-label={title}>
          <h3 className="subtitulo">{title}</h3>
          <div className="sq-planificacion-campos">
            {numbers.map(({ key, label, help }) => (
              <CampoNumero key={key} label={label} help={help} value={planning[key]} max={key === 'pieces' ? planning.max_pieces : undefined} onSave={(value) => save(() => ({ [key]: value }))} />
            ))}
          </div>
        </section>
      ))}
      <section className="sq-planificacion-grupo" aria-label="Horarios de publicación">
        <h3 className="subtitulo">Horarios de publicación</h3>
        <p className="cuerpo sq-planificacion-apoyo">El planner los prefiere y «Siguiente libre» los usa al programar una pieza.</p>
        {problem && <Mensaje tone="error">{problem}</Mensaje>}
        {planning.slots.length > 0 ? (
          <ul className="sq-planificacion-horarios">
            {planning.slots.map((entry) => (
              <li key={`${entry.weekday}-${entry.time}`} className="cuerpo-grande">
                <span>
                  {WEEKDAYS[entry.weekday]}, {entry.time}
                </span>
                <BotonIcono icon="borrar" label={`Quitar ${WEEKDAYS[entry.weekday]}, ${entry.time}`} onClick={() => remove(entry)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="cuerpo sq-planificacion-apoyo">Sin horarios.</p>
        )}
        <div className="sq-planificacion-nuevo">
          <Eleccion label="Día">
            <Selector label="Día" value={String(slot.weekday)} options={WEEK.map((day) => ({ value: String(day), label: WEEKDAYS[day] }))} onChange={(day) => choose({ ...slot, weekday: Number(day) })} />
          </Eleccion>
          <SelectorHora required label="Hora" zone={timezone} value={slot.time} onChange={(time) => time && choose({ ...slot, time })} />
          <Boton ref={adding} onClick={add}>
            <Icono name="mas" />
            Agregar horario
          </Boton>
        </div>
        <p className="nota sq-planificacion-apoyo" role="status">{repeated ? 'Ese horario ya está en la lista.' : ''}</p>
      </section>
    </div>
  );
}
