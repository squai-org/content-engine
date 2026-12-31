import type { Config } from './config.ts';
import type { Store } from './db.ts';
import type { Logger } from './logger.ts';
import { type Account, ANALYTICS_DAYS, type Channel, DAY_MS, InputError, type Insights, isVideo, isVideoFormat, type MediaInsight, type MetricCounts } from './domain.ts';
import { ChannelDisconnected, type Found, Gone, type NetworkClient, NoAnswer, type Posted, type PublishRequest, type Published, type Sent, since } from './networks.ts';

/** Qué falta para conectar cuentas mientras el servidor no tenga la app de la red. */
const SETUP = 'Define IG_APP_ID, IG_APP_SECRET e IG_CONFIG_ID en el servidor y reinícialo para conectar Instagram.';

/** Sin los permisos de lo primero la cuenta no sirve de canal; lo demás es opcional. */
const PUBLISH = { name: 'publicar piezas', needs: ['instagram_basic', 'instagram_content_publish'] };
const GRANTS = [
  PUBLISH,
  { name: 'leer métricas', needs: ['instagram_manage_insights'] },
  { name: 'escribir el primer comentario', needs: ['instagram_manage_comments'] },
];
const POLL_MS = 5000;
const MAX_POLLS = 60;
const MEDIA_LIMIT = 12;
/** Hasta cuántas publicaciones se piden para leer las del período de Analítica, y de cuántas se leen las cifras a la vez. */
const PERIOD_LIMIT = 100;
const AT_ONCE = 6;
const METRIC_SETS = ['reach,saved,shares,views', 'reach,saved'];
/** De una story Meta no cuenta los guardados: pedirlos hace fallar la consulta. */
const STORY_SETS = ['reach,shares,views'];
const MEDIA_FIELDS =
  'id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count';

/** La publicación no existe o esa cuenta no la puede ver. */
const NOT_FOUND = 100;
/** Le falta un permiso, como en los códigos del 200 al 299, o la story todavía no tiene los espectadores que Meta exige. */
const NOT_YET = 10;
/** Fallos de Meta y no de lo que se le pidió: puede haberlo hecho igual. */
const PLATFORM_FAILURES = [-2, -1, 1, 2];

type Payload = Record<string, unknown>;
/** Meta rechazó lo que se le pidió, con su código. */
class Rejected extends Error {
  readonly code: number | undefined;

  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
  }
}
type Deps = { config: Config; store: Store; now: () => Date; log: Logger; fetch?: typeof fetch };

