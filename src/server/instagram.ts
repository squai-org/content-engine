import type { Config } from './config.ts';
import type { Store } from './db.ts';
import type { Logger } from './logger.ts';
import { type ConnectionInfo, type Format, InputError, type Insights, isVideo, type MediaInsight } from './domain.ts';

export type Publication = {
  format: Format;
  caption: string;
  mediaUrls: string[];
  firstComment?: string;
};
export type Published = { id: string; permalink: string | null; warning?: string };

/** La conexión que deja Unified Login, guardada en settings bajo CONNECTION_KEY. */
export type InstagramConnection = {
  userId: string;
  username: string;
  token: string;
  expiresAt: number | null;
};

/**
 * Seam de la cuenta de Instagram: dónde se publican las piezas y de dónde sale la analítica.
 * En producción el adapter de la Graph API (graphInstagram); en tests una cuenta en memoria.
 */
export type Instagram = {
  /** Hay cuenta y su token no venció: se puede publicar y leer la analítica. */
  ready(): boolean;
  /** Estado de la conexión para la vista de Conexiones. */
  connection(): ConnectionInfo;
  /** URL de Meta para conectar la cuenta. Falla si el servidor no tiene una app de Meta. */
  authorizeUrl(state: string): string;
  /** Completa Unified Login con el código que devolvió Meta y guarda la conexión. */
  connect(code: string): Promise<void>;
  /** Olvida la conexión y la analítica guardada. */
  disconnect(): void;
  publish(publication: Publication): Promise<Published>;
  /** Analítica de la cuenta. Se reusa la guardada por 15 minutos salvo que se pida `refresh`. */
  insights(refresh?: boolean): Promise<Insights>;
};

export const CONNECTION_KEY = 'instagram';
const INSIGHTS_KEY = 'insights';
const INSIGHTS_TTL_MS = 15 * 60 * 1000;
const POLL_MS = 5000;
const MAX_POLLS = 60;
const MEDIA_LIMIT = 12;
const METRIC_SETS = ['reach,saved,shares,views', 'reach,saved'];
const MEDIA_FIELDS =
  'id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count';

type Payload = Record<string, unknown>;
type Deps = { config: Config; store: Store; now: () => Date; log: Logger; fetch?: typeof fetch };

