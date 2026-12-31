/**
 * Las rutinas de un perfil (#215): cuándo trabaja el coordinador por su cuenta y con qué objetivo. No fijan cuánto se
 * publica, que es de la estrategia, ni cuándo sale una pieza, que es de la agenda. Correrlas es de `routine-runs.ts`.
 */
import type { Context } from './context.ts';
import { InputError, isTime, nextRun, type Routine, type RoutineCard, type RoutineView, slug, spokenDate, spokenRhythm, withoutAccents } from './domain.ts';
import type { ActionKind } from './proposals.ts';

const MAX_NAME = 60;
const MAX_GOAL = 1000;
const MAX_ROUTINES = 10;
/** Los días como los nombra el agente, en el orden de `Date.getDay()`. */
export const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];

type Settings = Pick<Routine, 'name' | 'goal' | 'days' | 'time'>;

export function view(ctx: Context, { id, name, goal, days, time, enabled, conversation_id }: Routine): RoutineView {
  const { timezone } = ctx.config;
  const next = enabled ? nextRun(days, time, ctx.now(), timezone) : null;
  return { id, name, goal, days, time, enabled, conversation_id, timezone, next_at: next?.toISOString() ?? null };
}

export const list = (ctx: Context, profile: string): RoutineView[] => ctx.store.routines.list(profile).map((routine) => view(ctx, routine));

function own(ctx: Context, profile: string, id: unknown): Routine {
  const found = ctx.store.routines.get(profile, String(id));
  if (!found) throw new InputError('No existe esa rutina en este perfil.', 404);
  return found;
}

/** Pausarla o reanudarla dos veces deja lo mismo. */
export function enable(ctx: Context, profile: string, id: string, enabled: boolean): RoutineView {
  own(ctx, profile, id);
  ctx.store.routines.enable(id, enabled);
  return view(ctx, own(ctx, profile, id));
}

function words(value: unknown, what: string, max: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new InputError(`Falta ${what} de la rutina.`);
  if (text.length > max) throw new InputError(`Usa hasta ${max} caracteres para ${what} de la rutina.`);
  return text;
}

function rhythm(days: unknown, time: unknown): Pick<Settings, 'days' | 'time'> {
  const valid = Array.isArray(days) && days.length > 0 && days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  if (!valid) throw new InputError('Elige al menos un día para la rutina.');
  if (!isTime(time)) throw new InputError('La hora de la rutina va como HH:MM.');
  return { days: [...new Set(days as number[])].sort((a, b) => a - b), time };
}

/** Dos rutinas iguales de un perfil traerían la misma propuesta dos veces. */
function requireNew(ctx: Context, profile: string, name: string, id: string | null): void {
  const routines = ctx.store.routines.list(profile).filter((routine) => routine.id !== id);
  if (routines.some((routine) => slug(routine.name) === slug(name))) throw new InputError(`Ya hay una rutina «${name}» en este perfil: cámbiala en lugar de crear otra.`, 409);
  if (!id && routines.length >= MAX_ROUTINES) throw new InputError(`Un perfil admite hasta ${MAX_ROUTINES} rutinas.`, 409);
}

/** Lo que vio quien confirma, sin lo que cambia solo al correr. */
const print = ({ name, goal, days, time, enabled }: Routine) => JSON.stringify([name, goal, days, time, enabled]);
const versionOf = (ctx: Context, profile: string, { id }: { id: string | null }) => {
  const routine = id && ctx.store.routines.get(profile, id);
  return routine ? print(routine) : null;
};

const upcoming = ({ next_at, timezone }: RoutineView) =>
  next_at ? `Próxima ejecución: ${spokenDate(next_at, timezone)} (${timezone}).` : 'Está en pausa: no corre hasta que la reanudes.';

const EFFECT = 'Solo cambia cuándo te trae una propuesta el coordinador. No publica ni mueve tu agenda.';

