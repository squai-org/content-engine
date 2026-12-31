/**
 * Cómo va cada destino de una pieza y qué puede hacer la persona con el que no salió. El hilo, el detalle y la parrilla
 * muestran esto mismo.
 */
import * as channels from './channels.ts';
import type { Context } from './context.ts';
import { type CardPiece, isUnresolved, type Item, type ItemChannel, NETWORK_LABEL, type Publication, type Recovery, STALE_MS } from './domain.ts';

type Deps = Pick<Context, 'store' | 'now'>;

/** Cada cuánto se le pregunta sola a la red por un envío sin respuesta, desde que se le pidió publicarlo. Después lo dice la persona. */
export const CHECK_MINUTES = [0, 1, 3, 10, 30, 120];

/** Su fecha venció: no sale sin que la persona confirme otra. */
export const isStale = ({ now }: Pick<Context, 'now'>, { scheduled_at }: Pick<Item, 'scheduled_at'>): boolean =>
  scheduled_at !== null && now().getTime() - new Date(scheduled_at).getTime() > STALE_MS;

/** Una petición cortada todavía puede terminar en la red: antes de esto, que no aparezca no quiere decir que no salió. */
export const ANSWER_MS = 2 * 60_000;
const CHECKING_MS = CHECK_MINUTES[CHECK_MINUTES.length - 1] * 60_000;

/** Iba a salir y se quedó porque otro destino de la pieza no salió. */
const isHeld = ({ store }: Deps, item: Item, { status, withdrawn }: Publication): boolean =>
  item.status === 'error' && !withdrawn && (status === 'programada' || status === 'esperando-reconexion') && store.listPublications(item.id).some(isUnresolved);

/** Lo único que la persona puede hacer con un destino; null si no hace falta, o si todavía no se puede. */
export function recoveryOf(ctx: Deps, item: Item, publication: Publication): Recovery | null {
  const { status, submission, profile_id, network } = publication;
  const channel = channels.connected(ctx, profile_id, network);
  if (status === 'por-comprobar') {
    const waited = submission ? ctx.now().getTime() - Date.parse(submission.at) : Infinity;
    if (submission && !submission.unreadable) {
      // Con otra cuenta no se puede mirar qué pasó en la que se usó.
      if (channel?.accountId === submission.account && submission.checks < CHECK_MINUTES.length) return 'comprobar';
      if (!channel && waited < CHECKING_MS) return 'reconectar';
    }
    return waited >= ANSWER_MS ? 'decidir' : null;
  }
  const held = isHeld(ctx, item, publication);
  if (status !== 'esperando-reconexion' && status !== 'error' && !held) return null;
  if (!channel) return 'reconectar';
  // La persona volvió a trabajar en ella: sale cuando la apruebe otra vez.
  if (!held && (status !== 'error' || (item.status !== 'error' && item.status !== 'aprobada'))) return null;
  return isStale(ctx, item) ? 'programar' : 'reintentar';
}

/** Por qué no salió y qué falta para que salga. */
function reasonOf(ctx: Deps, { status, error, submission, profile_id, network }: Publication, recovery: Recovery | null): string | null {
  const name = NETWORK_LABEL[network];
  const lines: Partial<Record<Publication['status'], string[]>> = {
    error: [error ?? ''],
    programada: [recovery ? 'Quedó detenida porque otro destino no salió.' : ''],
    'esperando-reconexion': [recovery === 'reconectar' ? 'La cuenta está desconectada.' : 'La cuenta ya está conectada.'],
    'por-comprobar': [
      error ?? '',
      recovery === 'comprobar' ? (submission?.checks ? `Pudo haber salido y todavía no aparece. Se sigue comprobando en ${name}.` : `Pudo haber salido: se comprueba en ${name} antes de reintentar.`)
        : recovery === 'reconectar' ? 'Pudo haber salido. Para comprobarlo hay que reconectar la cuenta.'
          : !recovery ? 'Pudo haber salido y aquí no se puede comprobar. En un par de minutos se puede indicar si salió.'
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