/** La cuenta de Instagram sobre la Graph API de Meta. La conexión y la analítica viven en settings. */
export function graphInstagram(deps: Deps): Instagram {
  const { config, store, now, log } = deps;
  const request = deps.fetch ?? fetch;

  /** El único cliente HTTP de la Graph API: un error de Meta llega como `Instagram: <mensaje>`. */
  async function graph(path: string, params: Record<string, string>, method: 'GET' | 'POST' = 'GET'): Promise<Payload> {
    const url = `${config.igGraphUrl}/${path}`;
    const query = new URLSearchParams(params);
    const response = method === 'GET' ? await request(`${url}?${query}`) : await request(url, { method, body: query });
    const body = (await response.json().catch(() => ({}))) as Payload;
    if (!response.ok || body.error) {
      const error = body.error as { message?: string } | string | undefined;
      const text = (typeof error === 'string' ? error : error?.message) ?? `HTTP ${response.status}`;
      throw new Error(`Instagram: ${text}`);
    }
    return body;
  }

  function saved(): InstagramConnection | null {
    return store.getSetting<InstagramConnection | null>(CONNECTION_KEY, null);
  }

  /** La conexión guardada manda; sin ella, IG_USER_ID e IG_ACCESS_TOKEN del servidor. */
  function account(): { userId: string; token: string } {
    const connection = saved();
    return {
      userId: connection?.userId ?? config.igUserId,
      token: connection?.token ?? config.igAccessToken,
    };
  }

  function api(path: string, params: Record<string, string>, method: 'GET' | 'POST' = 'GET'): Promise<Payload> {
    return graph(path, { ...params, access_token: account().token }, method);
  }

  function ready(): boolean {
    const connection = saved();
    if (connection) return connection.expiresAt === null || connection.expiresAt > now().getTime();
    return Boolean(config.igUserId && config.igAccessToken);
  }

  function appConfigured(): boolean {
    return Boolean(config.igAppId && config.igAppSecret && config.igConfigId);
  }

  function callbackUrl(): string {
    return `${config.publicUrl}/api/connections/instagram/callback`;
  }

  async function container(params: Record<string, string>): Promise<string> {
    const created = await api(`${account().userId}/media`, params, 'POST');
    const id = String(created.id);
    for (let poll = 0; poll < MAX_POLLS; poll += 1) {
      const state = await api(id, { fields: 'status_code' });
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

  async function publish(publication: Publication): Promise<Published> {
    const [first] = publication.mediaUrls;
    if (!first) throw new Error('La pieza no tiene archivos para publicar.');
    let creationId: string;
    if (publication.format === 'carrusel') {
      const children: string[] = [];
      for (const url of publication.mediaUrls) {
        const child = { ...mediaParams(url), is_carousel_item: 'true' };
        children.push(await container(isVideo(url) ? { ...child, media_type: 'VIDEO' } : child));
      }
      creationId = await container({
        media_type: 'CAROUSEL',
        children: children.join(','),
        caption: publication.caption,
      });
    } else if (publication.format === 'story') {
      creationId = await container({ ...mediaParams(first), media_type: 'STORIES' });
    } else if (publication.format === 'reel') {
      if (!isVideo(first)) throw new Error('Un reel necesita un archivo de video.');
      creationId = await container({ media_type: 'REELS', video_url: first, caption: publication.caption });
    } else {
      creationId = await container({ image_url: first, caption: publication.caption });
    }
    const published = await api(`${account().userId}/media_publish`, { creation_id: creationId }, 'POST');
    const id = String(published.id);
    const warnings: string[] = [];
    const details = await api(id, { fields: 'permalink' }).catch((error: Error) => {
      warnings.push(`No se obtuvo el enlace de la publicación. ${error.message}`);
      return {} as Payload;
    });
    const result: Published = { id, permalink: details.permalink ? String(details.permalink) : null };
    const comment = publication.firstComment?.trim();
    if (comment && publication.format !== 'story') {
      await api(`${id}/comments`, { message: comment }, 'POST').catch((error: Error) => {
        warnings.push(`No se publicó el primer comentario. ${error.message}`);
      });
    }
    if (warnings.length) result.warning = warnings.join(' ');
    return result;
  }

  async function metrics(id: string): Promise<Record<string, number>> {
    let failure = new Error('sin permiso');
    for (const metric of METRIC_SETS) {
      try {
        const body = await api(`${id}/insights`, { metric });
        const entries = (body.data as { name: string; values?: { value: number }[] }[]) ?? [];
        return Object.fromEntries(entries.map((entry) => [entry.name, entry.values?.[0]?.value ?? 0]));
      } catch (error) {
        failure = error as Error;
      }
    }
    throw failure;
  }

  async function fetchInsights(): Promise<Insights> {
    const { userId } = account();
    const profile = await api(userId, { fields: 'username,followers_count,media_count' });
    const list = await api(`${userId}/media`, { fields: MEDIA_FIELDS, limit: String(MEDIA_LIMIT) });
    let warning = '';
    const media: MediaInsight[] = [];
    for (const entry of (list.data as Payload[] | undefined) ?? []) {
      const extra = await metrics(String(entry.id)).catch((error: Error) => {
        const piece = store.listItems().find((item) => item.permalink && item.permalink === entry.permalink);
        log.error('instagram.metricas', `No se leyeron las métricas de ${entry.id}: ${error.message}`, {
          ...(piece ? { item_id: piece.id } : {}),
          details: { media: String(entry.id) },
        });
        warning =
          'Meta no entregó alcance ni guardados. Agrega el permiso instagram_manage_insights a la configuración de inicio de sesión y reconecta.';
        return {} as Record<string, number>;
      });
      media.push({
        id: String(entry.id),
        caption: String(entry.caption ?? ''),
        type: String(entry.media_product_type ?? entry.media_type ?? ''),
        permalink: String(entry.permalink ?? ''),
        thumbnail: String(entry.thumbnail_url ?? entry.media_url ?? ''),
        timestamp: String(entry.timestamp ?? ''),
        likes: Number(entry.like_count ?? 0),
        comments: Number(entry.comments_count ?? 0),
        reach: extra.reach ?? null,
        saved: extra.saved ?? null,
        shares: extra.shares ?? null,
        views: extra.views ?? null,
      });
    }
    return {
      fetchedAt: now().getTime(),
      username: String(profile.username ?? ''),
      followers: Number(profile.followers_count ?? 0),
      mediaCount: Number(profile.media_count ?? 0),
      media,
      warning,
    };
  }

  return {
    ready,

    connection() {
      const connection = saved();
      return {
        configured: appConfigured(),
        redirectUri: callbackUrl(),
        connected: ready(),
        username: connection?.username ?? null,
        expiresAt: connection?.expiresAt ?? null,
      };
    },

    authorizeUrl(state) {
      if (!appConfigured()) throw new InputError('Falta IG_APP_ID, IG_APP_SECRET o IG_CONFIG_ID en el servidor.');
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

    async connect(code) {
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
      const expiresAt = Number((debug.data as Payload | undefined)?.expires_at ?? 0);
      const accounts = await graph('me/assigned_instagram_accounts', { fields: 'id,username', access_token: token });
      const [assigned] = (accounts.data as Payload[] | undefined) ?? [];
      if (!assigned?.id) {
        throw new Error(
          'Meta no asignó ninguna cuenta de Instagram. Agrega business_management a la configuración de Facebook Login for Business y vuelve a conectar.',
        );
      }
      const connection: InstagramConnection = {
        userId: String(assigned.id),
        username: String(assigned.username ?? ''),
        token,
        expiresAt: expiresAt > 0 ? expiresAt * 1000 : null,
      };
      store.setSetting(CONNECTION_KEY, connection);
    },

    disconnect() {
      store.setSetting(CONNECTION_KEY, null);
      store.setSetting(INSIGHTS_KEY, null);
    },

    publish,

    async insights(refresh = false) {
      const cached = store.getSetting<Insights | null>(INSIGHTS_KEY, null);
      if (cached && !refresh && now().getTime() - cached.fetchedAt < INSIGHTS_TTL_MS) return cached;
      const insights = await fetchInsights();
      store.setSetting(INSIGHTS_KEY, insights);
      return insights;
    },
  };
}
