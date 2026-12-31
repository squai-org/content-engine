/** Los recursos visuales de la Biblioteca desde el chat: guardar uno adjunto, sustituir, retirar, recuperar y volver a una versión anterior. */
import { attachmentFile, attachmentForm } from './attachments.ts';
import type { Context } from './context.ts';
import { InputError, type LibraryScope, RESOURCE_KINDS, type ResourceKind, type ResourcePack, resourceKey, type VisualResource } from './domain.ts';
import type { ActionKind } from './proposals.ts';
import { queueReading } from './resource-reading.ts';
import { descriptionKey } from './resource-search.ts';
import { citesResource, type ResourceLibrary, validateResources } from './resources.ts';

/** Cómo se nombra cada tipo al confirmarlo. */
const KIND_NAME: Record<ResourceKind, string> = { fuente: 'fuente', logo: 'logo', imagen: 'imagen', svg: 'forma', icono: 'ícono', ilustracion: 'ilustración' };
const IMAGES = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'];
const LOGO = 'El logo de un perfil es parte de su marca: usa `proponer_logo`.';

/** Lo que se sabe sin abrir el archivo. Su contenido se valida al guardarlo, como en cualquier subida. */
function problem(kind: ResourceKind, mime: string): string | null {
  if (kind === 'fuente') return mime === 'font/woff2' ? null : 'Una fuente se guarda en formato WOFF2.';
  if (kind === 'svg') return mime === 'image/svg+xml' ? null : 'Una forma se guarda en formato SVG.';
  return IMAGES.includes(mime) ? null : 'Ese tipo de recurso tiene que ser una imagen JPG, PNG, WebP o SVG.';
}

const nameOf = (ctx: Context, profile: string) => ctx.store.getProfile(profile)?.name ?? profile;
const libraryOf = ({ workspace }: Context, profile: string, scope: LibraryScope): ResourceLibrary =>
  scope === 'general' ? workspace.generalResources : workspace.profile(profile).resources;
/** A quién alcanza y dónde queda. */
const reach = (ctx: Context, profile: string, scope: LibraryScope) =>
  scope === 'general' ? 'Biblioteca General: lo comparten todos los perfiles.' : `Perfil: ${nameOf(ctx, profile)}`;
const ownerOf = (ctx: Context, profile: string, scope: LibraryScope) => (scope === 'general' ? 'la General' : nameOf(ctx, profile));

/** Dónde se usa un recurso: plantillas y piezas del perfil o, si es General, de todos. */
function usesOf(ctx: Context, profile: string, scope: LibraryScope, id: string): string[] {
  const { store, workspace } = ctx;
  const profiles = scope === 'general' ? store.listProfiles().map((each) => each.id) : [profile];
  return profiles.flatMap((owner) => {
    const label = profiles.length > 1 ? `${nameOf(ctx, owner)} · ` : '';
    const items = store.listItems().filter((item) => item.profile_id === owner && citesResource(JSON.stringify(item.spec), id));
    return [...workspace.profile(owner).resourceReferences(id), ...items.map((item) => `Pieza · ${item.title}`)].map((use) => label + use);
  });
}

