/**
 * Una story de foto desde el hilo: con la foto que adjuntó la persona, o con la que la pieza ya tiene. Confirmarla la
 * pone a producir sin otra aprobación: qué dice y cómo se ve se revisa en la imagen. Nunca sale otra cosa que una story
 * de foto en el Instagram del perfil.
 */
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { attachmentFile } from './attachments.ts';
import { requireCited, withCitedNames } from './citas.ts';
import type { Context } from './context.ts';
import { composesOnPhoto, hasBackdrop, InputError, type Item, slideLines } from './domain.ts';
import { sha256 } from './insumos.ts';
import * as lifecycle from './lifecycle.ts';
import { BACKDROP_EXTENSIONS, mediaFolder } from './media.ts';
import { requirePiece, versionOfPiece } from './pieces.ts';
import type { ActionKind, Prepared } from './proposals.ts';

type Payload = { profile: string; item: string | null; attachment: string | null; title: string; brief: string };
type Photo = { name: string; path: string };
type Summary = Prepared<Payload>['summary'];

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const lines = (...all: (string | false | undefined)[]) => all.filter(Boolean).join('\n');

function attachedPhoto(ctx: Context, profile: string, id: string): Photo {
  const { folder, file, attachment } = attachmentFile(ctx, profile, id);
  if (!BACKDROP_EXTENSIONS.includes(extname(file))) throw new InputError(`«${attachment.name}» no sirve: una story de foto lleva una imagen JPG, PNG o WebP.`);
  return { name: attachment.name, path: join(folder, file) };
}

/** Las stories del perfil hechas con esa foto, aunque haya llegado con otro nombre. */
function madeWith(ctx: Context, profile: string, photo: Photo): Item[] {
  const media = mediaFolder(ctx.config);
  const print = sha256(readFileSync(photo.path));
  return ctx.store.listItems().filter((item) =>
    item.profile_id === profile && composesOnPhoto(item) && hasBackdrop(item) && media.has(item.footage) && media.digest(item.footage) === print);
}

/** Qué le pasa a la story al confirmar. */
function stepOf(ctx: Context, item: Item): lifecycle.PhotoStep {
  if (!composesOnPhoto(item)) throw new InputError(`«${item.title}» no es una story de foto: es ${item.format === 'story' ? 'una story de video' : `un ${item.format}`}. Su formato no cambia por la foto.`, 409);
  const step = lifecycle.busy(ctx, item.id) ? null : lifecycle.photoStep(ctx, item);
  if (!step) throw new InputError(`«${item.title}» no puede recibir una foto ahora: está en ${item.status}.`, 409);
  return step;
}

/** Con qué se corrige una story hecha cuando no llega otra foto. */
const otherWay = ({ status }: Item) =>
  status === 'error' ? 'su última corrección falló. Vuelve a una versión con `proponer_version_visual` y pide el ajuste, o usa otra foto.' : 'ya está hecha: para corregirla usa `proponer_ajuste`.';

const changing = (title: string, photo: Photo, request: string, { status }: Item): Summary => ({
  title: `Cambiar la foto de «${title}»`,
  detail: lines(
    `Foto: ${photo.name}`,
    request || 'El texto sigue igual y se acomoda a la foto nueva.',
    status === 'aprobada' && 'Está aprobada: habrá que aprobarla otra vez.',
  ),
  short: lines(request || `Foto: ${photo.name}`, request && `Foto: ${photo.name}`, status === 'aprobada' && 'Está aprobada: habrá que aprobarla otra vez.'),
  confirm: 'Cambiar la foto',
});

