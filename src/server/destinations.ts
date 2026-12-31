/**
 * Cómo va cada destino de una pieza y qué puede hacer la persona con el que no salió. El hilo, el detalle y la parrilla
 * muestran esto mismo.
 */
import * as channels from './channels.ts';
import type { Context } from './context.ts';
import { type CardPiece, type Item, type ItemChannel, NETWORK_LABEL, type Publication, type Recovery, STALE_MS } from './domain.ts';

type Deps = Pick<Context, 'store' | 'now'>;

/** Cada cuánto se le pregunta sola a la red por un envío sin respuesta, desde que se le pidió publicarlo. Después lo dice la persona. */
export const CHECK_MINUTES = [0, 1, 3, 10, 30, 120];

/** Su fecha venció: no sale sin que la persona confirme otra. */
export const isStale = ({ now }: Pick<Context, 'now'>, { scheduled_at }: Pick<Item, 'scheduled_at'>): boolean =>
  scheduled_at !== null && now().getTime() - new Date(scheduled_at).getTime() > STALE_MS;

export function recoveryOf(ctx: Deps, item: Item, { status, submission, profile_id, network }: Publication): Recovery | null {
  if (status !== 'esperando-reconexion' && status !== 'por-comprobar' && status !== 'error') return null;
  const channel = channels.connected(ctx, profile_id, network);
  if (status === 'por-comprobar') {
    // Con otra cuenta no se puede mirar qué pasó en la que se usó.
    const lost = !submission || submission.unreadable || submission.checks >= CHECK_MINUTES.length || (channel && channel.accountId !== submission.account);
    if (lost) return 'decidir';
    return channel ? 'comprobar' : 'reconectar';
  }
  if (!channel) return 'reconectar';
  // La persona volvió a trabajar en ella: sale cuando la apruebe otra vez.
  if (status === 'esperando-reconexion' || (item.status !== 'error' && item.status !== 'aprobada')) return null;
  return isStale(ctx, item) ? 'programar' : 'reintentar';
}

/** Por qué no salió y qué falta para que salga. */
function reasonOf(ctx: Deps, { status, error, submission, profile_id, network }: Publication, recovery: Recovery | null): string | null {
  const name = NETWORK_LABEL[network];
  const lines: Partial<Record<Publication['status'], string[]>> = {
    error: [error ?? ''],
    'esperando-reconexion': [recovery ? 'La cuenta está desconectada. Sale al reconectarla.' : 'La cuenta ya está conectada.'],
    'por-comprobar': [
      error ?? '',
      recovery === 'comprobar' ? (submission?.checks ? `Pudo haber salido y todavía no aparece. Se sigue comprobando en ${name}.` : `Pudo haber salido: se comprueba en ${name} antes de reintentar.`)
        : recovery === 'reconectar' ? 'Pudo haber salido. Para comprobarlo hay que reconectar la cuenta.'
          : `Pudo haber salido y aquí no se puede comprobar. Mírala en la cuenta de ${name}.`,
    ],
  };
  const refused = recovery === 'reconectar' ? channels.reconnectionError(ctx, profile_id, network) : '';
  return [...(lines[status] ?? []), refused].filter(Boolean).join(' ') || null;
}

export function destinationsOf(ctx: Deps, item: Item): ItemChannel[] {
  return ctx.store.listPublications(item.id).map((publication) => {
    const { profile_id, network, status, permalink } = publication;
    const channel = ctx.store.getChannel(profile_id, network);
    const recovery = recoveryOf(ctx, item, publication);
    return {
      profile_id,
      profile_name: ctx.store.getProfile(profile_id)?.name ?? profile_id,
      network,
      username: channel?.username ?? '',
      avatar: channel?.avatar ?? '',
      status,
      permalink,
      reason: reasonOf(ctx, publication, recovery),
      recovery,
    };
  });
}

/** Una pieza como la resume una tarjeta. */
export const cardPiece = (ctx: Deps, item: Item): CardPiece => {
  const { id, title, status, iteration, assets } = item;
  return { id, title, status, version: iteration, image: assets[0] ?? null, channels: destinationsOf(ctx, item) };
};
