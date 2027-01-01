/**
 * Leer una página que envió la persona. La baja el servidor y no Claude: así se abre esa dirección y ninguna otra, y lo
 * que diga la página no puede hacer que el agente visite otra con datos del perfil en la dirección (ADR-0006).
 */
import { lookup } from 'node:dns';
import { request as http } from 'node:http';
import { request as https, type RequestOptions } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { type Readable, pipeline } from 'node:stream';
import { createBrotliDecompress, createUnzip } from 'node:zlib';
import { InputError, type Message } from './domain.ts';

export type Page = { url: string; title: string; text: string };
/** Baja una página y la deja en texto. Lanza `InputError` con el motivo si no se puede leer. */
export type PageReader = (url: string, signal?: AbortSignal) => Promise<Page>;

const PAGE_BYTES = 3 * 1024 * 1024;
export const PAGE_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

const PRIVATE = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) PRIVATE.addSubnet(address, prefix, 'ipv4');
// De las direcciones IPv6 públicas (2000::/3), las que llevan dentro una IPv4 podrían ser una privada.
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]] as const) PRIVATE.addSubnet(address, prefix, 'ipv6');
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet('2000::', 3, 'ipv6');

/** Si una IP es de internet: ni esta máquina, ni su red, ni la de su proveedor. */
export function publicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !PRIVATE.check(address, 'ipv4');
  return version === 6 && PUBLIC_V6.check(address, 'ipv6') && !PRIVATE.check(address, 'ipv6');
}

const PRIVATE_LINK = 'Ese enlace no es de una página pública.';

