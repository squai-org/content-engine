// Los insumos de producción de cada pieza aprobada (ADR 0004): lo que la producción lee del perfil dueño queda fijado
// por huella en la carpeta de insumos de la pieza, fuera del workspace y de su historial de edición, que rota. Producir,
// revisar y reproducir una versión leen de ahí; una pieza aprobada antes de conservarlos sigue leyendo el perfil actual.
// Cada pieza tiene su carpeta: nada se comparte entre piezas, así que se borra entera al terminar su vida.

import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, normalize, sep } from 'node:path';
import type { Context } from './context.ts';
import { FinalError, InputError, type Insumos, type InsumoRecurso, type Item, RESOURCE_KINDS, resourceKey, type Reproduccion, type SkillFile } from './domain.ts';
import { savedTemplate, type TemplateCite, templateCites } from './plantillas.ts';
import { resourceRefs } from './resources.ts';
import type { Workspace } from './workspace.ts';

const HASH = /^[\da-f]{64}$/;
/** Un archivo guardado por huella, con la extensión del original cuando importa (una foto, un video). */
const BLOB = /^[\da-f]{64}(?:\.[a-z\d]{1,5})?$/;
const ID = /^[\w-]+$/;

export const sha256 = (content: string | Uint8Array): string => createHash('sha256').update(content).digest('hex');

/** La huella de un archivo leyéndolo por partes: un video grabado no se carga entero en memoria. */
export function hashFile(path: string): string {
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
      // Uno dañado se vuelve a escribir: así renovar las instrucciones lo recupera.
      if (!this.get(hash)) atomic(path(hash), (tmp) => writeFileSync(tmp, content));
      return hash;
    },
    get(hash: string): Buffer<ArrayBuffer> | null {
      if (!HASH.test(hash) || !existsSync(path(hash))) return null;
      const bytes = readFileSync(path(hash));
      return sha256(bytes) === hash ? bytes : null;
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
/** El inventario de auxiliares; ninguna ruta sale de la carpeta de su skill. */
function skillFiles(value: unknown): NonNullable<Insumos['skill_files']> {
  return Object.fromEntries(Object.entries(record(value)).map(([name, files]) => [name, Object.fromEntries(Object.entries(record(files)).map(([path, entry]) => {
    const { sha256, origin, version } = record(entry);
    const safe = /^[a-z0-9][a-z0-9-]*$/i.test(name) && !/[\\:\0]/.test(path) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
    if (!safe || typeof sha256 !== 'string' || !HASH.test(sha256) || (origin !== 'perfil' && origin !== 'general') || (version !== null && typeof version !== 'number')) invalid();
    return [path, { sha256, origin, version } as SkillFile];
  }))]));
}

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
    ...(value.skill_files !== undefined && { skill_files: skillFiles(value.skill_files) }),
    resources: Object.fromEntries(Object.entries(resources).map(([key, entry]) => [key, resourceOf(entry)])),
    ...(value.templates !== undefined && { templates: hashes(value.templates) }),
  };
}

type CaptureContext = Pick<Context, 'workspace'> & { config: { dataDir: string } };

/** Las plantillas que cita la pieza y todavía no tiene fijadas, cada una en su versión. Las que ya no existen se resuelven al producir. */
function captureTemplates(ctx: CaptureContext, item: Item, kept: Record<string, string> = {}): { templates?: Record<string, string>; texts: string[] } {
  const live = ctx.workspace.profile(item.profile_id);
  const folder = insumosFolder(ctx.config, item.id);
  const added = templateCites(JSON.stringify([item.message, item.annotations])).filter(({ cite }) => !kept[cite]).flatMap((each) => {
    const html = savedTemplate(live, each);
    return html === null ? [] : [{ cite: each.cite, html }];
  });
  const templates = { ...kept, ...Object.fromEntries(added.map(({ cite, html }) => [cite, folder.put(html)])) };
  return { ...(Object.keys(templates).length && { templates }), texts: added.map(({ html }) => html) };
}

/** Fija en `resources` los recursos que citan `texts` y todavía no están; devuelve los que no se pudieron leer. */
function fijarCitados(live: ReturnType<Workspace['profile']>, folder: ReturnType<typeof insumosFolder>, resources: Record<string, InsumoRecurso>, texts: string[]): string[] {
  const missing: string[] = [];
  for (const key of resourceRefs(texts.join('\n'))) {
    if (resources[key]) continue;
    try {
      const { resource: { retired: _, ...resource }, bytes } = live.resources.read(key);
      resources[key] = { resource, sha256: folder.put(bytes), listed: false };
    } catch {
      missing.push(key);
    }
  }
  return missing;
}

/** Suma a unos insumos ya fijados los recursos y las plantillas que la pieza cita y no tienen. Lo demás queda como estaba. */
function extendInsumos(ctx: CaptureContext, item: Item, hash: string): { hash: string; missing: string[] } {
  const folder = insumosFolder(ctx.config, item.id);
  const insumos = readInsumos(folder, hash);
  const live = ctx.workspace.profile(item.profile_id);
  const { templates, texts } = captureTemplates(ctx, item, insumos.templates);
  const missing = fijarCitados(live, folder, insumos.resources, [JSON.stringify([item.spec, item.message, item.annotations]), ...texts]);
  return { hash: folder.put(JSON.stringify({ ...insumos, ...(templates && { templates }) })), missing };
}

/**
 * Fija lo que leería ahora la producción de la pieza en su perfil dueño: archivos de plantilla, recursos de la biblioteca y los que nombran (con sus bytes) y la declaración de cada adaptador de render.
 * Idempotente: el mismo contenido da la misma huella. `missing` son las versiones de recurso nombradas que el perfil
 * no tiene. Una pieza que ya los tiene los conserva: solo suma los recursos que cita.
 */
