import type { Hono } from 'hono';
import type { Context } from '../context.ts';
import * as editorial from '../editorial.ts';
import { profileOfRoute } from './request.ts';

/** La migración de la configuración editorial anterior de un perfil: consultarla, repetirla, resolver lo pendiente y revertirla. */
export function register(app: Hono, ctx: Context): void {
  const path = '/api/profiles/:id/editorial';
  app.get(path, (c) => c.json(editorial.balance(ctx, profileOfRoute(ctx, c).id)));
  app.post(`${path}/migrate`, (c) => c.json(editorial.migrate(ctx, profileOfRoute(ctx, c))));
  app.post(`${path}/discard`, async (c) => {
    const { id } = profileOfRoute(ctx, c);
    return c.json(editorial.discard(ctx, id, await c.req.json()));
  });
  app.post(`${path}/revert`, (c) => c.json(editorial.revert(ctx, profileOfRoute(ctx, c))));
}
