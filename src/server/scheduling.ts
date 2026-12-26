/**
 * Confirmar qué sale y cuándo. `output` reúne lo que saldría de una pieza; `schedule` lo aprueba y le pone hora solo si
 * sigue siendo lo que vio la persona. El visor y las tarjetas del hilo pasan por aquí.
 */
import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import { InputError, isConnected, type Item, NETWORK_LABEL, type Output, readSchedule, spokenDate } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import type { ActionKind } from './proposals.ts';

const SOON = 'Empieza a publicarse en menos de un minuto.';
const PAST = 'Esa hora ya pasó. Elige una futura.';
const CHANGED = 'La pieza cambió mientras la mirabas. Revisa cómo está ahora y confirma otra vez.';

/** Por qué no se puede confirmar la salida, o null. */
function refusal(ctx: Context, item: Item, destinations: Output['destinations']): string | null {
  const { allowed } = lifecycle.view(ctx, item);
  if (item.status !== 'aprobada' && !allowed.moves.includes('aprobada')) return `«${item.title}» no se puede programar ahora: está en ${item.status}.`;
  // Una story sale sin texto.
  const missing = item.format === 'story' ? [] : destinations.filter(({ copy }) => !copy.trim());
  if (missing.length) return `Falta el copy de ${missing.map(({ profile_name, network }) => `${profile_name} en ${NETWORK_LABEL[network]}`).join(' y de ')}.`;
  return null;
}

/** Lo que falta por salir de la pieza, tal como está ahora. */
export function output(ctx: Context, item: Item): Output {
  const profileName = (id: string) => ctx.store.getProfile(id)?.name ?? id;
  const pending = ctx.store.listPublications(item.id).filter((publication) => !lifecycle.isSent(publication));
  const accounts = pending.map(({ profile_id, network }) => ctx.store.getChannel(profile_id, network));
  const destinations = pending.map(({ profile_id, network, copy, first_comment, copy_version }, index) => {
    const account = accounts[index];
    return { profile_id, network, copy, first_comment, copy_version, profile_name: profileName(profile_id), username: account?.username ?? '', connected: !!account && isConnected(account, ctx.now()) };
  });
  const { title, format, iteration, assets, scheduled_at, status } = item;
  const shown = { title, format, iteration, assets, scheduled_at, destinations };
  const state = [status, accounts.map((account) => account?.accountId), pending.map((publication) => [publication.status, publication.withdrawn])];
  return {
    ...shown,
    owner: profileName(item.profile_id),
    timezone: ctx.config.timezone,
    seen: createHash('sha256').update(JSON.stringify([shown, state])).digest('hex').slice(0, 16),
    blocked: refusal(ctx, item, destinations),
  };
}

export const pieceOutput = (ctx: Context, id: string): Output => output(ctx, existing(ctx, id));

function existing(ctx: Context, id: string): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new InputError('La pieza ya no existe.', 404);
  return item;
}

/** Si eso mismo ya se confirmó: está en la agenda a esa hora, saliendo o publicado. */
function confirmed(ctx: Context, item: Item, at: string | null, now: string): boolean {
  if (!item.scheduled_at || (at === null ? item.scheduled_at > now : item.scheduled_at !== at)) return false;
  if (item.status !== 'aprobada') return item.status === 'publicando' || item.status === 'publicada';
  return ctx.store.listPublications(item.id).every((publication) => lifecycle.isSent(publication) || !publication.withdrawn);
}

/**
 * Aprueba la salida que vio la persona (`seen`) para ese instante; con `null`, para ahora. Repetir la misma confirmación
 * no cambia nada.
 */
export function schedule(ctx: Context, id: string, { at, seen }: { at: string | null; seen: string }): Item {
  const item = existing(ctx, id);
  const now = ctx.now().toISOString();
  if (confirmed(ctx, item, at, now)) return item;
  const current = output(ctx, item);
  if (current.seen !== seen) throw new InputError(CHANGED, 409);
  if (current.blocked) throw new InputError(current.blocked, 409);
  if (at !== null && at <= now) throw new InputError(PAST, 409);
  return lifecycle.approveOutput(ctx, id, at ?? now);
}

/** Cuándo pidió la persona que saliera: «ahora», una fecha y hora locales o, si no dijo, la que la pieza ya tiene. */
function requested(ctx: Context, item: Item, when: string): { at: string | null; warning?: string } {
  if (when === 'ahora') return { at: null };
  if (!when) {
    if (!item.scheduled_at) throw new InputError('Falta la fecha y la hora. Pregunta cuándo sale.');
    if (item.scheduled_at <= ctx.now().toISOString()) throw new InputError('La fecha que tiene la pieza ya pasó. Pregunta cuándo sale.');
    return { at: item.scheduled_at };
  }
  const [, date, time] = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(when) ?? [];
  if (!date) throw new InputError('Escribe la fecha y la hora como AAAA-MM-DD HH:MM.');
  const { at, error, warning } = readSchedule(date, time, ctx.config.timezone, ctx.now(), null);
  if (error) throw new InputError(error);
  return { at, warning };
}

/** Aprobar una pieza y darle su hora desde el hilo. La tarjeta muestra la salida completa: es lo que se confirma. */
export const publish: ActionKind<{ item: string; at: string | null; seen: string }> = {
  prepare(ctx, profile, { pieza, cuando }) {
    const item = ctx.store.getItem(String(pieza));
    if (item?.profile_id !== profile) throw new InputError('No existe esa pieza en este perfil.', 404);
    const shown = output(ctx, item);
    if (shown.blocked) throw new InputError(shown.blocked, 409);
    const { at, warning } = requested(ctx, item, typeof cuando === 'string' ? cuando.trim() : '');
    return {
      payload: { item: item.id, at, seen: shown.seen },
      target: item.id,
      item_id: item.id,
      summary: {
        ...(at
          ? { title: `Programar «${item.title}» para el ${spokenDate(at, shown.timezone)}`, detail: [`Hora de ${shown.timezone}.`, warning].filter(Boolean).join(' '), confirm: 'Programar' }
          : { title: `Publicar «${item.title}» ahora`, detail: SOON, confirm: 'Publicar ahora' }),
        output: shown,
      },
    };
  },
  version(ctx, profile, { item: id }) {
    const item = ctx.store.getItem(id);
    return item?.profile_id === profile ? output(ctx, item).seen : null;
  },
  run(ctx, { item, at, seen }) {
    schedule(ctx, item, { at, seen });
    return at ? `Programada para el ${spokenDate(at, ctx.config.timezone)}.` : SOON;
  },
};
