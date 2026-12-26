import type { Context as Request, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Context } from '../context.ts';
import { BRAND_IN_CHAT, InputError, resourceKey, type VisualResource } from '../domain.ts';
import { queueReading } from '../resource-reading.ts';
import { descriptionKey, resourceDetail, searchResources, type Shelf } from '../resource-search.ts';
import { citesResource, validateResources } from '../resources.ts';
import { profileOfRoute } from './request.ts';

type Scoped = { shelf: Shelf; common: () => string[]; asset: (path: string) => Buffer | null; references: (id: string) => string[] };

/**
 * Las rutas de una biblioteca de recursos visuales: la General (`/api/resources`) y la de cada perfil. Cada una
 * sustituye, retira y recupera solo lo suyo; la del perfil también busca y lee lo general, marcado con su ámbito. El
 * logo de un perfil es parte de su marca: aquí se consulta y cambia solo con la propuesta que se confirma en el chat.
 */
export function register(app: Hono, ctx: Context): void {
  const { workspace, store, config } = ctx;
  const descriptions = store.resourceDescriptions;

  /** Dónde se usa un recurso: templates de los perfiles indicados y sus piezas. */
  function uses(id: string, profiles: string[]): string[] {
    const many = profiles.length > 1;
    return profiles.flatMap((profile) => {
      const label = many ? `${store.getProfile(profile)?.name ?? profile} · ` : '';
      const items = store.listItems().filter((item) => item.profile_id === profile && citesResource(JSON.stringify(item.spec), id));
      return [...workspace.profile(profile).resourceReferences(id), ...items.map((item) => `Pieza · ${item.title}`)].map((use) => label + use);
    });
  }

  function editable({ profile }: Shelf, kind: unknown) {
    if (profile && kind === 'logo') throw new InputError(BRAND_IN_CHAT, 403);
  }
  /** El tipo de un recurso propio del ámbito, vigente o retirado. */
  const kindOf = ({ library }: Shelf, id: string) =>
    [...library.list(), ...library.retired()].find((row) => row.id === id && row.scope !== 'general')?.kind;

  function routes(library: string, scoped: (c: Request) => Scoped) {
    app.get(library, (c) => {
      const { shelf, common } = scoped(c);
      return c.json({ resources: shelf.library.list().map((row) => ({ scope: 'general', ...row })), common: common() });
    });
    app.get(`${library}/search`, (c) => c.json(searchResources(scoped(c).shelf, c.req.query())));
    app.get(`${library}/retired`, (c) => c.json(scoped(c).shelf.library.retired()));
    app.get(`${library}/:key`, (c) => {
      const { resource, bytes } = scoped(c).shelf.library.read(c.req.param('key'));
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
      return c.json(resourceDetail(scoped(c).shelf, c.req.param('resource'), version ? Number(version) : undefined));
    });
    app.post(library, bodyLimit({
      maxSize: 50 * 1024 * 1024,
      onError: (c) => c.json({ error: 'La subida supera los 50 MB.' }, 413),
    }), async (c) => {
      const { shelf, common: commons, asset } = scoped(c);
      const form = await c.req.formData().catch(() => { throw new InputError('Se esperaba una subida de archivos.'); });
      const common = form.get('common');
      let origin: VisualResource['origin'] = { type: 'subida' };
      if (typeof common === 'string' && common) {
        if (!commons().includes(common)) throw new InputError('Recurso común desconocido.');
        const bytes = asset(common);
        if (!bytes) throw new InputError('Recurso común no encontrado.', 404);
        form.set('files', new Blob([new Uint8Array(bytes)]), common.split('/')[1]);
        form.set('kind', common.startsWith('fonts/') ? 'fuente' : common.startsWith('icons/') ? 'icono' : 'ilustracion');
        origin = { type: 'comun', path: common };
      }
      editable(shelf, form.get('kind'));
      const uploads = await validateResources(form, config.chromiumPath);
      // Validar tarda: quien cancela mientras tanto no debe encontrar el archivo guardado.
      if (c.req.raw.signal.aborted) throw new InputError('La subida se canceló.');
      const saved = shelf.library.save(uploads.map((upload) => ({ ...upload, origin })), c.req.query('replace'));
      queueReading(ctx);
      return c.json(saved, 201);
    });
    app.get(`${library}/:resource/references`, (c) => c.json(scoped(c).references(c.req.param('resource'))));
    app.post(`${library}/:resource/restore`, async (c) => {
      const { shelf } = scoped(c);
      editable(shelf, kindOf(shelf, c.req.param('resource')));
      const { version } = (await c.req.json().catch(() => ({}))) as { version?: unknown };
      if (version !== undefined && !Number.isInteger(version)) throw new InputError('Versión inválida.');
      const restored = shelf.library.restore(c.req.param('resource'), version as number | undefined);
      if (version !== undefined && restored.version !== version) {
        const from = { id: restored.id, version: version as number };
        descriptions.copy(descriptionKey(shelf.profile, from), descriptionKey(shelf.profile, restored));
      }
      queueReading(ctx);
      return c.json(restored);
    });
    app.post(`${library}/:resource/describe`, (c) => {
      const { shelf } = scoped(c);
      const { version, scope } = resourceDetail(shelf, c.req.param('resource'));
      if (shelf.profile && scope === 'general') throw new InputError('Recurso no encontrado.', 404);
      descriptions.forget(descriptionKey(shelf.profile, { id: c.req.param('resource'), version }));
      queueReading(ctx);
      return c.json({ ok: true });
    });
    app.delete(`${library}/:resource`, (c) => {
      const { shelf, references } = scoped(c);
      const id = c.req.param('resource');
      editable(shelf, kindOf(shelf, id));
      if (references(id).length && c.req.query('confirm') !== 'true') throw new InputError('Revisa las referencias antes de retirar el recurso.', 409);
      shelf.library.retire(id);
      return c.json({ ok: true });
    });
  }

  routes('/api/resources', () => ({
    shelf: { profile: null, library: workspace.generalResources, descriptions },
    common: () => [],
    asset: () => null,
    references: (id) => uses(id, store.listProfiles().map((profile) => profile.id)),
  }));
  routes('/api/profiles/:id/resources', (c) => {
    const { id } = profileOfRoute(ctx, c);
    const profile = workspace.profile(id);
    return {
      shelf: { profile: id, library: profile.resources, descriptions },
      common: () => profile.commonResources(),
      asset: (path) => profile.videoAsset(path),
      references: (resource) => uses(resource, [id]),
    };
  });
}
