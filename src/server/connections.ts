/**
 * Conectar una cuenta desde un hilo. La persona autoriza en la red y vuelve al mensaje de donde salió; el canal del
 * perfil solo cambia cuando confirma la cuenta. La tarjeta muestra la conexión de ahora, no la de cuando se pidió.
 */
import { randomBytes } from 'node:crypto';
import * as channels from './channels.ts';
import type { Context } from './context.ts';
import { accountName, type Card, type Connection, type ConnectionCard, InputError, isConnected, type Network, NETWORK_LABEL, STALE_MS } from './domain.ts';
import { approvedFor } from './lifecycle.ts';

/** Cuánto tiene la persona para volver de la red. */
export const STATE_SECONDS = 600;
export const REJECTED = 'La autorización no es válida o expiró. Intenta de nuevo.';
/** Con qué `error` vuelve la red cuando la persona cancela: Instagram el primero, LinkedIn los otros. */
const CANCELLED = ['access_denied', 'user_cancelled_login', 'user_cancelled_authorize'];

type Origin = Pick<Connection, 'profile_id' | 'conversation_id' | 'message_id'>;

function own(ctx: Context, profile: string, id: string): Connection {
  const found = ctx.store.connections.get(profile, id);
  if (!found) throw new InputError('No existe esa conexión.', 404);
  return found;
}

export function card(ctx: Context, { id, profile_id, network, pending, error }: Connection): ConnectionCard {
  const channel = ctx.store.getChannel(profile_id, network);
  const connected = !!channel && isConnected(channel, ctx.now());
  const client = ctx.networks[network];
  const company = ctx.store.getProfile(profile_id)?.type === 'empresa';
  const waiting = ctx.store.outgoingPublications(profile_id, network, new Date(ctx.now().getTime() - STALE_MS).toISOString());
  const outgoing = (account: string) => waiting.filter((publication) => approvedFor(publication, account)).length;
  // Una cuenta sin acceso no permite nada, aunque se sepa qué permitía.
  const scopes = (pending?.[0] ?? (connected ? channel : null))?.scopes;
  return {
    type: 'conexion',
    id,
    network,
    title: `${NETWORK_LABEL[network]} de ${ctx.store.getProfile(profile_id)?.name ?? profile_id}`,
    status: pending ? 'por-confirmar' : connected ? 'conectada' : channel ? 'por-reconectar' : 'sin-conectar',
    account: channel && { id: channel.accountId, name: accountName(channel), expiresAt: channel.expiresAt },
    choices: (pending ?? []).map(({ accountId, username }) => ({
      id: accountId, name: accountName({ network, username }), outgoing: outgoing(accountId), held: waiting.length - outgoing(accountId),
    })),
    holder: client.holder?.(company) ?? '',
    grants: (client.grants?.(company) ?? []).map(({ name, needs }) => ({ name, granted: scopes ? needs.every((scope) => scopes.includes(scope)) : null })),
    outgoing: channel ? outgoing(channel.accountId) : 0,
    setup: client.configured(company) ? '' : client.setup,
    error,
  };
}

export const cards = (ctx: Context, conversation: string): { message_id: number; card: Card }[] =>
  ctx.store.connections.ofConversation(conversation).map((connection) => ({ message_id: connection.message_id, card: card(ctx, connection) }));

const forAgent = ({ network, status, account, grants, error }: ConnectionCard) => ({
  conexion: network,
  estado: status,
  cuenta: account?.name ?? null,
  permisos: Object.fromEntries(grants.map(({ name, granted }) => [name, granted])),
  error,
});

/** La última conexión del hilo como la lee el agente. */
export function latestForAgent(ctx: Context, conversation: string) {
  const last = ctx.store.connections.ofConversation(conversation).at(-1);
  return last && forAgent(card(ctx, last));
}

/** Deja la conexión de la red en el hilo y le cuenta al agente cómo está. */
export function show(ctx: Context, origin: Origin, network: Network) {
  return forAgent(card(ctx, ctx.store.connections.open({ ...origin, network })));
}

/** La persona sale a autorizar: la URL de la red y el `state` con que tiene que volver. */
export function leave(ctx: Context, profile: string, id: string): { url: string; state: string } {
  const { network } = own(ctx, profile, id);
  const state = randomBytes(24).toString('hex');
  const url = channels.authorizeUrl(ctx, profile, network, state);
  ctx.store.connections.leave(id, state, ctx.now().getTime() + STATE_SECONDS * 1000);
  return { url, state };
}

/** Lo que trae la vuelta. `trusted`: es el mismo navegador que salió, hacia esa misma red. */
export type Arrival = { trusted: boolean; code?: string; error?: string; description?: string };

