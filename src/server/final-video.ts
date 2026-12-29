/**
 * Otra versión de un video terminado para los destinos que no reciben el original: un tramo que eligió la persona, o el
 * video entero convertido. Se propone en el hilo, la prepara la cola al confirmar y el original no cambia. Qué tramo
 * conviene lo aconseja el coordinador según sus instrucciones; aquí solo están los límites de cada red.
 */
import { statSync } from 'node:fs';
import { readChannel, where } from './channels.ts';
import type { Context } from './context.ts';
import { channelId, type ChannelKey, clockTime, FinalError, type FinalFile, formatIn, InputError, isVideo, type Item, type Job, NETWORK_LABEL, type VideoRequest, type VideoVersion } from './domain.ts';
import { spokenSeconds, updateFile, versionFor, videoLimits } from './final-files.ts';
import * as lifecycle from './lifecycle.ts';
import { mediaFolder } from './media.ts';
import { ownPiece, requirePiece } from './pieces.ts';
import type { ActionKind } from './proposals.ts';

export const VERSIONS = ['tramo', 'completo', 'original'] as const satisfies readonly VideoRequest['version'][];
const MB = 1024 * 1024;
/** Lo que se deja antes del límite de una red: al cerrar el archivo, el audio puede sumar unas centésimas. */
const MARGIN = 0.1;

type Payload = { item: string; request: VideoRequest };

const CONFIRM = { tramo: 'Cortar', completo: 'Convertir', original: 'Usar el original' };

const pending = (ctx: Context, item: Item, channels: string[]) =>
  ctx.store.listPublications(item.id).filter((publication) => channels.includes(channelId(publication)) && !lifecycle.isSent(publication));

/** El tramo pedido, si existe y lo reciben todos sus destinos. */
function cutOf(ctx: Context, item: Item, keys: ChannelKey[], version: VideoRequest['version'], from: unknown, to: unknown): Pick<VideoRequest, 'from' | 'seconds'> {
  const total = item.final_file?.seconds as number;
  const cut = version === 'tramo';
  if (cut && !(typeof from === 'number' && typeof to === 'number' && from >= 0 && from < to && to <= Math.ceil(total))) {
    throw new InputError(`Ese tramo no existe: el video dura ${spokenSeconds(total)}. Di el segundo en que empieza y el segundo en que termina.`);
  }
  const start = cut ? (from as number) : 0;
  const asked = cut ? Math.min(to as number, total) - start : total;
  const limits = pending(ctx, item, keys.map(channelId)).map((publication) => ({ network: publication.network, ...videoLimits(publication.network, formatIn(item, publication) === 'story') }));
  for (const { network, min, max } of version === 'original' ? [] : limits) {
    if (asked >= min && asked <= max) continue;
    const range = `${NETWORK_LABEL[network]} recibe ahí de ${spokenSeconds(min)} a ${spokenSeconds(max)}`;
    throw new InputError(cut ? `${range} y ese tramo dura ${spokenSeconds(asked)}.` : `${range} y convertir el video no cambia su duración: hay que elegir un tramo.`);
  }
  return { from: start, seconds: Math.round(Math.min(asked, ...limits.map(({ max }) => max - MARGIN)) * 1000) / 1000 };
}

