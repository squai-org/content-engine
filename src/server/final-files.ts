/**
 * Los archivos terminados: qué recibe cada red de una imagen o un video que la persona adjuntó ya hecho, y qué le falta a
 * cada destino para poder confirmarlo. Aquí no hay reglas de estilo: solo límites técnicos y datos que faltan.
 */
import { extname } from 'node:path';
import { where } from './channels.ts';
import type { Context } from './context.ts';
import { channelId, type ChannelKey, type CommentPermission, type FinalFile, formatIn, InputError, isSent, isVideo, type Item, copyLimitProblems, type Network, NETWORK_LABEL, type Publication, type TextField, type VideoVersion } from './domain.ts';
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
type VideoLimits = Seconds & { mb: number };
const FEED_VIDEO: Record<Network, VideoLimits> = { instagram: { min: 3, max: 15 * 60, mb: 300 }, linkedin: { ...VIDEO_SECONDS, mb: 500 } };
const STORY_VIDEO: VideoLimits = { min: 3, max: 60, mb: 100 };
/** Lo que recibe un destino en video: cuánto puede durar y pesar. */
export const videoLimits = (network: Network, story: boolean): VideoLimits => (story ? STORY_VIDEO : FEED_VIDEO[network]);
/** Lo que Instagram documenta para reels y stories. LinkedIn no publica códecs ni medidas. */
const INSTAGRAM_VIDEO = { codecs: ['h264', 'hevc'], width: 1920, fps: { min: 23, max: 60 }, mbps: 25, ratio: { min: 0.1, max: 10 } };
const INSTAGRAM_IMAGE_BYTES = 8 * MB;
const LINKEDIN_PIXELS = 36_152_320;
/** Con cuál de estos permisos se escribe el primer comentario en cada red. */
const COMMENT_GRANTS: Record<Network, string[]> = { instagram: ['instagram_manage_comments'], linkedin: ['w_member_social', 'w_organization_social'] };
export const commentProblem = 'La cuenta no dio permiso para escribir el primer comentario: hay que reconectarla o quitarlo.';
/** Si una cuenta con esos permisos puede escribirlo. Sin la lista de permisos no se sabe. */
export const commentPermission = (network: Network, scopes: string[] | undefined): CommentPermission =>
  !scopes ? 'sin-comprobar' : COMMENT_GRANTS[network].some((grant) => scopes.includes(grant)) ? 'permitido' : 'sin-permiso';

/** Una duración como se lee: «2 min 30 s». */
export function spokenSeconds(seconds: number): string {
  const total = Math.round(seconds * 10) / 10;
  const [minutes, rest] = [Math.floor(total / 60), Math.round((total % 60) * 10) / 10];
  return [minutes && `${minutes} min`, (rest || !minutes) && `${rest} s`].filter(Boolean).join(' ').replace('.', ',');
}

/** Lo que dura un video junto al límite que no cumple: si se leen igual, se dice que lo pasa por poco. */
const lastsBeside = (seconds: number, min: number, max: number): string => {
  const limit = seconds < min ? min : max;
  return spokenSeconds(seconds) === spokenSeconds(limit) ? `un poco ${seconds < min ? 'menos' : 'más'} de ${spokenSeconds(limit)}` : spokenSeconds(seconds);
};

/** Si la red no recibe esa imagen como está y hay que darle una copia en JPG, que reciben todas. */
export const needsJpeg = (network: Network, asset: string): boolean => !isVideo(asset) && !ACCEPTS[network].includes(extname(asset));

/** La copia en JPG que recibe un destino en lugar de la imagen original, si le hace falta y ya está hecha. */
export const jpegFor = ({ assets, final_file }: Pick<Item, 'assets' | 'final_file'>, network: Network) =>
  assets.length && needsJpeg(network, assets[0]) ? final_file?.jpeg : undefined;

/** La versión del video que recibe un destino en lugar del original, si la persona eligió una. */
export const versionFor = ({ final_file }: Pick<Item, 'final_file'>, key: ChannelKey): VideoVersion | undefined => final_file?.versions?.[channelId(key)];

/** Los archivos que recibe cada destino de una pieza. */
export const filesFor = (item: Pick<Item, 'assets' | 'final_file'>, key: ChannelKey): string[] => {
  const own = versionFor(item, key) ?? jpegFor(item, key.network);
  return own ? [own.asset] : item.assets;
};

type Measured = Pick<FinalFile, 'bytes' | 'size' | 'seconds' | 'video'>;

