import type { Hono } from 'hono';
import { pending, waitingThreads } from '../chat.ts';
import type { Context } from '../context.ts';
import * as work from '../work.ts';
import { pieceWork } from '../work-reading.ts';
import { traceOf } from '../work-trace.ts';
import * as letters from '../piece-letters.ts';
import { profileOfRoute } from './request.ts';

/** El trabajo de un perfil, para seguirlo junto al chat, detenerlo o repetirlo. */
export function register(app: Hono, ctx: Context): void {
  app.get('/api/profiles/:id/work', (c) => {
    const { id } = profileOfRoute(ctx, c);
    return c.json(work.board(ctx, id, pending(ctx, id), waitingThreads(ctx, id)));
  });
  app.get('/api/profiles/:id/work/:work', (c) => c.json(work.detail(ctx, profileOfRoute(ctx, c).id, c.req.param('work'))));
  app.get('/api/profiles/:id/work/:work/trace', (c) => c.json(traceOf(ctx, profileOfRoute(ctx, c).id, c.req.param('work'))));
  app.get('/api/profiles/:id/pieces/:piece/work', (c) => c.json(pieceWork(ctx, profileOfRoute(ctx, c).id, c.req.param('piece'))));
  app.post('/api/profiles/:id/pieces/:piece/work/messages', async (c) => {
    const { id } = profileOfRoute(ctx, c);
    letters.write(ctx, id, c.req.param('piece'), await c.req.json());
    return c.json(pieceWork(ctx, id, c.req.param('piece')));
  });
  app.post('/api/profiles/:id/pieces/:piece/work/messages/stop', async (c) => {
    const { id } = profileOfRoute(ctx, c);
    await letters.stop(ctx, id, c.req.param('piece'));
    return c.json(pieceWork(ctx, id, c.req.param('piece')));
  });
  app.post('/api/profiles/:id/work/:work/stop', async (c) => c.json(await work.stop(ctx, profileOfRoute(ctx, c).id, c.req.param('work'))));
  app.post('/api/profiles/:id/work/:work/messages', async (c) => c.json(work.write(ctx, profileOfRoute(ctx, c).id, c.req.param('work'), await c.req.json())));
  app.post('/api/profiles/:id/work/:work/retry', (c) => c.json(work.retry(ctx, profileOfRoute(ctx, c).id, c.req.param('work'))));
}
