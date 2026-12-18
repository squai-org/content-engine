// Los insumos de producción de cada pieza aprobada (ADR 0004): lo que la producción lee del perfil dueño queda fijado
// por huella en la carpeta de insumos de la pieza, fuera del workspace y de su historial de edición, que rota. Producir,
// revisar y reproducir una versión leen de ahí; una pieza aprobada antes de conservarlos sigue leyendo el perfil actual.
// Cada pieza tiene su carpeta: nada se comparte entre piezas, así que se borra entera al terminar su vida.

import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, normalize, sep } from 'node:path';
import type { Context } from './context.ts';
import { durationKey, FinalError, InputError, type Insumos, type InsumoRecurso, type Item, RESOURCE_KINDS, resourceKey, type Reproduccion, type TemplateDocument } from './domain.ts';
import type { CompositionJob } from './render.ts';
import { resourceRefs } from './resources.ts';
import { activeDocument } from './visual-templates.ts';
import type { Workspace } from './workspace.ts';

const HASH = /^[\da-f]{64}$/;
/** Un archivo guardado por huella, con la extensión del original cuando importa (una foto, un video). */
const BLOB = /^[\da-f]{64}(?:\.[a-z\d]{1,5})?$/;
const ID = /^[\w-]+$/;

export const sha256 = (content: string | Uint8Array): string => createHash('sha256').update(content).digest('hex');

