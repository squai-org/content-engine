import type { Hono } from 'hono';
import * as channels from '../channels.ts';
import type { Context } from '../context.ts';
import { formatIn, InputError } from '../domain.ts';
import { readResults } from '../reports.ts';
import { networkOf } from './request.ts';

export function register(app: Hono, ctx: Context): void {
  app.get('/api/profiles/:id/results', async (c) => {
    const { from, to, network, account, item } = c.req.query();
    return c.json(await readResults(ctx, c.req.param('id'), { from, to, network, account, item }));
  });

  /** Lo que dio la red de una publicación de la pieza, en la cuenta de cualquier perfil. `refresh=1` vuelve a preguntar. */
  app.get('/api/items/:id/publications/:profile/:network/results', async (c) => {
    const { id, profile } = c.req.param();
    const network = networkOf(c);
    const item = ctx.store.getItem(id);
    const publication = ctx.store.listPublications(id).find((entry) => entry.profile_id === profile && entry.network === network);
    if (!item || publication?.status !== 'publicada') throw new InputError('Esa pieza no se ha publicado ahí.', 404);
    return c.json(await channels.publicationResults(ctx, publication, formatIn(item, publication), c.req.query('refresh') === '1'));
  });
}