type Found = { resource: VisualResource; scope: LibraryScope; retired: boolean };
/** Un recurso de los que alcanza el perfil, vigente o retirado, por el id que devuelven `buscar` y `abrir`. */
function find(ctx: Context, profile: string, asked: unknown): Found | null {
  const id = String(asked ?? '').trim().replace(/^recursos:|^retirado:recurso\//, '');
  const scopes: LibraryScope[] = ['perfil', 'general'];
  for (const scope of scopes) {
    const library = libraryOf(ctx, profile, scope);
    const listed = library.list().find((row) => row.id === id && (row.scope ?? 'general') === scope);
    if (listed) return { resource: listed, scope, retired: false };
    const gone = library.retired().find((row) => row.id === id);
    if (gone) return { resource: gone, scope, retired: true };
  }
  return null;
}

function requireResource(ctx: Context, profile: string, asked: unknown): Found {
  const found = find(ctx, profile, asked);
  if (!found) throw new InputError('No existe ese recurso en este perfil. Usa el id que devuelven `buscar` y `abrir`.', 404);
  if (found.resource.kind === 'logo' && found.scope === 'perfil') throw new InputError(LOGO, 403);
  return found;
}

/** Cómo está ahora: si cambia entre proponerlo y confirmarlo, la propuesta caduca. */
function stateOf(ctx: Context, profile: string, id: string): string | null {
  const found = find(ctx, profile, id);
  return found && `${resourceKey(found.resource)}${found.retired ? ' retirado' : ''}`;
}

type Saving = { profile: string; scope?: LibraryScope; attachment: string; kind: ResourceKind; description: string; pack?: ResourcePack; replaces?: string };

export const saveResource: ActionKind<Saving> = {
  prepare(ctx, profile, { adjunto, tipo, descripcion, paquete, procedencia, condiciones, ambito, reemplaza }) {
    const { attachment } = attachmentFile(ctx, profile, String(adjunto ?? ''));
    const kind = RESOURCE_KINDS.find((each) => each === tipo);
    if (!kind) throw new InputError(`Usa uno de estos tipos: ${RESOURCE_KINDS.join(', ')}.`);
    const invalid = problem(kind, attachment.mime);
    if (invalid) throw new InputError(invalid);
    const old = reemplaza ? requireResource(ctx, profile, reemplaza) : null;
    if (old?.retired) throw new InputError(`«${old.resource.name}» está retirado: recupéralo antes de sustituirlo.`, 409);
    if (old && old.resource.kind !== kind) throw new InputError(`«${old.resource.name}» es ${KIND_NAME[old.resource.kind]}: se sustituye por un archivo del mismo tipo.`);
    const scope = old?.scope ?? (ambito === 'general' ? 'general' : 'perfil');
    if (kind === 'logo' && scope === 'perfil') throw new InputError(LOGO, 403);
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
    const description = text(descripcion);
    const [source, terms] = [text(procedencia), text(condiciones)];
    if (!source !== !terms) throw new InputError('La procedencia y las condiciones de uso van juntas: falta una.');
    // Sustituir no pierde de dónde salió ni con qué licencia, salvo que se diga otra.
    const pack = source ? { name: text(paquete) || attachment.name, source, terms } : old?.resource.pack;
    const uses = old ? usesOf(ctx, profile, scope, old.resource.id) : [];
    return {
      payload: { profile, scope, attachment: attachment.id, kind, description, ...(pack && { pack }), ...(old && { replaces: old.resource.id }) },
      target: attachment.id,
      summary: {
        title: old ? `Sustituir «${old.resource.name}» por «${attachment.name}»` : `Guardar «${attachment.name}» en la Biblioteca`,
        detail: [
          reach(ctx, profile, scope),
          `Tipo: ${KIND_NAME[kind]}`,
          ...(description ? [`Descripción: ${description}`] : []),
          ...(pack ? [`Procedencia: ${pack.name}, ${pack.source}. Condiciones de uso: ${pack.terms}${source ? '' : ' (las del que sustituye)'}`] : []),
          ...(uses.length ? [`En uso en: ${uses.join(', ')}`] : []),
          old ? `Lo que ya usa la versión ${old.resource.version} no cambia, y se puede volver a ella.` : 'Queda disponible para sus piezas. No publica nada ni cambia la marca.',
        ].join('\n'),
        short: [
          description || `Entra como ${KIND_NAME[kind]}.`,
          ...(scope === 'general' ? ['Lo comparten todos los perfiles.'] : []),
          ...(uses.length ? [`En uso en: ${uses.join(', ')}`] : []),
        ].join('\n'),
        confirm: old ? 'Sustituir' : 'Guardar en la Biblioteca',
      },
    };
  },
  version: (ctx, profile, { replaces }) => (replaces ? stateOf(ctx, profile, replaces) : null),
  adds: true,
  attachments: ({ attachment }) => [attachment],
  standing(ctx, profile, _payload, { outcome, resource_id }) {
    const { resources } = ctx.workspace.profile(profile);
    if (resource_id) return resources.list().some(({ id }) => id === resource_id) ? 'vigente' : 'retirada';
    // Una confirmada antes de anotar su recurso solo dice cómo se llamaba.
    const saved = ({ name }: { name: string }) => !!outcome?.startsWith(`«${name}»`);
    if (resources.list().some(saved)) return 'vigente';
    return resources.retired().some(saved) ? 'retirada' : 'corregida';
  },
  async run(ctx, { profile, scope = 'perfil', attachment, kind, description, pack, replaces }) {
    const uploads = await validateResources(attachmentForm(ctx, profile, attachment, { kind, description, ...(pack && { pack: pack.name, source: pack.source, terms: pack.terms }) }), ctx.config.chromiumPath);
    const [saved] = libraryOf(ctx, profile, scope).save(uploads.map((upload) => ({ ...upload, origin: { type: 'subida' } })), replaces);
    queueReading(ctx);
    const owner = ownerOf(ctx, profile, scope);
    return {
      outcome: replaces ? `«${saved.name}» es la versión ${saved.version} en la Biblioteca de ${owner}.` : `«${saved.name}» ya está en la Biblioteca de ${owner}, como ${KIND_NAME[kind]}.`,
      resource_id: saved.id,
    };
  },
};

type State = { profile: string; scope: LibraryScope; id: string; retire: boolean; version: number | null };

/** Retirar un recurso, recuperarlo o volver a una versión anterior. Nada se borra: lo que ya lo usa conserva la suya. */
export const changeResource: ActionKind<State> = {
  prepare(ctx, profile, { recurso, accion, version }) {
    if (accion !== 'retirar' && accion !== 'restaurar') throw new InputError('La acción es `retirar` o `restaurar`.');
    const { resource, scope, retired } = requireResource(ctx, profile, recurso);
    const library = libraryOf(ctx, profile, scope);
    const retire = accion === 'retirar';
    const number = Number(version) || null;
    if (retire && retired) throw new InputError(`«${resource.name}» ya está retirado.`, 409);
    if (!retire && !retired) {
      if (!number || number === resource.version) throw new InputError(`«${resource.name}» está vigente en la versión ${resource.version}: indica a qué versión de su \`historial\` vuelve.`, 409);
      if (!library.versions(resource.id).some((row) => row.version === number)) throw new InputError(`«${resource.name}» no tiene la versión ${number}.`, 404);
    }
    const back = !retire && !retired;
    const uses = retire ? usesOf(ctx, profile, scope, resource.id) : [];
    const owner = ownerOf(ctx, profile, scope);
    const verb = retire ? 'Retirar' : back ? 'Restaurar' : 'Recuperar';
    return {
      payload: { profile, scope, id: resource.id, retire, version: back ? number : null },
      target: `recurso:${resource.id}`,
      summary: {
        title: `${verb} «${resource.name}» de ${owner}`,
        detail: [
          reach(ctx, profile, scope),
          `Tipo: ${KIND_NAME[resource.kind]}`,
          ...(retire ? ['Deja de ofrecerse, y se puede recuperar. Lo que ya lo usa conserva su versión.'] : []),
          ...(uses.length ? [`Sigue en uso en: ${uses.join(', ')}`] : []),
          ...(back ? [`Vuelve a la versión ${number}. La ${resource.version} se conserva y lo que ya la usa no cambia.`] : []),
          ...(!retire && !back ? ['Vuelve a ofrecerse como estaba.'] : []),
        ].join('\n'),
        short: [
          retire ? 'Deja de ofrecerse, y se puede recuperar.' : back ? `Vuelve a la versión ${number}.` : 'Vuelve a ofrecerse como estaba.',
          ...(uses.length ? [`Sigue en uso en: ${uses.join(', ')}`] : []),
        ].join('\n'),
        confirm: verb,
      },
    };
  },
  version: (ctx, profile, { id }) => stateOf(ctx, profile, id),
  standing(ctx, profile, { id, retire }) {
    const found = find(ctx, profile, id);
    if (retire) return !found || found.retired ? 'vigente' : 'corregida';
    return !found || found.retired ? 'retirada' : 'vigente';
  },
  run(ctx, { profile, scope, id, retire, version }) {
    const library = libraryOf(ctx, profile, scope);
    const owner = ownerOf(ctx, profile, scope);
    if (retire) {
      const { resource } = requireResource(ctx, profile, id);
      library.retire(id);
      return `«${resource.name}» se retiró de ${owner}.`;
    }
    const restored = library.restore(id, version ?? undefined);
    if (version !== null) {
      const key = scope === 'general' ? null : profile;
      ctx.store.resourceDescriptions.copy(descriptionKey(key, { id, version }), descriptionKey(key, restored));
    }
    queueReading(ctx);
    return version === null ? `«${restored.name}» volvió a ${owner}.` : `«${restored.name}» quedó como la versión ${restored.version}, igual a la ${version}.`;
  },
};