/** La huella de un archivo leyéndolo por partes: un video grabado no se carga entero en memoria. */
function hashFile(path: string): string {
  const hash = createHash('sha256');
  const chunk = Buffer.alloc(1 << 20);
  const fd = openSync(path, 'r');
  try {
    for (let read = readSync(fd, chunk); read > 0; read = readSync(fd, chunk)) hash.update(chunk.subarray(0, read));
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

/** Escribe sin dejar un archivo a medias: a un temporal y después lo renombra. */
function atomic(target: string, write: (tmp: string) => void): void {
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.${randomUUID()}.tmp`;
  try {
    write(tmp);
    renameSync(tmp, target);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/**
 * La carpeta de insumos de una pieza, `<dataDir>/insumos/<id>`: su contenido por huella (`contenido/`) y las copias de
 * los archivos comunes del workspace que usó (`compartidos/`). Nada la rota: se borra entera al terminar la pieza.
 */
export function insumosFolder(config: { dataDir: string }, id: string) {
  if (!ID.test(id)) throw new Error(`Id de pieza inválido para sus insumos: ${id}.`);
  const root = join(config.dataDir, 'insumos', id);
  const path = (blob: string) => join(root, 'contenido', blob);
  return {
    root,
    put(content: string | Uint8Array): string {
      const hash = sha256(content);
      if (!existsSync(path(hash))) atomic(path(hash), (tmp) => writeFileSync(tmp, content));
      return hash;
    },
    get(hash: string): Buffer<ArrayBuffer> | null {
      return HASH.test(hash) && existsSync(path(hash)) ? readFileSync(path(hash)) : null;
    },
    /** Copia un archivo (nunca lo mueve ni lo toca) y devuelve su nombre: la huella con su extensión. */
    putFile(source: string): string {
      const blob = `${hashFile(source)}${extname(source).toLowerCase()}`;
      if (!BLOB.test(blob)) throw new Error(`Extensión no admitida para un insumo: ${source}.`);
      if (!existsSync(path(blob))) atomic(path(blob), (tmp) => copyFileSync(source, tmp, constants.COPYFILE_FICLONE));
      return blob;
    },
    /** La ruta de un archivo guardado con `putFile`, o null si ya no está. */
    file(blob: string): string | null {
      return BLOB.test(blob) && existsSync(path(blob)) ? path(blob) : null;
    },
    /**
     * Un archivo común del workspace (`rel`, relativo a `base`) tal como lo usó la pieza: la primera vez se copia desde
     * el workspace, después se lee la copia. El original nunca se toca. null si no existe ni en la pieza ni en la base.
     */
    shared(base: string, rel: string): string | null {
      const clean = normalize(rel);
      if (isAbsolute(clean) || clean.split(sep).includes('..')) throw new Error(`Ruta común inválida: ${rel}.`);
      const copy = join(root, 'compartidos', clean);
      if (existsSync(copy)) return copy;
      const source = join(base, clean);
      if (!existsSync(source) || !statSync(source).isFile()) return null;
      atomic(copy, (tmp) => copyFileSync(source, tmp, constants.COPYFILE_FICLONE));
      return copy;
    },
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}

type Folder = ReturnType<typeof insumosFolder>;

function invalid(): never {
  throw new InputError('Los insumos aprobados de la pieza están dañados.', 409);
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : invalid();

const hashes = (value: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(record(value)).map(([key, hash]) => [key, typeof hash === 'string' && HASH.test(hash) ? hash : invalid()]));

function resourceOf(value: unknown): InsumoRecurso {
  const { resource, sha256: hash, listed } = record(value);
  const { id, version, kind, name, mime, pack } = record(resource);
  if (typeof id !== 'string' || !Number.isInteger(version) || !RESOURCE_KINDS.includes(kind as never) ||
      typeof name !== 'string' || typeof mime !== 'string' || typeof hash !== 'string' || !HASH.test(hash) || typeof listed !== 'boolean') {
    invalid();
  }
  return { resource: { id, version: version as number, kind: kind as InsumoRecurso['resource']['kind'], name, mime, ...(pack ? { pack: pack as never } : {}) }, sha256: hash, listed };
}

/** Los insumos guardados bajo `hash`, validados al leerlos del almacén. */
function readInsumos(folder: Folder, hash: string): Insumos {
  const bytes = folder.get(hash);
  if (!bytes) throw new InputError(`Faltan los insumos aprobados de la pieza (${hash.slice(0, 12)}).`, 409);
  let value: Record<string, unknown>;
  try {
    value = record(JSON.parse(bytes.toString('utf8')));
  } catch {
    return invalid();
  }
  const skills = value.profile_skills;
  if (typeof value.profile !== 'string' || !Array.isArray(skills) || skills.some((name) => typeof name !== 'string')) invalid();
  const resources = record(value.resources);
  for (const [key, entry] of Object.entries(resources)) if (resourceKey(resourceOf(entry).resource) !== key) invalid();
  return {
    profile: value.profile as string,
    files: hashes(value.files),
    profile_skills: skills as string[],
    visual: hashes(value.visual),
    resources: Object.fromEntries(Object.entries(resources).map(([key, entry]) => [key, resourceOf(entry)])),
    adapters: hashes(value.adapters),
  };
}

type CaptureContext = Pick<Context, 'workspace' | 'store' | 'capabilities'> & { config: { dataDir: string } };

/**
 * Fija lo que leería ahora la producción de la pieza en su perfil dueño: archivos, documentos activos de las plantillas
 * visuales, recursos de la biblioteca y los que nombran (con sus bytes) y la declaración de cada adaptador de render.
 * Idempotente: el mismo contenido da la misma huella. `missing` son las versiones de recurso nombradas que el perfil
 * no tiene.
 */
export function captureInsumos(ctx: CaptureContext, item: Item): { hash: string; missing: string[] } {
  const folder = insumosFolder(ctx.config, item.id);
  const put = (content: string | Uint8Array) => folder.put(content);
  const live = ctx.workspace.profile(item.profile_id);
  const { files, profile_skills } = live.snapshot(put);
  if (durationKey(item)) {
    const graphics = !item.spec?.skills || item.spec.skills.some(choice => choice.category === 'graficos' && choice.option);
    files['motor/video'] = put(live.videoRenderer(graphics).html);
  }
  const texts = [JSON.stringify(item.spec ?? {}), ...Object.values(files).map((hash) => folder.get(hash)?.toString('utf8') ?? '')];
  const visual: Record<string, string> = {};
  for (const name of live.list('templates')) {
    const html = live.read('templates', name);
    const document = html === null ? null : activeDocument(ctx.store, item.profile_id, name, html);
    if (!document) continue;
    const json = JSON.stringify(document);
    texts.push(json);
    visual[name] = put(json);
  }
  const library = new Set(live.resources.list().map(resourceKey));
  const resources: Record<string, InsumoRecurso> = {};
  const missing: string[] = [];
  for (const key of [...new Set([...library, ...texts.flatMap(resourceRefs)])].sort()) {
    try {
      const { resource: { retired: _, ...resource }, bytes } = live.resources.read(key);
      resources[key] = { resource, sha256: put(bytes), listed: library.has(key) };
    } catch {
      missing.push(key);
    }
  }
  const adapters = Object.fromEntries(ctx.capabilities.map((adapter) => [adapter.id, sha256(JSON.stringify(adapter))]));
  const insumos: Insumos = { profile: item.profile_id, files, profile_skills, visual, resources, adapters };
  return { hash: put(JSON.stringify(insumos)), missing };
}

/** Lo que alcanza para leer una pieza: el workspace y, si la pieza tiene insumos, la carpeta de datos con su almacén. */
export type PiezaContext = { workspace: Workspace; config: { dataDir?: string } };

export type ProfileFiles = ReturnType<Workspace['profile']>;

type PiezaRef = Pick<Item, 'id' | 'profile_id' | 'insumos'>;

function folderOf(ctx: PiezaContext, item: Pick<Item, 'id'>) {
  if (!ctx.config.dataDir) throw new Error('La pieza tiene insumos aprobados pero no hay carpeta donde leerlos.');
  return insumosFolder({ dataDir: ctx.config.dataDir }, item.id);
}

function frozen(ctx: PiezaContext, item: PiezaRef & { insumos: string }) {
  const folder = folderOf(ctx, item);
  const insumos = readInsumos(folder, item.insumos);
  // Unos insumos son de un solo perfil: nunca resuelven lo de otro.
  if (insumos.profile !== item.profile_id) throw new InputError('Los insumos aprobados son de otro perfil.', 409);
  return { insumos, blob: folder.get, shared: (rel: string) => folder.shared(ctx.workspace.root, rel) };
}

/**
 * Un archivo común del workspace que usa la pieza (un efecto de sonido, un ícono, un personaje), por su ruta relativa
 * al workspace: con insumos, la copia de la pieza, hecha la primera vez que lo usa; sin ellos, el del workspace.
 */
export function archivoComun(ctx: PiezaContext, item: Pick<Item, 'id' | 'insumos'>, rel: string): string {
  if (!item.insumos) return join(ctx.workspace.root, rel);
  return folderOf(ctx, item).shared(ctx.workspace.root, rel) ?? join(ctx.workspace.root, rel);
}

/**
 * Lo del perfil dueño que rige la pieza: los insumos con que se aprobó o, sin ellos (antes de aprobar, o aprobada antes
 * de conservarlos), el perfil actual. Toda lectura de producción, revisión y reproducción pasa por aquí.
 */
export function perfilDePieza(ctx: PiezaContext, item: PiezaRef): ProfileFiles {
  return item.insumos
    ? ctx.workspace.profile(item.profile_id, frozen(ctx, { ...item, insumos: item.insumos }))
    : ctx.workspace.profile(item.profile_id);
}

type VisualStore = Partial<Pick<Context['store'], 'getVisualTemplate' | 'getVisualVersion'>>;

/** El documento activo de la plantilla visual `template` para la pieza: el de sus insumos o, sin ellos, el actual. */
export function documentoVisual(
  ctx: PiezaContext & { store?: VisualStore },
  item: PiezaRef,
  template: string,
): TemplateDocument | null {
  if (item.insumos) {
    const { insumos, blob } = frozen(ctx, { ...item, insumos: item.insumos });
    const hash = insumos.visual[template];
    const bytes = hash ? blob(hash) : null;
    return bytes ? (JSON.parse(bytes.toString('utf8')) as TemplateDocument) : null;
  }
  const { store } = ctx;
  if (!store?.getVisualTemplate || !store.getVisualVersion) return null;
  const html = ctx.workspace.profile(item.profile_id).read('templates', template);
  return html === null ? null : activeDocument({ getVisualTemplate: store.getVisualTemplate, getVisualVersion: store.getVisualVersion }, item.profile_id, template, html);
}

/** Lo que falta en el almacén de los insumos de la pieza, nombrado para avisarlo: nunca se sustituye por lo actual. */
export function ausentes(ctx: PiezaContext, item: PiezaRef): string[] {
  if (!item.insumos) return [];
  const { insumos, blob } = frozen(ctx, { ...item, insumos: item.insumos });
  const gone = (hash: string) => blob(hash) === null;
  return [
    ...Object.entries(insumos.files).filter(([, hash]) => gone(hash)).map(([file]) => file),
    ...Object.entries(insumos.visual).filter(([, hash]) => gone(hash)).map(([name]) => `plantilla visual ${name}`),
    ...Object.entries(insumos.resources).filter(([, entry]) => gone(entry.sha256)).map(([key]) => `recurso:${key}`),
  ];
}

/** Los adaptadores de render que cambiaron o ya no están desde que se fijaron los insumos de la pieza. */
export function adaptadoresCambiados(ctx: PiezaContext & Pick<Context, 'capabilities'>, item: PiezaRef): string[] {
  if (!item.insumos) return [];
  const { insumos } = frozen(ctx, { ...item, insumos: item.insumos });
  const now = new Map(ctx.capabilities.map((adapter) => [adapter.id, sha256(JSON.stringify(adapter))]));
  return Object.entries(insumos.adapters).filter(([id, hash]) => now.get(id) !== hash).map(([id]) => id);
}

const INSUMO = 'insumo:';
/** Lo que escribe la composición, no lo que lee: no se copia a los insumos. */
const OUTPUTS = ['path', 'frames', 'signal'];

const isFile = (value: string) => isAbsolute(value) && existsSync(value) && statSync(value).isFile();

/**
 * Guarda lo que reproduce una versión sin Claude: la composición final, con cada archivo que lee (el video, la música,
 * los efectos, la imagen anterior) copiado en los insumos de la pieza, y la foto de fondo de una story. Devuelve su huella.
 */
export function guardarReproduccion(
  ctx: { config: { dataDir: string } },
  item: Pick<Item, 'id'>,
  { compose, backdrop }: { compose?: CompositionJob; backdrop?: string },
): string {
  const folder = insumosFolder(ctx.config, item.id);
  const copy = (value: unknown): unknown => {
    if (typeof value === 'string') return isFile(value) ? INSUMO + folder.putFile(value) : value;
    if (Array.isArray(value)) return value.map(copy);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copy(entry)]));
    return value;
  };
  const record: Reproduccion = {};
  if (compose) {
    record.compose = copy(Object.fromEntries(Object.entries(compose).filter(([key]) => !OUTPUTS.includes(key))));
    record.frames = compose.frames.length;
  }
  if (backdrop) record.backdrop = folder.putFile(backdrop);
  return folder.put(JSON.stringify(record));
}

/**
 * Lo guardado para reproducir una versión, con las rutas de sus archivos en los insumos de la pieza. Lo que falta se
 * nombra en el error: nunca se sustituye por el archivo actual.
 */
export function leerReproduccion(ctx: PiezaContext, item: Pick<Item, 'id'>, hash: string): { compose?: Omit<CompositionJob, 'path' | 'frames'>; frames: number; backdrop?: string } {
  const folder = folderOf(ctx, item);
  const bytes = folder.get(hash);
  if (!bytes) throw new FinalError('Faltan en los insumos de la pieza los archivos de esta versión: ya no se reproduce.');
  const record = JSON.parse(bytes.toString('utf8')) as Reproduccion;
  const missing: string[] = [];
  const resolve = (value: unknown): unknown => {
    if (typeof value === 'string' && value.startsWith(INSUMO)) {
      const blob = value.slice(INSUMO.length);
      const path = folder.file(blob);
      if (!path) missing.push(blob);
      return path ?? value;
    }
    if (Array.isArray(value)) return value.map(resolve);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, resolve(entry)]));
    return value;
  };
  const compose = record.compose === undefined ? undefined : (resolve(record.compose) as Omit<CompositionJob, 'path' | 'frames'>);
  const backdrop = record.backdrop ? (folder.file(record.backdrop) ?? (missing.push(record.backdrop), undefined)) : undefined;
  if (missing.length) throw new FinalError(`Faltan en los insumos de la pieza: ${missing.join(', ')}. No se sustituyen por los actuales.`);
  return { compose, frames: record.frames ?? 0, ...(backdrop ? { backdrop } : {}) };
}

/** Borra la carpeta de insumos de la pieza. */
export function borrarInsumos(ctx: { config: { dataDir: string } }, item: Pick<Item, 'id'>): void {
  insumosFolder(ctx.config, item.id).remove();
}
