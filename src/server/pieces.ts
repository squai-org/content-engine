/** Una pieza del perfil del hilo, y la versión de ella que vio la persona al decidir. */
import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import { annotationList, annotationUnit, hasBackdrop, InputError, type Item } from './domain.ts';
import { mediaFolder } from './media.ts';

/** Lo que una persona ve de una pieza al decidir: cambia con su contenido o su estado, no con sus métricas. */
function pieceVersion(ctx: Context, item: Item): string {
  const { updated_at: _updated, conversions: _conversions, ...seen } = item;
  const channels = ctx.store.listPublications(item.id).map(({ profile_id, network, copy, first_comment, status }) => [profile_id, network, copy, first_comment, status]);
  const version = createHash('sha256').update(JSON.stringify([seen, channels]));
  // Al sustituir una foto por otra de la misma extensión, la ruta guardada en la pieza no cambia.
  if (hasBackdrop(item)) {
    const media = mediaFolder(ctx.config);
    if (media.has(item.footage)) version.update(media.digest(item.footage));
  }
  return version.digest('hex').slice(0, 16);
}

export function ownPiece(ctx: Context, profile: string, id: unknown): Item | null {
  const item = ctx.store.getItem(String(id));
  return item?.profile_id === profile ? item : null;
}

export function requirePiece(ctx: Context, profile: string, id: unknown): Item {
  const item = ownPiece(ctx, profile, id);
  if (!item) throw new InputError('No existe esa pieza en este perfil.', 404);
  return item;
}

/** Lo que se le pidió a quien trabaja en la pieza: las anotaciones que aplica o, si la hace, de qué trata. */
export function askedOf(item: Pick<Item, 'status' | 'annotations' | 'message' | 'spec'>, correcting = item.status === 'ajustes'): string {
  const { annotations, message } = item;
  if (!correcting || !annotations.length) return message;
  const [{ text }] = annotations;
  // Si es de la pieza y también de su copy, se dice una vez.
  const same = annotations.every((each) => each.text === text && (each.target === 'general' || each.target === 'copy') && each.at === undefined);
  return same && annotations.some(({ target }) => target === 'general') ? text : annotationList(annotations, annotationUnit(item));
}

/** La versión de una acción sobre una pieza. */
export function versionOfPiece(ctx: Context, profile: string, { item: id }: { item: string }): string | null {
  const item = ownPiece(ctx, profile, id);
  return item && pieceVersion(ctx, item);
}
