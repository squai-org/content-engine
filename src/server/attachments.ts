/**
 * Los adjuntos del chat: qué se admite, dónde se guardan y cómo los recibe el agente. Viven en `<dataDir>/adjuntos/<perfil>`,
 * aparte de `media/`, así que ninguno sale en una pieza por haberse adjuntado. Qué hacer con cada uso lo dice `coordinador.md`.
 */
import { randomUUID } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { ReadableStream } from 'node:stream/web';
import type { Media } from './agents.ts';
import type { Context } from './context.ts';
import { type Attachment, ATTACHMENT_MAX_MB, ATTACHMENT_USES, type AttachmentUse, type AttachmentView, DAY_MS, DELIVERED, InputError, LINK_NOTICE, MAX_ATTACHMENTS, type Medium, PHOTO_MAX_BYTES } from './domain.ts';
import type { NewAttachment } from './attachments-store.ts';
import { consoleOpen } from './sala.ts';
import { AUDIO_MAX_BYTES, AUDIO_TYPES, BACKDROP_TYPES, receive } from './media.ts';

const MB = 1024 * 1024;
const VIDEO_MAX_BYTES = ATTACHMENT_MAX_MB * MB;
const TEXT_MAX_BYTES = 2 * MB;
const PACK_MAX_BYTES = 50 * MB;
const MAX_URL = 2000;
const MAX_NAME = 200;
/** Cuánto espera un adjunto que se subió y no se envió. */
const UNSENT_DAYS = 7;
/** Lo que cabe en un turno: la API de Claude admite 32 MB por petición, ya en base64. */
const TURN_BYTES = 20 * MB;
const TURN_TEXT = 200_000;

type Type = {
  mime: string;
  matches: (head: Buffer) => boolean;
  max: number;
  /**
   * Cómo llega al agente: como contenido, como texto, `watch` si lo mira él con `mirar_video`, o null si no lo puede
   * interpretar. Claude no recibe video: solo imágenes, texto y PDF.
   */
  reads: 'media' | 'text' | 'watch' | null;
  publishable: boolean;
};

const starts = (...bytes: number[]) => (head: Buffer) => head.subarray(0, bytes.length).equals(Buffer.from(bytes));
const says = (...marks: string[]) => (head: Buffer) => marks.includes(head.subarray(0, 4).toString('latin1'));
/** El primer bloque de un MP4 o MOV; un MOV antiguo empieza sin `ftyp`. */
const movie = (head: Buffer) => ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(head.subarray(4, 8).toString('latin1'));
const zip = says('PK\x03\x04');

const text = (mime: string): Type => ({ mime, matches: () => true, max: TEXT_MAX_BYTES, reads: 'text', publishable: false });
const video = (mime: string, matches: Type['matches']): Type => ({ mime, matches, max: VIDEO_MAX_BYTES, reads: 'watch', publishable: true });
const pack = (mime: string, matches: Type['matches'], max: number): Type => ({ mime, matches, max, reads: null, publishable: false });
const every = (types: Record<string, Pick<Type, 'mime' | 'matches'>>, rest: Omit<Type, 'mime' | 'matches'>) =>
  Object.fromEntries(Object.entries(types).map(([extension, type]) => [extension, { ...type, ...rest }]));

