import type { ReadableStream } from 'node:stream/web';
import type { Hono } from 'hono';
import { attachmentFile, removeAttachment, saveAttachment } from '../attachments.ts';
import type { Context } from '../context.ts';
import { InputError } from '../domain.ts';
import { profileOfRoute, sendFile } from './request.ts';

/** Los adjuntos del chat de un perfil. El de otro perfil responde como si no existiera. */
export function register(app: Hono, ctx: Context): void {
  const route = '/api/profiles/:id/attachments/:attachment';

  app.put(route, async (c) => {
    const { created, attachment } = await saveAttachment(ctx, profileOfRoute(ctx, c).id, c.req.param('attachment'), c.req.query('name') ?? '', c.req.raw.body as ReadableStream | null);
    return c.json(attachment, created ? 201 : 200);
  });

  app.get(route, (c) => {
    const { folder, file, attachment } = attachmentFile(ctx, profileOfRoute(ctx, c).id, c.req.param('attachment'));
    const response = sendFile(c, folder, file);
    if (!response) throw new InputError('El archivo ya no está en el servidor.', 404);
    const { mime, name } = attachment;
    const shown = /^(image|audio|video)\//.test(mime) || mime === 'application/pdf';
    response.headers.set('Content-Type', mime);
    response.headers.set('Content-Disposition', `${shown ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16)}`)}`);
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('Cache-Control', 'private, max-age=3600');
    // Un SVG adjunto no ejecuta nada al abrirlo. El visor de PDF del navegador no funciona dentro de `sandbox`.
    if (mime !== 'application/pdf') response.headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    return response;
  });

  app.delete(route, (c) => {
    removeAttachment(ctx, profileOfRoute(ctx, c).id, c.req.param('attachment'));
    return c.json({ ok: true });
  });
}
