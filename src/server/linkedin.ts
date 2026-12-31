import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { Config } from './config.ts';
import * as credentials from './credentials.ts';
import type { Store } from './db.ts';
import { type Account, type Channel, type MediaInsight, type MetricCounts, InputError, isVideoFormat, MAX_SLIDES } from './domain.ts';
import { ChannelDisconnected, type Found, Gone, type NetworkClient, NoAnswer, type PublishRequest, type Published, type Sent, since } from './networks.ts';
import { mp4Seconds } from './mp4.ts';
import { imagesPdf } from './pdf.ts';

/** Qué falta para conectar cuentas mientras el servidor no tenga la app de la red. */
const SETUP = 'Falta configurar el Client ID y el Client Secret de LinkedIn en Ajustes para conectar LinkedIn.';

const AUTHORIZE_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const API_URL = 'https://api.linkedin.com';
/** Share on LinkedIn para publicar y OpenID para saber quién es la cuenta (su `sub`, nombre y foto). */
const SCOPE = 'openid profile w_member_social r_member_postAnalytics';
const COMPANY_SCOPE = 'r_basicprofile rw_organization_admin w_organization_social r_organization_social';
/** La versión de la API de LinkedIn: cada una dura al menos un año desde su mes. Revisar antes de 2027-11. */
const VERSION = '202611';
/** Qué puede hacer la app con la cuenta, según sea un perfil personal o una página. Sin lo primero no sirve de canal. */
const grants = (company = false) => {
  const publish = company ? 'w_organization_social' : 'w_member_social';
  const metrics = company ? ['r_organization_social', 'rw_organization_admin'] : ['r_member_postAnalytics'];
  return [
    { name: 'publicar piezas', needs: [publish] },
    { name: 'leer métricas', needs: metrics },
    { name: 'escribir el primer comentario', needs: [publish] },
  ];
};
const isPage = (channel: Pick<Channel, 'accountId'>) => channel.accountId.startsWith('urn:li:organization:');
/** El identificador de una publicación en su enlace, y en el que LinkedIn da al publicarla. */
const IN_LINK = /\/(urn:li:(?:share|ugcPost):\d+)\/?$/;
const URN = /^urn:li:(share|ugcPost):\d+$/;
class MissingPost extends Error {}
class InaccessiblePost extends MissingPost {}
/** La cuenta no dio permiso para esa consulta. */
class Forbidden extends Error {}
const appId = (company = false) => company ? 'linkedin-empresa' : 'linkedin';
/** El video que acepta LinkedIn: un MP4 de 3 s a 30 min. */
export const VIDEO_SECONDS = { min: 3, max: 30 * 60 };
const permalinkOf = (id: string) => `https://www.linkedin.com/feed/update/${id}/`;
/** El texto de una publicación sin las barras con que LinkedIn escapa sus signos. */
const plain = (text: unknown) => String(text ?? '').replaceAll('\\', '').trim();
const POLL_MS = 5000;
const MAX_POLLS = 60;
/** Los límites de un documento en LinkedIn. */
const MAX_MB = 100;

type Payload = Record<string, unknown>;

/** «2 s», «2,6 s» o «30 min 0,5 s». */
function length(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = `${String(Math.round((seconds - minutes * 60) * 10) / 10).replace('.', ',')} s`;
  return minutes ? `${minutes} min ${rest}` : rest;
}
type Deps = { config: Pick<Config, 'publicUrl'>; store: Store; now: () => Date; fetch?: typeof fetch };

/** El PDF con que un carrusel sale en LinkedIn: una página por lámina, en su orden. Falla si no entra en sus límites. */
export function carouselDocument(files: string[]): Buffer {
  if (!files.length) throw new Error('La pieza no tiene láminas para publicar.');
  if (files.length > MAX_SLIDES.linkedin) {
    throw new Error(`LinkedIn admite documentos de hasta ${MAX_SLIDES.linkedin} páginas y el carrusel tiene ${files.length}.`);
  }
  const pdf = imagesPdf(files.map((file) => ({ name: basename(file), bytes: readFileSync(file) })));
  if (pdf.length > MAX_MB * 1000 * 1000) {
    throw new Error(`LinkedIn admite documentos de hasta ${MAX_MB} MB y el PDF del carrusel pesa ${(pdf.length / 1000 / 1000).toFixed(1)} MB.`);
  }
  return pdf;
}

