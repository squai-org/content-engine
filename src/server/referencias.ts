/**
 * Las piezas que cita un encargo, preparadas para quien la produce: una copia de su resultado final en una carpeta
 * temporal y una herramienta para mirar un video en los momentos que elija. Nunca se descarga nada, y lo que no se pueda
 * usar se avisa. Qué se toma de cada referencia lo dice el encargo; cómo se trabaja con ellas, `productor.md`.
 */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { extname, join } from 'node:path';
import { citedPieces, type CitedPiece, missingNotice, type Unavailable } from './citas.ts';
import type { Context } from './context.ts';
import { InputError, isVideo, type Item } from './domain.ts';
import { type HttpServer, type McpContent, type McpResult, serveTools, type Tool } from './mcp.ts';
import { BACKDROP_TYPES } from './media.ts';
import { imageContent } from './resource-tools.ts';

export const REFERENCE_SERVER = 'referencias';
/** Cuántos momentos admite una llamada. Se puede volver a pedir: solo acota lo que cabe en una respuesta. */
const MAX_MOMENTS = 12;
/** Lo que se deja antes del final: en el último instante exacto ya no hay imagen. */
const END = 0.1;

type Video = { path: string; seconds: number };
type Prepared = CitedPiece & { images: string[]; videos: (Video & { number: number })[] };
/** Lo que se suma al pedido de un agente. Sin citas va vacío. `cleanup` borra las copias al terminar. */
export type References = { brief: string; dirs: string[]; servers: HttpServer[]; cleanup: () => void };

/** Lo que la persona escribió en el encargo: el mensaje y las anotaciones. */
const written = (item: Item): string => [item.message, ...item.annotations.map(({ text }) => text)].filter(Boolean).join('\n');

/** Lo que se ve de un video en los segundos pedidos. `name` es como lo conoce quien mira. */
export async function showMoments(ctx: Context, folder: string, { path, seconds }: Video, name: string, moments: unknown, signal?: AbortSignal): Promise<McpResult> {
  if (!Array.isArray(moments) || !moments.length || moments.length > MAX_MOMENTS) throw new InputError(`Pide entre 1 y ${MAX_MOMENTS} momentos.`);
  const outside = moments.filter((at) => typeof at !== 'number' || !(at >= 0 && at <= seconds));
  if (outside.length) throw new InputError(`${name} dura ${seconds} s: no tiene ${outside.join(', ')}.`);
  const content: McpContent[] = [];
  for (const [index, at] of (moments as number[]).entries()) {
    const target = join(folder, `momento-${randomUUID()}-${index}.jpg`);
    await ctx.media.still(path, Math.min(at, Math.max(0, seconds - END)), target, signal);
    const image = imageContent(readFileSync(target), 'image/jpeg');
    content.push({ type: 'text', text: `${name}, segundo ${at} de ${seconds}:` }, image ?? { type: 'text', text: 'La imagen es demasiado grande para mostrarla.' });
  }
  return { content, isError: false };
}

export function momentsTool(ctx: Context, folder: string, videos: Video[], signal?: AbortSignal): Tool {
  return {
    name: 'fotogramas',
    description: 'Muestra un video de referencia en los segundos que elijas, de toda su duración. Puedes volver a llamarla para mirar otros momentos o más de cerca.',
    inputSchema: {
      type: 'object',
      properties: {
        video: { type: 'integer', minimum: 1, description: 'El número del video en la lista de referencias.' },
        segundos: { type: 'array', items: { type: 'number', minimum: 0 }, minItems: 1, maxItems: MAX_MOMENTS, description: `Los momentos que quieres ver, hasta ${MAX_MOMENTS} por llamada.` },
      },
      required: ['video', 'segundos'],
      additionalProperties: false,
    },
    async run({ video, segundos }): Promise<McpResult> {
      const chosen = videos[Number(video) - 1];
      if (!chosen) throw new InputError(`No hay un video ${String(video)}: hay ${videos.length}.`);
      return showMoments(ctx, folder, chosen, `El video ${String(video)}`, segundos, signal);
    },
  };
}

