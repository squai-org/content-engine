/**
 * Una story de foto desde el hilo: con la foto que adjuntó la persona, o con la que la pieza ya tiene. Confirmarla la
 * pone a producir sin otra aprobación: qué dice y cómo se ve se revisa en la imagen. Nunca sale otra cosa que una story
 * de foto en el Instagram del perfil.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { attachmentFile } from './attachments.ts';
import type { Context } from './context.ts';
import { composesOnPhoto, hasBackdrop, InputError, type Item, slideLines } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { BACKDROP_EXTENSIONS, mediaFolder } from './media.ts';
import { requirePiece, versionOfPiece } from './pieces.ts';
import type { ActionKind } from './proposals.ts';
import { resourceRefs, withResourceNames } from './resources.ts';

type Payload = { profile: string; item: string | null; attachment: string | null; title: string; brief: string };
type Photo = { name: string; path: string };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

function attachedPhoto(ctx: Context, profile: string, id: string): Photo {
  const { folder, file, attachment } = attachmentFile(ctx, profile, id);
  if (!BACKDROP_EXTENSIONS.includes(extname(file))) {
    throw new InputError(`«${attachment.name}» no sirve: una story de foto lleva una imagen JPG, PNG o WebP. Pídele la foto a la persona; no la cambies por otro formato.`);
  }
  return { name: attachment.name, path: join(folder, file) };
}

/** Si la foto es la que ya tiene la pieza, aunque llegue con otro nombre. */
function sameAs(ctx: Context, photo: Photo, item: Item): boolean {
  const media = mediaFolder(ctx.config);
  return hasBackdrop(item) && media.has(item.footage) && digest(media.path(item.footage)) === digest(photo.path);
}

/** Las stories sin publicar que ya se hicieron con esa foto. */
const madeWith = (ctx: Context, profile: string, photo: Photo): Item[] =>
  ctx.store.listItems().filter((item) => item.profile_id === profile && composesOnPhoto(item) && item.status !== 'publicada' && sameAs(ctx, photo, item));

const REVIEW = 'Podrás revisarla y pedir cambios antes de aprobarla.';

/** Qué le pasa a la story al confirmar: se hace por primera vez, o una que ya existe cambia de foto. */
function stepOf(ctx: Context, item: Item): 'hacer' | 'cambiar' {
  if (!composesOnPhoto(item)) throw new InputError(`«${item.title}» no es una story de foto: es ${item.format === 'story' ? 'una story de video' : `un ${item.format}`}. Su formato no cambia por la foto.`, 409);
  const step = lifecycle.busy(ctx, item.id) ? null : lifecycle.takesPhoto(ctx, item);
  if (!step) throw new InputError(`«${item.title}» no puede recibir una foto ahora: está en ${item.status}.`, 409);
  return step;
}

export const photoStory: ActionKind<Payload> = {
  tracksPiece: true,
  prepare(ctx, profile, input) {
    const [brief, asked, attachment] = [text(input.encargo), text(input.titulo), text(input.adjunto) || null];
    const item = text(input.pieza) ? requirePiece(ctx, profile, text(input.pieza)) : null;
    const step = item ? stepOf(ctx, item) : 'hacer';
    const title = item?.title || asked;
    if (!title) throw new InputError('Falta `titulo`: unas palabras para reconocer la story. No se publica.');
    const photo = attachment ? attachedPhoto(ctx, profile, attachment) : null;
    if (!photo && step === 'cambiar') throw new InputError(`«${title}» ya está hecha: para corregirla usa \`proponer_ajuste\`.`, 409);
    if (!photo && !(item && hasBackdrop(item))) throw new InputError('Falta la foto: pídesela a la persona. Es lo único que falta.');
    const { resources } = ctx.workspace.profile(profile);
    for (const key of resourceRefs(brief)) resources.read(key);
    const payload = { profile, item: item?.id ?? null, attachment, title, brief };
    const request = withResourceNames(brief, resources);
    const from = photo ? `Foto: ${photo.name}` : 'Foto: la que ya tiene la pieza';

    if (item && photo && step === 'cambiar') {
      if (sameAs(ctx, photo, item) && item.status !== 'error') throw new InputError(`«${title}» ya tiene esa foto.`, 409);
      return {
        payload,
        target: item.id,
        item_id: item.id,
        summary: {
          title: `Cambiar la foto de «${title}»`,
          detail: [
            from,
            request || 'El texto sigue igual y se acomoda a la foto nueva.',
            item.status === 'aprobada' ? 'Está aprobada: habrá que aprobarla otra vez.' : '',
          ].filter(Boolean).join('\n'),
          confirm: 'Cambiar la foto',
        },
      };
    }
    const [approved] = item?.spec?.slides ?? [];
    const repeated = photo && !item ? madeWith(ctx, profile, photo) : [];
    return {
      payload,
      target: item?.id ?? `foto:${attachment}`,
      ...(item && { item_id: item.id }),
      summary: {
        title: `Hacer la story «${title}»`,
        detail: [
          from,
          ...(repeated.length ? [`Ya hay una story con esta foto: ${repeated.map((each) => `«${each.title}»`).join(', ')}.`] : []),
          `Sale como story de ${ctx.store.getProfile(profile)?.name ?? profile} en Instagram.`,
          request || (approved && `Texto: «${slideLines(approved).join(' ')}»`),
          REVIEW,
        ].filter(Boolean).join('\n'),
        confirm: 'Hacer la story',
      },
    };
  },
  version: (ctx, profile, { item }) => (item ? versionOfPiece(ctx, profile, { item }) : null),
  async run(ctx, { profile, item: id, attachment, title, brief }, proposal) {
    const photo = attachment ? attachedPhoto(ctx, profile, attachment) : null;
    if (photo && !(await ctx.media.opensImage(photo.path))) throw new InputError(`«${photo.name}» no se puede abrir: puede estar dañada. Adjunta la foto otra vez.`);
    const save = (item: string) => mediaFolder(ctx.config).adoptBackdrop(item, photo!.path);
    if (!id) {
      const origin = ctx.store.coordination.proposal(profile, proposal);
      const { id: created } = await lifecycle.createPhotoStory(ctx, {
        title, message: brief, profile_id: profile, conversation_id: origin?.conversation_id, message_id: origin?.message_id,
      }, save);
      return { outcome: 'La story está en marcha.', item_id: created };
    }
    const step = stepOf(ctx, requirePiece(ctx, profile, id));
    if (brief) lifecycle.askInStory(ctx, id, brief);
    if (photo) await lifecycle.replaceBackdrop(ctx, id, () => save(id));
    if (step === 'cambiar') return 'La story se está rehaciendo con la foto nueva.';
    if (!lifecycle.busy(ctx, id)) lifecycle.makePhotoStory(ctx, id);
    return 'La story está en marcha.';
  },
};