/** Instagram sobre la Graph API de Meta. Cada llamada usa la cuenta y el token del canal que recibe. */
export function graphInstagram(deps: Deps): NetworkClient {
  const { config, store, now, log } = deps;
  const request = deps.fetch ?? fetch;

  /**
   * El único cliente HTTP de la Graph API: un error de Meta llega como `Instagram: <mensaje>`. Si Meta rechaza
   * el token (código 190: vencido o revocado), el error dice que el canal se desconectó. Sin respuesta, o con un fallo
   * de su lado, es un `NoAnswer`.
   */
  async function graph(path: string, params: Record<string, string>, method: 'GET' | 'POST' = 'GET'): Promise<Payload> {
    const url = `${config.igGraphUrl}/${path}`;
    const query = new URLSearchParams(params);
    const response = await (method === 'GET' ? request(`${url}?${query}`) : request(url, { method, body: query })).catch((error: Error) => {
      log.error('instagram.sin-respuesta', `Instagram no respondió en ${path}: ${error.message}`);
      throw new NoAnswer('Instagram no respondió.');
    });
    const body = (await response.json().catch(() => ({}))) as Payload;
    if (!response.ok || body.error) {
      const error = body.error as { message?: string; error_user_msg?: string; code?: number; is_transient?: boolean } | string | undefined;
      const text = (typeof error === 'string' ? error : error?.error_user_msg || error?.message) ?? `HTTP ${response.status}`;
      if (typeof error === 'object' && error.code === 190) throw new ChannelDisconnected(`Instagram: ${text}`);
      const theirs = typeof error === 'object' && (error.is_transient || PLATFORM_FAILURES.includes(error.code ?? NaN));
      if (response.status >= 500 || theirs) throw new NoAnswer(`Instagram: ${text}`);
      throw new Rejected(`Instagram: ${text}`, typeof error === 'object' ? error.code : undefined);
    }
    return body;
  }

  function api(channel: Channel, path: string, params: Record<string, string>, method: 'GET' | 'POST' = 'GET'): Promise<Payload> {
    return graph(path, { ...params, access_token: channel.token }, method);
  }

  function appConfigured(): boolean {
    return Boolean(config.igAppId && config.igAppSecret && config.igConfigId);
  }

  function callbackUrl(): string {
    return `${config.publicUrl}/api/connections/instagram/callback`;
  }

  async function container(channel: Channel, params: Record<string, string>): Promise<string> {
    const created = await api(channel, `${channel.accountId}/media`, params, 'POST');
    const id = String(created.id);
    for (let poll = 0; poll < MAX_POLLS; poll += 1) {
      const state = await api(channel, id, { fields: 'status_code' });
      if (state.status_code === 'FINISHED') return id;
      if (state.status_code === 'ERROR' || state.status_code === 'EXPIRED') {
        throw new Error(`Instagram: contenedor ${state.status_code}`);
      }
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
    throw new Error('Instagram: el contenedor no terminó de procesarse.');
  }

  function mediaParams(url: string): Record<string, string> {
    return isVideo(url) ? { video_url: url } : { image_url: url };
  }

  async function publish(channel: Channel, publication: PublishRequest, sending: (ref: string | null) => void = () => {}): Promise<Published> {
    const [first] = publication.mediaUrls;
    if (!first) throw new Error('La pieza no tiene archivos para publicar.');
    let creationId: string;
    if (publication.format === 'carrusel') {
      const children: string[] = [];
      for (const url of publication.mediaUrls) {
        const child = { ...mediaParams(url), is_carousel_item: 'true' };
        children.push(await container(channel, isVideo(url) ? { ...child, media_type: 'VIDEO' } : child));
      }
      creationId = await container(channel, {
        media_type: 'CAROUSEL',
        children: children.join(','),
        caption: publication.caption,
      });
    } else if (publication.format === 'story') {
      creationId = await container(channel, { ...mediaParams(first), media_type: 'STORIES' });
    } else if (isVideoFormat(publication.format)) {
      if (!isVideo(first)) throw new Error(`Un ${publication.format} necesita un archivo de video.`);
      creationId = await container(channel, { media_type: 'REELS', video_url: first, caption: publication.caption });
    } else {
      creationId = await container(channel, { image_url: first, caption: publication.caption });
    }
    sending(creationId);
    const published = await api(channel, `${channel.accountId}/media_publish`, { creation_id: creationId }, 'POST');
    if (!published.id) throw new NoAnswer('Instagram no dijo si la publicó.');
    const id = String(published.id);
    const warnings: string[] = [];
    const details = await api(channel, id, { fields: 'permalink' }).catch((error: Error) => {
      warnings.push(`No se obtuvo el enlace de la publicación. ${error.message}`);
      return {} as Payload;
    });
    const result: Published = { id, permalink: details.permalink ? String(details.permalink) : null };
    const comment = publication.firstComment?.trim();
    if (comment && publication.format !== 'story') {
      await api(channel, `${id}/comments`, { message: comment }, 'POST').catch((error: Error) => {
        warnings.push(`No se publicó el primer comentario. ${error.message}`);
      });
    }
    if (warnings.length) result.warning = warnings.join(' ');
    return result;
  }

  /**
   * El contenedor de un envío dice si llegó a publicarse. Cuál de las publicaciones de la cuenta es se reconoce por su hora
   * y su texto; si no se encuentra, igual salió y queda sin enlace.
   */
  async function find(channel: Channel, sent: Sent): Promise<Found | null> {
    if (sent.ref) {
      const { status_code: status } = await api(channel, sent.ref, { fields: 'status_code' });
      if (status === 'FINISHED' || status === 'ERROR' || status === 'EXPIRED') return { state: 'no-salio' };
      if (status !== 'PUBLISHED') return null;
    }
    const story = sent.format === 'story';
    const list = await api(channel, `${channel.accountId}/${story ? 'stories' : 'media'}`, { fields: 'id,caption,permalink,timestamp', limit: String(MEDIA_LIMIT) });
    const posts = since(((list.data as Payload[] | undefined) ?? []).map((post) => ({ ...post, at: Date.parse(String(post.timestamp)) })) as (Payload & { at: number })[], sent);
    const post = posts.find(({ caption }) => !story && String(caption ?? '').trim() === sent.caption.trim()) ?? (sent.ref && posts.length === 1 ? posts[0] : undefined);
    if (post) return { state: 'salio', id: String(post.id), permalink: post.permalink ? String(post.permalink) : null };
    return sent.ref ? { state: 'salio', id: null, permalink: null } : { state: 'ilegible' };
  }

  async function metrics(channel: Channel, id: string, sets = METRIC_SETS): Promise<Record<string, number>> {
    let failure = new Error('sin permiso');
    for (const metric of sets) {
      try {
        const body = await api(channel, `${id}/insights`, { metric });
        const entries = (body.data as { name: string; values?: { value: number }[] }[]) ?? [];
        return Object.fromEntries(entries.flatMap(({ name, values }) =>
          typeof values?.[0]?.value === 'number' ? [[name, values[0].value]] : []));
      } catch (error) {
        if (error instanceof ChannelDisconnected) throw error;
        failure = error as Error;
      }
    }
    throw failure;
  }

  async function insights(channel: Channel, previous?: Insights | null): Promise<Insights> {
    const userId = channel.accountId;
    const profile = await api(channel, userId, { fields: 'username,followers_count,media_count' });
    const list = await api(channel, `${userId}/media`, { fields: MEDIA_FIELDS, limit: String(PERIOD_LIMIT) });
    const since = now().getTime() - ANALYTICS_DAYS * DAY_MS;
    // Las del período y, si son pocas, las últimas aunque sean anteriores.
    const entries = ((list.data as Payload[] | undefined) ?? []).filter((entry, index) => index < MEDIA_LIMIT || Date.parse(String(entry.timestamp)) >= since);
    const before = new Map(previous?.media.map((media) => [media.id, media]));
    let forbidden = false;
    let unanswered = false;
    const read = async (entry: Payload): Promise<MediaInsight> => {
      const extra: Partial<Pick<MediaInsight, 'reach' | 'saved' | 'shares' | 'views'>> = await metrics(channel, String(entry.id)).catch((error: Error) => {
        if (error instanceof ChannelDisconnected) throw error;
        const piece = store.listPermalinks().find((link) => link.permalink === entry.permalink);
        log.error('instagram.metricas', `No se leyeron las métricas de ${entry.id}: ${error.message}`, {
          ...(piece ? { item_id: piece.item_id } : {}),
          details: { media: String(entry.id) },
        });
        // Sin respuesta quedan las cifras de la lectura anterior. Cualquier otro rechazo es de permisos.
        if (error instanceof NoAnswer) {
          unanswered = true;
          return before.get(String(entry.id)) ?? {};
        }
        forbidden = true;
        return {};
      });
      const unreported: NonNullable<MediaInsight['unreported']> = [];
      if (entry.like_count == null) unreported.push('likes');
      if (entry.comments_count == null) unreported.push('comments');
      return {
        id: String(entry.id),
        caption: String(entry.caption ?? ''),
        type: String(entry.media_product_type ?? entry.media_type ?? ''),
        permalink: String(entry.permalink ?? ''),
        thumbnail: String(entry.thumbnail_url ?? entry.media_url ?? ''),
        timestamp: String(entry.timestamp ?? ''),
        likes: Number(entry.like_count ?? 0),
        comments: Number(entry.comments_count ?? 0),
        unreported,
        reach: extra.reach ?? null,
        saved: extra.saved ?? null,
        shares: extra.shares ?? null,
        views: extra.views ?? null,
      };
    };
    const media: MediaInsight[] = [];
    for (let at = 0; at < entries.length; at += AT_ONCE) media.push(...(await Promise.all(entries.slice(at, at + AT_ONCE).map(read))));
    return {
      fetchedAt: now().getTime(),
      username: String(profile.username ?? ''),
      followers: Number(profile.followers_count ?? 0),
      mediaCount: Number(profile.media_count ?? 0),
      media,
      ...(unanswered ? { unanswered: 'parte' as const } : {}),
      warning: forbidden
        ? 'Meta no entregó alcance ni guardados. Agrega el permiso instagram_manage_insights a la configuración de inicio de sesión y reconecta.'
        : unanswered ? 'Instagram no entregó todas las cifras.' : '',
    };
  }

  /** El identificador de una publicación de antes de guardarlo, por su enlace. */
  async function idOf(channel: Channel, permalink: string): Promise<string> {
    let after: string | undefined;
    do {
      const list = await api(channel, `${channel.accountId}/media`, { fields: 'id,permalink', limit: String(PERIOD_LIMIT), ...(after && { after }) });
      const found = ((list.data as Payload[] | undefined) ?? []).find((entry) => entry.permalink === permalink);
      if (found) return String(found.id);
      const { cursors, next } = (list.paging ?? {}) as { cursors?: { after?: string }; next?: string };
      after = next && cursors?.after;
    } while (after);
    throw new Gone('Instagram no lista esa publicación.');
  }

  async function measure(channel: Channel, { external_id, permalink, format }: Posted): Promise<MetricCounts | null> {
    // Se supo que salió, pero no cuál es.
    if (!external_id && !permalink) return null;
    const id = external_id ?? (await idOf(channel, permalink as string));
    const gone = (error: Error) => {
      if (error instanceof Rejected && error.code === NOT_FOUND) throw new Gone(error.message);
      throw error;
    };
    const story = format === 'story';
    const counts = story ? {} : await api(channel, id, { fields: 'like_count,comments_count' }).catch(gone);
    const given = await metrics(channel, id, story ? STORY_SETS : METRIC_SETS).catch((error: Error): Record<string, number> => {
      const code = error instanceof Rejected ? error.code : undefined;
      // Las cifras de una story se acaban al día.
      if (story && code === NOT_FOUND) throw new Gone(error.message);
      if (code === NOT_FOUND || code === NOT_YET || (code !== undefined && code >= 200 && code < 300)) return {};
      throw error;
    });
    const number = (value: unknown) => (typeof value === 'number' ? value : null);
    const all = {
      likes: number(counts.like_count), comments: number(counts.comments_count),
      reach: given.reach ?? null, saved: given.saved ?? null, shares: given.shares ?? null, views: given.views ?? null,
    };
    return Object.values(all).some((value) => value !== null) ? all : null;
  }

  return {
    configured: appConfigured,
    setup: SETUP,
    grants: () => GRANTS,
    redirectUri: callbackUrl,

    authorizeUrl(state) {
      if (!appConfigured()) throw new InputError(SETUP);
      const query = new URLSearchParams({
        client_id: config.igAppId,
        config_id: config.igConfigId,
        redirect_uri: callbackUrl(),
        response_type: 'code',
        override_default_response_type: 'true',
        state,
      });
      return `${config.igAuthUrl}?${query}`;
    },

    async connect(code): Promise<Account[]> {
      const exchange = await graph('oauth/access_token', {
        client_id: config.igAppId,
        client_secret: config.igAppSecret,
        redirect_uri: callbackUrl(),
        code: code.replace(/#_$/, ''),
      });
      const token = String(exchange.access_token ?? '');
      if (!token) throw new Error('Meta no entregó un token.');
      const debug = await graph('debug_token', {
        input_token: token,
        access_token: `${config.igAppId}|${config.igAppSecret}`,
      });
      const { expires_at, scopes } = (debug.data ?? {}) as { expires_at?: number; scopes?: string[] };
      const expiresAt = Number(expires_at ?? 0);
      if (scopes && !PUBLISH.needs.every((scope) => scopes.includes(scope))) {
        throw new Error('Instagram no dio permiso para publicar piezas. Vuelve a conectar y acepta todos los permisos.');
      }
      const accounts = await graph('me/assigned_instagram_accounts', {
        fields: 'id,username,profile_picture_url',
        access_token: token,
      });
      const assigned = ((accounts.data as Payload[] | undefined) ?? []).filter(({ id }) => id);
      if (!assigned.length) {
        throw new Error(
          'Meta no asignó ninguna cuenta de Instagram. Agrega business_management a la configuración de Facebook Login for Business y vuelve a conectar.',
        );
      }
      return assigned.map(({ id, username, profile_picture_url }) => ({
        accountId: String(id),
        username: String(username ?? ''),
        avatar: String(profile_picture_url ?? ''),
        token,
        expiresAt: expiresAt > 0 ? expiresAt * 1000 : null,
        ...(scopes && { scopes }),
      }));
    },

    publish,
    find,
    insights,
    measure,
  };
}
