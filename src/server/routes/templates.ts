import type { Hono } from 'hono';
import type { Context } from '../context.ts';
import { InputError } from '../domain.ts';
import type { ProfileFiles } from '../insumos.ts';
import { readFileSync } from 'node:fs';
import { drawSample, savedTemplate } from '../plantillas.ts';
import type { Preview } from '../rendering.ts';
import { templateMeta } from '../workspace.ts';
import { profileOfRoute } from './request.ts';

/** Un diseño guardado como lo pide la vista previa: una página por lámina, ya dibujada. */
export async function previewDesign(ctx: Context, files: ProfileFiles, html: string): Promise<Preview> {
  const meta = templateMeta(html);
  if (!meta) throw new InputError('A la plantilla le faltan su medida o sus formatos.');
  const { images, problems } = await drawSample(ctx, files, html);
  if (problems.length) throw new InputError(`La plantilla no se puede dibujar: ${problems.join(' ')}`, 409);
  const slides = images.map((image) => `<!doctype html><style>body{margin:0}img{display:block;width:100%}</style><img alt="" src="data:image/jpeg;base64,${readFileSync(image).toString('base64')}">`);
  return { ...meta, slides };
}

export function register(app: Hono, ctx: Context): void {
  /** Una lámina de la muestra de una plantilla, en esa versión. */
  app.get('/api/profiles/:id/templates/:template/versions/:version/sample/:slide', async (c) => {
    const files = ctx.workspace.profile(profileOfRoute(ctx, c).id);
    const template = c.req.param('template');
    const html = /^[a-z0-9][a-z0-9-]*$/.test(template) ? savedTemplate(files, { id: template, version: Number(c.req.param('version')) }) : null;
    const image = html && (await drawSample(ctx, files, html)).images[Number(c.req.param('slide')) - 1];
    if (!image) throw new InputError('No hay muestra de esa plantilla.', 404);
    return c.body(readFileSync(image), 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-cache' });
  });
}
