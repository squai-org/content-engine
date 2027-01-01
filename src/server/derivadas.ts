/**
 * La pieza derivada: un texto nuevo que sale de una versión exacta de un carrusel. El vínculo es el `source` del encargo
 * que la escribió: se guarda con la pieza, en la misma transacción, y guarda identidades, nunca el contenido del origen.
 */
import { isOpen, openCite, pieceCite, pieceCites } from './citas.ts';
import type { Context } from './context.ts';
import { type Assignment, InputError, type Item, type ItemLinks, type Spec } from './domain.ts';
import { ownPiece } from './pieces.ts';

export type Source = NonNullable<Assignment['source']>;

/** La versión exacta que nombra `cite`. Un enlace o un identificador sin versión no dice cuál es. */
export function sourceOf(ctx: Context, profile: string, cite: unknown): Source {
  const [found, ...others] = pieceCites(ctx, profile, String(cite));
  if (!found?.version || others.length) throw new InputError('Señala un solo carrusel con su versión exacta, como `pieza:<id>-v<número>`.');
  return { item_id: found.id, version: found.version };
}

const OUT = ['aprobada', 'publicando', 'publicada'];

/** Si la persona aprobó esa versión: la aprobación ocurrió mientras era la vigente. */
function wasApproved(ctx: Context, item: Item, version: number): boolean {
  if (version === item.iteration && OUT.includes(item.status)) return true;
  const versions = ctx.store.listItemVersions(item.id);
  const from = versions.find(({ iteration }) => iteration === version)?.created_at;
  const until = versions.find(({ iteration }) => iteration > version)?.created_at;
  if (!from) return false;
  return ctx.store.listEvents(item.id).some(({ kind, detail, at }) => kind === 'estado' && detail.endsWith('→ aprobada') && at >= from && (!until || at < until));
}

/** Comprueba que el origen todavía se puede usar, entero y en esa versión, y devuelve sus láminas. Nunca lo cambia por otra. */
export function requireSource(ctx: Context, profile: string, { item_id, version }: Source): Spec['slides'] {
  const piece = ownPiece(ctx, profile, item_id);
  if (!piece) throw new InputError('El carrusel de origen no está en este perfil. Elige otro.', 404);
  if (piece.format !== 'carrusel') throw new InputError(`«${piece.title}» no es un carrusel.`);
  const saved = ctx.store.listItemVersions(item_id).find(({ iteration }) => iteration === version);
  const opened = openCite(ctx, profile, { cite: pieceCite(item_id, version), id: item_id, version });
  if (!isOpen(opened)) throw new InputError(`No se puede partir del carrusel: ${opened.why}. Elige una versión que se conserve.`, 409);
  if (!wasApproved(ctx, piece, version)) throw new InputError(`La versión ${version} de «${piece.title}» no está aprobada ni publicada. Apruébala o elige otra.`, 409);
  const all = version === piece.iteration ? piece.assets : (saved?.assets ?? []);
  const missing = all.length - opened.files.length;
  if (missing) throw new InputError(`A la versión ${version} de «${piece.title}» le faltan ${missing} de sus ${all.length} láminas. Recupéralas o elige otra versión.`, 409);
  return (saved?.spec ?? piece.spec)?.slides ?? [];
}

/** De qué pieza sale esta y cuáles salieron de ella. Lo que el perfil ya no tiene no aparece. */
export function linksOf(ctx: Context, { id, profile_id }: Item): ItemLinks {
  const { assignmentOfItem, derivedFrom } = ctx.store.coordination;
  const linked = (item: string | null, version: number) => {
    const piece = item ? ownPiece(ctx, profile_id, item) : null;
    return piece && { id: piece.id, title: piece.title, version };
  };
  const source = assignmentOfItem(profile_id, id)?.source;
  return {
    source: source ? linked(source.item_id, source.version) : null,
    derived: derivedFrom(profile_id, id).flatMap(({ item_id, source: from }) => linked(item_id, from?.version ?? 0) ?? []),
  };
}