const TYPES: Record<string, Type> = {
  ...every(BACKDROP_TYPES, { max: PHOTO_MAX_BYTES, reads: 'media', publishable: true }),
  ...every(AUDIO_TYPES, { max: AUDIO_MAX_BYTES, reads: null, publishable: true }),
  '.pdf': { mime: 'application/pdf', matches: says('%PDF'), max: 15 * MB, reads: 'media', publishable: true },
  '.txt': text('text/plain'),
  '.md': text('text/markdown'),
  '.csv': text('text/csv'),
  '.json': text('application/json'),
  '.srt': text('application/x-subrip'),
  '.vtt': text('text/vtt'),
  '.svg': text('image/svg+xml'),
  '.docx': pack('application/vnd.openxmlformats-officedocument.wordprocessingml.document', zip, 15 * MB),
  '.pptx': pack('application/vnd.openxmlformats-officedocument.presentationml.presentation', zip, PACK_MAX_BYTES),
  '.xlsx': pack('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip, 15 * MB),
  '.zip': pack('application/zip', zip, PACK_MAX_BYTES),
  '.woff2': pack('font/woff2', says('wOF2'), 15 * MB),
  '.otf': pack('font/otf', says('OTTO'), 15 * MB),
  '.ttf': pack('font/ttf', (head) => starts(0, 1, 0, 0)(head) || says('true')(head), 15 * MB),
  '.mp4': video('video/mp4', movie),
  '.m4v': video('video/x-m4v', movie),
  '.mov': video('video/quicktime', movie),
  '.webm': video('video/webm', starts(0x1a, 0x45, 0xdf, 0xa3)),
};

/** Cualquier otro formato: la app no sabe qué es y lo guarda como llega. */
const OTHER = pack('application/octet-stream', () => true, PACK_MAX_BYTES);
const typeFor = (name: string): Type => { const extension = extensionOf({ name }); return Object.hasOwn(TYPES, extension) ? TYPES[extension] : OTHER; };

const folderOf = (ctx: Context, profile: string) => join(ctx.config.dataDir, 'adjuntos', profile);
/** La extensión con que se guarda; vacía si no es una corriente. */
const extensionOf = ({ name }: Pick<Attachment, 'name'>) => /^\.[a-z\d]{1,16}$/.exec(extname(name).toLowerCase())?.[0] ?? '';
const fileOf = (attachment: Pick<Attachment, 'id' | 'name'>) => `${attachment.id}${extensionOf(attachment)}`;
const typeOf = (attachment: Pick<Attachment, 'kind' | 'name'>) => (attachment.kind === 'archivo' ? typeFor(attachment.name) : undefined);

export function videoName(rawName: string): string {
  const name = cleanName(rawName);
  if (!TYPES[extensionOf({ name })]?.mime.startsWith('video/')) throw new InputError('Formato no admitido. Usa mp4, m4v, mov o webm.');
  return name;
}

export function checkVideo(name: string, head: Buffer): void {
  const extension = extensionOf({ name });
  if (!TYPES[extension].matches(head)) throw new InputError(`El contenido no es un archivo ${extension}.`);
}

function cleanName(rawName: string): string {
  const name = basename(rawName.replaceAll('\\', '/')).replace(/\p{Cc}/gu, '').trim();
  if (!name || /^\.+$/.test(name) || name.length > MAX_NAME) throw new InputError('Nombre de archivo inválido.');
  return name;
}

const usesOf = (attachment: Attachment): AttachmentUse[] =>
  ATTACHMENT_USES.filter((use) => use !== 'publicar' || attachment.kind === 'enlace' || typeOf(attachment)?.publishable);

const UNREAD = 'El agente no puede leer este formato: sabrá que lo adjuntaste, pero no qué contiene.';

function noticeOf(attachment: Attachment): string | null {
  if (attachment.kind === 'enlace') return LINK_NOTICE;
  if (typeOf(attachment)?.reads === 'watch') return 'El agente mira sus fotogramas y lee lo que se dice en él.';
  if (typeOf(attachment)?.reads) return null;
  return consoleOpen() ? 'El agente lo abre con su consola.' : UNREAD;
}

export const attachmentView = (attachment: Attachment): AttachmentView => {
  const { id, kind, name, mime, size, use } = attachment;
  return { id, kind, name, mime, size, use, uses: usesOf(attachment), notice: noticeOf(attachment) };
};

/** El adjunto, solo si es de ese perfil. */
function owned(ctx: Context, profile: string, id: string): Attachment {
  const found = ctx.store.attachments.get(id);
  if (found?.profile_id !== profile) throw new InputError('No existe ese adjunto.', 404);
  return found;
}

function checkText(path: string, name: string): void {
  try {
    if (new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)).includes('\0')) throw new Error('binario');
  } catch {
    throw new InputError(`«${name}» no es un texto en UTF-8.`);
  }
}

/**
 * Atiende una subida y, si se rechaza antes de terminar de leerla, lee lo que falta: si el servidor cierra a medias, el
 * navegador ve un corte y no el motivo.
 */
