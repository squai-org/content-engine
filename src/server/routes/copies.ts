import type { Context as Request, Hono } from 'hono';
import type { Context } from '../context.ts';
import { InputError } from '../domain.ts';
import * as lifecycle from '../lifecycle.ts';
import { networkOf } from './request.ts';

/** Volver a una versión del texto de un canal y aprobarlo otra vez. Quien lo pide dice qué versión veía en uso. */
export function register(app: Hono, ctx: Context): void {
  const COPY = '/api/items/:id/publications/:profile/:network';
  const expectedOf = async (c: Request) => {
    const { expected } = ((await c.req.json().catch(() => null)) ?? {}) as { expected?: unknown };
    if (!Number.isInteger(expected)) throw new InputError('Falta la versión que estaba en uso.');
    return expected as number;
  };

  app.post(`${COPY}/versions/:number/restore`, async (c) => {
    const number = Number(c.req.param('number'));
    if (!Number.isInteger(number) || number < 1) throw new InputError('Versión inválida.');
    const { id, profile } = c.req.param();
    return c.json(lifecycle.view(ctx, lifecycle.restoreCopy(ctx, id, profile, networkOf(c), number, await expectedOf(c))));
  });

  app.post(`${COPY}/approve`, async (c) => {
    const { id, profile } = c.req.param();
    return c.json(lifecycle.view(ctx, lifecycle.approveCopy(ctx, id, profile, networkOf(c), await expectedOf(c))));
  });
}
