import type { Hono } from 'hono';
import type { Context } from '../context.ts';
import { InputError } from '../domain.ts';
import * as lifecycle from '../lifecycle.ts';
import * as scheduling from '../scheduling.ts';

/** Cuándo sale: un instante o «ahora», dicho siempre de forma expresa. `null` es ahora. */
function instantOf(at: unknown): string | null {
  if (at === 'ahora') return null;
  const date = new Date(typeof at === 'string' ? at : Number.NaN);
  if (Number.isNaN(date.getTime())) throw new InputError('Falta cuándo sale: una fecha o «ahora».');
  return date.toISOString();
}

/** Lo que saldría de una pieza y su confirmación desde el visor. */
export function register(app: Hono, ctx: Context): void {
  app.get('/api/items/:id/output', (c) => c.json(scheduling.pieceOutput(ctx, c.req.param('id'))));

  app.post('/api/items/:id/schedule', async (c) => {
    const { at, seen } = ((await c.req.json().catch(() => null)) ?? {}) as { at?: unknown; seen?: unknown };
    if (typeof seen !== 'string') throw new InputError('Falta la salida que se confirma.');
    return c.json(lifecycle.view(ctx, scheduling.schedule(ctx, c.req.param('id'), { at: instantOf(at), seen })));
  });
}
