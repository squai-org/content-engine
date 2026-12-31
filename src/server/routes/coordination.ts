import { dirname, basename } from 'node:path';
import { outputOf } from '../youtube-storage.ts';
import type { Hono } from 'hono';
import * as assignments from '../assignments.ts';
import type { Context } from '../context.ts';
import { createPieces } from '../plans.ts';
import * as proposals from '../proposals.ts';
import * as routines from '../routines.ts';
import { profileOfRoute, sendFile } from './request.ts';

/** Quien confirma: la sesión tiene un solo usuario (`app.ts`). */
const USER = 'admin';

/** Lo que la persona decide sobre lo que el coordinador encargó o propuso. Lo de otro perfil no existe. */
export function register(app: Hono, ctx: Context): void {
  const cardOf = (profile: string, id: string) => {
    const found = ctx.store.coordination.assignment(profile, id);
    return found && assignments.card(ctx, found);
  };
  app.get('/api/profiles/:id/assignments/:assignment/video', (c) => {
    const task = ctx.store.coordination.assignment(profileOfRoute(ctx, c).id, c.req.param('assignment'));
    if (!task || task.status !== 'hecho' || !['corte-youtube', 'final-youtube'].includes(task.kind)) return c.notFound();
    const path = outputOf(ctx, task.id);
    return sendFile(c, dirname(path), basename(path), true) ?? c.notFound();
  });
  app.get('/api/profiles/:id/assignments', (c) => {
    const profile = profileOfRoute(ctx, c).id;
    const found = ctx.store.coordination.assignmentOfItem(profile, c.req.query('item') ?? '');
    return c.json(found && { ...assignments.card(ctx, found), conversation_id: found.conversation_id });
  });
  app.post('/api/profiles/:id/assignments/:assignment/retry', (c) => {
    const profile = profileOfRoute(ctx, c).id;
    assignments.retry(ctx, profile, c.req.param('assignment'));
    return c.json(cardOf(profile, c.req.param('assignment')));
  });
  app.post('/api/profiles/:id/assignments/:assignment/cancel', async (c) => {
    const profile = profileOfRoute(ctx, c).id;
    await assignments.cancel(ctx, profile, c.req.param('assignment'));
    return c.json(cardOf(profile, c.req.param('assignment')));
  });
  app.post('/api/profiles/:id/assignments/:assignment/pieces', async (c) => {
    const profile = profileOfRoute(ctx, c).id;
    const { ideas } = await c.req.json<{ ideas?: unknown }>().catch(() => ({ ideas: undefined }));
    createPieces(ctx, profile, c.req.param('assignment'), ideas);
    return c.json(cardOf(profile, c.req.param('assignment')));
  });
  app.get('/api/profiles/:id/proposals/:proposal/skill', (c) => c.json(proposals.skillContents(ctx, profileOfRoute(ctx, c).id, c.req.param('proposal'))));
  app.post('/api/profiles/:id/proposals/:proposal/confirm', async (c) => {
    const profile = profileOfRoute(ctx, c).id;
    const { choice } = await c.req.json<{ choice?: unknown }>().catch(() => ({ choice: undefined }));
    return c.json(await proposals.confirm(ctx, profile, c.req.param('proposal'), USER, choice));
  });
  app.get('/api/profiles/:id/routines', (c) => c.json(routines.list(ctx, profileOfRoute(ctx, c).id)));
  app.post('/api/profiles/:id/routines/:routine/pause', (c) => c.json(routines.enable(ctx, profileOfRoute(ctx, c).id, c.req.param('routine'), false)));
  app.post('/api/profiles/:id/routines/:routine/resume', (c) => c.json(routines.enable(ctx, profileOfRoute(ctx, c).id, c.req.param('routine'), true)));
  app.post('/api/profiles/:id/proposals/:proposal/undo', (c) => c.json(proposals.undo(ctx, profileOfRoute(ctx, c).id, c.req.param('proposal'))));
  app.post('/api/profiles/:id/proposals/:proposal/discard', (c) => c.json(proposals.discard(ctx, profileOfRoute(ctx, c).id, c.req.param('proposal'))));
}
