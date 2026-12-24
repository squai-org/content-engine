import type { ReadableStream } from 'node:stream/web';
import type { Hono } from 'hono';
import type { Context } from '../context.ts';
import * as lifecycle from '../lifecycle.ts';
import { cancelUpload, completeUpload, savePart, startUpload } from '../video-uploads.ts';
import { profileOfRoute } from './request.ts';

/** Las cargas reanudables de video de un perfil. */
export function register(app: Hono, ctx: Context): void {
  const route = '/api/profiles/:id/uploads/:upload';

  app.get('/api/profiles/:id/uploads/limits', (c) => {
    profileOfRoute(ctx, c);
    return c.json(ctx.config.videoUpload);
  });

  app.post(route, async (c) => {
    const { created, state } = await startUpload(ctx, profileOfRoute(ctx, c).id, c.req.param('upload'), await c.req.json());
    return c.json(state, created ? 201 : 200);
  });

  app.put(`${route}/parts/:index`, async (c) =>
    c.json(await savePart(ctx, profileOfRoute(ctx, c).id, c.req.param('upload'), Number(c.req.param('index')), c.req.header('x-part-sha256') ?? '', c.req.raw.body as ReadableStream | null)),
  );

  app.post(`${route}/complete`, async (c) => {
    const done = await completeUpload(ctx, profileOfRoute(ctx, c).id, c.req.param('upload'));
    return c.json('item' in done ? lifecycle.view(ctx, done.item) : done.attachment);
  });

  app.delete(route, async (c) => {
    await cancelUpload(ctx, profileOfRoute(ctx, c).id, c.req.param('upload'));
    return c.json({ ok: true });
  });
}
