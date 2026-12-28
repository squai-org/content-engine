/**
 * La voz en off de un motion, desde el chat: usar un audio que la persona adjuntó, contar con uno que va a subir o ir sin
 * ella. Un audio es la voz en off solo si ella lo confirma: el dictado llega como texto del mensaje y nunca pasa por aquí.
 */
import { createReadStream } from 'node:fs';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { attachmentFile } from './attachments.ts';
import type { Context } from './context.ts';
import { InputError, type Item, takesVoice } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { AUDIO_EXTENSIONS, mediaFolder } from './media.ts';
import { requirePiece, versionOfPiece } from './own-piece.ts';
import type { ActionKind } from './proposals.ts';

export const VOICES = ['adjunta', 'por-subir', 'sin-voz'] as const;
type Voice = (typeof VOICES)[number];
type Payload = { profile: string; item: string; voice: Voice; attachment: string | null };

/** Si la pieza todavía puede pasar a llevar voz, o a no llevarla: antes de producirse y sin que nadie la esté escribiendo. */
const undecided = (ctx: Context, item: Item): boolean =>
  item.iteration === 0 && ['idea', 'preproduccion', 'esperando-material'].includes(item.status) && !lifecycle.busy(ctx, item.id);

/** El audio adjunto, listo para guardarse como la voz de la pieza. */
function audioOf(ctx: Context, profile: string, id: string) {
  const { folder, file, attachment } = attachmentFile(ctx, profile, id);
  const extension = extname(attachment.name).toLowerCase();
  if (!AUDIO_EXTENSIONS.includes(extension)) throw new InputError(`«${attachment.name}» no es un audio: usa ${AUDIO_EXTENSIONS.join(', ')}.`);
  return { name: attachment.name, extension, path: join(folder, file) };
}

/** Qué pasa al confirmarlo. `replans`: cambia lo que la persona aprueba, así que se escribe otra vez. */
function effect(item: Item, voice: Voice, replans: boolean): string {
  if (!replans) {
    if (item.status === 'esperando-material') return 'Es lo único que faltaba: el video se empieza a producir con lo que ya aprobaste.';
    return item.approved_at ? 'El video se produce otra vez con esta voz.' : 'El guion y la propuesta quedan como están.';
  }
  const how = { adjunta: 'para ir con esta voz', 'por-subir': 'para que la grabes leyendo el guion', 'sin-voz': 'para ir solo con texto, música y efectos' }[voice];
  return item.spec ? `El guion y la propuesta se escriben otra vez ${how}, y los apruebas de nuevo.` : `El guion se escribirá ${how}.`;
}

export const changeVoice: ActionKind<Payload> = {
  tracksPiece: true,
  prepare(ctx, profile, { pieza, voz, adjunto }) {
    const item = requirePiece(ctx, profile, pieza);
    const voice = VOICES.find((each) => each === voz);
    if (!voice) throw new InputError(`\`voz\` es una de estas: ${VOICES.join(', ')}.`);
    if (item.format !== 'motion') throw new InputError(`Solo un motion lleva voz en off, y «${item.title}» es ${item.format}: en un video grabado la voz es la de la grabación.`, 409);
    const replans = takesVoice(item) !== (voice !== 'sin-voz');
    if (!replans && voice !== 'adjunta') throw new InputError(`«${item.title}» ${voice === 'sin-voz' ? 'ya va sin voz en off' : 'ya cuenta con tu voz en off'}.`, 409);
    if (replans && !undecided(ctx, item)) throw new InputError(`«${item.title}» no puede cambiar su voz en off ahora: está en ${item.status}.`, 409);
    if (voice === 'adjunta' && !adjunto) throw new InputError('Falta el id del adjunto con la voz.');
    const audio = voice === 'adjunta' ? audioOf(ctx, profile, String(adjunto)) : null;
    const title = { adjunta: `Usar «${audio?.name}» como voz en off de «${item.title}»`, 'por-subir': `Contar con tu voz en off en «${item.title}»`, 'sin-voz': `Producir «${item.title}» sin voz en off` }[voice];
    return {
      payload: { profile, item: item.id, voice, attachment: audio && String(adjunto) },
      target: item.id,
      item_id: item.id,
      summary: { title, detail: effect(item, voice, replans), confirm: { adjunta: 'Usar esta voz', 'por-subir': 'Grabar mi voz', 'sin-voz': 'Dejar sin voz' }[voice] },
    };
  },
  version: versionOfPiece,
  async run(ctx, { profile, item: id, voice, attachment }) {
    const item = requirePiece(ctx, profile, id);
    const audio = attachment ? audioOf(ctx, profile, attachment) : null;
    const replans = takesVoice(item) !== (voice !== 'sin-voz');
    if (replans) {
      if (item.status === 'esperando-material') lifecycle.edit(ctx, id, { status: 'preproduccion' });
      lifecycle.edit(ctx, id, { voiceover: voice !== 'sin-voz' });
    }
    if (audio) {
      const body = Readable.toWeb(createReadStream(audio.path)) as ReadableStream;
      await lifecycle.replaceVoice(ctx, id, () => mediaFolder(ctx.config).stageVoice(id, audio.extension, body));
    }
    if (!replans) return lifecycle.busy(ctx, id) ? 'La producción está en marcha con esa voz.' : 'La voz en off quedó en la pieza.';
    if (!item.spec) return 'Queda anotado para cuando se escriba el guion.';
    lifecycle.requestRun(ctx, 'produce', id);
    return lifecycle.WRITING;
  },
};
