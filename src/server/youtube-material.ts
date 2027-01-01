import { join } from 'node:path';
import { attachmentFile } from './attachments.ts';
import type { Context } from './context.ts';
import { DELIVERED, InputError, MAX_ATTACHMENTS, type Message } from './domain.ts';

/** Una URL o un adjunto por sí solos no cambian de editor. */
function requestKind(message: Message) {
  const text = message.text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/https?:\/\/\S+/g, '');
  const destination = /\b(you\s*tube|yt)\b/.test(text);
  if (/\b(reels?|stor(?:y|ies)|shorts?|carrusel(?:es)?|posts?|linkedin|instagram|facebook|tiktok|publica\w*|programa(?!cion)\w*|calendario editorial)\b/.test(text)) return 'other';
  if (!destination && /\bhistorias?\b/.test(text)) return 'other';
  const edit = /\b(edita\w*|edite\w*|edicion(?:es)?|monta\w*|unir|une|junta\w*|cort\w*|recort\w*|empalm\w*|ensambl\w*|sincroniz\w*|tomas?|clips?|grabaciones|silencios?)\b/.test(text);
  const footage = message.attachments.some(file => /^(video|audio)\//.test(file.mime));
  if (destination && (edit || footage || /\bvideo largo\b/.test(text))) return 'youtube';
  if (footage || edit || /\b(guion|corrige|ajusta\w*|cambia\w*|quita\w*|segundo|minuto|previa|pista|camara|pantalla)\b|\d+:\d+/.test(text)) return 'followup';
  return 'unknown';
}

/** Un pedido puede llegar antes que los archivos. Un cambio de formato corta la continuidad. */
export function youtubeTurn(ctx: Context, message: Message): boolean {
  const kind = requestKind(message);
  if (kind !== 'followup') return kind === 'youtube';
  for (const prior of ctx.store.conversations.messages(message.conversation_id).reverse()) {
    if (prior.id >= message.id || prior.author !== 'persona' || prior.status !== 'respondido') continue;
    const previous = requestKind(prior);
    if (previous === 'youtube' || previous === 'other') return previous === 'youtube';
  }
  return false;
}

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
    if (!['publicar', DELIVERED].includes(use) || !/^(video|audio)\//.test(mime)) throw new InputError(`«${name}» debe ser un video o audio marcado para publicar.`);
    return { id, name, path: join(folder, file) };
  });
  return files;
}
