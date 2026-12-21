/**
 * Referencias directas a piezas publicadas: el encargo cita una pieza ya publicada por el enlace registrado de su
 * publicación o por su identificador, y el productor mira su MP4 final y unos fotogramas sin que la persona los suba.
 * Solo orquesta: qué hacer con la referencia lo decide el productor con sus skills.
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Context } from './context.ts';
import type { Item, Publication, VideoZone } from './domain.ts';
import { mediaFolder } from './media.ts';

/** Los segundos del MP4 donde se toma un fotograma de referencia; los que pasan de su duración se omiten. */
export const REFERENCE_INSTANTS = [0, 1.5, 3, 5, 8];

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const URL_TEXT = /https?:\/\/[^\s<>"')\]]+/gi;

/** Una pieza publicada que el encargo cita y que el productor puede mirar. */
export type PublishedReference = { cited: string; piece: Item; video: string };
export type References = { found: PublishedReference[]; unavailable: string[] };

/** Lo que la persona escribió en el encargo: el mensaje y las anotaciones. */
function encargo(item: Item): string {
  return [item.message, ...item.annotations.map((annotation) => annotation.text)].filter(Boolean).join('\n');
}

const clean = (url: string) => url.replace(/[.,;:!?]+$/, '');

/** El MP4 aprobado de la publicación; si la pieza es anterior a guardarlo, el de la pieza. */
function finalVideo(ctx: Context, piece: Item, publication: Publication): string | null {
  const media = mediaFolder(ctx.config);
  const root = resolve(media.path(''));
  const assets = publication.assets?.length ? publication.assets : piece.assets;
  for (const asset of assets) {
    if (!asset.toLowerCase().endsWith('.mp4')) continue;
    const path = resolve(media.path(asset));
    const back = relative(root, path);
    if (!back || back.startsWith('..') || resolve(back) === back) continue;
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  return null;
}

/**
 * Resuelve lo que el encargo cita. Solo cuentan los enlaces registrados de publicaciones ya publicadas y los
 * identificadores de pieza; una pieza es accesible si es del mismo perfil que el encargo. Lo que no existe, es de otro
 * perfil o no tiene MP4 se reporta igual, sin decir cuál es el caso ni exponer nada.
 */
export function resolveReferences(ctx: Context, item: Item): References {
  const text = encargo(item);
  const registered = new Map(ctx.store.listPermalinks().map((link) => [link.permalink, link.item_id]));
  const cited = new Map<string, string>();
  for (const raw of text.match(URL_TEXT) ?? []) {
    const url = clean(raw);
    const id = registered.get(url);
    if (id) cited.set(url, id);
  }
  for (const id of text.match(UUID) ?? []) if (!cited.has(id.toLowerCase())) cited.set(id.toLowerCase(), id.toLowerCase());

  const found: PublishedReference[] = [];
  const unavailable: string[] = [];
  const taken = new Set<string>();
  for (const [label, id] of cited) {
    const piece = id === item.id ? null : ctx.store.getItem(id);
    const publications = piece && piece.profile_id === item.profile_id ? ctx.store.listPublications(id).filter((entry) => entry.status === 'publicada') : [];
    // Con enlace manda la publicación que lo registró; sin él sirve cualquiera de las publicadas.
    const wanted = publications.filter((entry) => entry.permalink === label);
    const video = piece ? [...(wanted.length ? wanted : publications)].map((entry) => finalVideo(ctx, piece, entry)).find(Boolean) : null;
    if (!piece || !video) {
      unavailable.push(label);
      continue;
    }
    if (taken.has(id)) continue;
    taken.add(id);
    found.push({ cited: label, piece, video });
  }
  return { found, unavailable };
}

export type PreparedReference = { cited: string; title: string; video: string; frames: string[] };
export type PreparedReferences = { dir: string; references: PreparedReference[]; unavailable: string[]; cleanup: () => void };

/**
 * Deja en una carpeta temporal, fuera de la pieza y de la Biblioteca, una copia del MP4 final y los fotogramas de cada
 * pieza citada. La original no se toca; `cleanup` borra la carpeta al terminar el turno del productor.
 */
export async function prepareReferences(
  ctx: Context,
  item: Item,
  zone: VideoZone,
  signal?: AbortSignal,
): Promise<PreparedReferences | null> {
  const { found, unavailable } = resolveReferences(ctx, item);
  if (!found.length && !unavailable.length) return null;
  const dir = join(ctx.config.dataDir, 'cache', 'referencias', item.id);
  rmSync(dir, { recursive: true, force: true });
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  const references: PreparedReference[] = [];
  try {
    for (const [index, { cited, piece, video }] of found.entries()) {
      const folder = join(dir, String(index + 1));
      mkdirSync(folder, { recursive: true });
      const copy = join(folder, 'final.mp4');
      copyFileSync(video, copy);
      // Un instante que pasa de la duración del video no tiene fotograma: se omite.
      const frames: string[] = [];
      for (const at of REFERENCE_INSTANTS) {
        const [frame] = await ctx.media
          .frames(copy, [{ element: `s${at}`, at }], folder, zone, signal)
          .catch(() => []);
        if (frame && existsSync(frame.path)) frames.push(frame.path);
      }
      references.push({ cited, title: piece.title, video: copy, frames });
    }
  } catch (error) {
    cleanup();
    throw error;
  }
  return { dir, references, unavailable, cleanup };
}

/** Lo que se le dice al productor sobre las piezas que cita el encargo. */
export function referencesBrief({ references, unavailable }: Pick<PreparedReferences, 'references' | 'unavailable'>): string {
  const lines = references.map(
    ({ cited, title, video, frames }) =>
      `- ${cited} (${title}): MP4 final \`${video}\`; fotogramas${frames.length ? ` (${frames.map((frame) => `\`${frame}\``).join(', ')})` : ': no hay'}.`,
  );
  return [
    references.length
      ? `El encargo cita piezas ya publicadas como referencia. Mira sus fotogramas con Read; son solo de consulta, no las copies a tu carpeta ni las modifiques:\n${lines.join('\n')}`
      : '',
    unavailable.length ? `Estas referencias del encargo no están disponibles; no las uses ni las inventes: ${unavailable.join(', ')}.` : '',
  ].filter(Boolean).join('\n');
}
