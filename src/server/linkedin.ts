import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { Config } from './config.ts';
import * as credentials from './credentials.ts';
import type { Store } from './db.ts';
import { type Account, type Channel, InputError } from './domain.ts';
import { ChannelDisconnected, type NetworkClient, type PublishRequest, type Published } from './networks.ts';
import { imagesPdf } from './pdf.ts';

/** Qué falta para conectar cuentas mientras el servidor no tenga la app de la red. */
const SETUP = 'Falta configurar el Client ID y el Client Secret de LinkedIn en Ajustes para conectar LinkedIn.';

const AUTHORIZE_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const API_URL = 'https://api.linkedin.com';
/** Share on LinkedIn para publicar y OpenID para saber quién es la cuenta (su `sub`, nombre y foto). */
const SCOPE = 'openid profile w_member_social';
/** La versión de la API de LinkedIn: cada una dura al menos un año desde su mes. Revisar antes de 2027-11. */
const VERSION = '202611';
const APP = 'linkedin';
/** El video que acepta LinkedIn: un MP4 de 3 s a 30 min. */
const VIDEO_SECONDS = { min: 3, max: 30 * 60 };
const POLL_MS = 5000;
const MAX_POLLS = 60;
/** Los límites de un documento en LinkedIn. */
const MAX_PAGES = 300;
const MAX_MB = 100;

type Payload = Record<string, unknown>;

/**
 * La duración de un MP4 en segundos, leída de la caja `mvhd` dentro de `moov`, o null si el archivo no la
 * tiene. Una caja empieza con su tamaño (32 bits; 1 = 64 bits a continuación; 0 = hasta el final) y su tipo.
 */
function mp4Seconds(bytes: Buffer): number | null {
  const box = (type: string, start: number, end: number) => {
    for (let at = start; at + 8 <= end; ) {
      let size = bytes.readUInt32BE(at);
      let header = 8;
      if (size === 1 && at + 16 <= end) [size, header] = [Number(bytes.readBigUInt64BE(at + 8)), 16];
      else if (size === 0) size = end - at;
      if (size < header) return null;
      if (bytes.toString('latin1', at + 4, at + 8) === type) return { start: at + header, end: Math.min(at + size, end) };
      at += size;
    }
    return null;
  };
  const moov = box('moov', 0, bytes.length);
  const mvhd = moov && box('mvhd', moov.start, moov.end);
  if (!mvhd) return null;
  // Versión 0: fechas de 32 bits, escala en el byte 12 y duración de 32 bits; versión 1: de 64 bits, escala en el 20.
  const long = bytes[mvhd.start] === 1;
  if (mvhd.end - mvhd.start < (long ? 32 : 20)) return null;
  const scale = bytes.readUInt32BE(mvhd.start + (long ? 20 : 12));
  const duration = long ? Number(bytes.readBigUInt64BE(mvhd.start + 24)) : bytes.readUInt32BE(mvhd.start + 16);
  return scale ? duration / scale : null;
}

/** «2 s», «2,6 s» o «30 min 0,5 s». */
function length(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = `${String(Math.round((seconds - minutes * 60) * 10) / 10).replace('.', ',')} s`;
  return minutes ? `${minutes} min ${rest}` : rest;
}
type Deps = { config: Pick<Config, 'publicUrl'>; store: Store; now: () => Date; fetch?: typeof fetch };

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
   * revocado: el canal se desconectó.
   */
  async function call(url: string, init: RequestInit): Promise<{ body: Payload; headers: Headers }> {
    const response = await request(url, init);
    const body = (await response.json().catch(() => ({}))) as Payload;
    if (!response.ok) {
      const text = String(body.message ?? body.error_description ?? body.error ?? `HTTP ${response.status}`);
      if (response.status === 401) throw new ChannelDisconnected(`LinkedIn: ${text}`);
      throw new Error(`LinkedIn: ${text}`);
    }
    return { body, headers: response.headers };
  }

  function rest(channel: Channel, path: string, body: Payload) {
    return call(`${API_URL}/rest/${path}`, {
      method: 'POST',
      headers: { ...restHeaders(channel), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  const restHeaders = (channel: Channel) => ({
    Authorization: `Bearer ${channel.token}`,
    'LinkedIn-Version': VERSION,
    'X-Restli-Protocol-Version': '2.0.0',
  });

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
    if (publication.format === 'reel') {
      if (!file?.toLowerCase().endsWith('.mp4')) throw new Error('Un reel en LinkedIn necesita un video MP4.');
      return { id: await video(channel, author, file) };
    }
    throw new Error(`LinkedIn todavía no publica ${publication.format}.`);
  }

  const configured = () => credentials.complete(store, APP);
  const callbackUrl = () => `${config.publicUrl}/api/connections/linkedin/callback`;

  /**
   * Arma el PDF del carrusel, una página por lámina en su orden, lo sube a la Documents API y espera a que
   * LinkedIn lo procese: entrega la urn del documento. Si no entra en los límites de LinkedIn falla antes de subir nada.
   */
  async function uploadDocument(channel: Channel, owner: string, files: string[]): Promise<string> {
    if (!files.length) throw new Error('La pieza no tiene láminas para publicar.');
    if (files.length > MAX_PAGES) {
      throw new Error(`LinkedIn admite documentos de hasta ${MAX_PAGES} páginas y el carrusel tiene ${files.length}.`);
    }
    const pdf = imagesPdf(files.map((file) => ({ name: basename(file), bytes: readFileSync(file) })));
    if (pdf.length > MAX_MB * 1000 * 1000) {
      const size = (pdf.length / 1000 / 1000).toFixed(1);
      throw new Error(`LinkedIn admite documentos de hasta ${MAX_MB} MB y el PDF del carrusel pesa ${size} MB.`);
    }
    const { body } = await rest(channel, 'documents?action=initializeUpload', { initializeUploadRequest: { owner } });
    const target = (body.value ?? {}) as Payload;
    if (!target.uploadUrl || !target.document) throw new Error('LinkedIn no entregó dónde subir el documento.');
    await put(channel, String(target.uploadUrl), pdf);
    return available(channel, 'documents', String(target.document), 'el documento');
  }

  async function publish(channel: Channel, publication: PublishRequest): Promise<Published> {
    const author = `urn:li:person:${channel.accountId}`;
    const attached = await media(channel, author, publication);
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
    if (!id) throw new Error('LinkedIn no entregó el id de la publicación.');
    const result: Published = { id, permalink: `https://www.linkedin.com/feed/update/${id}/` };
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

  return {
    configured,
    setup: SETUP,
    redirectUri: callbackUrl,

    authorizeUrl(state) {
      if (!configured()) throw new InputError(SETUP);
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: credentials.read(store, APP).clientId,
        redirect_uri: callbackUrl(),
        state,
        scope: SCOPE,
      });
      return `${AUTHORIZE_URL}?${query}`;
    },

    async connect(code): Promise<Account> {
      const app = credentials.read(store, APP);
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
      const { body: member } = await call(`${API_URL}/v2/userinfo`, { headers: { Authorization: `Bearer ${token}` } });
      if (!member.sub) throw new Error('LinkedIn no entregó la cuenta conectada.');
      return {
        accountId: String(member.sub),
        username: String(member.name ?? ''),
        avatar: String(member.picture ?? ''),
        token,
        // El reloj del servidor manda: el token vence `expires_in` segundos después de entregarse.
        expiresAt: expiresIn > 0 ? now().getTime() + expiresIn * 1000 : null,
      };
    },

    publish,

    async insights() {
      throw new Error('LinkedIn no entrega métricas de perfiles personales.');
    },
  };
}
