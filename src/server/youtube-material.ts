import { join } from 'node:path';
import { attachmentFile } from './attachments.ts';
import type { Context } from './context.ts';
import { InputError, MAX_ATTACHMENTS } from './domain.ts';

export function scriptPath(ctx: Context, profile: string, conversation: string, id: string) {
  const { attachment, folder, file } = attachmentFile(ctx, profile, id);
  if (!ctx.store.conversations.messages(conversation).some(message => message.id === attachment.message_id)
    || !/\.(txt|md)$/i.test(attachment.name)) throw new InputError('Usa un guion .txt o .md de este hilo.');
  return join(folder, file);
}

/** Los originales se quedan en Adjuntos. Una referencia nunca se incorpora como metraje. */
export function footage(ctx: Context, profile: string, conversation: string, ids: unknown) {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_ATTACHMENTS || new Set(ids).size !== ids.length) {
    throw new InputError(`Elige entre uno y ${MAX_ATTACHMENTS} archivos distintos del hilo.`);
  }
  const messages = new Set(ctx.store.conversations.messages(conversation).map(({ id }) => id));
  const files = ids.map((id: unknown) => {
    if (typeof id !== 'string') throw new InputError('Falta el id de un archivo.');
    const { attachment, folder, file } = attachmentFile(ctx, profile, id);
    if (!attachment.message_id || !messages.has(attachment.message_id)) throw new InputError('Ese archivo no pertenece al hilo.');
    const { name, use, mime } = attachment;
    if (use !== 'publicar' || !/^(video|audio)\//.test(mime)) throw new InputError(`«${name}» debe ser un video o audio marcado para publicar.`);
    return { id, name, path: join(folder, file) };
  });
  return files;
}
