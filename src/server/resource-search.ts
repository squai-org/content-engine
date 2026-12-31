import {
  InputError,
  RESOURCE_KINDS,
  type ResourceDescription,
  type ResourceDetail,
  type ResourceHit,
  resourceKey,
  type ResourcePage,
  type VisualResource,
} from './domain.ts';
import type { ResourceDescriptions } from './resource-descriptions.ts';
import type { ResourceLibrary } from './resources.ts';

/**
 * La biblioteca de recursos desde un ámbito: la de un perfil (lo suyo y lo general) o la General, con `profile` null.
 * Quien busca o consulta solo alcanza lo que hay en ella: nada de otro perfil, ni su nombre.
 */
export type Shelf = {
  profile: string | null;
  library: ResourceLibrary;
  descriptions: Pick<ResourceDescriptions, 'get'>;
};

const PAGE = 20;
const MAX_PAGE = 50;
const SUMMARY = 160;

/** La ruta bajo `/api` de la biblioteca de un ámbito. */
export const libraryPath = (profile: string | null) => (profile ? `/profiles/${profile}/resources` : '/resources');

/** La clave de la descripción de una versión: su biblioteca dueña y la versión. */
export const descriptionKey = (owner: string | null, resource: Pick<VisualResource, 'id' | 'version'>) =>
  `${owner ?? 'general'}/${resourceKey(resource)}`;

const scopeOf = (resource: VisualResource) => resource.scope ?? 'general';
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const short = (text: string) => (text.length > SUMMARY ? `${text.slice(0, SUMMARY - 1).trimEnd()}…` : text);

export function provenanceOf({ origin, pack }: VisualResource): string {
  const from =
    origin?.type === 'comun' ? `Biblioteca común de video (${origin.path})`
    : origin?.type === 'restauracion' ? `Restaurado de la versión ${origin.version}`
    : origin?.type === 'subida' ? 'Subido por la persona'
    : 'Origen sin registrar';
  return pack ? `${from} · ${pack.name} · ${pack.source} · ${pack.terms}` : from;
}

const inferredOf = (shelf: Shelf, resource: VisualResource) =>
  shelf.descriptions.get(descriptionKey(scopeOf(resource) === 'perfil' ? shelf.profile : null, resource));

export function descriptionsOf(shelf: Shelf, resource: VisualResource): ResourceDescription[] {
  const inferred = inferredOf(shelf, resource)?.description;
  return [
    ...(resource.description ? [{ text: resource.description, from: 'persona' as const }] : []),
    ...(inferred ? [{ text: inferred, from: 'inferida' as const }] : []),
  ];
}

function hit(shelf: Shelf, resource: VisualResource, descriptions: ResourceDescription[]): ResourceHit {
  const [first] = descriptions;
  return {
    ref: `recurso:${resourceKey(resource)}`,
    id: resource.id,
    version: resource.version,
    scope: scopeOf(resource),
    kind: resource.kind,
    name: resource.name,
    summary: first ? { ...first, text: short(first.text) } : null,
    provenance: provenanceOf(resource),
    preview: `${libraryPath(shelf.profile)}/${resourceKey(resource)}`,
  };
}

const whole = (value: unknown, fallback: number, min: number, max: number) => {
  const number = value === undefined || value === '' ? fallback : Number(value);
  if (!Number.isInteger(number) || number < min) throw new InputError('La página pedida no es válida.');
  return Math.min(number, max);
};

/** Lo que se sabe de un recurso, para encontrarlo: nombre, tipo, procedencia y descripciones. */
export const textOf = (shelf: Shelf, resource: VisualResource, descriptions = descriptionsOf(shelf, resource)): string =>
  [resource.name, resource.kind, provenanceOf(resource), ...descriptions.map((row) => row.text)].join(' ');

/**
 * Los recursos vigentes que contienen todas las palabras de `q` en su nombre, tipo, procedencia o descripciones; sin
 * `q`, todos. `kind` admite varios tipos separados por comas. Van en el orden de la biblioteca: la búsqueda localiza, no opina cuál conviene.
 */
export function searchResources(shelf: Shelf, query: { q?: unknown; kind?: unknown; offset?: unknown; limit?: unknown }): ResourcePage {
  const kinds = query.kind ? String(query.kind).split(',') : [];
  if (kinds.some((kind) => !(RESOURCE_KINDS as readonly string[]).includes(kind))) throw new InputError('Tipo de recurso desconocido.');
  const offset = whole(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = whole(query.limit, PAGE, 1, MAX_PAGE);
  const words = fold(String(query.q ?? '')).split(/\s+/).filter(Boolean);
  const found = shelf.library.list().flatMap((resource) => {
    if (kinds.length && !kinds.includes(resource.kind)) return [];
    const descriptions = descriptionsOf(shelf, resource);
    const text = fold(textOf(shelf, resource, descriptions));
    return words.every((word) => text.includes(word)) ? [{ resource, descriptions }] : [];
  });
  return {
    total: found.length,
    next: offset + limit < found.length ? offset + limit : null,
    results: found.slice(offset, offset + limit).map(({ resource, descriptions }) => hit(shelf, resource, descriptions)),
  };
}

/** El detalle de un recurso vigente en la versión pedida, o en la última. Uno retirado ya no se consulta. */
export function resourceDetail(shelf: Shelf, id: string, version?: number): ResourceDetail {
  const listed = shelf.library.list().find((row) => row.id === id);
  if (!listed) throw new InputError('Recurso no encontrado.', 404);
  const versions = shelf.library.versions(id).map((row) => ({ ...row, scope: scopeOf(listed) }));
  const resource = version === undefined ? versions[0] : versions.find((row) => row.version === version);
  if (!resource) throw new InputError('Versión del recurso no encontrada.', 404);
  const descriptions = descriptionsOf(shelf, resource);
  return {
    ...hit(shelf, resource, descriptions),
    mime: resource.mime,
    pack: resource.pack ?? null,
    current: resource === versions[0],
    descriptions,
    unread: inferredOf(shelf, resource)?.error ?? null,
    versions: versions.map((row, index) => ({
      version: row.version,
      name: row.name,
      at: row.at ?? null,
      provenance: provenanceOf(row),
      preview: `${libraryPath(shelf.profile)}/${resourceKey(row)}`,
      current: index === 0,
    })),
  };
}
