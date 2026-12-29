/**
 * Los archivos terminados: qué recibe cada red de una imagen o un video que la persona adjuntó ya hecho, y qué le falta a
 * cada destino para poder confirmarlo. Aquí no hay reglas de estilo: solo límites técnicos y datos que faltan.
 */
import { extname } from 'node:path';
import { where } from './channels.ts';
import type { Context } from './context.ts';
import { channelId, type ChannelKey, type FinalFile, formatIn, InputError, isVideo, type Item, MAX_CAPTION, MAX_HASHTAGS, type Network, NETWORK_LABEL, type Publication, type TextField } from './domain.ts';
import { INSTAGRAM } from './laminas.ts';
import { VIDEO_SECONDS } from './linkedin.ts';

type Checked = Pick<Context, 'store'>;
type Seconds = { min: number; max: number };

const MB = 1024 * 1024;
/** Con qué extensión se guarda cada archivo que se puede publicar: los mismos bytes, con el nombre que esperan las redes. */
export const STORED_AS: Record<string, string> = { '.jpg': '.jpg', '.jpeg': '.jpg', '.png': '.png', '.webp': '.webp', '.mp4': '.mp4', '.m4v': '.mp4', '.mov': '.mov' };
/** Los textos de un destino, con el nombre que lee la persona. */
export const TEXT_FIELDS = ['copy', 'first_comment'] as const;
export const TEXT_NAME: Record<TextField, string> = { copy: 'el copy', first_comment: 'el primer comentario' };
export const textNames = (fields: TextField[]) => fields.map((field) => TEXT_NAME[field]).join(' y ');

/** Lo que documenta cada red para una publicación con una imagen o un video. */
const ACCEPTS: Record<Network, string[]> = {
  // https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
  instagram: ['.jpg', '.mp4', '.mov'],
  // https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api y videos-api
  linkedin: ['.jpg', '.png', '.mp4'],
};
const FEED_VIDEO: Record<Network, Seconds> = { instagram: { min: 3, max: 15 * 60 }, linkedin: VIDEO_SECONDS };
const STORY_VIDEO: Seconds = { min: 3, max: 60 };
const INSTAGRAM_IMAGE_BYTES = 8 * MB;
const LINKEDIN_PIXELS = 36_152_320;
/** El copy más largo que recibe cada red. */
const COPY_MAX: Record<Network, number> = { instagram: MAX_CAPTION, linkedin: 3000 };
const COMMENT_GRANT = 'instagram_manage_comments';

const spokenSeconds = (seconds: number) => (seconds < 60 ? `${Math.round(seconds * 10) / 10} s`.replace('.', ',') : `${Math.round(seconds / 6) / 10} min`.replace('.', ','));

/** Si la red no recibe esa imagen como está y hay que darle una copia en JPG, que reciben todas. */
export const needsJpeg = (network: Network, asset: string): boolean => !isVideo(asset) && !ACCEPTS[network].includes(extname(asset));

/** La copia en JPG que recibe un destino en lugar de la imagen original, si le hace falta y ya está hecha. */
export const jpegFor = ({ assets, final_file }: Pick<Item, 'assets' | 'final_file'>, network: Network) =>
  assets.length && needsJpeg(network, assets[0]) ? final_file?.jpeg : undefined;

/** Los archivos que recibe cada red de una pieza. */
export const filesFor = (item: Pick<Item, 'assets' | 'final_file'>, network: Network): string[] => {
  const jpeg = jpegFor(item, network);
  return jpeg ? [jpeg.asset] : item.assets;
};

