import type { Context as Request, Hono } from 'hono';
import type { Context } from '../context.ts';
import { resourceKey } from '../domain.ts';
import { resourceDetail, type Shelf } from '../resource-search.ts';
import { profileOfRoute } from './request.ts';

/**
 * Las rutas de una biblioteca de recursos visuales: la General (`/api/resources`) y la de cada perfil, que también lee
 * lo general. Solo se consultan: guardar, sustituir, retirar y recuperar se confirman en el chat (`resource-saving.ts`).
 */
export function register(app: Hono, ctx: Context): void {
  const { workspace, store } = ctx;
  const descriptions = store.resourceDescriptions;

  function routes(library: string, shelfOf: (c: Request) => Shelf) {
    app.get(`${library}/:key`, (c) => {
      const { resource, bytes } = shelfOf(c).library.read(c.req.param('key'));
      // El navegador la guarda, pero vuelve a preguntar cada vez: sin sesión no queda una copia que se abra sola.
      const headers = { 'Cache-Control': 'private, no-cache', ETag: `"${resourceKey(resource)}"` };
      if (c.req.header('if-none-match') === headers.ETag) return c.body(null, 304, headers);
      return c.body(bytes, 200, {
        ...headers,
        'Content-Type': resource.mime,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
    });
    app.get(`${library}/:resource/detail`, (c) => {
      const version = c.req.query('version');
      return c.json(resourceDetail(shelfOf(c), c.req.param('resource'), version ? Number(version) : undefined));
    });
  }

  routes('/api/resources', () => ({ profile: null, library: workspace.generalResources, descriptions }));
  routes('/api/profiles/:id/resources', (c) => {
    const { id } = profileOfRoute(ctx, c);
    return { profile: id, library: workspace.profile(id).resources, descriptions };
  });
}
