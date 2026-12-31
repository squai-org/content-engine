import type { Context as Request, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import * as chat from '../chat.ts';
import type { Context } from '../context.ts';
import { profileOfRoute } from './request.ts';

const count = (value: string | undefined) => (value && /^\d{1,9}$/.test(value) ? Number(value) : undefined);
/** `?ultimos=60&mensaje=12`: solo el final del hilo, y desde ese mensaje si queda antes. */
const windowOf = (c: Request): chat.Window => ({ last: count(c.req.query('ultimos')), message: count(c.req.query('mensaje')) });

/** El chat de un perfil. Todo cuelga de su ruta: un hilo o una pieza de otro perfil responde como si no existiera. */
export function register(app: Hono, ctx: Context): void {
  app.get('/api/coordinator/models', async (c) => c.json(chat.modelOptions(ctx, await ctx.adapter())));
  app.get('/api/waiting', (c) => c.json(chat.waiting(ctx)));
  app.get('/api/profiles/:id/pending', (c) => c.json(chat.pending(ctx, profileOfRoute(ctx, c).id)));

  app.get('/api/profiles/:id/conversations', (c) => c.json(chat.summaries(ctx, profileOfRoute(ctx, c).id)));
  app.post('/api/profiles/:id/conversations', async (c) => c.json(chat.start(ctx, profileOfRoute(ctx, c).id, await c.req.json(), await ctx.adapter()), 201));

  app.get('/api/profiles/:id/conversations/:conversation', (c) =>
    c.json(chat.view(ctx, profileOfRoute(ctx, c).id, c.req.param('conversation'), windowOf(c))),
  );
  app.post('/api/profiles/:id/conversations/:conversation/messages', async (c) =>
    c.json(chat.send(ctx, profileOfRoute(ctx, c).id, c.req.param('conversation'), await c.req.json(), windowOf(c), await ctx.adapter())),
  );
  // El hilo se sigue pidiendo mientras espera: esto solo adelanta lo que cambia entre una petición y otra. Si un proxy lo
  // corta, la conversación llega igual.
  app.get('/api/profiles/:id/conversations/:conversation/messages/:message/activity', (c) => {
    const gone = new AbortController();
    const changes = chat.follow(ctx, profileOfRoute(ctx, c).id, c.req.param('conversation'), Number(c.req.param('message')), gone.signal);
    const response = streamSSE(c, async (stream) => {
      stream.onAbort(() => gone.abort());
      // Un proxy que comprime espera a juntar unos cientos de bytes antes de soltar el primero.
      await stream.write(`:${' '.repeat(1024)}\n\n`);
      for await (const activity of changes) await stream.writeSSE({ data: JSON.stringify(activity) });
      await stream.writeSSE({ event: 'fin', data: '' });
    });
    response.headers.set('Cache-Control', 'no-store, no-transform');
    return response;
  });
  app.post('/api/profiles/:id/conversations/:conversation/messages/:message/retry', (c) =>
    c.json(chat.retry(ctx, profileOfRoute(ctx, c).id, c.req.param('conversation'), Number(c.req.param('message')), windowOf(c))),
  );
  app.post('/api/profiles/:id/conversations/:conversation/messages/:message/stop', async (c) =>
    c.json(await chat.stop(ctx, profileOfRoute(ctx, c).id, c.req.param('conversation'), Number(c.req.param('message')), windowOf(c))),
  );
}