/** Cortar o convertir el video en los destinos que eligió la persona. */
export const adaptVideo: ActionKind<Payload> = {
  tracksPiece: true,
  prepare(ctx, profile, { pieza, canales, version, desde, hasta }) {
    const item = requirePiece(ctx, profile, pieza);
    if (!item.final_file?.seconds || !isVideo(item.assets[0] ?? '')) throw new InputError(`«${item.title}» no es un video terminado.`, 409);
    if (!lifecycle.allowed(item).content) throw new InputError(`«${item.title}» ya no se puede cambiar: está en ${item.status}.`, 409);
    if (item.final_file.making) throw new InputError('Ya se está preparando otra versión de ese video. Espera a que termine.', 409);
    const kind = VERSIONS.find((each) => each === version);
    if (!kind) throw new InputError(`Di qué versión: ${VERSIONS.join(', ')}.`);
    const keys = (Array.isArray(canales) ? canales : []).map((each) => readChannel(profile, each));
    if (!keys.length) throw new InputError('Falta para qué destinos es.');
    const channels = [...new Set(keys.map(channelId))].sort();
    const absent = keys.find((key) => !pending(ctx, item, [channelId(key)]).length);
    if (absent) throw new InputError(`«${item.title}» no sale en ${channelId(absent)}, o ya salió.`, 409);
    const { from, seconds } = cutOf(ctx, item, keys, kind, desde, hasta);
    const places = new Intl.ListFormat('es').format(keys.map((key) => where(ctx, key)));
    const title = { tramo: `Cortar el video de «${item.title}» de ${clockTime(from)} a ${clockTime(from + seconds)}`, completo: `Convertir el video de «${item.title}»`, original: `Usar el video original de «${item.title}»` }[kind];
    const what = { tramo: `Ese tramo dura ${spokenSeconds(seconds)}.`, completo: 'Sale entero, en un MP4 que reciben las redes.', original: 'Sale como lo adjuntaste.' }[kind];
    return {
      payload: { item: item.id, request: { channels, version: kind, from, seconds } },
      target: `${item.id} ${channels.join(' ')}`,
      item_id: item.id,
      summary: { title, detail: `Solo cambia en ${places}. ${what} El original se conserva. Cuando esté listo lo verás aquí antes de publicar.`, confirm: CONFIRM[kind] },
    };
  },
  version(ctx, profile, { item: id, request }) {
    const item = ownPiece(ctx, profile, id);
    return item && JSON.stringify([item.iteration, pending(ctx, item, request.channels).map((publication) => [channelId(publication), formatIn(item, publication), versionFor(item, publication)?.asset])]);
  },
  run(ctx, { item: id, request }) {
    const item = ctx.store.getItem(id);
    if (!item?.final_file || item.final_file.making || !ctx.store.enqueue('video', '', id)) throw new InputError('Ya se está preparando otra versión de ese video. Espera a que termine.', 409);
    updateFile(ctx, id, { making: request });
    // Lo que se confirmó era con el video anterior: no puede salir mientras tanto.
    for (const publication of pending(ctx, item, request.channels)) lifecycle.withdraw(ctx, id, publication, 'Cambia su video y perdió su aprobación.');
    return 'Se está preparando el video.';
  },
};

/** Prepara la versión confirmada. Si mientras tanto cambió el archivo, lo hecho no se usa. */
export async function makeVersion({ ctx, job, signal }: { ctx: Context; job: Job; signal: AbortSignal }): Promise<void> {
  const item = job.item_id ? ctx.store.getItem(job.item_id) : null;
  const request = item?.final_file?.making;
  if (!item || !request) return;
  const { channels, version, from, seconds } = request;
  const made = version === 'original' ? null : await render(ctx, item, request, `${item.id}/v${item.iteration}-${job.id.slice(0, 8)}.mp4`, signal);
  signal.throwIfAborted();
  const now = ctx.store.getItem(item.id);
  if (now?.final_file?.making === undefined || now.assets[0] !== item.assets[0]) {
    if (made) mediaFolder(ctx.config).discard(made.asset);
    return;
  }
  const versions: FinalFile['versions'] = { ...now.final_file.versions };
  for (const publication of pending(ctx, now, channels)) {
    if (made) versions[channelId(publication)] = { ...made, ...(version === 'tramo' ? { from, to: Math.round((from + seconds) * 1000) / 1000 } : { from: null, to: null }) };
    else delete versions[channelId(publication)];
  }
  updateFile(ctx, item.id, { versions, making: undefined });
  ctx.store.addEvent(item.id, 'archivo', made ? `Video de ${spokenSeconds(made.seconds)} para ${channels.join(', ')}` : `El original, otra vez para ${channels.join(', ')}`);
}

async function render(ctx: Context, item: Item, { channels, from, seconds }: VideoRequest, asset: string, signal: AbortSignal): Promise<Omit<VideoVersion, 'from' | 'to'>> {
  const media = mediaFolder(ctx.config);
  const mb = Math.min(...pending(ctx, item, channels).map((publication) => videoLimits(publication.network, formatIn(item, publication) === 'story').mb));
  try {
    await ctx.media.adaptVideo(media.path(item.assets[0]), media.path(asset), { from, seconds, maxBytes: mb * MB }, signal);
    const { seconds: lasts, ...video } = await ctx.media.videoFacts(media.path(asset));
    return { asset, bytes: statSync(media.path(asset)).size, seconds: lasts, video };
  } catch (error) {
    media.discard(asset);
    signal.throwIfAborted();
    // Repetirlo solo daría lo mismo: decide la persona.
    throw new FinalError(error instanceof Error ? error.message : String(error));
  }
}

/** La versión no se hizo: los destinos siguen con lo que tenían y la persona lo lee en la tarjeta. */
export function versionStopped(ctx: Context, job: Job, reason: string): void {
  ctx.log.error('archivo.video', reason, { job_id: job.id, ...(job.item_id ? { item_id: job.item_id } : {}) });
  // Sin nada en marcha no hay qué deshacer: ya había terminado, o cambió el archivo.
  if (!job.item_id || !ctx.store.getItem(job.item_id)?.final_file?.making) return;
  updateFile(ctx, job.item_id, { making: undefined });
  ctx.store.addEvent(job.item_id, 'aviso', 'No se pudo preparar el video. El original sigue igual: pide otro tramo o inténtalo otra vez en el chat.');
}