async function drained<T>(body: ReadableStream, work: (body: ReadableStream) => Promise<T>): Promise<T> {
  const reader = body.getReader();
  const through = new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
  });
  try {
    return await work(through);
  } finally {
    for (let left = VIDEO_MAX_BYTES; left > 0; ) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (done) break;
      left -= value.length;
    }
  }
}

/** Recibe un archivo con el id que eligió el navegador: repetir la subida tras un corte devuelve el mismo adjunto. */
export function saveAttachment(ctx: Context, profile: string, id: string, name: string, body: ReadableStream | null) {
  if (!body) throw new InputError('El archivo está vacío.');
  return drained(body, (stream) => store(ctx, profile, id, name, stream));
}

async function store(ctx: Context, profile: string, id: string, rawName: string, body: ReadableStream): Promise<{ created: boolean; attachment: AttachmentView }> {
  if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)) throw new InputError('Id de adjunto inválido.');
  const known = () => {
    const saved = ctx.store.attachments.get(id);
    if (saved && saved.profile_id !== profile) throw new InputError('Ese adjunto ya existe.', 409);
    return saved && { created: false, attachment: attachmentView(saved) };
  };
  const saved = known();
  if (saved) return saved;
  const name = cleanName(rawName);
  const type = typeFor(name);
  const folder = folderOf(ctx, profile);
  mkdirSync(folder, { recursive: true });
  const max = type.mime.startsWith('video/') ? Math.min(type.max, ctx.config.videoUpload.videoBytes, ctx.config.videoUpload.requestBytes) : type.max;
  const incoming = await receive(join(folder, id), body, max, `El archivo pesa más de ${max / MB} MB.`, (head) => {
    if (!head.length) throw new InputError('El archivo está vacío.');
    if (!type.matches(head)) throw new InputError(`El contenido no es un archivo ${extensionOf({ name })}.`);
  });
  try {
    if (type.reads === 'text') checkText(incoming, name);
    // Dos subidas del mismo id pudieron correr a la vez: gana la primera que llega aquí.
    const other = known();
    if (other) return other;
    return { created: true, attachment: keepFile(ctx, profile, id, name, type.mime, incoming) };
  } finally {
    rmSync(incoming, { force: true });
  }
}

function keepFile(ctx: Context, profile: string, id: string, name: string, mime: string, incoming: string): AttachmentView {
  const folder = folderOf(ctx, profile);
  mkdirSync(folder, { recursive: true });
  const attachment: Attachment = { id, profile_id: profile, message_id: null, kind: 'archivo', name, mime, size: statSync(incoming).size, use: 'referencia' };
  const path = join(folder, fileOf(attachment));
  renameSync(incoming, path);
  try {
    ctx.store.attachments.add(attachment);
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  }
  return attachmentView(attachment);
}

/** El ensamblado ya verificado se convierte en el mismo adjunto que recibe el chat de una sola vez. */
export function keepVideoAttachment(ctx: Context, profile: string, id: string, name: string, incoming: string): AttachmentView {
  const saved = ctx.store.attachments.get(id);
  if (saved) return attachmentView(owned(ctx, profile, id));
  return keepFile(ctx, profile, id, name, TYPES[extensionOf({ name })].mime, incoming);
}

/** Dónde está el archivo de un adjunto del perfil, para servirlo. */
export function attachmentFile(ctx: Context, profile: string, id: string): { folder: string; file: string; attachment: Attachment } {
  const attachment = owned(ctx, profile, id);
  if (attachment.kind !== 'archivo') throw new InputError('No existe ese adjunto.', 404);
  return { folder: folderOf(ctx, profile), file: fileOf(attachment), attachment };
}

/** El archivo de un adjunto como la subida de un recurso, con los campos que la describen. */
export function attachmentForm(ctx: Context, profile: string, id: string, fields: Record<string, string>): FormData {
  const { folder, file, attachment } = attachmentFile(ctx, profile, id);
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  form.set('files', new File([readFileSync(join(folder, file))], attachment.name, { type: attachment.mime }));
  return form;
}

function discard(ctx: Context, attachment: Attachment): void {
  ctx.store.attachments.remove(attachment.id);
  rmSync(join(folderOf(ctx, attachment.profile_id), fileOf(attachment)), { force: true });
}

