import type { Context } from './context.ts';
import {
  AWAITING_APPROVAL,
  awaitingApproval,
  canActivate,
  type Channel,
  type ChannelInfo,
  type ChannelKey,
  type Format,
  formatFits,
  InputError,
  type Insights,
  isConnected,
  type Network,
  NETWORK_LABEL,
  NETWORKS,
  type ProfileIdentity,
  SQUAI,
} from './domain.ts';
import { LEGACY_CONNECTION_KEY, type LegacyConnection } from './instagram.ts';

const INSIGHTS_TTL_MS = 15 * 60 * 1000;

type Deps = Pick<Context, 'store' | 'networks' | 'now'>;

function insightsKey(channel: Channel): string {
  return `insights:${channel.id}`;
}

/** Cómo está cada red en el perfil: si el servidor puede conectarla y el canal, si lo hay. */
export function infos(ctx: Deps, profile: string): ChannelInfo[] {
  const owner = ctx.store.getProfile(profile);
  return NETWORKS.map((network) => {
    const client = ctx.networks[network];
    const channel = ctx.store.getChannel(profile, network);
    return {
      network,
      configured: client.configured(),
      setup: client.configured() ? '' : client.setup,
      redirectUri: client.redirectUri(),
      connected: channel ? isConnected(channel, ctx.now()) : false,
      username: channel ? channel.username : null,
      avatar: channel?.avatar ?? '',
      expiresAt: channel?.expiresAt ?? null,
      waiting: ctx.store.countPublications(profile, network, 'esperando-reconexion'),
      pending: owner ? awaitingApproval(owner, network) : false,
    };
  });
}

/** El canal del perfil en la red, si está conectado. */
export function connected(ctx: Pick<Context, 'store' | 'now'>, profile: string, network: Network): Channel | null {
  const channel = ctx.store.getChannel(profile, network);
  return channel && isConnected(channel, ctx.now()) ? channel : null;
}

/** Un canal que no existe, o que existe pero quedó sin token o venció. */
export const NOT_CONNECTED = 'Ese canal no está conectado.';

/**
 * Por qué una pieza de `owner` no puede salir en el canal; null si puede. La regla única de activación:
 * el canal es del dueño o, si el dueño es empresa, de una persona (amplificación); no espera la aprobación
 * de la red, admite el formato (si se da `format`) y está conectado.
 */
export function refusal(
  ctx: Pick<Context, 'store' | 'now'>,
  owner: ProfileIdentity,
  { profile_id, network }: ChannelKey,
  format?: Format,
): string | null {
  const target = ctx.store.getProfile(profile_id);
  if (!target) return 'No existe ese perfil.';
  if (!canActivate(owner, target)) return `${owner.name} no puede publicar en el canal de ${target.name}.`;
  if (awaitingApproval(target, network)) return AWAITING_APPROVAL;
  if (format && !formatFits(format, network)) return `El formato ${format} no sale en ${NETWORK_LABEL[network]}.`;
  return connected(ctx, profile_id, network) ? null : NOT_CONNECTED;
}

/** El Instagram de squai: de donde sale la analítica y lo que la barra lateral muestra como conectado. */
export function squaiInstagram(ctx: Deps): Channel | null {
  return connected(ctx, SQUAI.id, 'instagram');
}

/** La URL de la red para conectar el canal del perfil; falla si el canal espera la aprobación de la red. */
export function authorizeUrl(ctx: Deps, profile: string, network: Network, state: string): string {
  const owner = ctx.store.getProfile(profile);
  if (owner && awaitingApproval(owner, network)) throw new InputError(AWAITING_APPROVAL, 409);
  return ctx.networks[network].authorizeUrl(state);
}

/** Completa la conexión con el código que devolvió la red: la cuenta queda como canal del perfil. */
export async function connect(ctx: Deps, profile: string, network: Network, code: string): Promise<Channel> {
  const account = await ctx.networks[network].connect(code);
  return ctx.store.saveChannel(profile, network, account);
}

/** Desconecta el canal y olvida su analítica guardada. */
export function disconnect(ctx: Deps, profile: string, network: Network): void {
  const channel = ctx.store.getChannel(profile, network);
  if (!channel) return;
  ctx.store.disconnectChannel(profile, network);
  ctx.store.setSetting(insightsKey(channel), null);
}

/** Analítica del canal. Se reusa la guardada por 15 minutos salvo que se pida `refresh`. */
export async function insights(ctx: Deps, channel: Channel, refresh = false): Promise<Insights> {
  const cached = ctx.store.getSetting<Insights | null>(insightsKey(channel), null);
  if (cached && !refresh && ctx.now().getTime() - cached.fetchedAt < INSIGHTS_TTL_MS) return cached;
  const fresh = await ctx.networks[channel.network].insights(channel);
  ctx.store.setSetting(insightsKey(channel), fresh);
  return fresh;
}

/**
 * La cuenta de Instagram de antes de los canales pasa a ser el canal de squai, una sola vez: la conexión
 * que guardaba settings o, sin ella, IG_USER_ID e IG_ACCESS_TOKEN del servidor. Si squai ya tiene canal
 * de Instagram, aunque esté desconectado, no se toca.
 */
export function migrateLegacy({ store, config }: Pick<Context, 'store' | 'config'>): void {
  if (store.getChannel(SQUAI.id, 'instagram')) return;
  const saved = store.getSetting<LegacyConnection | null>(LEGACY_CONNECTION_KEY, null);
  if (saved) {
    store.saveChannel(SQUAI.id, 'instagram', {
      accountId: saved.userId,
      username: saved.username,
      avatar: '',
      token: saved.token,
      expiresAt: saved.expiresAt,
    });
  } else if (config.igUserId && config.igAccessToken) {
    store.saveChannel(SQUAI.id, 'instagram', {
      accountId: config.igUserId,
      username: '',
      avatar: '',
      token: config.igAccessToken,
      expiresAt: null,
    });
  }
}
