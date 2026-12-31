import type { Context } from './context.ts';
import {
  type AccountResults,
  type Account,
  ANALYTICS_DAYS,
  canActivate,
  type Channel,
  channelId,
  DAY_MS,
  type MediaInsight,
  type ChannelInfo,
  type ChannelKey,
  type Format,
  formatFits,
  namedMetrics,
  performanceOf,
  type Insights,
  InputError,
  metricCounts,
  isConnected,
  isNetwork,
  type Network,
  NETWORK_LABEL,
  NETWORKS,
  type ProfileIdentity,
  type Publication,
  type PublicationResults,
} from './domain.ts';
import { ChannelDisconnected, Gone, NoAnswer } from './networks.ts';

/** El destino que nombró el agente: `perfil/red`, o solo la red si es del perfil del hilo. */
export function readChannel(profile: string, value: unknown): ChannelKey {
  const named = typeof value === 'string' ? value : '';
  const [first, second] = named.trim().split('/');
  const key = second === undefined ? { profile_id: profile, network: first } : { profile_id: first, network: second };
  if (!key.profile_id || !isNetwork(key.network)) throw new InputError(`«${named}» no es un canal: escríbelo como \`perfil/red\`, con instagram o linkedin.`);
  return { profile_id: key.profile_id, network: key.network };
}

/** Dónde sale algo: el perfil en la red. */
export function where({ store }: Pick<Context, 'store'>, { profile_id, network }: ChannelKey): string {
  return `${store.getProfile(profile_id)?.name ?? profile_id} en ${NETWORK_LABEL[network]}`;
}

const INSIGHTS_TTL_MS = 15 * 60 * 1000;

type Deps = Pick<Context, 'store' | 'networks' | 'now'>;

function insightsKey(channel: Channel): string {
  return `insights:${channel.id}:${channel.accountId}`;
}