/** Quita un adjunto que todavía no se envió. */
export function removeAttachment(ctx: Context, profile: string, id: string): void {
  const attachment = owned(ctx, profile, id);
  if (attachment.message_id !== null) throw new InputError('Ese adjunto ya se envió.', 409);
  discard(ctx, attachment);
}

/** Borra los adjuntos que nadie envió y los restos de subidas cortadas. */
export function purgeAttachments(ctx: Context): void {
  const limit = ctx.now().getTime() - UNSENT_DAYS * DAY_MS;
  for (const attachment of ctx.store.attachments.unsentBefore(new Date(limit).toISOString())) discard(ctx, attachment);
  const root = join(ctx.config.dataDir, 'adjuntos');
  if (!existsSync(root)) return;
  for (const entry of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    const path = join(root, entry);
    if (entry.endsWith('.incoming') && statSync(path).mtimeMs < limit) rmSync(path, { force: true });
  }
}

function link(profile: string, raw: string): Attachment {
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || raw.length > MAX_URL) throw new InputError('Enlace inválido.');
  return { id: randomUUID(), profile_id: profile, message_id: null, kind: 'enlace', name: url.href, mime: '', size: 0, use: 'referencia' };
}

/** Los adjuntos que pide un mensaje, comprobados: del perfil, sin enviar antes y con un uso que su tipo admite. */
export function requested(ctx: Context, profile: string, list: unknown): NewAttachment[] {
  if (!Array.isArray(list)) throw new InputError('Adjuntos inválidos.');
  if (list.length > MAX_ATTACHMENTS) throw new InputError(`Un mensaje admite hasta ${MAX_ATTACHMENTS} adjuntos.`);
  const chosen = list.map((entry: unknown, index) => {
    const { id, url, use } = (entry ?? {}) as Record<string, unknown>;
    let attachment: Attachment;
    if (typeof url === 'string') attachment = link(profile, url);
    else {
      const saved = typeof id === 'string' ? ctx.store.attachments.get(id) : null;
      if (saved?.profile_id !== profile) throw new InputError(`El adjunto ${index + 1} ya no está en el servidor. Quítalo y vuelve a adjuntarlo.`, 404);
      if (saved.message_id !== null) throw new InputError(`«${saved.name}» ya se envió en otro mensaje.`, 409);
      attachment = saved;
    }
    const allowed = usesOf(attachment).find((each) => each === use);
    if (!allowed) throw new InputError(use === 'publicar' ? `«${attachment.name}» no se puede publicar.` : 'Uso de adjunto inválido.');
    return { ...attachment, use: allowed };
  });
  if (new Set(chosen.map(({ id }) => id)).size !== chosen.length) throw new InputError('Hay un adjunto repetido.');
  return chosen;
}

/**
 * Por qué Claude no podría leer un archivo que por fuera parece bueno; null si se puede. La API rechaza el turno entero por
 * un PDF con contraseña o un archivo cortado, así que se dice antes de enviarlo.
 */
function damage(mime: string, bytes: Buffer): string | null {
  const text = () => bytes.toString('latin1');
  if (mime === 'application/pdf' && /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(text())) return 'No se puede leer: el PDF está protegido con contraseña.';
  const whole =
    mime === 'application/pdf' ? bytes.includes('startxref')
    : mime === 'image/png' ? bytes.includes('IEND')
    : mime === 'image/jpeg' ? bytes.includes(Buffer.from([0xff, 0xd9]))
    : mime === 'image/webp' ? bytes.length >= 12 && bytes.length >= bytes.readUInt32LE(4) + 8
    : true;
  return whole ? null : 'No se puede leer: el archivo está dañado o incompleto.';
}

/** El contenido de un adjunto que un agente puede leer, comprobado. Lanza `InputError` con el motivo si no se puede. */
export function readableFile(ctx: Context, profile: string, id: string): { attachment: Attachment; bytes: Buffer; text: boolean } {
  const { folder, file, attachment } = attachmentFile(ctx, profile, id);
  const reads = typeOf(attachment)?.reads;
  if (reads !== 'media' && reads !== 'text') throw new InputError(`«${attachment.name}» está en un formato que los agentes no leen. Pide el documento en PDF, en texto o como imagen.`);
  const path = join(folder, file);
  if (!existsSync(path)) throw new InputError(`«${attachment.name}» ya no está en el servidor.`, 404);
  const bytes = readFileSync(path);
  const problem = damage(attachment.mime, bytes);
  if (problem) throw new InputError(`«${attachment.name}»: ${problem}`);
  return { attachment, bytes, text: reads === 'text' };
}

