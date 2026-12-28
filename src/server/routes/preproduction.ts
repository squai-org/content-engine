import type { Hono } from 'hono';
import type { Context } from '../context.ts';
import * as preproduction from '../preproduction-card.ts';
import { profileOfRoute } from './request.ts';

/** Lo que la persona decide en la tarjeta de la preproducción de un video. */
export function register(app: Hono, ctx: Context): void {
  app.post('/api/profiles/:id/preproductions/:item/approve', async (c) => {
    const { version } = await c.req.json<{ version?: unknown }>().catch(() => ({ version: undefined }));
    return c.json(preproduction.approve(ctx, profileOfRoute(ctx, c).id, c.req.param('item'), version));
  });
  app.post('/api/profiles/:id/preproductions/:item/retry', (c) => c.json(preproduction.retry(ctx, profileOfRoute(ctx, c).id, c.req.param('item'))));
}