/** Por qué la red no recibe ese archivo con ese formato, o null. */
export function fileProblem(network: Network, story: boolean, file: Pick<FinalFile, 'bytes' | 'size' | 'seconds'>, asset: string): string | null {
  const extension = extname(asset);
  const kind = extension.slice(1).toUpperCase();
  const name = NETWORK_LABEL[network];
  if (!ACCEPTS[network].includes(extension)) {
    if (!isVideo(asset)) return `${name} no recibe ${kind} y falta su copia en JPG: vuelve a pedirlo en el chat.`;
    const accepted = ACCEPTS[network].filter(isVideo).map((each) => each.slice(1).toUpperCase());
    return `${name} no recibe ${kind}: hace falta el video en ${accepted.join(' o ')}.`;
  }
  if (file.seconds !== null) {
    const { min, max } = story ? STORY_VIDEO : FEED_VIDEO[network];
    if (file.seconds < min || file.seconds > max) return `${name} recibe ${story ? 'stories' : 'videos'} de ${spokenSeconds(min)} a ${spokenSeconds(max)} y este dura ${spokenSeconds(file.seconds)}.`;
  }
  if (!file.size) return null;
  const { width, height } = file.size;
  if (network === 'linkedin') return width * height < LINKEDIN_PIXELS ? null : `${name} no recibe imágenes de más de 36 megapíxeles.`;
  if (file.bytes > INSTAGRAM_IMAGE_BYTES) return `${name} recibe imágenes de hasta 8 MB y esta pesa ${Math.ceil(file.bytes / MB)} MB.`;
  const ratio = width / height;
  if (!story && (ratio < INSTAGRAM.min || ratio > INSTAGRAM.max)) return `${name} publica imágenes ${INSTAGRAM.text} y esta mide ${width} × ${height}. Puede salir como story.`;
  return null;
}

export const isWaiting = (file: FinalFile, publication: Publication, field: TextField): boolean =>
  file.waiting.some((entry) => entry.channel === channelId(publication) && entry.field === field && entry.was === publication[field]);

/** Cambia lo que se guarda del archivo terminado, sobre lo que diga ahora. */
export function updateFile({ store }: Checked, id: string, patch: Partial<FinalFile>): Item {
  const file = store.getItem(id)?.final_file;
  if (!file) throw new InputError('La pieza ya no existe.', 404);
  return store.updateItem(id, { final_file: { ...file, ...patch } });
}

/** Lo que impide que salga el texto de un destino, sin opinar de cómo está escrito. */
function textProblem(publication: Publication, scopes: string[] | undefined): string | null {
  const { network, copy, first_comment, copy_version } = publication;
  const name = NETWORK_LABEL[network];
  if (!copy.trim()) {
    // Una versión vacía es una decisión: la persona pidió que saliera sin texto.
    if (copy_version === null) return `Falta ${TEXT_NAME.copy}.`;
    if (network === 'linkedin') return `${name} no publica sin copy.`;
  }
  if (copy.length > COPY_MAX[network]) return `${name} recibe hasta ${COPY_MAX[network]} caracteres y el copy tiene ${copy.length}.`;
  if (network === 'instagram' && (copy.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > MAX_HASHTAGS) return `${name} recibe hasta ${MAX_HASHTAGS} hashtags.`;
  if (first_comment.trim() && network === 'instagram' && scopes && !scopes.includes(COMMENT_GRANT)) {
    return 'La cuenta no dio permiso para escribir el primer comentario: hay que reconectarla o quitarlo.';
  }
  return null;
}

/** Lo que falta o no encaja en cada destino por salir de un archivo terminado, o solo en uno. Vacío si se puede confirmar. */
export function missing({ store }: Checked, item: Item, only?: ChannelKey): string[] {
  const file = item.final_file;
  if (!file) return [];
  if (!item.assets.length) return ['Falta el archivo: vuelve a adjuntarlo.'];
  const working = store.coordination.textsInProgress(item.id);
  return store.listPublications(item.id).flatMap((publication) => {
    if (publication.status === 'publicada' || publication.status === 'publicando' || (only && channelId(only) !== channelId(publication))) return [];
    const { profile_id, network, copy, first_comment } = publication;
    const story = formatIn(item, publication) === 'story';
    const problems: (string | null)[] = [fileProblem(network, story, { ...file, ...jpegFor(item, network) }, filesFor(item, network)[0])];
    if (story) {
      if (copy.trim() || first_comment.trim()) problems.push('Una story sale sin copy ni primer comentario, y este destino los tiene: hay que quitarlos o cambiar el formato.');
    } else {
      const fields = TEXT_FIELDS.filter((field) => isWaiting(file, publication, field));
      // Un texto que la persona ya dio no espera al que se estaba escribiendo.
      if (working.some(({ target }) => target?.profile_id === profile_id && target.network === network && (!target.fields || target.fields.some((field) => isWaiting(file, publication, field))))) problems.push('Se está escribiendo su texto.');
      else if (fields.length) problems.push(`Falta ${textNames(fields)}.`);
      else problems.push(textProblem(publication, store.getChannel(profile_id, network)?.scopes));
    }
    const place = where({ store }, publication);
    return problems.flatMap((problem) => (problem ? [`${place}: ${problem}`] : []));
  });
}