/** Cómo está cada red en el perfil: si el servidor puede conectarla y el canal, si lo hay. */
export function infos(ctx: Deps, profile: string): ChannelInfo[] {
  const owner = ctx.store.getProfile(profile);
  return NETWORKS.map((network) => {
    const client = ctx.networks[network];
    const channel = ctx.store.getChannel(profile, network);
    return {
      network,
      configured: client.configured(owner?.type === 'empresa'),
      setup: client.configured(owner?.type === 'empresa') ? '' : client.setup,
      redirectUri: client.redirectUri(),
      connected: channel ? isConnected(channel, ctx.now()) : false,
      username: channel ? channel.username : null,
      avatar: channel?.avatar ?? '',
      expiresAt: channel?.expiresAt ?? null,
      waiting: ctx.store.countPublications(profile, network, 'esperando-reconexion'),
      pending: false,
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
  if (format && !formatFits(format, network)) return `El formato ${format} no sale en ${NETWORK_LABEL[network]}.`;
  return connected(ctx, profile_id, network) ? null : NOT_CONNECTED;
}

/** La URL de la red para conectar el canal del perfil; falla si el canal espera la aprobación de la red. */
export function authorizeUrl(ctx: Deps, profile: string, network: Network, state: string): string {
  const owner = ctx.store.getProfile(profile);
  return ctx.networks[network].authorizeUrl(state, owner?.type === 'empresa');
}

/** Completa la autorización con el código que devolvió la red. No cambia el canal del perfil. */
export function authorize(ctx: Deps, profile: string, network: Network, code: string, organization?: string): Promise<Account[]> {
  return ctx.networks[network].connect(code, ctx.store.getProfile(profile)?.type === 'empresa', organization);
}

/** La cuenta queda como canal del perfil en la red; reemplaza a la que tenía. */
export function setAccount(ctx: Deps, profile: string, network: Network, account: Account): Channel {
  const old = ctx.store.getChannel(profile, network);
  if (old && old.accountId !== account.accountId) ctx.store.setSetting(insightsKey(old), null);
  ctx.store.connections.reset(profile, network);
  noteReconnection(ctx, profile, network, '');
  return ctx.store.saveChannel(profile, network, account);
}

/** Autoriza y usa la cuenta en un solo paso, desde Ajustes. */
export async function connect(ctx: Deps, profile: string, network: Network, code: string, organization?: string): Promise<Channel> {
  const [account, another] = await authorize(ctx, profile, network, code, organization);
  // Aquí no hay dónde elegir entre páginas: se indica cuál al conectar, o se elige en la tarjeta de un hilo.
  if (network === 'linkedin' && another) throw new InputError('Administras varias páginas. Indica el ID de la página al conectar.');
  return setAccount(ctx, profile, network, account);
}

const reconnectionKey = (profile: string, network: Network) => `reconexion:${profile}:${network}`;
/** Por qué no terminó el último intento de reconectar el canal; vacío si nada. */
export const reconnectionError = (ctx: Pick<Context, 'store'>, profile: string, network: Network): string =>
  ctx.store.getSetting(reconnectionKey(profile, network), '');
/** Anota cómo terminó el último intento de reconectar el canal. */
export const noteReconnection = (ctx: Pick<Context, 'store'>, profile: string, network: Network, error: string): void =>
  ctx.store.setSetting(reconnectionKey(profile, network), error);

/** Renueva el acceso de la cuenta que ya tiene el canal. Si la persona autorizó otra, no se cambia: lo pendiente se aprobó para esta. */
export async function reconnect(ctx: Deps, profile: string, network: Network, code: string): Promise<Channel> {
  const current = ctx.store.getChannel(profile, network);
  const accounts = await authorize(ctx, profile, network, code);
  const same = accounts.find(({ accountId }) => accountId === current?.accountId);
  if (!same) throw new InputError(`Se autorizó otra cuenta y no ${current?.username || 'la del canal'}. Vuelve a intentarlo con esa, o cámbiala en Ajustes, en su perfil.`);
  return setAccount(ctx, profile, network, same);
}

/** Desconecta el canal y olvida su analítica guardada. */
export function disconnect(ctx: Deps, profile: string, network: Network): void {
  const channel = ctx.store.getChannel(profile, network);
  if (!channel) return;
  ctx.store.connections.reset(profile, network);
  ctx.store.disconnectChannel(profile, network);
  ctx.store.setSetting(insightsKey(channel), null);
}

/** Analítica del canal. Se reusa la guardada por 15 minutos salvo que se pida `refresh`. */
export async function insights(ctx: Deps, channel: Channel, refresh = false): Promise<Insights> {
  const cached = ctx.store.getSetting<Insights | null>(insightsKey(channel), null);
  if (cached && !refresh && ctx.now().getTime() - cached.fetchedAt < INSIGHTS_TTL_MS) return cached;
  const fresh = await ctx.networks[channel.network].insights(channel, cached);
  // Una lectura en la que la red no dio nada no se guarda: la siguiente vuelve a preguntar.
  if (fresh.unanswered !== 'todo' || fresh.media.length) ctx.store.setSetting(insightsKey(channel), fresh);
  return fresh;
}

/** Las cuentas de Analítica. La que la red dejó de aceptar sigue ahí con su última lectura; la que la persona desconectó, no. */
export const watched = (ctx: Deps): ChannelKey[] => ctx.store.listChannels()
  .filter((channel) => channel.token !== '' || ctx.store.getSetting<Insights | null>(insightsKey(channel), null))
  .map(({ profile_id, network }) => ({ profile_id, network }));

/**
 * Lo que muestra Analítica de un canal. Si la red no contesta o la cuenta se desconectó, entrega la lectura anterior y dice
 * por qué; sin una lectura anterior, falla.
 */
export async function results(ctx: Deps & Pick<Context, 'log'>, channel: Channel, refresh = false): Promise<AccountResults> {
  const previous = ctx.store.getSetting<Insights | null>(insightsKey(channel), null);
  let read: Insights;
  let stale: AccountResults['stale'] = null;
  try {
    if (!isConnected(channel, ctx.now())) throw new ChannelDisconnected('La cuenta está desconectada.');
    read = await insights(ctx, channel, refresh);
    if (read.unanswered === 'todo') {
      if (!read.media.length) throw new NoAnswer(read.warning);
      stale = 'red';
    }
  } catch (error) {
    const disconnected = error instanceof ChannelDisconnected;
    if (!previous) throw disconnected ? new InputError((error as Error).message, 409) : error;
    ctx.log.warn('analitica.red', `Se muestra la lectura anterior de ${where(ctx, channel)}: ${(error as Error).message}`);
    read = previous;
    stale = disconnected ? 'cuenta' : 'red';
  }
  const since = ctx.now().getTime() - ANALYTICS_DAYS * DAY_MS;
  const sent = ctx.store.channelPosts(channel);
  const items = new Map(sent.map(({ permalink, item_id }) => [permalink, item_id]));
  // LinkedIn solo informa de lo que salió desde la app, y lo recién salido todavía no lo mide: está, sin cifras.
  const told = new Set([...read.media.map(({ permalink }) => permalink), ...(read.inaccessible ?? [])]);
  const unmeasured = channel.network !== 'linkedin' ? [] : sent.filter(({ permalink }) => !told.has(permalink)).map((post): MediaInsight => ({
    id: post.permalink, caption: post.copy, type: post.format, permalink: post.permalink, thumbnail: '', timestamp: post.published_at,
    likes: 0, comments: 0, reach: null, saved: null, shares: null, views: null, unreported: ['likes', 'comments'],
  }));
  return {
    readAt: read.fetchedAt,
    followers: channel.network === 'instagram' ? read.followers : null,
    posts: [...read.media, ...unmeasured].filter(({ timestamp }) => Date.parse(timestamp) >= since).map((media) => {
      const id = items.get(media.permalink);
      const item = id === undefined ? null : ctx.store.getItem(id);
      return {
        id: media.id, item: item?.id ?? null, format: item?.format ?? null, title: item?.title ?? media.caption.split('\n')[0].trim(),
        cover: item?.assets[0] ?? null, thumbnail: media.thumbnail, permalink: media.permalink, metrics: metricCounts(media),
      };
    }),
    stale,
    warning: read.warning,
    unanswered: read.unanswered === 'parte',
  };
}

/**
 * Lo acumulado de una publicación, para verlo en su pieza. Pide solo esa: sirve para una story o una de hace meses, que la
 * lectura de la cuenta no trae. Vale 15 minutos, también la que hizo Analítica. Si ahora no se puede leer, entrega lo último
 * que se supo y dice por qué.
 */
export async function publicationResults(ctx: Deps & Pick<Context, 'log'>, publication: Publication, format: Format, refresh = false): Promise<PublicationResults> {
  const { profile_id, network, permalink, external_id, published_account } = publication;
  const channel = ctx.store.getChannel(profile_id, network);
  const account = channel && ctx.store.getSetting<Insights | null>(insightsKey(channel), null);
  const entry = permalink ? account?.media.find((media) => media.permalink === permalink) : undefined;
  const counted = metricCounts(entry);
  const known = [
    ctx.store.publicationResults(publication),
    // Sin el alcance la red respondió a medias: se le vuelve a preguntar por esta.
    account && counted.reach !== null ? { metrics: counted, readAt: entry?.measuredAt ?? account.fetchedAt } : null,
  ].flatMap((reading) => reading ?? []).sort((a, b) => b.readAt - a.readAt);
  const last: Pick<PublicationResults, 'metrics' | 'readAt'> = known[0] ?? { metrics: null, readAt: null };
  if (last.readAt !== null && !refresh && ctx.now().getTime() - last.readAt < INSIGHTS_TTL_MS) return { ...last, trouble: null };
  if (!channel || !isConnected(channel, ctx.now()) || (published_account !== null && published_account !== channel.accountId)) return { ...last, trouble: 'cuenta' };
  try {
    const metrics = await ctx.networks[network].measure(channel, { external_id, permalink, format });
    if (!metrics) return { ...last, trouble: null };
    const readAt = ctx.now().getTime();
    ctx.store.savePublicationResults(publication, metrics, readAt);
    return { metrics, readAt, trouble: null };
  } catch (error) {
    ctx.log.warn('pieza.resultados', `No se leyeron las cifras de la pieza en ${where(ctx, publication)}: ${(error as Error).message}`, { item_id: publication.item_id });
    return { ...last, trouble: error instanceof ChannelDisconnected ? 'cuenta' : error instanceof Gone ? 'retirada' : 'red' };
  }
}

/** Muestra cronológica de la cuenta conectada, sin clasificar las publicaciones. */
export function observations(ctx: Deps, channel: Channel, insights: Insights) {
  const settings = ctx.store.getPlanning(channel.profile_id);
  const days = settings.performance_days;
  const now = ctx.now().getTime();
  const byLink = new Map(insights.media.map((entry) => [entry.permalink, entry]));
  const rows = ctx.store.channelPosts(channel).flatMap(({ item_id, permalink }) => {
    const metrics = byLink.get(permalink);
    if (!metrics) return [];
    const at = Date.parse(metrics.timestamp);
    if (!(at >= now - days * 86_400_000 && at <= now)) return [];
    const item = ctx.store.getItem(item_id);
    if (!item || item.profile_id !== channel.profile_id) return [];
    const { likes, comments, reach, saved, shares, views, unreported } = metrics;
    return [{
      pieza: item.id, titulo: item.title, formato: item.format, publicada: metrics.timestamp,
      lectura: new Date(metrics.measuredAt ?? insights.fetchedAt).toISOString(),
      ...namedMetrics({
        likes: unreported?.includes('likes') ? null : likes,
        comments: unreported?.includes('comments') ? null : comments,
        reach, saved, shares, views, conversions: item.conversions,
      }),
    }];
  }).sort((a, b) => Date.parse(a.publicada) - Date.parse(b.publicada));
  return { days, rows, small: rows.length < settings.performance_min_sample };
}

/** El rendimiento del perfil en su cuenta: lo de otro perfil que salió en ella no cuenta. Sin `days`, los de su planificación. */
export function performance(ctx: Deps, { profile_id, network, ...account }: Channel, insights: Insights, days?: number) {
  const items = ctx.store.listItems().filter(item => item.profile_id === profile_id
    && ctx.store.listPublications(item.id).some(entry => entry.profile_id === profile_id && entry.network === network));
  return performanceOf(items, ctx.store.channelPosts({ profile_id, network, ...account }), insights.media, ctx.now(), ctx.store.getPlanning(profile_id), days);
}

/** Consultar los aprendizajes no consume llamadas de las redes. */
export function savedMetrics(ctx: Deps, profile: string) {
  const byItem = new Map<string, Record<string, MediaInsight>>();
  for (const channel of ctx.store.listChannels(profile)) {
    const cached = ctx.store.getSetting<Insights | null>(insightsKey(channel), null);
    if (!cached) continue;
    const media = new Map(cached.media.map(entry => [entry.permalink, entry]));
    for (const post of ctx.store.channelPosts(channel)) {
      const entry = media.get(post.permalink);
      if (entry) byItem.set(post.item_id, { ...byItem.get(post.item_id), [channelId(channel)]: entry });
    }
  }
  return byItem;
}
