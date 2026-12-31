import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, type Hook, type PlannerProfiles, type Planning, type PLANNING_NUMBERS, type Profile, WEEKDAYS } from '../api.ts';
import { useCarga } from '../carga.ts';
import { Acordeon } from './Acordeon.tsx';
import { Ajuste, Grupo, Hallado, useGuardar } from './Ajuste.tsx';
import './AjustesPlanificacion.css';
import { Boton } from './Boton.tsx';
import { CampoNumero } from './CampoNumero.tsx';
import { Carga } from './Carga.tsx';
import { Icono } from './Icono.tsx';
import { Interruptor } from './Interruptor.tsx';
import { Selector } from './Selector.tsx';
import { SelectorHora } from './SelectorHora.tsx';

/** Los números que casi nadie cambia. */
export const AVANZADOS: { key: (typeof PLANNING_NUMBERS)[number]; label: string; help: string }[] = [
  { key: 'max_pieces', label: 'Máximo de piezas', help: 'Tope por planificación, aunque la estrategia pida más.' },
  { key: 'recent_titles', label: 'Títulos recientes', help: 'Cuántos recibe el planner para no repetirlos.' },
  { key: 'piece_slots', label: 'Huecos por pieza', help: 'Cuántos horarios libres recibe para ubicar una pieza que nace del material.' },
  { key: 'performance_days', label: 'Días del rendimiento', help: 'Cuántos días mira hacia atrás el rendimiento reciente.' },
  { key: 'performance_ranking', label: 'Mejores y peores', help: 'Cuántas piezas van en cada lista del rendimiento.' },
  { key: 'performance_min_sample', label: 'Muestra mínima', help: 'Con menos piezas medidas, el rendimiento avisa que la muestra es chica.' },
  { key: 'report_days', label: 'Días del informe', help: 'Cuántos días mira hacia atrás el informe semanal.' },
];

/** La semana, desde el lunes. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
type Slot = Planning['slots'][number];
const sameSlot = (one: Slot, other: Slot) => one.weekday === other.weekday && one.time === other.time;
const byWeek = (one: Slot, other: Slot) => WEEK.indexOf(one.weekday) - WEEK.indexOf(other.weekday) || one.time.localeCompare(other.time);
/** «los domingos», «los lunes». */
const every = (weekday: number) => `los ${WEEKDAYS[weekday].toLowerCase().replace(/o$/, 'os')}`;

/** Qué hace «Planear cada semana» en este perfil, y por qué no se puede cambiar. */
function rhythm({ profiles, options }: PlannerProfiles, hook: Hook | undefined, profile: string) {
  const active = options.some(({ id }) => id === profile);
  const chosen = profiles.filter((id) => options.some((option) => option.id === id));
  const on = active && chosen.includes(profile);
  if (!active) return { on, locked: true, detail: 'Conecta una cuenta para planearlo.' };
  if (on && chosen.length === 1) return { on, locked: true, detail: 'Es el único que se planea. Activa otro perfil para apagarlo.' };
  if (!hook?.enabled) return { on, locked: false, detail: 'La parrilla semanal está apagada en Automatización.' };
  return { on, locked: false, detail: `Propone ideas ${every(hook.weekday ?? 0)} a las ${hook.time}.` };
}

type Props = { profile: Profile; timezone: string };

