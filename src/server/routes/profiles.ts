import type { Hono } from 'hono';
import type { Context } from '../context.ts';
import { servicesOf } from '../learnings.ts';
import * as profiles from '../profiles.ts';
import { profileOfRoute } from './request.ts';

export function register(app: Hono, ctx: Context): void {
  app.get('/api/profiles', (c) => c.json(ctx.store.listProfiles()));
  app.post('/api/profiles', async (c) => c.json(profiles.create(ctx, await c.req.json()), 201));
  app.get('/api/profiles/:id', (c) => c.json(profileOfRoute(ctx, c)));
  app.get('/api/profiles/:id/services', (c) => c.json(servicesOf(ctx, profileOfRoute(ctx, c))));

  app.get('/api/planner', (c) => c.json(profiles.planner(ctx)));
  app.put('/api/planner', async (c) => c.json(profiles.choosePlanner(ctx, await c.req.json())));
}
