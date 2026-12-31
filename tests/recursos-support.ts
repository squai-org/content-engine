import type { Context } from '../src/server/context.ts';
import type { VisualResource } from '../src/server/domain.ts';
import { queueReading } from '../src/server/resource-reading.ts';
import { resourceDetail, searchResources, type Shelf } from '../src/server/resource-search.ts';
import { validateResources } from '../src/server/resources.ts';

/** La biblioteca de recursos de un perfil o, con null, la General. */
export const shelfOf = ({ workspace, store }: Context, profile: string | null): Shelf => ({
  profile,
  library: profile ? workspace.profile(profile).resources : workspace.generalResources,
  descriptions: store.resourceDescriptions,
});

/** Guarda archivos en una biblioteca igual que una propuesta confirmada: validados y con su lectura en cola. */
export async function saveResources(ctx: Context, profile: string | null, files: File[], fields: Record<string, string> = {}, replaces?: string): Promise<VisualResource[]> {
  const form = new FormData();
  for (const [key, value] of Object.entries({ kind: 'imagen', ...fields })) form.set(key, value);
  for (const file of files) form.append('files', file);
  const uploads = await validateResources(form, ctx.config.chromiumPath);
  const saved = shelfOf(ctx, profile).library.save(uploads.map((upload) => ({ ...upload, origin: { type: 'subida' } })), replaces);
  queueReading(ctx);
  return saved;
}

export const search = (ctx: Context, profile: string | null, query: Parameters<typeof searchResources>[1] = {}) => searchResources(shelfOf(ctx, profile), query);
export const detail = (ctx: Context, profile: string | null, id: string) => resourceDetail(shelfOf(ctx, profile), id);
