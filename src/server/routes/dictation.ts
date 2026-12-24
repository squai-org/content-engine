import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Context } from '../context.ts';
import { InputError } from '../domain.ts';

/** Lo que graban los navegadores con `MediaRecorder`. */
const EXTENSIONS: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg' };
/** Holgado para los dos minutos que graba la web. */
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * El dictado: audio a texto con el transcriptor local. El audio vive en disco solo mientras se transcribe; no es material
 * de ninguna pieza y el texto vuelve a la persona, que decide si lo envía.
 */
export function register(app: Hono, ctx: Context): void {
  const folder = join(ctx.config.dataDir, 'cache', 'dictation');
  // Lo que un corte del servidor hubiera dejado a medias.
  rmSync(folder, { recursive: true, force: true });
  // Whisper ocupa la máquina: un dictado a la vez.
  let busy = false;

  const limit = bodyLimit({ maxSize: MAX_BYTES, onError: (c) => c.json({ error: 'La grabación es demasiado larga.' }, 413) });

  app.post('/api/dictation', limit, async (c) => {
    const form = await c.req.formData().catch(() => null);
    const audio = form?.get('audio');
    const extension = audio instanceof File ? EXTENSIONS[audio.type.split(';')[0]!] : undefined;
    if (!(audio instanceof File) || !audio.size || !extension) throw new InputError('No llegó una grabación que se pueda transcribir.');
    if (busy) throw new InputError('Se está transcribiendo otro dictado. Inténtalo en un momento.', 409);
    busy = true;
    const path = join(folder, `${randomUUID()}.${extension}`);
    // Si la persona cancela, la conexión se cierra y la transcripción se corta.
    const { signal } = c.req.raw;
    try {
      mkdirSync(folder, { recursive: true });
      writeFileSync(path, Buffer.from(await audio.arrayBuffer()));
      const words = await ctx.media.transcribe(path, signal);
      const text = words.map((word) => word.text).join(' ');
      if (!text) throw new InputError('No se detectó voz.');
      return c.json({ text });
    } catch (error) {
      if (error instanceof InputError) throw error;
      if (!signal.aborted) {
        ctx.log.error('dictado.error', `No se transcribió el dictado: ${(error as Error).message}`, { request_id: c.get('requestId') });
      }
      return c.json({ error: 'El servidor no pudo transcribir la grabación.' }, 500);
    } finally {
      rmSync(path, { force: true });
      busy = false;
    }
  });
}
