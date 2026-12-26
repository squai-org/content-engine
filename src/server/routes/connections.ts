import type { Context as Request, Hono } from 'hono';
import * as connections from '../connections.ts';
import type { Context } from '../context.ts';
import { profileOfRoute } from './request.ts';

/** Lo que la persona decide en la tarjeta de una conexión. La vuelta de la red entra por la ruta registrada en su app (`app.ts`). */
export function register(app: Hono, ctx: Context, remember: (c: Request, value: string) => Promise<void>): void {
  app.post('/api/profiles/:id/connections/:connection/start', async (c) => {
    const { url, state } = connections.leave(ctx, profileOfRoute(ctx, c).id, c.req.param('connection'));
    await remember(c, state);
    return c.json({ url });
  });
  app.post('/api/profiles/:id/connections/:connection/confirm', async (c) =>
    c.json(connections.confirm(ctx, profileOfRoute(ctx, c).id, c.req.param('connection'), (await c.req.json()) as { account?: unknown; replaces?: unknown })),
  );
  app.post('/api/profiles/:id/connections/:connection/discard', (c) =>
    c.json(connections.discard(ctx, profileOfRoute(ctx, c).id, c.req.param('connection'))),
  );
}