const making = (title: string, photo: Photo | null, request: string, item: Item | null, account: string, repeated: Item[]): Summary => {
  const [approved] = item?.spec?.slides ?? [];
  return {
    title: `Hacer la story «${title}»`,
    detail: lines(
      photo ? `Foto: ${photo.name}` : 'Foto: la que ya tiene la pieza',
      repeated.length > 0 && `Ya hay una story con esta foto: ${repeated.map((each) => `«${each.title}»`).join(', ')}.`,
      `Sale como story de ${account} en Instagram.`,
      request || (approved && `Texto: «${slideLines(approved).join(' ')}»`),
      'Podrás revisarla y pedir cambios antes de aprobarla.',
    ),
    short: lines(request, photo ? `Foto: ${photo.name}` : 'Foto: la que ya tiene la pieza', repeated.length > 0 && 'Ya hay una story con esta foto.'),
    confirm: 'Hacer la story',
  };
};

export const photoStory: ActionKind<Payload> = {
  tracksPiece: true,
  prepare(ctx, profile, input) {
    const [brief, asked, attachment] = [text(input.encargo), text(input.titulo), text(input.adjunto) || null];
    const item = text(input.pieza) ? requirePiece(ctx, profile, text(input.pieza)) : null;
    const step = item ? stepOf(ctx, item) : 'hacer';
    const title = item?.title || asked;
    if (!title) throw new InputError('Falta `titulo`: unas palabras para reconocer la story. No se publica.');
    const photo = attachment ? attachedPhoto(ctx, profile, attachment) : null;
    if (item && !photo && step === 'cambiar') throw new InputError(`«${title}»: ${otherWay(item)}`, 409);
    if (!photo && !(item && hasBackdrop(item))) throw new InputError('Falta la foto.');
    requireCited(ctx, profile, brief, item?.id);
    const request = withCitedNames(ctx, profile, brief);
    const repeated = photo ? madeWith(ctx, profile, photo) : [];
    if (item && step === 'cambiar' && item.status !== 'error' && repeated.some(({ id }) => id === item.id)) throw new InputError(`«${title}» ya tiene esa foto.`, 409);
    return {
      payload: { profile, item: item?.id ?? null, attachment, title, brief },
      // Una nueva se reconoce por su título: con otra foto reemplaza a la que esperaba, y de una foto pueden salir varias.
      target: item?.id ?? `story:${title.toLowerCase()}`,
      ...(item && { item_id: item.id }),
      summary: item && photo && step === 'cambiar'
        ? changing(title, photo, request, item)
        : making(title, photo, request, item, ctx.store.getProfile(profile)?.name ?? profile, repeated.filter(({ id }) => id !== item?.id)),
    };
  },
  version: (ctx, profile, { item }) => (item ? versionOfPiece(ctx, profile, { item }) : null),
  async validate(ctx, { profile, attachment }) {
    if (!attachment) return;
    const photo = attachedPhoto(ctx, profile, attachment);
    if (!(await ctx.media.opensImage(photo.path))) throw new InputError(`«${photo.name}» no se puede abrir: puede estar dañada. Adjunta la foto otra vez.`);
  },
  async run(ctx, { profile, item: id, attachment, title, brief }, proposal) {
    requireCited(ctx, profile, brief, id ?? undefined);
    const photo = attachment ? attachedPhoto(ctx, profile, attachment) : null;
    const save = (item: string) => mediaFolder(ctx.config).copyBackdrop(item, photo!.path);
    if (!id) {
      const origin = ctx.store.coordination.proposal(profile, proposal);
      const created = await lifecycle.createPhotoStory(ctx, {
        title, message: brief, profile_id: profile, conversation_id: origin?.conversation_id, message_id: origin?.message_id,
      }, save);
      return { outcome: 'La story está en marcha.', item_id: created.id };
    }
    const item = requirePiece(ctx, profile, id);
    const step = stepOf(ctx, item);
    if (!item.title) ctx.store.updateItem(id, { title });
    if (brief) lifecycle.askInStory(ctx, id, brief);
    if (photo) await lifecycle.replaceBackdrop(ctx, id, () => save(id));
    if (step === 'cambiar') return 'La story se está rehaciendo con la foto nueva.';
    // La que solo esperaba su foto ya se puso a producir al recibirla.
    if (!lifecycle.busy(ctx, id)) lifecycle.makePhotoStory(ctx, id);
    return 'La story está en marcha.';
  },
};