/** Resuelve un nombre solo si todas sus direcciones se admiten; la conexión usa las que se comprobaron. */
export const guarded = (allowed: (address: string) => boolean): LookupFunction => (hostname, options, callback) =>
  lookup(hostname, { ...options, all: true }, (error, found) => {
    if (error) return callback(error, '', 0);
    if (!found.length || !found.every(({ address }) => allowed(address))) return callback(new InputError(PRIVATE_LINK) as Error, '', 0);
    if (options.all) return callback(null, found);
    callback(null, found[0].address, found[0].family);
  });

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', iquest: '¿', iexcl: '¡', euro: '€', copy: '©',
};
const decoded = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,10}));/gi, (whole, decimal, hex, name) => {
    if (name) return ENTITIES[name] ?? whole;
    const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
const tidy = (text: string) =>
  decoded(text).split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

/** El texto que se lee en una página, con un salto por bloque, y su título. */
export function pageText(html: string): Pick<Page, 'title' | 'text'> {
  const title = /<title[^<>]*>([^<]*)/i.exec(html)?.[1] ?? '';
  const body = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    // Sin quitar `head` entero: su cierre es opcional y se llevaría la página.
    .replace(/<(script|style|noscript|template|svg|title|iframe)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/<\/?(?:p|div|section|article|main|header|footer|nav|aside|h[1-6]|ul|ol|li|table|tr|blockquote|pre|figure|figcaption|br|hr|dl|dt|dd|form)\b[^<>]*>/gi, '\n')
    .replace(/<\/?t[dh]\b[^<>]*>/gi, ' ')
    .replace(/<[^<>]*>/g, '');
  return { title: tidy(title).replaceAll('\n', ' '), text: tidy(body) };
}

const UNREADABLE: Record<string, string> = {
  'application/pdf': 'Es un PDF. Adjúntalo como archivo para leerlo.',
};
const STATUS: Record<number, string> = { 401: 'La página pide iniciar sesión.', 403: 'La página no deja que la app la lea.', 404: 'La página no existe.', 410: 'La página ya no existe.', 429: 'La página no deja que la app la lea ahora.' };

/** De dónde sale la ficha pública de un video de YouTube, sin clave ni cuenta: https://oembed.com */
const YOUTUBE_CARD = 'https://www.youtube.com/oembed';

/** El id del video si la dirección es de uno de YouTube; null si no. */
export function youtubeVideo({ hostname, pathname, searchParams }: URL): string | null {
  const host = hostname.replace(/^(?:www|m|music)\./, '');
  const id = host === 'youtu.be' ? pathname.slice(1)
    : host !== 'youtube.com' ? ''
      : pathname === '/watch' ? (searchParams.get('v') ?? '') : (/^\/(?:shorts|live|embed)\/([^/]+)/.exec(pathname)?.[1] ?? '');
  return /^[\w-]{11}$/.test(id) ? id : null;
}

type Answer = { redirect: string } | { type: string; body: Buffer };

/** Qué respuesta se acepta: hasta cuántos bytes y, según su tipo, por qué no (null si sirve). */
type Wanted = { bytes: number; tooBig: string; refuses: (type: string) => string | null };

const PAGE: Wanted = {
  bytes: PAGE_BYTES,
  tooBig: 'La página es demasiado grande para leerla.',
  refuses: (type) => (/^(?:text\/|application\/(?:xhtml\+xml|json|xml))/.test(type) ? null : (UNREADABLE[type.split(';')[0].trim()] ?? 'No es una página de texto. Adjúntala como archivo si quieres usarla.')),
};

function get(url: URL, allowed: (address: string) => boolean, signal: AbortSignal, wanted: Wanted = PAGE): Promise<Answer> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new InputError('Ese enlace no se puede abrir.');
  // Con una IP en la dirección, Node no resuelve ningún nombre.
  if (isIP(host) && !allowed(host)) throw new InputError(PRIVATE_LINK);
  const options: RequestOptions = {
    signal,
    lookup: guarded(allowed),
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; ContentEngine/1.0)', accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5', 'accept-language': 'es,en;q=0.8', 'accept-encoding': 'gzip, br' },
  };
  return new Promise((resolve, reject) => {
    const sent = (url.protocol === 'https:' ? https : http)(url, options, (response) => {
      const { statusCode = 0, headers } = response;
      const refuse = (reason: string) => {
        response.destroy();
        reject(new InputError(reason));
      };
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        response.destroy();
        return resolve({ redirect: headers.location });
      }
      if (statusCode !== 200) return refuse(STATUS[statusCode] ?? `La página respondió con un error (${statusCode}).`);
      const type = String(headers['content-type'] ?? 'text/html').toLowerCase();
      const refused = wanted.refuses(type);
      if (refused) return refuse(refused);
      const chunks: Buffer[] = [];
      let size = 0;
      const collect = (source: Readable) =>
        source.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > wanted.bytes) return refuse(wanted.tooBig);
          chunks.push(chunk);
        });
      const done = (error?: Error | null) => (error ? reject(error) : resolve({ type, body: Buffer.concat(chunks) }));
      const encoding = headers['content-encoding'];
      const unpack = encoding === 'br' ? createBrotliDecompress() : encoding === 'gzip' || encoding === 'deflate' ? createUnzip() : null;
      if (unpack) collect(pipeline(response, unpack, done));
      else collect(response).on('end', () => done()).on('error', done);
    });
    sent.on('error', reject);
    sent.end();
  });
}

/**
 * La ficha de un video de YouTube. Su página se arma con scripts y leída sin navegador no trae nada del video; bajarlo, o
 * sacar sus subtítulos por fuera de la API, no lo permite YouTube (ADR-0022).
 */
async function youtubeCard(id: string, source: string, allowed: (address: string) => boolean, signal: AbortSignal): Promise<Page> {
  const url = `https://www.youtube.com/watch?v=${id}`;
  const answer = await get(new URL(`${source}?format=json&url=${encodeURIComponent(url)}`), allowed, signal).catch((error) => {
    if (error instanceof InputError) throw new InputError('YouTube no dio la ficha de ese video: puede ser privado, haberse quitado o no dejar que otros lo muestren.');
    throw error;
  });
  const { title = '', author_name = '' } = 'body' in answer ? (JSON.parse(answer.body.toString('utf8')) as { title?: string; author_name?: string }) : {};
  if (!title) throw new InputError('YouTube no dio la ficha de ese video.');
  return { url, title, text: `Video de YouTube.\nTítulo: ${title}\nCanal: ${author_name}\nEsta ficha no incluye lo que se ve ni lo que se dice en el video.` };
}

