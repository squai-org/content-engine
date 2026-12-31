import type { Hono } from 'hono';
import type { Context } from '../context.ts';
import { InputError } from '../domain.ts';
import * as lifecycle from '../lifecycle.ts';
import { expectedRevision, networkOf } from './request.ts';

/** Volver a una versión del texto de un canal. Quien lo pide dice qué revisión veía. */
export function register(app: Hono, ctx: Context): void {
  const COPY = '/api/items/:id/publications/:profile/:network';
  app.post(`${COPY}/versions/:number/restore`, async (c) => {
    const number = Number(c.req.param('number'));
    if (!Number.isInteger(number) || number < 1) throw new InputError('Versión inválida.');
    const { id, profile } = c.req.param();
    const revision = expectedRevision(await c.req.json().catch(() => null));
    return c.json(lifecycle.view(ctx, lifecycle.restoreCopy(ctx, id, profile, networkOf(c), number, { revision })));
  });
}
