/** Una pieza vista desde un perfil: la suya o ninguna, y la versión que la persona tenía delante al decidir sobre ella. */
import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import { InputError, type Item } from './domain.ts';

/** Lo que una persona ve de una pieza al decidir: cambia con su contenido o su estado, no con sus métricas. */
export function pieceVersion(ctx: Context, item: Item): string {
  const { updated_at: _updated, conversions: _conversions, ...seen } = item;
  const channels = ctx.store.listPublications(item.id).map(({ profile_id, network, copy, first_comment, status }) => [profile_id, network, copy, first_comment, status]);
  return createHash('sha256').update(JSON.stringify([seen, channels])).digest('hex').slice(0, 16);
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

/** La versión de una acción sobre una pieza. */
export function versionOfPiece(ctx: Context, profile: string, { item: id }: { item: string }): string | null {
  const item = ownPiece(ctx, profile, id);
  return item && pieceVersion(ctx, item);
}
