import type { Hono } from 'hono';
import { searchMentions } from '../citas.ts';
import type { Context } from '../context.ts';
import { profileOfRoute } from './request.ts';

/** Lo que se puede citar en el chat de un perfil. `q`: parte del nombre, una cita, un identificador o un enlace. */
export function register(app: Hono, ctx: Context): void {
  app.get('/api/profiles/:id/mentions', (c) => c.json(searchMentions(ctx, profileOfRoute(ctx, c).id, c.req.query('q') ?? '')));
}