/** Por qué la red no autorizó, o la persona no quiso; null si trae con qué seguir. */
function refusal(network: Network, { code, error, description }: Omit<Arrival, 'trusted'>): { reason: string; cancelled: boolean } | null {
  const label = NETWORK_LABEL[network];
  if (error && CANCELLED.includes(error)) return { reason: `Se canceló la autorización en ${label}.`, cancelled: true };
  return code ? null : { reason: `${label} no completó la autorización${description || error ? `: ${description || error}` : '.'}`, cancelled: false };
}

/** Lo más largo que puede ser el lugar de la app al que se vuelve: viaja en una cookie. */
const BACK_MAX = 500;
/** De dónde salió la persona a reconectar, como lo dice la URL de la web (`place.ts`). Vacío si no se dijo. */
export function readBack(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('?') || value.length > BACK_MAX) return '';
  return String(new URLSearchParams(value));
}

/** Volvió de reconectar un canal desde una pieza: se renueva la misma cuenta, o queda dicho en la pieza por qué no se pudo. */
export async function renew(ctx: Context, profile: string, network: Network, { trusted, ...arrival }: Arrival): Promise<void> {
  const denied = trusted ? refusal(network, arrival) : { reason: REJECTED };
  try {
    if (denied) throw new Error(denied.reason);
    await channels.reconnect(ctx, profile, network, arrival.code as string);
  } catch (failure) {
    const { message } = failure as Error;
    ctx.log.error(`${network}.reconectar`, `No se reconectó la cuenta de ${NETWORK_LABEL[network]} de ${profile}: ${message}`);
    channels.noteReconnection(ctx, profile, network, message);
  }
}

/**
 * La persona volvió de la red: las cuentas que autorizó quedan por confirmar, o queda dicho por qué no se pudo. Una
 * vuelta que ya se usó no cambia nada.
 */
export async function arrive(ctx: Context, { id, profile_id, network, state, state_until }: Connection, { trusted, code, error, description }: Arrival): Promise<void> {
  const { connections } = ctx.store;
  if (!state_until) return;
  const label = NETWORK_LABEL[network];
  if (!trusted || state_until <= ctx.now().getTime()) return connections.settle(id, { error: REJECTED });
  if (!connections.spend(state as string)) return;
  const denied = refusal(network, { code, error, description });
  if (denied?.cancelled) return connections.settle(id, { error: denied.reason });
  try {
    if (denied) throw new Error(denied.reason);
    connections.settle(id, { pending: await channels.authorize(ctx, profile_id, network, code as string) });
  } catch (failure) {
    const { message } = failure as Error;
    ctx.log.error(`${network}.conectar`, `No se conectó la cuenta de ${label} de ${profile_id}: ${message}`);
    connections.settle(id, { error: message });
  }
}

/** El mensaje del hilo donde está la tarjeta, como lo abre la web (`place.ts`). */
export function place(ctx: Context, { profile_id, conversation_id, message_id }: Connection): string {
  const reply = ctx.store.conversations.messages(conversation_id).find(({ reply_to }) => reply_to === message_id);
  return `/?${new URLSearchParams({ vista: 'chat', perfil: profile_id, hilo: conversation_id, mensaje: String(reply?.id ?? message_id) })}`;
}

/**
 * Usa una de las cuentas autorizadas. `replaces` es la cuenta que la persona veía en el canal: si ya no es esa, no se
 * cambia. Confirmar dos veces la misma no hace nada más.
 */
export function confirm(ctx: Context, profile: string, id: string, { account, replaces }: { account?: unknown; replaces?: unknown }): Card {
  const { network, pending } = own(ctx, profile, id);
  const current = ctx.store.getChannel(profile, network)?.accountId ?? null;
  if (!pending && account === current) return card(ctx, own(ctx, profile, id));
  if (current !== replaces) throw new InputError('La cuenta del canal cambió. Revisa la actual y confirma otra vez.', 409);
  const chosen = pending?.find(({ accountId }) => accountId === account);
  if (!chosen) throw new InputError('Esa cuenta no espera confirmación.', 409);
  if (!isConnected(chosen, ctx.now())) {
    const error = `El acceso a ${accountName({ network, username: chosen.username })} venció antes de confirmarlo. Autorízalo otra vez.`;
    ctx.store.connections.settle(id, { error });
    throw new InputError(error, 409);
  }
  channels.setAccount(ctx, profile, network, chosen);
  return card(ctx, own(ctx, profile, id));
}

/** No usa ninguna de las cuentas autorizadas: la del perfil sigue como estaba. */
export function discard(ctx: Context, profile: string, id: string): Card {
  own(ctx, profile, id);
  ctx.store.connections.settle(id);
  return card(ctx, own(ctx, profile, id));
}