/** Por qué la red no recibe ese video. */
function videoReasons(network: Network, story: boolean, { bytes, seconds, video }: Measured, extension: string) {
  const name = NETWORK_LABEL[network];
  const { min, max, mb } = videoLimits(network, story);
  const [short, long] = [seconds !== null && seconds < min, seconds !== null && seconds > max];
  const { codecs, width, fps, mbps, ratio } = INSTAGRAM_VIDEO;
  const seen = network === 'instagram' ? video : undefined;
  const odd = !!seen && (seen.width / seen.height < ratio.min || seen.width / seen.height > ratio.max);
  const reasons = [
    !ACCEPTS[network].includes(extension) && `${name} no recibe ${extension.slice(1).toUpperCase()}: hace falta el video en ${ACCEPTS[network].filter(isVideo).map((each) => each.slice(1).toUpperCase()).join(' o ')}.`,
    (short || long) && `${name} recibe ${story ? 'stories' : 'videos'} de ${spokenSeconds(min)} a ${spokenSeconds(max)} y este video dura ${lastsBeside(seconds ?? 0, min, max)}.`,
    bytes > mb * MB && `${name} recibe hasta ${mb} MB y este video pesa ${Math.ceil(bytes / MB)} MB.`,
    seen && !codecs.includes(seen.codec) && `${name} recibe el códec H.264 o HEVC y este usa ${seen.codec.toUpperCase()}.`,
    seen?.audio && seen.audio !== 'aac' && `${name} recibe el audio en AAC y este lo trae en ${seen.audio.toUpperCase()}.`,
    seen && seen.width > width && `${name} recibe hasta ${width} px de ancho y este mide ${seen.width} × ${seen.height}.`,
    // Un video a 60 cuadros puede medirse con unas centésimas de más.
    seen && (seen.fps < fps.min || seen.fps > fps.max + 0.5) && `${name} recibe de ${fps.min} a ${fps.max} cuadros por segundo y este tiene ${String(seen.fps).replace('.', ',')}.`,
    seen && seen.bitrate > mbps * 1_000_000 && `${name} recibe hasta ${mbps} Mbps y este video tiene ${Math.ceil(seen.bitrate / 1_000_000)} Mbps.`,
    odd && `${name} no recibe un video tan alargado: este mide ${seen.width} × ${seen.height}.`,
  ].filter((reason) => reason !== false && reason !== undefined && reason !== null && reason !== '') as string[];
  return { reasons, short, long, odd };
}

/** Por qué la red no recibe ese video, y qué se puede hacer con él. Lo elige la persona. */
function videoProblem(network: Network, story: boolean, file: Measured, extension: string): string | null {
  const { reasons, short, long, odd } = videoReasons(network, story, file, extension);
  if (!reasons.length) return null;
  const way = short || odd ? '' : long ? ' Se puede cortar: falta elegir qué tramo sale.' : ' Se puede convertir a un MP4 que sí recibe, si la persona lo elige.';
  return reasons.join(' ') + way;
}

/** Por qué la red no recibe esa imagen por sus medidas o su peso, o null. */
function imageProblem(network: Network, story: boolean, file: Measured): string | null {
  const name = NETWORK_LABEL[network];
  if (!file.size) return null;
  const { width, height } = file.size;
  if (network === 'linkedin') return width * height < LINKEDIN_PIXELS ? null : `${name} no recibe imágenes de más de 36 megapíxeles.`;
  if (file.bytes > INSTAGRAM_IMAGE_BYTES) return `${name} recibe imágenes de hasta 8 MB y esta pesa ${Math.ceil(file.bytes / MB)} MB.`;
  const ratio = width / height;
  if (!story && (ratio < INSTAGRAM.min || ratio > INSTAGRAM.max)) return `${name} publica imágenes ${INSTAGRAM.text} y esta mide ${width} × ${height}. Puede salir como story.`;
  return null;
}

const kindOf = (asset: string) => extname(asset).slice(1).toUpperCase();

/** Por qué la red no recibe ese archivo terminado con ese formato y qué falta para que salga, o null. */
export function fileProblem(network: Network, story: boolean, file: Measured, asset: string): string | null {
  if (isVideo(asset)) return videoProblem(network, story, file, extname(asset));
  if (needsJpeg(network, asset)) return `${NETWORK_LABEL[network]} no recibe ${kindOf(asset)} y falta su copia en JPG: vuelve a pedirlo en el chat.`;
  return imageProblem(network, story, file);
}

/** Por qué la red no recibe ese archivo, sea de quien sea. Vacío si lo recibe. */
export function fileReasons(network: Network, story: boolean, file: Measured, asset: string): string[] {
  if (isVideo(asset)) return videoReasons(network, story, file, extname(asset)).reasons;
  if (needsJpeg(network, asset)) return [`${NETWORK_LABEL[network]} no recibe ${kindOf(asset)}.`];
  return [imageProblem(network, story, file)].filter((problem) => problem !== null);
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
  const [problem] = copyLimitProblems(copy, network);
  if (problem) return problem;
  return first_comment.trim() && commentPermission(network, scopes) === 'sin-permiso' ? commentProblem : null;
}

/** Lo que falta o no encaja en cada destino por salir de un archivo terminado, o solo en uno. Vacío si se puede confirmar. */
export function missing({ store }: Checked, item: Item, only?: ChannelKey): string[] {
  const file = item.final_file;
  if (!file) return [];
  if (!item.assets.length) return ['Falta el archivo: vuelve a adjuntarlo.'];
  const working = store.coordination.textsInProgress(item.id);
  return store.listPublications(item.id).flatMap((publication) => {
    if (isSent(publication) || (only && channelId(only) !== channelId(publication))) return [];
    const { profile_id, network, copy, first_comment } = publication;
    const story = formatIn(item, publication) === 'story';
    const problems: (string | null)[] = [
      file.making?.channels.includes(channelId(publication))
        ? 'Se está preparando su video.'
        : fileProblem(network, story, { ...file, ...jpegFor(item, network), ...versionFor(item, publication) }, filesFor(item, publication)[0]),
    ];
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