/** Cuánto y cuándo planea un perfil. Cada cambio se guarda solo. */
export function AjustesPlanificacion({ profile, timezone }: Props) {
  const found = useContext(Hallado);
  const path = `/profiles/${profile.id}/planning`;
  const { active } = profile;
  const load = useCallback(async () => {
    const [planning, planner, hooks] = await Promise.all([api<Planning>(path), api<PlannerProfiles>('/planner'), api<Hook[]>('/hooks')]);
    return { planning, planner, weekly: hooks.find(({ action }) => action === 'plan') };
    // Al conectar o desconectar su cuenta cambia si se puede planear.
  }, [path, active]);
  const { value, error, retry, set } = useCarga(load);
  const { save, failed } = useGuardar();
  const [slot, setSlot] = useState<Slot | null>(null);
  const [repeated, setRepeated] = useState(false);
  const adding = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  /** Lo último que respondió el servidor, y el guardado en curso: cada cambio sale después del anterior y sobre lo que dejó. */
  const latest = useRef<Planning | null>(null);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  if (value && !latest.current) latest.current = value.planning;

  // El botón vuelve al cerrar el alta de una hora, y el foco con él.
  useEffect(() => {
    if (!slot && back.current) adding.current?.focus();
    back.current = false;
  }, [slot]);

  if (!value) {
    return (
      <Grupo title="Planificación">
        <Carga label="Cargando la planificación" error={error} onRetry={retry} shape="ajustes" />
      </Grupo>
    );
  }
  const { planning, planner, weekly } = value;

  const change = (next: (current: Planning) => Partial<Planning>) => {
    const run = saving.current.then(async () => {
      const current = latest.current as Planning;
      const planning = await api<Planning>(path, 'PUT', { ...current, ...next(current) });
      latest.current = planning;
      set((now) => ({ ...now, planning }));
    });
    saving.current = run.catch(() => {});
    return run;
  };
  const saveSlots = (next: (slots: Slot[]) => Slot[]) => save('horarios', () => change(({ slots }) => ({ slots: next(slots) })));
  const choose = (next: Slot) => {
    setSlot(next);
    setRepeated(false);
  };
  const close = () => {
    back.current = true;
    setSlot(null);
    setRepeated(false);
  };
  const add = (entry: Slot) => {
    if (latest.current?.slots.some((other) => sameSlot(entry, other))) return setRepeated(true);
    close();
    void saveSlots((slots) => (slots.some((other) => sameSlot(entry, other)) ? slots : [...slots, entry]));
  };
  const remove = (entry: Slot) => {
    // El botón desaparece con su hora: el foco sigue en la fila.
    adding.current?.focus();
    void saveSlots((slots) => slots.filter((other) => !sameSlot(entry, other)));
  };

  const plan = rhythm(planner, weekly, profile.id);
  const toggle = (on: boolean) =>
    save('planear', async () => {
      const others = planner.profiles.filter((id) => id !== profile.id && planner.options.some((option) => option.id === id));
      const next = await api<PlannerProfiles>('/planner', 'PUT', { profiles: on ? [...others, profile.id] : others });
      set((now) => ({ ...now, planner: next }));
    });

  return (
    <>
      <Grupo title="Planificación">
        <Ajuste name="Planear cada semana" detail={plan.detail} error={failed('planear')}>
          <Interruptor label="Planear cada semana" on={plan.on} disabled={plan.locked} onChange={toggle} />
        </Ajuste>
        <CampoNumero label="Piezas por semana" help="Cuántas ideas propone el planner si la estrategia no dice otra cosa." value={planning.pieces} max={planning.max_pieces} onSave={(pieces) => change(() => ({ pieces }))} />
        <Ajuste name="Horarios de publicación" detail="El planner los prefiere y «Siguiente libre» los usa al programar una pieza." error={failed('horarios')}>
          {!slot && (
            <Boton ref={adding} onClick={() => choose({ weekday: 1, time: '12:00' })}>
              <Icono name="mas" />
              Agregar hora
            </Boton>
          )}
        </Ajuste>
        {slot && (
          <div className="sq-horarios-nuevo">
            <Selector label="Día" value={String(slot.weekday)} options={WEEK.map((day) => ({ value: String(day), label: WEEKDAYS[day] }))} onChange={(day) => choose({ ...slot, weekday: Number(day) })} />
            <SelectorHora compact required label="Hora" zone={timezone} value={slot.time} onChange={(time) => time && choose({ ...slot, time })} />
            <Boton tone="principal" onClick={() => add(slot)}>
              Agregar
            </Boton>
            <Boton tone="texto" onClick={close}>
              Cancelar
            </Boton>
            <p className="nota" role="status">
              {repeated ? 'Esa hora ya está en la lista.' : ''}
            </p>
          </div>
        )}
        {planning.slots.length > 0 ? (
          <ul className="sq-horarios" aria-label="Horarios de publicación">
            {[...planning.slots].sort(byWeek).map((entry) => {
              const name = `${WEEKDAYS[entry.weekday]}, ${entry.time}`;
              return (
                <li key={name} className="cuerpo">
                  <span>{name}</span>
                  <button type="button" className="sq-horario-quitar" aria-label={`Quitar ${name}`} data-ayuda={`Quitar ${name}`} onClick={() => remove(entry)}>
                    <Icono name="cerrar" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="cuerpo sq-horarios-ninguno">Sin horarios.</p>
        )}
      </Grupo>
      <Acordeon key={found} title="Detalles avanzados" opened={AVANZADOS.some(({ label }) => label === found)}>
        {AVANZADOS.map(({ key, label, help }) => (
          <CampoNumero key={key} label={label} help={help} value={planning[key]} onSave={(number) => change(() => ({ [key]: number }))} />
        ))}
      </Acordeon>
    </>
  );
}
