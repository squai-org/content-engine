import { setTimeout as sleep } from 'node:timers/promises';
import type { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { Context } from '../context.ts';
import { channelId, type Network } from '../domain.ts';
import { profileOfRoute } from './request.ts';

/** Cada cuánto se mira si hay cambios. */
const PACE_MS = 400;
/** Cada cuánto se escribe algo aunque no los haya, para que un proxy no corte. */
const BEAT_MS = 20_000;
/** Cuánto dura una conexión. El navegador la vuelve a abrir con su cursor, y ahí se comprueban otra vez la sesión y el perfil. */
const LIFE_MS = 5 * 60_000;

/**
 * Los cambios de texto y de aprobación en las piezas de un perfil. Solo dicen dónde: quien los recibe lee la pieza. El
 * cursor es el `id` de cada aviso. Sin él, o si ya no se puede seguir desde ahí, `releer` pide empezar de lo que hay ahora.
 */
export function register(app: Hono, ctx: Context): void {
  app.get('/api/profiles/:id/changes', (c) => {
    const { id: profile } = profileOfRoute(ctx, c);
    const asked = c.req.header('last-event-id') ?? c.req.query('desde') ?? '';
    const gone = new AbortController();
    const response = streamSSE(c, async (stream) => {
      stream.onAbort(() => gone.abort());
      // Un proxy que comprime espera a juntar unos cientos de bytes antes de soltar el primero.
      await stream.write(`:${' '.repeat(1024)}\n\n`);
      let cursor = /^\d{1,15}$/.test(asked) ? Number(asked) : null;
      const opened = Date.now();
      let written = opened;
      while (!gone.signal.aborted && Date.now() - opened < LIFE_MS) {
        const changes = cursor === null ? null : ctx.store.copyChanges.after(profile, cursor);
        if (!changes) {
          cursor = ctx.store.copyChanges.last();
          await stream.writeSSE({ event: 'releer', id: String(cursor), data: '' });
        }
        for (const { id, item_id, profile_id, network } of changes ?? []) {
          cursor = id;
          await stream.writeSSE({ id: String(id), data: JSON.stringify({ item: item_id, channel: channelId({ profile_id, network: network as Network }) }) });
        }
        if (!changes || changes.length) written = Date.now();
        else if (Date.now() - written > BEAT_MS) {
          await stream.write(':\n\n');
          written = Date.now();
        }
        await sleep(PACE_MS, undefined, { signal: gone.signal }).catch(() => undefined);
      }
    });
    response.headers.set('Cache-Control', 'no-store, no-transform');
    return response;
  });
}
