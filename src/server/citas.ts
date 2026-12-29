/**
 * Cómo se cita una pieza o un recurso y qué hay detrás de cada cita: su identidad, si el perfil la puede usar y en qué
 * versión. Una cita exacta es `pieza:<id>-v<n>` o `recurso:<id>-v<n>`; de una pieza publicada sirven también su
 * identificador y el enlace registrado de su publicación. Qué se toma de cada una lo dice el pedido, no este archivo.
 */
import type { Context } from './context.ts';
import { InputError, type Item, type Mention, type Publication, type Reference, type VisualResource } from './domain.ts';
import { mediaFolder } from './media.ts';
import { ownPiece, requirePiece } from './pieces.ts';
import { savedTemplate, sheetOf, templateCites } from './plantillas.ts';
import { resourceRefs, withResourceNames } from './resources.ts';

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PIECE = new RegExp(`pieza:(${ID})-v(\\d+)`, 'gi');
const RESOURCE = /recurso:[\da-f-]+-v\d+/gi;
const BARE_ID = new RegExp(`\\b${ID}\\b`, 'gi');
const URL_TEXT = /https?:\/\/[^\s<>"')\]]+/gi;
/** Cuántos resultados muestra una búsqueda: con más, se sigue escribiendo. */
const FOUND = 8;
const MAX_NAME = 200;

export const pieceCite = (id: string, version: number): string => `pieza:${id}-v${version}`;
export const citeOf = ({ kind, id, version, link }: Pick<Reference, 'kind' | 'id' | 'version' | 'link'>): string => link ?? `${kind}:${id}-v${version}`;

/** La dirección sin lo que añade una red al compartirla. Si la dirección usa parámetros para identificar, cuentan todos. */
function placeOf(link: string): string {
  if (!URL.canParse(link)) return link;
  const { host, pathname } = new URL(link);
  return `${host.replace(/^www\./, '')}${pathname.replace(/\/+$/, '')}`;
}

/** Una cita escrita en un texto. Sin `version` es de una pieza publicada; `permalink`, el destino que nombra un enlace. */
export type PieceCite = { cite: string; id: string; version?: number; permalink?: string };

/**
 * Las citas de piezas de un texto, sin repetir. Una dirección que no es de una publicación de este perfil no es una cita,
 * y no se distingue si es de otro perfil o de nadie.
 */
export function pieceCites(ctx: Context, profile: string, text: string): PieceCite[] {
  const found = new Map<string, PieceCite>();
  const add = (cite: PieceCite) => void (found.has(cite.cite) || found.set(cite.cite, cite));
  const permalinks = ctx.store.listPermalinks().filter(({ item_id }) => ownPiece(ctx, profile, item_id));
  const publicationOf = (link: string) =>
    permalinks.find(({ permalink }) => permalink === link) ?? permalinks.find(({ permalink }) => !permalink.includes('?') && placeOf(permalink) === placeOf(link));
  let rest = text.replace(PIECE, (_, id: string, version: string) => {
    add({ cite: pieceCite(id.toLowerCase(), Number(version)), id: id.toLowerCase(), version: Number(version) });
    return ' ';
  });
  rest = rest.replace(RESOURCE, ' ').replace(URL_TEXT, (raw) => {
    const link = raw.replace(/[.,;:!?]+$/, '');
    const publication = publicationOf(link);
    if (publication) add({ cite: link, id: publication.item_id, permalink: publication.permalink });
    return ' ';
  });
  for (const [id] of rest.matchAll(BARE_ID)) add({ cite: id.toLowerCase(), id: id.toLowerCase() });
  return [...found.values()];
}

/** Lo que se puede mirar o leer de una pieza citada. Citada por su enlace o su identificador, es lo que recibió la red. */
export type CitedPiece = { cite: string; piece: Item; version: number | 'publicada'; files: string[]; copy: string };
export type Unavailable = { cite: string; why: string };

const NOT_HERE = 'no existe en este perfil';

/** Los archivos finales que siguen en disco. Sin `version`, los que recibió la red. Con ella, solo los de esa versión. */
function finalFiles(ctx: Context, piece: Item, version: number | undefined, publications: Publication[]): string[] {
  const media = mediaFolder(ctx.config);
  const kept = (assets: string[]) => assets.filter((asset) => media.has(asset)).map((asset) => media.path(asset));
  if (version === piece.iteration) return kept(piece.assets);
  if (version !== undefined) return kept(ctx.store.listItemVersions(piece.id).find(({ iteration }) => iteration === version)?.assets ?? []);
  return [...publications.map(({ assets }) => (assets?.length ? assets : piece.assets)), piece.assets].map(kept).find((files) => files.length) ?? [];
}

/**
 * Abre una cita para el trabajo de un perfil. Lo de otro perfil responde como si no existiera, y una versión que ya no
 * se conserva se dice: nunca se cambia por otra.
 */
export function openCite(ctx: Context, profile: string, { cite, id, version, permalink }: PieceCite): CitedPiece | Unavailable {
  const piece = ownPiece(ctx, profile, id);
  if (!piece) return { cite, why: NOT_HERE };
  const published = ctx.store.listPublications(id).filter(({ status }) => status === 'publicada');
  if (version === undefined && !published.length) return { cite, why: `«${piece.title}» no está publicada` };
  const sent = permalink ? published.filter((publication) => publication.permalink === permalink) : published;
  if (!sent.length && permalink) return { cite, why: `esa publicación de «${piece.title}» ya no está` };
  const current = version === undefined || version === piece.iteration;
  const files = finalFiles(ctx, piece, version, sent);
  // Un texto no tiene archivos: su resultado es lo que se publicó, que solo se conserva de la versión vigente.
  const channels = sent.length ? sent : ctx.store.listPublications(id);
  const copy = current ? (channels.find((channel) => channel.copy.trim())?.copy ?? '') : '';
  if (files.length || (piece.format === 'texto' && copy)) return { cite, piece, version: version ?? 'publicada', files, copy };
  return { cite, why: current ? `«${piece.title}» no tiene un resultado que mirar` : `ya no se conserva la versión ${version} de «${piece.title}»` };
}

export const isOpen = (found: CitedPiece | Unavailable): found is CitedPiece => 'piece' in found;

/** Las piezas que cita un texto. `self`: la pieza que se trabaja; nombrarla sin versión no es citarla. */
export function citedPieces(ctx: Context, profile: string, text: string, self?: string): { found: CitedPiece[]; unavailable: Unavailable[] } {
  const all = pieceCites(ctx, profile, text)
    .filter(({ id, version }) => id !== self || version !== undefined)
    .map((cite) => openCite(ctx, profile, cite));
  const found = new Map<string, CitedPiece>();
  // El mismo resultado citado de dos formas se entrega una vez.
  for (const each of all.filter(isOpen)) {
    const key = JSON.stringify([each.piece.id, each.version, each.files]);
    if (!found.has(key)) found.set(key, each);
  }
  return { found: [...found.values()], unavailable: all.filter((each): each is Unavailable => !isOpen(each)) };
}

/** Los recursos que cita un texto y ya se retiraron de la Biblioteca. La versión citada se conserva. */
export const retiredResources = (ctx: Context, profile: string, text: string): string[] =>
  resourceRefs(text).filter((key) => !citedResource(ctx, profile, keyed(key)));

/** Cómo se le dice a la persona que falta algo que citó: con el nombre que usó en el hilo, si se conserva. */
export function missingNotice(ctx: Context, conversation: string | null, { cite, why }: Unavailable): string {
  const refs = conversation ? ctx.store.conversations.messages(conversation).flatMap((message) => message.refs) : [];
  const name = refs.find((ref) => citeOf(ref) === cite)?.name;
  return why.includes('«') && !name ? why : `${name ?? cite}, ${why}`;
}

/** Las plantillas que cita un texto y este perfil no conserva en esa versión. */
export const missingTemplates = (ctx: Context, profile: string, text: string) =>
  templateCites(text).filter((each) => savedTemplate(ctx.workspace.profile(profile), each) === null);

/** Las plantillas citadas, por su nombre y su versión. */
const withTemplateNames = (ctx: Context, profile: string, text: string): string =>
  templateCites(text).reduce((all, each) => {
    const html = savedTemplate(ctx.workspace.profile(profile), each);
    return html === null ? all : all.replaceAll(each.cite, `la plantilla «${sheetOf(each.id, html).name}», versión ${each.version}`);
  }, text);

/** Comprueba lo que cita una indicación antes de ponerla en marcha. */
export function requireCited(ctx: Context, profile: string, text: string, self?: string): void {
  const { unavailable } = citedPieces(ctx, profile, text, self);
  if (retiredResources(ctx, profile, text).length) unavailable.push({ cite: '', why: 'un recurso citado ya no está disponible en este perfil' });
  for (const { cite } of missingTemplates(ctx, profile, text)) unavailable.push({ cite, why: `la plantilla ${cite} no existe en este perfil o ya no conserva esa versión` });
  if (unavailable.length) throw new InputError(`No se puede usar una referencia: ${unavailable.map(({ why }) => why).join('; ')}. No la cambies por otra sin que la persona lo diga.`, 409);
}

/** Un texto para la persona: cada pieza y cada recurso citado, por su nombre. Dos con el mismo nombre llevan su fecha. */
export function withCitedNames(ctx: Context, profile: string, text: string): string {
  const cited = pieceCites(ctx, profile, text).flatMap(({ cite, id, version }) => {
    const piece = version === undefined ? null : ownPiece(ctx, profile, id);
    return piece ? [{ cite, piece, version }] : [];
  });
  const day = new Intl.DateTimeFormat('es', { timeZone: ctx.config.timezone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const named = cited.reduce((all, { cite, piece, version }) => {
    const repeated = cited.some((other) => other.piece.id !== piece.id && other.piece.title === piece.title);
    const about = [piece.format, `versión ${version}`, ...(repeated ? [`creada el ${day.format(new Date(piece.created_at))}`] : [])].join(', ');
    return all.replaceAll(new RegExp(`${cite}(?!\\d)`, 'gi'), () => `«${piece.title}» (${about})`);
  }, text);
  return withResourceNames(withTemplateNames(ctx, profile, named), ctx.workspace.profile(profile).resources);
}

const usable = (ctx: Context, profile: string, id: string): VisualResource | undefined =>
  ctx.workspace.profile(profile).resources.list().find((resource) => resource.id === id);

/** Comprueba en el servidor lo que cita un mensaje: que sea de este perfil o de la General, y que esa versión exista. */
export function checkReference(ctx: Context, profile: string, { kind, id, version, name, link }: { kind: unknown; id: string; version?: unknown; name?: unknown; link?: unknown }): Reference {
  if (version !== undefined && (!Number.isInteger(version) || Number(version) < 0)) throw new InputError('Referencias inválidas.');
  const named = typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, MAX_NAME) } : {};
  const asked = version === undefined ? undefined : Number(version);
  if (kind === 'recurso') {
    const resource = usable(ctx, profile, id);
    if (!resource) throw new InputError('Un recurso citado ya no está disponible en este perfil. Quítalo para enviar el mensaje.', 404);
    const wanted = asked ?? resource.version;
    ctx.workspace.profile(profile).resources.read(`${id}-v${wanted}`);
    return { kind, id, version: wanted, ...named };
  }
  const item = requirePiece(ctx, profile, id);
  if (link !== undefined) {
    const sent = typeof link === 'string' ? pieceCites(ctx, profile, link).find((cite) => cite.id === id)?.permalink : undefined;
    if (!sent) throw new InputError(`Esa publicación de «${item.title}» ya no está.`, 409);
    return { kind: 'pieza', id, version: item.iteration, link: sent, ...named };
  }
  // La versión 0 es la idea, que no tiene resultado: citarla es citar la pieza.
  if (asked && asked !== item.iteration && !ctx.store.listItemVersions(id).some(({ iteration }) => iteration === asked)) {
    throw new InputError(`Ya no se conserva la versión ${asked} de «${item.title}». Quítala o cita la vigente.`, 409);
  }
  return { kind: 'pieza', id, version: asked || item.iteration, ...named };
}

/** La identidad y la versión de `<id>-v<n>`. */
function keyed(key: string): Pick<Reference, 'id' | 'version'> {
  const cut = key.lastIndexOf('-v');
  return { id: key.slice(0, cut), version: Number(key.slice(cut + 2)) };
}

/** El recurso citado en la versión que se citó. Null si el perfil ya no lo tiene. */
function citedResource(ctx: Context, profile: string, { id, version }: Pick<Reference, 'id' | 'version'>): VisualResource | null {
  if (!usable(ctx, profile, id)) return null;
  try {
    return ctx.workspace.profile(profile).resources.read(`${id}-v${version}`).resource;
  } catch (error) {
    if (error instanceof InputError) return null;
    throw error;
  }
}

/** Lo que el coordinador recibe de un recurso citado. Verlo es abrirlo con su `id`. */
export function resourceForAgent(ctx: Context, profile: string, ref: Reference): object | null {
  const resource = citedResource(ctx, profile, ref);
  return resource && { id: `recursos:${ref.id}`, titulo: resource.name, tipo: resource.kind, version: ref.version, version_vigente: usable(ctx, profile, ref.id)?.version, descripcion: resource.description };
}

/** El nombre de lo citado, para la persona. Null si el perfil ya no lo tiene. */
export const titleOfReference = (ctx: Context, profile: string, ref: Reference): string | null =>
  (ref.kind === 'recurso' ? citedResource(ctx, profile, ref)?.name : ownPiece(ctx, profile, ref.id)?.title) ?? null;

/** Las piezas de este perfil que un mensaje nombra por su cita, su identificador o su enlace. */
export function writtenReferences(ctx: Context, profile: string, text: string): Reference[] {
  return pieceCites(ctx, profile, text).flatMap(({ cite, id, version, permalink }) => {
    try {
      return [checkReference(ctx, profile, { kind: 'pieza', id, version, name: cite, link: permalink })];
    } catch (error) {
      if (error instanceof InputError) return [];
      throw error;
    }
  });
}

/** Lo que un mensaje nombra como pieza y no es una de este perfil, o ya no conserva esa versión. */
export const unknownCites = (ctx: Context, profile: string, text: string): string[] => {
  const known = new Set(writtenReferences(ctx, profile, text).map(({ name }) => name));
  return pieceCites(ctx, profile, text).map(({ cite }) => cite).filter((cite) => !known.has(cite));
};

function pieceMention(ctx: Context, item: Item, version = item.iteration): Mention {
  return { kind: 'pieza', id: item.id, version, title: item.title, type: item.format, owner: ctx.store.getProfile(item.profile_id)?.name ?? item.profile_id, status: item.status, at: item.created_at };
}

function resourceMention(ctx: Context, profile: string, resource: VisualResource): Mention {
  const own = resource.scope === 'perfil';
  return { kind: 'recurso', id: resource.id, version: resource.version, title: resource.name, type: resource.kind, owner: own ? (ctx.store.getProfile(profile)?.name ?? profile) : 'General', status: null, at: resource.at ?? '' };
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Una cita, un identificador o un enlace pegado: solo da lo que nombra. Null si es texto para buscar. */
function exact(ctx: Context, profile: string, text: string): Mention[] | null {
  if (/\s/.test(text)) return null;
  const [key] = resourceRefs(text);
  if (key && text === `recurso:${key}`) {
    const { id, version } = keyed(key);
    const current = usable(ctx, profile, id);
    return current && citedResource(ctx, profile, { id, version }) ? [{ ...resourceMention(ctx, profile, current), version }] : [];
  }
  if (!/^https?:\/\//i.test(text) && !new RegExp(`^(?:pieza:${ID}-v\\d+|${ID})$`, 'i').test(text)) return null;
  return writtenReferences(ctx, profile, text).flatMap(({ id, version, link }) => {
    const item = ownPiece(ctx, profile, id);
    return item ? [{ ...pieceMention(ctx, item, version), ...(link && { link }) }] : [];
  });
}

/** Lo que se puede citar desde el chat de un perfil: sus piezas, sus recursos y los de la General. */
export function searchMentions(ctx: Context, profile: string, query: string): Mention[] {
  const text = query.trim();
  const named = exact(ctx, profile, text);
  if (named) return named;
  const wanted = plain(text);
  const words = wanted.split(/\s+/).filter(Boolean);
  return [
    ...ctx.store.listItems().filter((item) => item.profile_id === profile).map((item) => pieceMention(ctx, item)),
    ...ctx.workspace.profile(profile).resources.list().map((resource) => resourceMention(ctx, profile, resource)),
  ]
    .filter(({ title }) => words.every((word) => plain(title).includes(word)))
    .sort((a, b) => Number(plain(b.title).startsWith(wanted)) - Number(plain(a.title).startsWith(wanted)) || b.at.localeCompare(a.at))
    .slice(0, FOUND);
}
