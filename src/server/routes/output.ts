import type { Hono } from 'hono';
import type { Context } from '../context.ts';
import { InputError } from '../domain.ts';
import { prepareDocument } from '../documents.ts';
import * as lifecycle from '../lifecycle.ts';
import { mediaFolder } from '../media.ts';
import { inspect } from '../output-review.ts';
import * as scheduling from '../scheduling.ts';
import { sendFile } from './request.ts';

/** Cuándo sale: un instante o «ahora», dicho siempre de forma expresa. */
function instantOf(at: unknown): string {
  if (at === scheduling.NOW) return at;
  const date = new Date(typeof at === 'string' ? at : Number.NaN);
  if (Number.isNaN(date.getTime())) throw new InputError('Falta cuándo sale: una fecha o «ahora».');
  return date.toISOString();
}

/** Lo que saldría de una pieza y su confirmación desde el visor. */
export function register(app: Hono, ctx: Context): void {
  app.get('/api/items/:id/output', async (c) => {
    await inspect(ctx, c.req.param('id'));
    return c.json(scheduling.pieceOutput(ctx, c.req.param('id')));
  });

  /** El documento que recibe LinkedIn con las láminas que la pieza tiene ahora. */
  app.get('/api/items/:id/documento.pdf', (c) => {
    const item = ctx.store.getItem(c.req.param('id'));
    if (item?.format !== 'carrusel' || !item.assets.length) throw new InputError('La pieza no tiene un documento.', 404);
    const made = prepareDocument(ctx, item.id, item.assets);
    if (made && 'problem' in made) throw new InputError(made.problem, 409);
    const response = made && sendFile(c, mediaFolder(ctx.config).root, made.asset);
    if (!response) throw new InputError('La pieza no tiene un documento.', 404);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  });

  app.post('/api/items/:id/schedule', async (c) => {
    const { at, seen } = ((await c.req.json().catch(() => null)) ?? {}) as { at?: unknown; seen?: unknown };
    if (typeof seen !== 'string') throw new InputError('Falta la salida que se confirma.');
    await inspect(ctx, c.req.param('id'));
    return c.json(lifecycle.view(ctx, scheduling.schedule(ctx, c.req.param('id'), { at: instantOf(at), seen })));
  });
}
