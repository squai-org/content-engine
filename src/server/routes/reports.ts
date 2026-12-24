import type { Hono } from 'hono';
import type { Context } from '../context.ts';
import { readResults } from '../reports.ts';

export function register(app: Hono, ctx: Context): void {
  app.get('/api/profiles/:id/results', async (c) => {
    const { from, to, network, account, item } = c.req.query();
    return c.json(await readResults(ctx, c.req.param('id'), { from, to, network, account, item }));
  });
}
