/** El reloj de las rutinas: a su hora le pide al coordinador, y solo a él, una intervención en el hilo de la rutina. */
import * as chat from './chat.ts';
import type { Context } from './context.ts';
import { localClock, type Routine, zonedToUtc } from './domain.ts';

/** Cuándo tocaba hoy, si ya llegó la hora y todavía no se atendió. Lo de un día anterior no se recupera. */
function dueAt({ days, time, since }: Routine, now: Date, timezone: string): string | null {
  const { date, weekday } = localClock(now, timezone);
  if (!days.includes(weekday)) return null;
  const at = zonedToUtc(date, time, timezone);
  return at <= now && at > new Date(since) ? at.toISOString() : null;
}

/** Se puede llamar las veces que sea: cada hora prevista abre una sola intervención, también si el servidor se detuvo a medias. */
export function tickRoutines(ctx: Context): void {
  for (const routine of ctx.store.routines.active()) {
    const at = dueAt(routine, ctx.now(), ctx.config.timezone);
    if (!at || !ctx.store.getProfile(routine.profile_id)) continue;
    const thread = chat.intervene(ctx, routine, at);
    if (!thread) continue;
    ctx.store.routines.ran(routine.id, thread);
    ctx.log.info('rutina.disparada', `Tocó la rutina "${routine.name}"`, { details: { rutina: routine.id, perfil: routine.profile_id, hilo: thread } });
  }
}