/** Los datos de un adjunto que van con su mensaje en el hilo, sin el contenido. */
export const attachmentLabel = ({ id, name, use }: Attachment) => ({ id, nombre: name, uso: use });

const mediumOf = (mime: string): Medium => (mime === 'application/pdf' ? 'pdf' : 'imagen');
/** Lo que el modelo tiene que recibir, además de texto, para leer esos adjuntos. */
export const mediaIn = (attachments: Pick<Attachment, 'kind' | 'name' | 'mime'>[]): Medium[] =>
  [...new Set(attachments.flatMap((attachment) => (typeOf(attachment)?.reads === 'media' ? [mediumOf(attachment.mime)] : [])))];

/** Lo que ocupa una imagen para el agente, en caracteres de texto. */
const IMAGE_CHARS = 6000;

/** Cuánto ocupa el contenido de un adjunto al entregarlo, en caracteres. De un PDF no se saben las páginas: cuentan sus bytes. */
export function weightOf(attachment: Attachment): number {
  const reads = typeOf(attachment)?.reads;
  if (reads === 'text') return Math.min(attachment.size, TURN_TEXT);
  return reads === 'media' ? (attachment.mime.startsWith('image/') ? IMAGE_CHARS : attachment.size) : 0;
}

/** Cómo se llama un adjunto en la carpeta que ve Claude: con su nombre, y sin chocar con otro igual. */
function givenName({ id, name }: Pick<Attachment, 'id' | 'name'>): string {
  const whole = `${id.slice(0, 8)}-${name}`;
  return Buffer.byteLength(whole) <= 240 ? whole : `${id}${extensionOf({ name })}`;
}
/** Dónde encuentra Claude un adjunto, si trabaja con consola. */
export const pathLabel = (attachment: Attachment, given?: string) => (given && attachment.kind === 'archivo' ? { ruta: join(given, givenName(attachment)) } : {});

/**
 * Deja esos adjuntos en la carpeta de solo lectura que ve Claude, y quita los que ya no van. Son enlaces a los mismos
 * archivos: no ocupan disco otra vez, y en la sala nadie los puede cambiar.
 */
export function giveAttachments(ctx: Context, attachments: Attachment[], given: string): void {
  mkdirSync(given, { recursive: true });
  const files = new Map(attachments.filter(({ kind }) => kind === 'archivo').map((attachment) => [givenName(attachment), join(folderOf(ctx, attachment.profile_id), fileOf(attachment))]));
  for (const name of readdirSync(given)) if (!files.has(name)) rmSync(join(given, name), { force: true });
  for (const [name, path] of files) {
    if (!existsSync(path) || existsSync(join(given, name))) continue;
    try {
      linkSync(path, join(given, name));
    } catch {
      // En otro disco no se puede enlazar.
      copyFileSync(path, join(given, name));
    }
  }
}

/** El principio de un archivo, para comprobar de qué formato es. */
function headOf(path: string): Buffer {
  const file = openSync(path, 'r');
  try {
    const head = Buffer.alloc(16);
    return head.subarray(0, readSync(file, head, 0, head.length, 0));
  } finally {
    closeSync(file);
  }
}

/**
 * Guarda como adjunto un archivo que hizo el agente, para el mensaje que está respondiendo, con las mismas comprobaciones que
 * uno que se sube. `take` lo copia fuera de su alcance y dice dónde quedó.
 */
export function deliverFile(ctx: Context, profile: string, message: number, rawName: string, take: () => string): Attachment {
  const name = cleanName(rawName);
  const incoming = take();
  try {
    const type = typeFor(name);
    const { size } = statSync(incoming);
    if (!size) throw new InputError('El archivo está vacío.');
    if (size > type.max) throw new InputError(`El archivo pesa más de ${type.max / MB} MB.`);
    if (!type.matches(headOf(incoming))) throw new InputError(`El contenido no es un archivo ${extensionOf({ name })}.`);
    if (type.reads === 'text') checkText(incoming, name);
    return keepDelivered(ctx, profile, message, name, incoming);
  } finally {
    rmSync(incoming, { force: true });
  }
}

