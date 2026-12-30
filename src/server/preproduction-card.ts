/**
 * La preproducción de un video en un hilo: el guion y la propuesta que la persona aprueba una sola vez, y después cómo va su
 * producción. La tarjeta no guarda nada: se arma con la pieza de ahora, así que cuenta lo mismo en todos los hilos, también
 * tras un reinicio o si la pieza se aprobó desde su ventana. Lo que se aprueba es la versión que la persona tenía delante.
 */
import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import { cardPiece, durationKey, guionText, InputError, type Item, type Message, materialNeed, missingMaterial, type PreproductionCard, storyMaterial } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { requirePiece } from './pieces.ts';
import { asksPreproduction, reviewable } from './proposals.ts';

type Origin = { profile_id: string; conversation_id: string; message_id: number };

function requireVideo(ctx: Context, profile: string, id: string): Item {
  const item = requirePiece(ctx, profile, id);
  if (durationKey(item) === null) throw new InputError(`«${item.title}» no es un video: no tiene guion y propuesta que aprobar aquí.`, 409);
  return item;
}

/** En qué va un video; null si todavía nadie escribe su preproducción o es un archivo terminado, que no la tiene. */
function stage(ctx: Context, item: Item): PreproductionCard['status'] | null {
  if (item.final_file) return null;
  if (item.iteration > 0) {
    if (lifecycle.busy(ctx, item.id)) return 'produciendo';
    // En error también queda la pieza cuyo envío falló: su video está hecho.
    return item.status === 'error' && ctx.store.latestJob(item.id)?.status === 'failed' ? 'fallo' : 'lista';
  }
  if (item.status === 'preproduccion') return lifecycle.busy(ctx, item.id) ? 'escribiendo' : item.spec && 'por-aprobar';
  if (item.status === 'esperando-material') return 'esperando';
  if (item.status === 'produciendo') return 'produciendo';
  return item.status === 'error' ? 'fallo' : null;
}

function progress(ctx: Context, item: Item): PreproductionCard['progress'] {
  const job = ctx.store.latestJob(item.id);
  if (job?.status !== 'running') return { waiting: job?.attempts ? 'reintento' : 'en-cola', percent: null };
  // El render deja su avance como paso de la ejecución. Si el productor retoma la composición, deja otro paso encima.
  const last = ctx.store.listJobEvents(job.id).findLast(({ kind }) => kind === 'step')?.name ?? '';
  return { waiting: null, percent: Number(/^Render (\d+)%$/.exec(last)?.[1] ?? NaN) || null };
}

export function card(ctx: Context, item: Item): PreproductionCard | null {
  const status = stage(ctx, item);
  if (!status) return null;
  const kind = materialNeed(item);
  const shown = {
    guion: item.spec ? guionText(item.spec).trim() : '',
    tomas: item.spec?.tomas?.trim() ?? '',
    parts: (item.spec?.propuesta ?? []).filter(({ texto }) => texto.trim()),
    material: kind && { kind, ready: !missingMaterial(item) },
  };
  return {
    type: 'preproduccion',
    id: `preproduccion-${item.id}`,
    piece: cardPiece(item),
    kind: storyMaterial(item) ? 'story de video' : (item.format as 'motion' | 'reel'),
    version: createHash('sha256').update(JSON.stringify(shown)).digest('hex').slice(0, 16),
    status,
    ...shown,
    progress: status === 'escribiendo' || status === 'produciendo' ? progress(ctx, item) : null,
    error: status === 'fallo' ? item.error : null,
    copy: status === 'lista' ? reviewable(ctx, item) : null,
  };
}

/**
 * Los videos que muestra un hilo y junto a qué mensaje: los que nacieron en él, los que mandó a preproducir y los que la
 * persona pidió ver. Cada uno una sola vez, donde se habló de él por última vez.
 */
export function cards(ctx: Context, conversation: string): { message_id: number; card: PreproductionCard }[] {
  const { coordination } = ctx.store;
  const places = new Map<string, number>();
  const place = (id: string, message: number) => places.set(id, Math.max(message, places.get(id) ?? 0));
  for (const { id, conversation_id, message_id } of ctx.store.listItems()) if (conversation_id === conversation && message_id) place(id, message_id);
  for (const { item_id, message_id } of coordination.shownPieces(conversation)) place(item_id, message_id);
  for (const proposal of coordination.proposals(conversation)) {
    const item = proposal.item_id && ctx.store.getItem(proposal.item_id);
    if (item && asksPreproduction(proposal, item)) place(item.id, proposal.message_id);
  }
  return [...places].flatMap(([id, message_id]) => {
    const item = ctx.store.getItem(id);
    const shown = item && durationKey(item) !== null ? card(ctx, item) : null;
    return shown ? [{ message_id, card: shown }] : [];
  });
}

/** La tarjeta como la lee el agente. */
function forAgent({ piece, kind, status, guion, tomas, parts, material, error }: PreproductionCard) {
  const pending = status === 'por-aprobar' || status === 'esperando';
  return {
    pieza: piece.id,
    titulo: piece.title,
    tipo: kind,
    estado: status,
    falta: material && !material.ready ? material.kind : null,
    error,
    ...(pending && { guion, tomas, propuesta: parts }),
  };
}

export const forConversation = (ctx: Context, { conversation_id }: Pick<Message, 'conversation_id'>): string =>
  cards(ctx, conversation_id).map(({ card: shown }) => JSON.stringify(forAgent(shown))).join('\n');

/** Deja la preproducción de una pieza en el hilo y le cuenta al agente en qué va. */
export function show(ctx: Context, origin: Origin, id: string) {
  const item = requireVideo(ctx, origin.profile_id, id);
  const shown = card(ctx, item);
  if (!shown) throw new InputError(`«${item.title}» todavía no tiene guion ni propuesta: prepárala con \`proponer_produccion\`.`, 409);
  ctx.store.coordination.showPiece(origin, item.id);
  return forAgent(shown);
}

const current = (ctx: Context, profile: string, id: string): PreproductionCard => {
  const shown = card(ctx, requireVideo(ctx, profile, id));
  if (!shown) throw new InputError('La pieza todavía no tiene una preproducción.', 409);
  return shown;
};

/** Aprueba lo que la persona leyó. Repetirla devuelve cómo va lo que ya aprobó. */
export function approve(ctx: Context, profile: string, id: string, version: unknown): PreproductionCard {
  const shown = current(ctx, profile, id);
  if (['esperando', 'produciendo', 'lista'].includes(shown.status)) return shown;
  if (shown.status === 'por-aprobar' && shown.version !== version) throw new InputError('La propuesta cambió mientras la leías. Revísala como quedó antes de aprobarla.', 409);
  lifecycle.approve(ctx, id);
  return current(ctx, profile, id);
}

/** Vuelve a intentar lo que falló, con lo aprobado si ya se aprobó. */
export function retry(ctx: Context, profile: string, id: string): PreproductionCard {
  if (current(ctx, profile, id).status === 'fallo') lifecycle.requestRun(ctx, 'produce', id);
  return current(ctx, profile, id);
}