/** Pide la dirección y sigue sus saltos; cada uno pasa las mismas comprobaciones. */
async function follow(url: URL, allowed: (address: string) => boolean, signal: AbortSignal, wanted: Wanted = PAGE): Promise<{ url: URL; type: string; body: Buffer }> {
  let next = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const answer = await get(next, allowed, signal, wanted);
    if (!('redirect' in answer)) return { url: next, ...answer };
    next = new URL(answer.redirect, next);
  }
  throw new InputError('El enlace redirige demasiadas veces.');
}

/** `allowed`: a qué direcciones se puede conectar; en producción, solo a las públicas. */
export function pageReader(allowed: (address: string) => boolean = publicAddress, youtube = YOUTUBE_CARD): PageReader {
  return async (address, signal) => {
    const limit = AbortSignal.timeout(PAGE_TIMEOUT_MS);
    const url = new URL(address);
    try {
      const video = youtubeVideo(url);
      if (video) return await youtubeCard(video, youtube, allowed, signal ? AbortSignal.any([signal, limit]) : limit);
      const { url: final, type, body } = await follow(url, allowed, signal ? AbortSignal.any([signal, limit]) : limit);
      const charset = /charset="?([\w-]+)/.exec(type)?.[1] ?? /<meta[^>]+charset="?([\w-]+)/i.exec(body.subarray(0, 2048).toString('latin1'))?.[1] ?? 'utf-8';
      const text = decoder(charset).decode(body);
      const page = /html/.test(type) || /^\s*<(?:!doctype html|html)/i.test(text) ? pageText(text) : { title: '', text: text.trim() };
      if (!page.text) throw new InputError('La página no trae texto que se pueda leer sin un navegador.');
      return { url: final.href, ...page };
    } catch (error) {
      if (error instanceof InputError || signal?.aborted) throw error;
      throw new InputError(limit.aborted ? 'La página tardó demasiado en responder.' : 'No se pudo abrir la página.');
    }
  };
}

/** Baja un archivo que la persona señaló con un enlace. Lanza `InputError` con el motivo si no se puede. */
export type FileDownloader = (url: string, signal?: AbortSignal) => Promise<Buffer>;

const FILE_BYTES = 20 * 1024 * 1024;
const FILE_TIMEOUT_MS = 60_000;

/** Las mismas defensas que al leer una página: solo direcciones públicas, también en cada salto. */
export function fileDownloader(allowed: (address: string) => boolean = publicAddress, bytes = FILE_BYTES): FileDownloader {
  const wanted: Wanted = {
    bytes,
    tooBig: 'El archivo del enlace es demasiado grande.',
    refuses: (type) => (/^text\/html|^application\/xhtml/.test(type) ? 'Ese enlace lleva a una página, no a un archivo. Envía el enlace directo al SKILL.md o al .zip, o el de su carpeta en GitHub.' : null),
  };
  return async (address, signal) => {
    const limit = AbortSignal.timeout(FILE_TIMEOUT_MS);
    try {
      return (await follow(new URL(address), allowed, signal ? AbortSignal.any([signal, limit]) : limit, wanted)).body;
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof InputError) throw new InputError(error.message.replace(/^La página/, 'El archivo'), error.code);
      throw new InputError(limit.aborted ? 'El archivo tardó demasiado en bajar.' : 'No se pudo bajar el archivo.');
    }
  };
}

