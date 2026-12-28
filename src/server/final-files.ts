/**
 * Los archivos terminados: qué recibe cada red de una imagen o un video que la persona adjuntó ya hecho, y qué le falta a
 * cada destino para poder confirmarlo. Aquí no hay reglas de estilo: solo límites técnicos y datos que faltan.
 */
import { extname } from 'node:path';
import type { Context } from './context.ts';
import { channelId, type FinalFile, formatIn, type Item, MAX_CAPTION, MAX_HASHTAGS, type Network, NETWORK_LABEL, type Publication, type TextField } from './domain.ts';

type Checked = Pick<Context, 'store'>;
type Seconds = { min: number; max: number };

const MB = 1024 * 1024;
/** Con qué extensión se guarda cada archivo que se puede publicar: los mismos bytes, con el nombre que esperan las redes. */
export const STORED_AS: Record<string, string> = { '.jpg': '.jpg', '.jpeg': '.jpg', '.png': '.png', '.webp': '.webp', '.mp4': '.mp4', '.m4v': '.mp4', '.mov': '.mov' };
export const IMAGE_EXTENSIONS = ['.jpg', '.png', '.webp'];
const isImage = (extension: string) => IMAGE_EXTENSIONS.includes(extension);

/** Lo que documenta cada red para una publicación con una imagen o un video. */
const ACCEPTS: Record<Network, string[]> = {
  // https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
  instagram: ['.jpg', '.mp4', '.mov'],
  // https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api y videos-api
  linkedin: ['.jpg', '.png', '.mp4'],
};
const FEED_VIDEO: Record<Network, Seconds> = { instagram: { min: 3, max: 15 * 60 }, linkedin: { min: 3, max: 30 * 60 } };
const STORY_VIDEO: Seconds = { min: 3, max: 60 };
/** De 4:5 a 1,91:1, con el margen del redondeo a píxeles. */
const FEED_RATIO = { min: 0.795, max: 1.915 };
const INSTAGRAM_IMAGE_BYTES = 8 * MB;
const LINKEDIN_PIXELS = 36_152_320;
/** El copy más largo que recibe cada red. */
const COPY_MAX: Record<Network, number> = { instagram: MAX_CAPTION, linkedin: 3000 };
const COMMENT_GRANT = 'instagram_manage_comments';

const spokenSeconds = (seconds: number) => (seconds < 60 ? `${Math.round(seconds * 10) / 10} s`.replace('.', ',') : `${Math.round(seconds / 6) / 10} min`.replace('.', ','));

/** Por qué la red no recibe ese archivo con ese formato, o null. */
export function fileProblem(network: Network, story: boolean, file: Pick<FinalFile, 'bytes' | 'size' | 'seconds'>, asset: string): string | null {
  const extension = extname(asset);
  const kind = extension.slice(1).toUpperCase();
  const name = NETWORK_LABEL[network];
  if (!ACCEPTS[network].includes(extension)) {
    const accepted = ACCEPTS[network].filter((each) => isImage(each) === isImage(extension)).map((each) => each.slice(1).toUpperCase());
    return `${name} no recibe ${kind}: ${isImage(extension) ? `se puede convertir a JPG si la persona lo acepta` : `hace falta el video en ${accepted.join(' o ')}`}.`;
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
  if (!story && (ratio < FEED_RATIO.min || ratio > FEED_RATIO.max)) return `${name} publica imágenes de 4:5 a 1,91:1 y esta mide ${width} × ${height}. Puede salir como story.`;
  return null;
}

export const isWaiting = (file: FinalFile, publication: Publication, field: TextField): boolean =>
  file.waiting.some((entry) => entry.channel === channelId(publication) && entry.field === field && entry.was === publication[field]);

const NAMES: Record<TextField, string> = { copy: 'el copy', first_comment: 'el primer comentario' };

/** Lo que impide que salga el texto de un destino, sin opinar de cómo está escrito. */
function textProblem(publication: Publication, scopes: string[] | undefined): string | null {
  const { network, copy, first_comment, copy_version } = publication;
  const name = NETWORK_LABEL[network];
  if (!copy.trim()) {
    // Una versión vacía es una decisión: la persona pidió que saliera sin texto.
    if (copy_version === null) return `Falta ${NAMES.copy}.`;
    if (network === 'linkedin') return `${name} no publica sin copy.`;
  }
  if (copy.length > COPY_MAX[network]) return `${name} recibe hasta ${COPY_MAX[network]} caracteres y el copy tiene ${copy.length}.`;
  if (network === 'instagram' && (copy.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > MAX_HASHTAGS) return `${name} recibe hasta ${MAX_HASHTAGS} hashtags.`;
  if (first_comment.trim() && network === 'instagram' && scopes && !scopes.includes(COMMENT_GRANT)) {
    return 'La cuenta no dio permiso para escribir el primer comentario: hay que reconectarla o quitarlo.';
  }
  return null;
}

/** Lo que falta o no encaja en cada destino por salir de un archivo terminado. Vacío si se puede confirmar. */
export function missing({ store }: Checked, item: Item): string[] {
  const file = item.final_file;
  if (!file) return [];
  if (!item.assets.length) return ['Falta el archivo: vuelve a adjuntarlo.'];
  const working = store.coordination.textsInProgress(item.id);
  return store.listPublications(item.id).flatMap((publication) => {
    if (publication.status === 'publicada' || publication.status === 'publicando') return [];
    const { profile_id, network, copy, first_comment } = publication;
    const story = formatIn(item, publication) === 'story';
    const problems: (string | null)[] = [fileProblem(network, story, file, item.assets[0])];
    if (story) {
      if (copy.trim() || first_comment.trim()) problems.push('Una story sale sin copy ni primer comentario, y este destino los tiene: hay que quitarlos o cambiar el formato.');
    } else {
      const fields = (['copy', 'first_comment'] as const).filter((field) => isWaiting(file, publication, field));
      if (working.some(({ target }) => target?.profile_id === profile_id && target.network === network)) problems.push('Se está escribiendo su texto.');
      else if (fields.length) problems.push(`Falta ${fields.map((field) => NAMES[field]).join(' y ')}.`);
      else problems.push(textProblem(publication, store.getChannel(profile_id, network)?.scopes));
    }
    const where = `${store.getProfile(profile_id)?.name ?? profile_id} en ${NETWORK_LABEL[network]}`;
    return problems.flatMap((problem) => (problem ? [`${where}: ${problem}`] : []));
  });
}
