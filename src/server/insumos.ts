// Los insumos de producción de cada pieza aprobada (ADR 0004): lo que la producción lee del perfil dueño queda fijado
// por huella en un almacén propio, fuera del workspace y de su historial de edición, que rota. Producir, revisar y
// reproducir una versión leen de ahí; una pieza aprobada antes de conservarlos sigue leyendo el perfil actual.

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from './context.ts';
import { InputError, type Insumos, type InsumoRecurso, type Item, RESOURCE_KINDS, resourceKey, type TemplateDocument } from './domain.ts';
import { resourceRefs } from './resources.ts';
import { activeDocument } from './visual-templates.ts';
import type { Workspace } from './workspace.ts';

const HASH = /^[\da-f]{64}$/;

export const sha256 = (content: string | Uint8Array): string => createHash('sha256').update(content).digest('hex');

/** El almacén de los insumos: cada contenido una sola vez, por su huella. Nada lo rota ni lo poda. */
export function insumosFolder(config: { dataDir: string }) {
  const root = join(config.dataDir, 'insumos');
  const path = (hash: string) => join(root, hash);
  return {
    put(content: string | Uint8Array): string {
      const hash = sha256(content);
      if (existsSync(path(hash))) return hash;
      mkdirSync(root, { recursive: true });
      const tmp = path(`${hash}.${randomUUID()}.tmp`);
      try {
        writeFileSync(tmp, content);
        renameSync(tmp, path(hash));
      } finally {
        rmSync(tmp, { force: true });
      }
      return hash;
    },
    get(hash: string): Buffer<ArrayBuffer> | null {
      return HASH.test(hash) && existsSync(path(hash)) ? readFileSync(path(hash)) : null;
    },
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

type CaptureContext = Pick<Context, 'workspace' | 'store' | 'config' | 'capabilities'>;

/**
 * Fija lo que leería ahora la producción de la pieza en su perfil dueño: archivos, documentos activos de las plantillas
 * visuales, recursos de la biblioteca y los que nombran (con sus bytes) y la declaración de cada adaptador de render.
 * Idempotente: el mismo contenido da la misma huella. `missing` son las versiones de recurso nombradas que el perfil
 * no tiene.
 */
export function captureInsumos(ctx: CaptureContext, item: Pick<Item, 'profile_id' | 'spec'>): { hash: string; missing: string[] } {
  const folder = insumosFolder(ctx.config);
  const put = (content: string | Uint8Array) => folder.put(content);
  const live = ctx.workspace.profile(item.profile_id);
  const { files, profile_skills } = live.snapshot(put);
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

function frozen(ctx: PiezaContext, item: Pick<Item, 'profile_id' | 'insumos'> & { insumos: string }) {
  if (!ctx.config.dataDir) throw new Error('La pieza tiene insumos aprobados pero no hay almacén donde leerlos.');
  const folder = insumosFolder({ dataDir: ctx.config.dataDir });
  const insumos = readInsumos(folder, item.insumos);
  // Unos insumos son de un solo perfil: nunca resuelven lo de otro.
  if (insumos.profile !== item.profile_id) throw new InputError('Los insumos aprobados son de otro perfil.', 409);
  return { insumos, blob: folder.get };
}

/**
 * Lo del perfil dueño que rige la pieza: los insumos con que se aprobó o, sin ellos (antes de aprobar, o aprobada antes
 * de conservarlos), el perfil actual. Toda lectura de producción, revisión y reproducción pasa por aquí.
 */
export function perfilDePieza(ctx: PiezaContext, item: Pick<Item, 'profile_id' | 'insumos'>): ProfileFiles {
  return item.insumos
    ? ctx.workspace.profile(item.profile_id, frozen(ctx, { ...item, insumos: item.insumos }))
    : ctx.workspace.profile(item.profile_id);
}

type VisualStore = Partial<Pick<Context['store'], 'getVisualTemplate' | 'getVisualVersion'>>;

/** El documento activo de la plantilla visual `template` para la pieza: el de sus insumos o, sin ellos, el actual. */
export function documentoVisual(
  ctx: PiezaContext & { store?: VisualStore },
  item: Pick<Item, 'profile_id' | 'insumos'>,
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
export function ausentes(ctx: PiezaContext, item: Pick<Item, 'profile_id' | 'insumos'>): string[] {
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
export function adaptadoresCambiados(ctx: PiezaContext & Pick<Context, 'capabilities'>, item: Pick<Item, 'profile_id' | 'insumos'>): string[] {
  if (!item.insumos) return [];
  const { insumos } = frozen(ctx, { ...item, insumos: item.insumos });
  const now = new Map(ctx.capabilities.map((adapter) => [adapter.id, sha256(JSON.stringify(adapter))]));
  return Object.entries(insumos.adapters).filter(([id, hash]) => now.get(id) !== hash).map(([id]) => id);
}