/**
 * LinkedIn personal sobre Share on LinkedIn y la Posts API; la imagen de un post y el video de un reel se suben
 * antes con las Images y Videos API. Las credenciales de la app salen de Ajustes;
 * cada publicación usa la cuenta y el token del canal que recibe. Los tokens duran 60 días y no se refrescan:
 * al vencer, el canal se reconecta.
 */
export function shareOnLinkedIn(deps: Deps): NetworkClient {
  const { config, store, now } = deps;
  const request = deps.fetch ?? fetch;

  /**
   * El único cliente HTTP de LinkedIn: un error llega como `LinkedIn: <mensaje>`. Un 401 es un token vencido o
   * revocado: el canal se desconectó. Sin respuesta, o con un fallo de su lado, es un `NoAnswer`.
   */
  async function call(url: string, init: RequestInit): Promise<{ body: Payload; headers: Headers }> {
    const response = await request(url, init).catch((cause: Error) => {
      throw new NoAnswer('LinkedIn no respondió.', { cause });
    });
    const body = (await response.json().catch(() => ({}))) as Payload;
    if (!response.ok) {
      const text = String(body.message ?? body.error_description ?? body.error ?? `HTTP ${response.status}`);
      if (response.status === 401) throw new ChannelDisconnected(`LinkedIn: ${text}`);
      if (response.status === 403) throw new Forbidden(`LinkedIn: ${text}`);
      if (response.status === 404) throw new InaccessiblePost(`LinkedIn: ${text}`);
      if (response.status >= 500) throw new NoAnswer(`LinkedIn: ${text}`);
      throw new Error(`LinkedIn: ${text}`);
    }
    return { body, headers: response.headers };
  }

  // Varias páginas pueden tener al mismo administrador y ambas apps el mismo Client ID.
  const memberKey = (token: string) => 'linkedin:member:' + createHash('sha256').update(token).digest('hex');
  function reserve(company: boolean, member: string, analytics: boolean) {
    const client = credentials.read(store, appId(company)).clientId ?? '';
    const key = 'linkedin:requests:' + client;
    const time = now().getTime();
    const recent = store.getSetting<{ time: number; member: string }[]>(key, [])
      .filter(entry => entry.time > time - 86400000);
    // Reserva margen para conectar y publicar aun si se fuerza la actualización.
    if (recent.length >= (analytics ? 450 : 500) ||
        recent.filter(entry => entry.member === member).length >= (analytics ? 90 : 100)) {
      throw new Error('LinkedIn: cuota de llamadas de Development agotada. Inténtalo más tarde.');
    }
    store.setSetting(key, [...recent, { time, member }]);
  }

  /** Las cifras acumuladas de una publicación. Una página se consulta de una vez; un perfil personal, cifra por cifra. */
  async function countsOf(channel: Channel, id: string): Promise<MetricCounts> {
    const kind = id.match(URN)?.[1];
    const urn = encodeURIComponent(id);
    const get = async (path: string) => {
      const { body } = await call(`${API_URL}/rest/${path}`, { headers: restHeaders(channel, true) });
      return (body.elements as Payload[])?.[0];
    };
    if (isPage(channel)) {
      const path = `organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(channel.accountId)}&${kind}s=List(${urn})`;
      const stats = (await get(path))?.totalShareStatistics as Record<string, number> | undefined;
      if (!stats) throw new MissingPost();
      return {
        likes: stats.likeCount ?? null, comments: stats.commentCount ?? null, saved: null,
        shares: stats.shareCount ?? null, reach: stats.uniqueImpressionsCount ?? null, views: stats.impressionCount ?? null,
      };
    }
    const count = async (metric: string) => {
      const value = (await get(`memberCreatorPostAnalytics?q=entity&entity=(${kind}:${urn})&aggregation=TOTAL&queryType=${metric}`))?.count;
      return typeof value === 'number' ? value : null;
    };
    // Sin alcance todavía no la midió: no se gastan las otras cuatro consultas.
    const reach = await count('MEMBERS_REACHED');
    if (reach === null) throw new MissingPost();
    return {
      reach, views: await count('IMPRESSION'), likes: await count('REACTION'),
      comments: await count('COMMENT'), shares: await count('RESHARE'), saved: null,
    };
  }

  function rest(channel: Channel, path: string, body: Payload) {
    return call(`${API_URL}/rest/${path}`, {
      method: 'POST',
      headers: { ...restHeaders(channel), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function restHeaders(channel: Channel | { token: string; admin: string }, analytics = false) {
    if ('admin' in channel) reserve(true, channel.admin, analytics);
    else {
      const company = isPage(channel);
      reserve(company, company ? store.getSetting(memberKey(channel.token), channel.accountId) : channel.accountId, analytics);
    }
    return {
      Authorization: `Bearer ${channel.token}`,
      'LinkedIn-Version': VERSION,
      'X-Restli-Protocol-Version': '2.0.0',
    };
  }

  /** Sube los bytes de un archivo, o de una parte, a la URL que entregó LinkedIn. */
  function put(channel: Channel, url: string, bytes: Uint8Array) {
    return call(url, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${channel.token}`, 'Content-Type': 'application/octet-stream' },
      // Una copia propia: `fetch` pide bytes sobre un ArrayBuffer y no una vista de Buffer.
      body: new Uint8Array(bytes),
    });
  }

  /**
   * Espera a que LinkedIn termine de procesar lo subido (`images`, `videos` o `documents`): un post con algo
   * que todavía no está disponible falla. Entrega la URN.
   */
  async function available(channel: Channel, api: 'images' | 'videos' | 'documents', urn: string, what: string): Promise<string> {
    for (let poll = 0; poll < MAX_POLLS; poll += 1) {
      const { body: state } = await call(`${API_URL}/rest/${api}/${encodeURIComponent(urn)}`, { headers: restHeaders(channel) });
      if (state.status === 'AVAILABLE') return urn;
      if (state.status === 'PROCESSING_FAILED') {
        throw new Error(`LinkedIn no pudo procesar ${what}: ${String(state.processingFailureReason ?? 'sin motivo')}.`);
      }
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
    throw new Error(`LinkedIn no terminó de procesar ${what}.`);
  }

  /** Images API: registra la imagen a nombre de `author`, sube sus bytes y espera a que LinkedIn la procese. */
  async function image(channel: Channel, author: string, file: string): Promise<string> {
    const { body } = await rest(channel, 'images?action=initializeUpload', { initializeUploadRequest: { owner: author } });
    const { uploadUrl, image: urn } = (body.value ?? {}) as { uploadUrl?: string; image?: string };
    if (!uploadUrl || !urn) throw new Error('LinkedIn no entregó dónde subir la imagen.');
    await put(channel, uploadUrl, readFileSync(file));
    return available(channel, 'images', urn, 'la imagen');
  }

  /**
   * Videos API: registra el video a nombre de `author`, sube cada parte donde LinkedIn indicó, cierra la subida
   * con los ETag de las partes en orden y espera a que LinkedIn lo procese. Entrega su URN.
   */
  async function video(channel: Channel, author: string, file: string): Promise<string> {
    const bytes = readFileSync(file);
    const seconds = mp4Seconds(bytes);
    if (seconds === null) throw new Error('No pude medir la duración del video MP4.');
    if (seconds < VIDEO_SECONDS.min || seconds > VIDEO_SECONDS.max) {
      throw new Error(`LinkedIn publica videos MP4 de 3 s a 30 min; este dura ${length(seconds)}.`);
    }
    const { body } = await rest(channel, 'videos?action=initializeUpload', {
      initializeUploadRequest: { owner: author, fileSizeBytes: bytes.length, uploadCaptions: false, uploadThumbnail: false },
    });
    const { video: urn, uploadToken = '', uploadInstructions = [] } = (body.value ?? {}) as {
      video?: string;
      uploadToken?: string;
      uploadInstructions?: { uploadUrl: string; firstByte: number; lastByte: number }[];
    };
    if (!urn || !uploadInstructions.length) throw new Error('LinkedIn no entregó dónde subir el video.');
    const uploadedPartIds: string[] = [];
    for (const part of uploadInstructions) {
      const { headers } = await put(channel, part.uploadUrl, bytes.subarray(part.firstByte, part.lastByte + 1));
      uploadedPartIds.push(headers.get('etag') ?? '');
    }
    await rest(channel, 'videos?action=finalizeUpload', { finalizeUploadRequest: { video: urn, uploadToken, uploadedPartIds } });
    return available(channel, 'videos', urn, 'el video');
  }

  /**
   * Lo que acompaña al post, ya subido: la imagen del post, el video del reel o el carrusel como documento,
   * que LinkedIn muestra pasando página por página. Null si el formato es solo texto.
   */
  async function media(channel: Channel, author: string, publication: PublishRequest): Promise<Payload | null> {
    if (publication.format === 'texto') return null;
    if (publication.format === 'carrusel') {
      return { id: await uploadDocument(channel, author, publication.files), title: publication.title ?? '' };
    }
    const [file] = publication.files;
    if (publication.format === 'post') {
      if (!file) throw new Error('Un post necesita su imagen.');
      return { id: await image(channel, author, file) };
    }
    if (isVideoFormat(publication.format)) {
      if (!file?.toLowerCase().endsWith('.mp4')) throw new Error(`Un ${publication.format} en LinkedIn necesita un video MP4.`);
      return { id: await video(channel, author, file) };
    }
    throw new Error(`LinkedIn todavía no publica ${publication.format}.`);
  }

  const configured = (company = false) => credentials.complete(store, appId(company));
  const callbackUrl = () => `${config.publicUrl}/api/connections/linkedin/callback`;

  /**
   * Sube el PDF del carrusel a la Documents API y espera a que LinkedIn lo procese: entrega la urn del documento. Si no
   * entra en los límites de LinkedIn falla antes de subir nada.
   */
  async function uploadDocument(channel: Channel, owner: string, files: string[]): Promise<string> {
    const pdf = carouselDocument(files);
    const { body } = await rest(channel, 'documents?action=initializeUpload', { initializeUploadRequest: { owner } });
    const target = (body.value ?? {}) as Payload;
    if (!target.uploadUrl || !target.document) throw new Error('LinkedIn no entregó dónde subir el documento.');
    await put(channel, String(target.uploadUrl), pdf);
    return available(channel, 'documents', String(target.document), 'el documento');
  }

  const authorOf = (channel: Channel) => (isPage(channel) ? channel.accountId : `urn:li:person:${channel.accountId}`);

  async function publish(channel: Channel, publication: PublishRequest, sending: (ref: string | null) => void = () => {}): Promise<Published> {
    const author = authorOf(channel);
    const attached = await media(channel, author, publication);
    sending(attached ? String(attached.id) : null);
    const created = await rest(channel, 'posts', {
      author,
      commentary: publication.caption,
      ...(attached ? { content: { media: attached } } : {}),
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    });
    const id = created.headers.get('x-restli-id') ?? '';
    if (!id) throw new NoAnswer('LinkedIn no dijo si la publicó.');
    const result: Published = { id, permalink: permalinkOf(id) };
    const comment = publication.firstComment?.trim();
    if (comment) {
      await rest(channel, `socialActions/${encodeURIComponent(id)}/comments`, {
        actor: author,
        object: id,
        message: { text: comment },
      }).catch((error: Error) => {
        result.warning = `No se publicó el primer comentario. ${error.message}`;
      });
    }
    return result;
  }

  /**
   * Las últimas publicaciones de la página, por el archivo o el texto del envío. Las de un perfil personal no se pueden leer:
   * LinkedIn solo da ese permiso a las apps que aprueba.
   */
  async function find(channel: Channel, sent: Sent): Promise<Found> {
    if (!isPage(channel)) return { state: 'ilegible' };
    const path = `posts?author=${encodeURIComponent(authorOf(channel))}&q=author&count=20&sortBy=CREATED`;
    let elements: Payload[];
    try {
      const { body } = await call(`${API_URL}/rest/${path}`, { headers: { ...restHeaders(channel), 'X-RestLi-Method': 'FINDER' } });
      elements = (body.elements ?? []) as Payload[];
    } catch (error) {
      if (error instanceof Forbidden) return { state: 'ilegible' };
      throw error;
    }
    const posts = since(elements.map((post) => ({ ...post, at: Number(post.publishedAt ?? post.createdAt ?? 0) })) as (Payload & { at: number })[], sent);
    const post = posts.find(({ content, commentary }) => {
      const file = (content as { media?: { id?: string } } | undefined)?.media?.id;
      return sent.ref && file ? file === sent.ref : plain(commentary) === plain(sent.caption);
    });
    if (post) return { state: 'salio', id: String(post.id), permalink: permalinkOf(String(post.id)) };
    // Si salió algo que no se reconoce, no se puede asegurar que no sea esta.
    return { state: posts.length ? 'ilegible' : 'no-salio' };
  }

  return {
    configured,
    grants,
    // Una persona conecta su perfil y una empresa, una de sus páginas.
    holder: (company) => (company ? 'Página de empresa' : 'Perfil personal'),
    setup: SETUP,
    redirectUri: callbackUrl,

    authorizeUrl(state, company = false) {
      if (!configured(company)) throw new InputError(SETUP);
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: credentials.read(store, appId(company)).clientId,
        redirect_uri: callbackUrl(),
        state,
        scope: company ? COMPANY_SCOPE : SCOPE,
      });
      return `${AUTHORIZE_URL}?${query}`;
    },

    async connect(code, company = false, organization = ''): Promise<Account[]> {
      const app = credentials.read(store, appId(company));
      const exchange = await call(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: app.clientId ?? '',
          client_secret: app.clientSecret ?? '',
          redirect_uri: callbackUrl(),
        }).toString(),
      });
      const token = String(exchange.body.access_token ?? '');
      if (!token) throw new Error('LinkedIn no entregó un token.');
      const expiresIn = Number(exchange.body.expires_in ?? 0);
      // LinkedIn los entrega separados por espacios o por comas.
      const scopes = String(exchange.body.scope ?? '').split(/[\s,]+/).filter(Boolean);
      const [publishing] = grants(company);
      if (scopes.length && !publishing.needs.every((scope) => scopes.includes(scope))) {
        throw new Error(`LinkedIn no dio permiso para ${publishing.name}. Vuelve a conectar y acepta todos los permisos.`);
      }
      const access = {
        token,
        // El reloj del servidor manda: el token vence `expires_in` segundos después de entregarse.
        expiresAt: expiresIn > 0 ? now().getTime() + expiresIn * 1000 : null,
        ...(scopes.length && { scopes }),
      };
      const headers = { Authorization: `Bearer ${token}` };
      if (company) {
        // Community Management permite identificar al administrador para la cuota sin pedir OpenID.
        const { body: member } = await call(`${API_URL}/v2/me?projection=(id)`, {
          headers: { ...headers, 'X-Restli-Protocol-Version': '2.0.0' },
        });
        if (typeof member.id !== 'string' || !member.id) throw new Error('LinkedIn no entregó el ID del administrador.');
        const admin = { token, admin: member.id };
        const pages: string[] = [];
        for (let start = 0; ; start += 100) {
          const path = `organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=100&start=${start}`;
          const { body } = await call(`${API_URL}/rest/${path}`, { headers: restHeaders(admin) });
          const entries = (body.elements ?? []) as Payload[];
          for (const entry of entries) {
            const urn = String(entry.organization ?? entry.organizationTarget);
            if (entry.role === 'ADMINISTRATOR' && entry.state === 'APPROVED' && /^urn:li:organization:\d+$/.test(urn)
              && (!organization || urn === `urn:li:organization:${organization}`)) pages.push(urn);
          }
          if (entries.length < 100 || (organization && pages.length)) break;
        }
        if (!pages.length) throw new InputError('Se requiere un superadministrador de la página de LinkedIn.');
        const accounts: Account[] = [];
        for (const page of pages) {
          const id = page.split(':').pop();
          const { body } = await call(`${API_URL}/rest/organizations/${id}`, { headers: restHeaders(admin) });
          accounts.push({ accountId: page, username: String(body.localizedName ?? page), avatar: '', ...access });
        }
        store.setSetting(memberKey(token), member.id);
        return accounts;
      }
      const { body: member } = await call(`${API_URL}/v2/userinfo`, { headers });
      if (!member.sub) throw new Error('LinkedIn no entregó la cuenta conectada.');
      return [{
        accountId: String(member.sub),
        username: String(member.name ?? ''),
        avatar: String(member.picture ?? ''),
        ...access,
      }];
    },

    publish,
    find,

    async insights(channel, previous) {
      const company = isPage(channel);
      const posts = store.channelPosts(channel);
      const media = new Map(previous?.media.map(entry => [entry.permalink, entry]));
      const inaccessible = new Set(previous?.inaccessible);
      let warning = '';
      let measured = false;
      let unanswered = false;
      // Primero las publicaciones sin medir. Las ya medidas rotan al final de la cola.
      const order = [...media.keys()];
      const queue = [...posts].sort((a, b) => order.indexOf(a.permalink) - order.indexOf(b.permalink));
      for (const post of queue) {
        const id = post.permalink.match(IN_LINK);
        if (!id) continue;
        const entry: MediaInsight = { id: id[1], caption: post.copy, type: post.format, permalink: post.permalink,
          timestamp: post.published_at, thumbnail: '', saved: null, views: null, reach: null, shares: null, likes: 0, comments: 0 };
        try {
          const counts = await countsOf(channel, id[1]);
          // En Analítica un perfil personal se suma con todas sus cifras o conserva las de antes.
          if (!company && Object.entries(counts).some(([key, value]) => key !== 'saved' && value === null)) throw new MissingPost();
          Object.assign(entry, counts, { likes: counts.likes ?? 0, comments: counts.comments ?? 0 });
          if (company) entry.unreported = (['likes', 'comments'] as const).filter((key) => counts[key] === null);
          measured = true;
          entry.measuredAt = now().getTime();
          inaccessible.delete(post.permalink);
          media.delete(post.permalink);
          media.set(post.permalink, entry);
        } catch (error) {
          if (error instanceof ChannelDisconnected) throw error;
          if (error instanceof MissingPost) {
            if (error instanceof InaccessiblePost) {
              inaccessible.add(post.permalink);
              media.delete(post.permalink);
            }
            warning = 'LinkedIn no devolvió todas las métricas. Se conservan las últimas disponibles.';
            continue;
          }
          warning = (error as Error).message;
          unanswered = true;
          break;
        }
      }
      const links = new Set(posts.map(post => post.permalink));
      return { fetchedAt: !measured && warning && previous ? previous.fetchedAt : now().getTime(), username: channel.username, followers: 0, mediaCount: posts.length,
        media: [...media.values()].filter(entry => links.has(entry.permalink)),
        inaccessible: [...inaccessible].filter(link => links.has(link)), warning, ...(unanswered && { unanswered: measured ? 'parte' as const : 'todo' as const }) };
    },

    async measure(channel, { external_id, permalink }) {
      const id = permalink?.match(IN_LINK)?.[1] ?? external_id;
      if (!id || !URN.test(id)) return null;
      return countsOf(channel, id).catch((error: Error) => {
        if (error instanceof InaccessiblePost) throw new Gone(error.message);
        if (error instanceof MissingPost) return null;
        throw error;
      });
    },
  };
}