function decoder(charset: string): TextDecoder {
  try {
    return new TextDecoder(charset);
  } catch {
    return new TextDecoder();
  }
}

/** Una dirección escrita en un texto, con o sin `https://`. La de un correo no cuenta. */
const LINK = /(?:(?<![a-z\d])https?:\/\/[^\s<>"'`“”‘’«»—]+|(?<![\w@./-])(?:[a-z\d-]+\.)+[a-z]{2,}(?![\w-]*@)(?:\/[^\s<>"'`“”‘’«»—]*)?)/gi;
/** Lo que suele quedar pegado al final: puntuación y las marcas de Markdown. */
const TRAILING = /[.,;:!?)\]}…*_–]+$/;

const whole = (raw: string) => (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);

/** Con qué se comparan dos direcciones: la página es la misma con `http` o `https`, con barra final o sin ella, y en cualquier sección. */
export function linkKey(raw: string): string {
  if (!URL.canParse(whole(raw))) return '';
  const { host, pathname, search } = new URL(whole(raw));
  return `${host}${pathname.replace(/\/$/, '')}${search}`;
}

/** Las direcciones que hay en un texto. De una que termina en puntuación van las dos lecturas: el signo puede ser suyo. */
export const linksIn = (text: string): string[] =>
  (text.match(LINK) ?? []).flatMap((raw) => raw.split(/,(?=https?:\/\/)/i)).flatMap((raw) => [...new Set([raw, raw.replace(TRAILING, '')])]);

/** Las direcciones que la persona envió en el hilo, adjuntas o escritas, por su clave. */
function sentLinks(messages: Message[]): Map<string, string> {
  const own = messages.filter(({ author }) => author === 'persona');
  const attached = own.flatMap(({ attachments }) => attachments.filter(({ kind }) => kind === 'enlace').map(({ name }) => name));
  return new Map([...own.flatMap(({ text }) => linksIn(text)), ...attached].filter((raw) => linkKey(raw)).map((raw) => [linkKey(raw), new URL(whole(raw)).href]));
}

/** La dirección, si la envió la persona en estos mensajes; si no, falla. */
export function sentLink(messages: Message[], asked: unknown): string {
  const url = typeof asked === 'string' ? sentLinks(messages).get(linkKey(asked.trim())) : undefined;
  if (!url) throw new InputError('Solo se abren los enlaces que la persona envió en este hilo.', 403);
  return url;
}

/** De dónde sale una dirección en el hilo: la envió la persona o ya es fuente ahí (`known`). null si de ninguno. */
export function linkOrigin(messages: Message[], known: string[], asked: unknown): { url: string; origin: 'persona' | 'hilo' } | null {
  const key = typeof asked === 'string' ? linkKey(asked.trim()) : '';
  const sent = key && sentLinks(messages).get(key);
  if (sent) return { url: sent, origin: 'persona' };
  const source = key && known.find((url) => linkKey(url) === key);
  return source ? { url: source, origin: 'hilo' } : null;
}

/**
 * Comprueba que un encargo solo lleve enlaces que envió la persona o que ya son fuente en el hilo (`known`). Quien lo recibe
 * navega. Solo rige sin consola: sin esto, una página que leyó el coordinador podría mandarlo a otra con datos del perfil en la dirección.
 */
export function checkLinks(messages: Message[], known: string[], text: string): void {
  const allowed = new Set([...sentLinks(messages).keys(), ...known.map(linkKey)]);
  // Un nombre suelto como «squai.io» se menciona sin querer abrirlo.
  const strange = linksIn(text).filter((raw) => /^https?:|\//i.test(raw)).filter((raw) => !allowed.has(linkKey(raw)) && !allowed.has(linkKey(raw.replace(TRAILING, ''))));
  if (strange.length) throw new InputError(`En un encargo solo van enlaces que envió la persona o que ya son fuente en este hilo. Quita ${strange[0]}: si está en un documento del perfil, nombra el documento.`);
}
