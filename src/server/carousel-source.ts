import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import { InputError } from './domain.ts';
import { templateMeta } from './workspace.ts';

type Ctx = Pick<Context, 'workspace' | 'store'>;
const hash = (html: string) => createHash('sha256').update(html).digest('hex');

/** El archivo publicado sigue siendo la fuente del productor. Abrirlo no crea ni modifica datos. */
export function carouselSource(ctx: Ctx, profile: string, name: string) {
  const files = ctx.workspace.profile(profile);
  if (!files.templatesFor({ format: 'carrusel' }).some(file => file.name === name) ||
      ctx.store.getVisualTemplate(profile, name.slice(0, -5))) {
    throw new InputError('No existe ese carrusel HTML en el perfil.', 404);
  }
  const active = files.read('templates', name)!;
  const draft = ctx.store.carouselDraft(profile, name);
  const base = hash(active);
  return {
    active, base, revision: draft?.revision ?? 0, content: draft?.content ?? active,
    original: draft?.original ?? active, stale: !!draft && draft.base !== base,
  };
}

export type CarouselSource = ReturnType<typeof carouselSource>;

export function changeCarousel(ctx: Ctx, profile: string, name: string, body: { revision?: number; base?: string; content?: string }, publish: boolean) {
  const state = carouselSource(ctx, profile, name);
  const { content } = body;
  if (typeof content !== 'string' || !content.trim()) throw new InputError('El carrusel está vacío.');
  const conflict = new InputError('Cambió el carrusel o su borrador. Vuelve a abrirlo antes de guardar.', 409);
  if (body.revision !== state.revision || body.base !== state.base) throw conflict;
  if (publish) {
    if (!state.revision || state.stale || state.content !== content) throw conflict;
    const previous = templateMeta(state.active)!;
    const next = templateMeta(content);
    if (!next || next.engine !== 'nativo' || next.footage || next.photo ||
        next.width !== previous.width || next.height !== previous.height ||
        previous.formats.some(format => !next.formats.includes(format))) {
      throw new InputError('Conserva los formatos y las dimensiones del carrusel original.');
    }
    const missing = [...new Set(state.active.match(/\{\{\w+\}\}/g))].filter(field => !content.includes(field));
    if (missing.length) throw new InputError('Faltan campos del original: ' + missing.join(', '));
  }
  ctx.store.withWorkspaceTransaction(() => {
    // El primer original permanece recuperable incluso si rota el historial de archivos.
    if (!ctx.store.saveCarouselDraft(profile, name, state.revision, publish ? hash(content) : state.base, content, state.active)) throw conflict;
    if (publish && content !== state.active) {
      const files = ctx.workspace.profile(profile);
      if (files.read('templates', name) !== state.active) throw conflict;
      files.write('templates', name, content, 'plantilla');
    }
  });
  return carouselSource(ctx, profile, name);
}