function lineOf({ cite, piece, version, images, videos, copy }: Prepared): string {
  return [
    `- \`${cite}\`: «${piece.title}», ${piece.format}, ${typeof version === 'number' ? `versión ${version}` : 'como se publicó'}.`,
    ...images.map((path, index) => `  - Imagen ${index + 1}: \`${path}\``),
    ...videos.map(({ number, path, seconds }) => `  - Video ${number}, de ${seconds} s: ${extname(path).slice(1).toUpperCase()} final \`${path}\``),
    ...(images.length || videos.length ? [] : [`  - Texto:\n${copy}`]),
  ].join('\n');
}

function briefOf(prepared: Prepared[], unavailable: Unavailable[]): string {
  return [
    prepared.length ? `Piezas que cita el encargo. Son de solo consulta: las imágenes se abren con Read y los videos se miran con \`fotogramas\`.\n${prepared.map(lineOf).join('\n')}` : '',
    unavailable.length ? `Estas referencias del encargo no están disponibles y la persona ya recibe el aviso. No las reemplaces por otra ni supongas cómo eran:\n${unavailable.map(({ cite, why }) => `- \`${cite}\`: ${why}.`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

/**
 * Prepara lo que cita el encargo de `item`. Cada referencia que no se pueda usar queda como aviso en la pieza, que es lo
 * que la persona ve en el hilo. La pieza citada no se toca ni se copia a la Biblioteca.
 */
export async function prepareReferences(ctx: Context, item: Item, explain: (error: unknown) => string, signal?: AbortSignal): Promise<References> {
  const references = await openReferences(ctx, { id: item.id, profile: item.profile_id, text: written(item), self: item.id }, explain, signal);
  for (const each of references.unavailable) ctx.store.addEvent(item.id, 'aviso', `No se usó la referencia: ${missingNotice(ctx, item.conversation_id, each)}.`);
  return references;
}

/** Abre lo que cita un trabajo: una pieza, o un encargo que aún no la tiene. `id` nombra su carpeta temporal. */
export async function openReferences(
  ctx: Context,
  { id, profile, text, self }: { id: string; profile: string; text: string; self?: string },
  explain: (error: unknown) => string,
  signal?: AbortSignal,
): Promise<References & { unavailable: Unavailable[] }> {
  const { found, unavailable } = citedPieces(ctx, profile, text, self);
  const dir = join(ctx.config.dataDir, 'cache', 'referencias', id);
  let close = () => {};
  const cleanup = () => {
    close();
    rmSync(dir, { recursive: true, force: true });
  };
  if (!found.length && !unavailable.length) return { brief: '', dirs: [], servers: [], unavailable, cleanup };
  rmSync(dir, { recursive: true, force: true });
  const prepared: Prepared[] = [];
  const videos: Video[] = [];
  try {
    for (const [index, cited] of found.entries()) {
      const folder = join(dir, String(index + 1));
      mkdirSync(folder, { recursive: true });
      const ready: Prepared = { ...cited, images: [], videos: [] };
      for (const [position, file] of cited.files.entries()) {
        const extension = extname(file).toLowerCase();
        const copy = join(folder, isVideo(file) ? `final-${position + 1}${extension}` : `imagen-${position + 1}${extension}`);
        if (isVideo(file)) {
          copyFileSync(file, copy);
          const seconds = await ctx.media.seconds(copy, signal).catch(() => null);
          signal?.throwIfAborted();
          if (seconds === null) continue;
          videos.push({ path: copy, seconds });
          ready.videos.push({ path: copy, seconds, number: videos.length });
        } else if (extension in BACKDROP_TYPES) {
          copyFileSync(file, copy);
          ready.images.push(copy);
        }
      }
      if (cited.files.length && !ready.images.length && !ready.videos.length) unavailable.push({ cite: cited.cite, why: `el archivo de «${cited.piece.title}» no se puede abrir` });
      else prepared.push(ready);
    }
    const served = videos.length ? await serveTools(REFERENCE_SERVER, [momentsTool(ctx, dir, videos, signal)], explain) : null;
    if (served) close = served.close;
    return { brief: briefOf(prepared, unavailable), dirs: prepared.length ? [dir] : [], servers: served ? [served.server] : [], unavailable, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