export function captureInsumos(ctx: CaptureContext, item: Item): { hash: string; missing: string[]; rejected?: string[] } {
  if (item.insumos) return extendInsumos(ctx, item, item.insumos);
  const folder = insumosFolder(ctx.config, item.id);
  const put = (content: string | Uint8Array) => folder.put(content);
  const live = ctx.workspace.profile(item.profile_id);
  const { files, profile_skills, skill_files, rejected } = live.snapshot(put);
  const { templates, texts: cited } = captureTemplates(ctx, item);
  const texts = [JSON.stringify([item.spec, item.message, item.annotations]), ...cited, ...Object.values(files).map((hash) => folder.get(hash)?.toString('utf8') ?? '')];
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
  const insumos: Insumos = { profile: item.profile_id, files, profile_skills, skill_files, resources, ...(templates && { templates }) };
  return { hash: put(JSON.stringify(insumos)), missing, rejected };
}

/**
 * Unos insumos con las instrucciones de ahora: los agentes, las skills y el manifiesto que dice quién recibe cuáles. La
 * marca, las plantillas y los recursos siguen siendo los que se aprobaron.
 */
export function renewInstructions(ctx: CaptureContext, item: Item & { insumos: string }): { hash: string; missing: string[]; rejected: string[] } {
  const folder = insumosFolder(ctx.config, item.id);
  const insumos = readInsumos(folder, item.insumos);
  const live = ctx.workspace.profile(item.profile_id);
  const { files, profile_skills, skill_files, rejected } = live.snapshot((content) => folder.put(content));
  const instructs = ([file]: [string, string]) => /^(?:agents|skills|manifiesto)\//.test(file);
  const kept = Object.entries(insumos.files).filter((entry) => !instructs(entry));
  const renewed = Object.entries(files).filter(instructs);
  // Los recursos ya fijados quedan como estaban: se suman los que citan las instrucciones nuevas.
  const missing = fijarCitados(live, folder, insumos.resources, renewed.map(([, hash]) => folder.get(hash)?.toString('utf8') ?? ''));
  const hash = folder.put(JSON.stringify({ ...insumos, files: Object.fromEntries([...kept, ...renewed]), profile_skills, skill_files }));
  return { hash, missing, rejected };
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
 * Lo del perfil dueño que rige la pieza: los insumos con que se aprobó o, sin ellos (antes de aprobar, o aprobada antes
 * de conservarlos), el perfil actual. Toda lectura de producción, revisión y reproducción pasa por aquí.
 */
export function perfilDePieza(ctx: PiezaContext, item: PiezaRef): ProfileFiles {
  return item.insumos
    ? ctx.workspace.profile(item.profile_id, frozen(ctx, { ...item, insumos: item.insumos }))
    : ctx.workspace.profile(item.profile_id);
}


/** La plantilla que cita una pieza, en esa versión: la que se fijó con sus insumos o, si no tiene, la del historial. Null si no se conserva. */
export function citedTemplate(ctx: PiezaContext, item: PiezaRef, cite: TemplateCite): string | null {
  if (!item.insumos) return savedTemplate(ctx.workspace.profile(item.profile_id), cite);
  const { insumos, blob } = frozen(ctx, { ...item, insumos: item.insumos });
  const hash = insumos.templates?.[cite.cite];
  return (hash && blob(hash)?.toString('utf8')) || null;
}

/** Lo que falta en el almacén de los insumos de la pieza, nombrado para avisarlo: nunca se sustituye por lo actual. */
export function ausentes(ctx: PiezaContext, item: PiezaRef): string[] {
  if (!item.insumos) return [];
  const { insumos, blob } = frozen(ctx, { ...item, insumos: item.insumos });
  const gone = (hash: string) => blob(hash) === null;
  return [
    ...Object.entries(insumos.files).filter(([, hash]) => gone(hash)).map(([file]) => file),
    ...Object.entries(insumos.skill_files ?? {}).flatMap(([name, files]) =>
      Object.entries(files).filter(([, entry]) => gone(entry.sha256)).map(([path]) => `skills/${name}/${path}`)),
    ...Object.entries(insumos.resources).filter(([, entry]) => gone(entry.sha256)).map(([key]) => `recurso:${key}`),
  ];
}

/** Guarda en los insumos la foto de fondo con que se dibujó una versión y devuelve la huella del registro. */
export function guardarReproduccion(ctx: { config: { dataDir: string } }, item: Pick<Item, 'id'>, { backdrop }: { backdrop: string }): string {
  const folder = insumosFolder(ctx.config, item.id);
  return folder.put(JSON.stringify({ backdrop: folder.putFile(backdrop) } satisfies Reproduccion));
}

/** La foto de fondo guardada de una versión, como archivo local; si falta en el almacén, lanza un error que no se reintenta. */
export function leerReproduccion(ctx: PiezaContext, item: Pick<Item, 'id'>, hash: string): { backdrop?: string } {
  const folder = folderOf(ctx, item);
  const bytes = folder.get(hash);
  if (!bytes) throw new FinalError('Faltan en los insumos de la pieza los archivos de esta versión: ya no se reproduce.');
  const record = JSON.parse(bytes.toString('utf8')) as Reproduccion;
  if (!record.backdrop) return {};
  const backdrop = folder.file(record.backdrop);
  if (!backdrop) throw new FinalError(`Faltan en los insumos de la pieza: ${record.backdrop}. No se sustituyen por los actuales.`);
  return { backdrop };
}

/** Borra la carpeta de insumos de la pieza. */
export function borrarInsumos(ctx: { config: { dataDir: string } }, item: Pick<Item, 'id'>): void {
  insumosFolder(ctx.config, item.id).remove();
}