function keepDelivered(ctx: Context, profile: string, message: number, name: string, incoming: string): Attachment {
  const id = randomUUID();
  const attachment: Attachment = { id, profile_id: profile, message_id: message, kind: 'archivo', name, mime: typeFor(name).mime, size: statSync(incoming).size, use: DELIVERED };
  const path = join(folderOf(ctx, profile), fileOf(attachment));
  mkdirSync(folderOf(ctx, profile), { recursive: true });
  renameSync(incoming, path);
  try {
    ctx.store.attachments.deliver(message, attachment);
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  }
  return attachment;
}

/** Con qué se lee un adjunto cuyo contenido no se entrega. `given`: si Claude lo tiene en una carpeta. */
export function pointerOf(attachment: Attachment, given = false): string {
  if (attachment.kind === 'enlace') return 'Se lee con `abrir_enlace`.';
  const reads = typeOf(attachment)?.reads;
  if (given) return `Está en su ruta.${reads === 'watch' ? ' Se mira y se escucha con `mirar_video`.' : ''}`;
  if (!reads) return UNREAD;
  if (reads === 'watch') return 'Se mira y se escucha con `mirar_video`.';
  // El resultado de una herramienta lleva texto e imágenes, no un PDF.
  return attachment.mime === 'application/pdf' ? 'No va aquí por su tamaño: un PDF solo llega con el mensaje que lo adjunta.' : 'No va aquí: se lee con `abrir_adjunto`.';
}

/**
 * Lo que el agente recibe de unos adjuntos: una línea por cada uno y, aparte, el contenido que interpreta. El orden es el
 * de prioridad. `given`: la carpeta donde también los tiene, si trabaja con consola. Lo que no cabe en el turno, o no está en `admits`, queda con su aviso. El texto va como JSON, sin forma de salirse de su campo.
 */
export function deliver(ctx: Context, attachments: Attachment[], admits?: Medium[], given?: string): { lines: string[]; media: Media[] } {
  const media: Media[] = [];
  let bytes = 0;
  let characters = 0;
  const elsewhere = given ? ' Está en su ruta.' : '';
  const lines = attachments.map((attachment) => {
    const line = { ...attachmentLabel(attachment), tipo: attachment.kind === 'enlace' ? 'enlace' : attachment.mime, ...pathLabel(attachment, given) };
    if (attachment.kind === 'enlace') return { ...line, contenido: pointerOf(attachment) };
    const reads = typeOf(attachment)?.reads;
    if (!reads) return { ...line, ...(given ? { contenido: pointerOf(attachment, true) } : { aviso: UNREAD }) };
    if (reads === 'watch') return { ...line, contenido: pointerOf(attachment, !!given) };
    const path = join(folderOf(ctx, attachment.profile_id), fileOf(attachment));
    if (!existsSync(path)) return { ...line, aviso: 'El archivo ya no está en el servidor.' };
    if (reads === 'text') {
      const content = readFileSync(path, 'utf8');
      const kept = content.slice(0, TURN_TEXT - characters);
      characters += kept.length;
      return { ...line, texto: kept, ...(kept.length < content.length ? { aviso: `El texto no cabe entero: ${given ? 'sigue en su ruta' : 'falta el final'}.` } : {}) };
    }
    if (admits && !admits.includes(mediumOf(attachment.mime))) return { ...line, aviso: `El modelo de este turno no recibe este tipo de archivo.${elsewhere}` };
    const data = readFileSync(path);
    const problem = damage(attachment.mime, data);
    if (problem) return { ...line, aviso: problem };
    if (bytes + attachment.size > TURN_BYTES) return { ...line, aviso: given ? `No cabe con los demás adjuntos.${elsewhere}` : 'No cabe con los demás adjuntos: el agente no ve su contenido.' };
    bytes += attachment.size;
    media.push({ label: `Adjunto ${attachment.id}`, mime: attachment.mime, data: data.toString('base64') });
    return { ...line, contenido: `Va aparte, después del texto «Adjunto ${attachment.id}».` };
  });
  return { lines: lines.map((line) => JSON.stringify(line)), media };
}