/** Crear una rutina o cambiarla. La persona puede corregir los días y la hora en la tarjeta antes de confirmar. */
export const saveRoutine: ActionKind<Settings & { profile: string; id: string | null }> = {
  prepare(ctx, profile, { rutina, nombre, objetivo, dias, hora }) {
    const before = rutina ? own(ctx, profile, rutina) : null;
    const id = before?.id ?? null;
    const name = words(nombre || before?.name, 'el nombre', MAX_NAME);
    const goal = words(objetivo || before?.goal, 'el objetivo', MAX_GOAL);
    const named = Array.isArray(dias) ? dias.map((day) => DAY_NAMES.indexOf(withoutAccents(String(day)).toLowerCase())) : [];
    const when = rhythm(named.length ? named : before?.days, hora || before?.time);
    requireNew(ctx, profile, name, id);
    const enabled = before?.enabled ?? true;
    const routine: RoutineCard = { profile: ctx.store.getProfile(profile)?.name ?? profile, name, goal, ...when, timezone: ctx.config.timezone, enabled };
    return {
      payload: { profile, id, name, goal, ...when },
      target: `rutina:${id ?? slug(name)}`,
      summary: {
        title: before ? `Cambiar la rutina «${before.name}»` : `Crear la rutina «${name}»`,
        detail: before ? `Ahora: ${spokenRhythm(before.days, before.time)}. ${EFFECT}` : EFFECT,
        short: goal,
        confirm: before ? 'Guardar cambios' : 'Activar rutina',
        routine,
      },
    };
  },
  version: versionOf,
  choose(payload, choice) {
    const { days, time } = (choice ?? {}) as Record<string, unknown>;
    return { ...payload, ...rhythm(days, time) };
  },
  // El ritmo pudo cambiarse en la tarjeta: el que quedó lo dice el resultado.
  standing: (ctx, profile, { name, goal }, { outcome }) =>
    ctx.store.routines.list(profile).some((routine) => routine.name === name && routine.goal === goal && outcome?.includes(spokenRhythm(routine.days, routine.time))) ? 'vigente' : 'corregida',
  run(ctx, { profile, id, ...settings }) {
    requireNew(ctx, profile, settings.name, id);
    if (id) ctx.store.routines.change(id, settings);
    const saved = view(ctx, own(ctx, profile, id ?? ctx.store.routines.create(profile, settings)));
    return `${id ? 'La rutina cambió' : 'La rutina está activa'}. ${spokenRhythm(saved.days, saved.time)}. ${upcoming(saved)}`;
  },
};

export const switchRoutine: ActionKind<{ profile: string; id: string; enabled: boolean }> = {
  prepare(ctx, profile, { rutina, estado }) {
    const { id, name, goal, days, time, enabled: now } = own(ctx, profile, rutina);
    const enabled = estado === 'activa';
    if (now === enabled) throw new InputError(`La rutina «${name}» ya está ${now ? 'activa' : 'en pausa'}.`, 409);
    const next = nextRun(days, time, ctx.now(), ctx.config.timezone);
    return {
      payload: { profile, id, enabled },
      target: `rutina:${id}`,
      summary: {
        title: `${enabled ? 'Reanudar' : 'Pausar'} la rutina «${name}»`,
        detail: enabled && next
          ? `${goal} Volverá ${spokenDate(next.toISOString(), ctx.config.timezone)} (${ctx.config.timezone}).`
          : 'El coordinador deja de traerte esta propuesta. Lo que ya encargaste y tu agenda siguen igual.',
        short: enabled && next ? `Volverá ${spokenDate(next.toISOString(), ctx.config.timezone)}.` : 'Deja de traerte esta propuesta.',
        confirm: enabled ? 'Reanudar' : 'Pausar',
      },
    };
  },
  version: versionOf,
  standing: (ctx, profile, { id, enabled }) => (ctx.store.routines.get(profile, id)?.enabled === enabled ? 'vigente' : 'corregida'),
  run(ctx, { profile, id, enabled }) {
    const routine = enable(ctx, profile, id, enabled);
    return enabled ? `Rutina reanudada. ${upcoming(routine)}` : 'Rutina en pausa. Puedes reanudarla desde la Biblioteca o pedirlo en el chat.';
  },
};
