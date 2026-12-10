import * as automations from './automations.ts';
import type { Context } from './context.ts';
import type { ItemPatch, ItemSeed } from './db.ts';
import {
  type Action,
  type ChannelCopy,
  channelKey,
  DAY_MS,
  type Allowed,
  annotationLabel,
  annotationList,
  annotationUnit,
  type Item,
  type ItemView,
  type Job,
  hasRecordedVideo,
  isRecompose,
  needLabel,
  RECOMPOSE,
  isPieceAction,
  type PieceAction,
  type RegenerationTarget,
  type Spec,
  type Status,
  templateNeed,
} from './domain.ts';
import * as channels from './channels.ts';
import { type Files, mediaFolder } from './media.ts';
import type { Published } from './networks.ts';

const RUNNABLE_FROM: Record<PieceAction, Status[]> = {
  produce: ['idea', 'revision', 'error'],
  revise: ['revision', 'ajustes'],
};

const RUNNING_STATUS: Record<PieceAction, Status> = {
  produce: 'produciendo',
  revise: 'ajustes',
};

/** Más allá de esto una pieza aprobada ya no se publica: su fecha venció. */
const STALE_MS = DAY_MS;

export class LifecycleError extends Error {
  readonly code: 400 | 404 | 409;

  constructor(message: string, code: 400 | 404 | 409) {
    super(message);
    this.code = code;
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function enter(ctx: Context, item: Item, status: Status, error: string | null = null): Item {
  const updated = ctx.store.setStatus(item.id, status, error);
  if (item.status !== status) fireAutomations(ctx, updated);
  return updated;
}

function fireAutomations(ctx: Context, item: Item): void {
  for (const hook of automations.onStatus(ctx.store, item.status)) {
    const current = ctx.store.getItem(item.id);
    if (!current || !RUNNABLE_FROM[hook.action].includes(current.status)) continue;
    // La ejecución que movió la pieza ya está en cola (por ejemplo, una regeneración): no se encola otra.
    const pending = ctx.store.latestJob(current.id);
    if (pending?.action === hook.action && (pending.status === 'queued' || pending.status === 'running')) continue;
    const job = tryQueueRun(ctx, hook.action, current);
    if (job) automations.logFired(ctx, hook, { item_id: item.id, job_id: job.id });
  }
}

/** Encola la acción de una automatización o de una subida; si no puede, lo deja como aviso en el historial. */
function tryQueueRun(ctx: Context, action: PieceAction, item: Item): Job | null {
  try {
    return queueRun(ctx, action, item);
  } catch (error) {
    ctx.store.addEvent(item.id, 'aviso', message(error));
    return null;
  }
}

/** El motivo por el que la pieza no se puede producir, o null si su perfil dueño tiene una plantilla utilizable. */
function missingTemplate(ctx: Pick<Context, 'workspace'>, item: Item): string | null {
  const need = templateNeed(item);
  if (ctx.workspace.profile(item.profile_id).templatesFor(need).length) return null;
  return `Formato sin plantilla: el perfil ${item.profile_id} no tiene una plantilla para ${needLabel(need)}.`;
}

function agentFor(ctx: Context, action: Action): string {
  const agent = automations.agentFor(ctx.store, action);
  if (!agent) throw new LifecycleError('Sin agente para la acción.', 400);
  return agent;
}

function queueRun(
  ctx: Context,
  action: PieceAction,
  item: Item,
  target: RegenerationTarget | null = null,
): Job | null {
  const agent = agentFor(ctx, action);
  // Una regeneración no necesita anotación: sin ella, el revisor propone otra versión de esa parte.
  if (action === 'revise' && target === null && !item.annotations.length) {
    throw new LifecycleError('Escribe las anotaciones antes de pedir ajustes.', 400);
  }
  const noTemplate = action === 'produce' ? missingTemplate(ctx, item) : null;
  if (noTemplate) throw new LifecycleError(noTemplate, 400);
  const job = ctx.store.enqueue(action, agent, item.id, target);
  if (job) enter(ctx, item, RUNNING_STATUS[action]);
  return job;
}

export function create(ctx: Context, input: ItemSeed): Item {
  let item = ctx.store.createItem(input);
  if (input.first_comment) item = ctx.store.updateItem(item.id, { first_comment: input.first_comment });
  if (input.keep_visible) item = ctx.store.updateItem(item.id, { keep_visible: input.keep_visible });
  fireAutomations(ctx, item);
  return ctx.store.getItem(item.id) as Item;
}

const HUMAN_MOVES: Record<Status, Status[]> = {
  idea: [],
  produciendo: [],
  revision: ['ajustes', 'aprobada'],
  ajustes: [],
  aprobada: ['revision'],
  publicando: [],
  publicada: [],
  error: ['idea', 'revision', 'aprobada'],
};

const CONTENT_LOCKED: Status[] = ['produciendo', 'ajustes', 'publicando', 'publicada'];
const DATE_LOCKED: Status[] = ['publicando', 'publicada'];

export type Changes = ItemPatch & { status?: Status };

function changed(item: Item, patch: ItemPatch): (keyof ItemPatch)[] {
  return (Object.keys(patch) as (keyof ItemPatch)[]).filter(
    (key) => JSON.stringify(patch[key]) !== JSON.stringify(item[key]),
  );
}

export function edit(ctx: Context, id: string, changes: Changes): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  const { status, ...patch } = changes;
  const can = allowed(item);
  const unit = annotationUnit(item);
  const parts = (unit === 'Beat' ? item.spec?.guion?.beats.length : item.spec?.slides.length) ?? 0;
  const missing = patch.annotations?.find((annotation) => typeof annotation.target === 'number' && annotation.target > parts);
  if (missing) throw new LifecycleError(`La pieza no tiene ${unit.toLowerCase()} ${missing.target}.`, 400);
  for (const key of changed(item, patch)) {
    if (key === 'format' && can.content && !can.format) {
      throw new LifecycleError('La pieza ya tiene una versión; el formato no cambia.', 409);
    }
    const editable = { scheduled_at: can.date, format: can.format, conversions: can.conversions }[key as string] ?? can.content;
    if (!editable) {
      throw new LifecycleError(`La pieza está en ${item.status}; no se puede editar ${key}.`, 409);
    }
  }
  const moved = status && status !== item.status ? status : null;
  if (moved) {
    if (!HUMAN_MOVES[item.status].includes(moved)) {
      throw new LifecycleError(`No se puede pasar de ${item.status} a ${moved}.`, 409);
    }
    if (!can.moves.includes(moved)) {
      const reason = item.iteration > 0 ? 'La pieza no tiene video ni imágenes que aprobar.' : 'La pieza todavía no tiene una versión.';
      throw new LifecycleError(reason, 409);
    }
    if (moved === 'ajustes' && !(patch.annotations ?? item.annotations).length) {
      throw new LifecycleError('Escribe las anotaciones antes de pedir ajustes.', 400);
    }
    const scheduled = 'scheduled_at' in patch ? patch.scheduled_at : item.scheduled_at;
    if (moved === 'aprobada' && !scheduled) {
      throw new LifecycleError('Define fecha y hora antes de aprobar.', 400);
    }
  }
  // Al cambiar el formato el material queda: solo cuenta como foto de fondo o video grabado si es del formato.
  const updated = Object.keys(patch).length ? ctx.store.updateItem(id, patch) : item;
  if (!moved) return updated;
  ctx.store.addEvent(id, 'estado', `${item.status} → ${moved}`);
  // Pedir ajustes es una orden de la persona: encola al revisor aunque su automatización esté apagada
  // (apagada solo deja de dispararse sola; sigue eligiendo el agente).
  if (moved !== 'ajustes' || !queueRun(ctx, 'revise', updated)) enter(ctx, updated, moved);
  return ctx.store.getItem(id) as Item;
}

/** Lo que una persona puede hacer con la pieza en su estado actual. */
export function allowed(item: Item): Allowed {
  const content = !CONTENT_LOCKED.includes(item.status);
  return {
    // Sin una versión no hay nada que revisar; sin medios (un reel cuyo render falló), nada que aprobar.
    moves: HUMAN_MOVES[item.status].filter(
      (to) => to === 'idea' || (item.iteration > 0 && (to !== 'aprobada' || item.assets.length > 0)),
    ),
    runs: (['produce', 'revise'] as const).filter((action) => RUNNABLE_FROM[action].includes(item.status)),
    content,
    format: content && item.iteration === 0,
    date: !DATE_LOCKED.includes(item.status),
    footage: (item.format === 'reel' || item.format === 'post') && !DATE_LOCKED.includes(item.status),
    regenerate: canRegenerate(item),
    conversions: item.status === 'publicada',
  };
}

/** La pieza tal como la entrega la API: con lo que permite su estado. */
export function view(ctx: Pick<Context, 'workspace'>, item: Item): ItemView {
  const noTemplate = missingTemplate(ctx, item) !== null;
  const can = allowed(item);
  return {
    ...item,
    allowed: noTemplate ? { ...can, runs: can.runs.filter((action) => action !== 'produce') } : can,
    missing_template: noTemplate,
  };
}

/** Un reel con video grabado se edita como un todo: no tiene láminas ni copy que regenerar por separado. */
function canRegenerate(item: Item): boolean {
  return item.status === 'revision' && item.iteration > 0 && !hasRecordedVideo(item);
}

/**
 * Encola al revisor para regenerar solo `target`, con la anotación que tenga ese destino, si tiene.
 * El resto de la propuesta se conserva tal cual.
 */
export function regenerate(ctx: Context, id: string, target: RegenerationTarget): Job {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (!canRegenerate(item)) throw new LifecycleError('Solo se regenera una parte de una pieza en revisión.', 409);
  if (typeof target === 'number' && target > (item.spec?.slides.length ?? 0)) {
    throw new LifecycleError(`La pieza no tiene lámina ${target}.`, 400);
  }
  const job = queueRun(ctx, 'revise', item, target);
  if (!job) throw new LifecycleError('Ya hay una ejecución en curso para esta pieza.', 400);
  return job;
}

export function requestRun(ctx: Context, action: Action, itemId: string | null): Job {
  if (action === 'plan') return ctx.store.enqueue('plan', agentFor(ctx, 'plan'), null) as Job;
  // El informe lo arma el servidor, sin agente.
  if (action === 'report') return ctx.store.enqueue('report', '', null) as Job;
  const item = itemId ? ctx.store.getItem(itemId) : null;
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (!RUNNABLE_FROM[action].includes(item.status)) {
    throw new LifecycleError('La pieza no está en un estado que permita esta ejecución.', 400);
  }
  const job = queueRun(ctx, action, item);
  if (!job) throw new LifecycleError('Ya hay una ejecución en curso para esta pieza.', 400);
  return job;
}

function jobItem(ctx: Context, job: Job): Item | null {
  return job.item_id ? ctx.store.getItem(job.item_id) : null;
}

export function runFinished(ctx: Context, job: Job): void {
  const item = jobItem(ctx, job);
  if (!item || !isPieceAction(job.action) || item.status !== RUNNING_STATUS[job.action]) return;
  if (job.action === 'produce') {
    ctx.store.addEvent(item.id, 'propuesta', `Versión ${item.iteration}`);
  } else if (job.target !== null) {
    // Una regeneración usa solo la anotación de su destino; las demás quedan para los ajustes.
    const used = item.annotations.filter((annotation) => annotation.target === job.target);
    ctx.store.addEvent(item.id, 'regenerada', used.length ? annotationList(used) : annotationLabel(job.target));
    ctx.store.updateItem(item.id, { annotations: item.annotations.filter((annotation) => !used.includes(annotation)) });
  } else {
    ctx.store.addEvent(item.id, 'ajustes', annotationList(item.annotations, annotationUnit(item)));
    ctx.store.updateItem(item.id, { annotations: [] });
  }
  enter(ctx, item, 'revision');
}

export function runCancelled(ctx: Context, job: Job): void {
  const item = jobItem(ctx, job);
  if (!item || !isPieceAction(job.action) || item.status !== RUNNING_STATUS[job.action]) return;
  // Volver atrás no dispara automatizaciones: si no, entrar a idea encolaría otra producción y desharía la cancelación.
  const back: Status = job.action === 'produce' && item.iteration === 0 ? 'idea' : 'revision';
  ctx.store.setStatus(item.id, back, null);
  ctx.store.addEvent(item.id, 'cancelada', 'Ejecución del agente cancelada');
}

export function runRetried(ctx: Context, job: Job, error: string): void {
  ctx.log.warn('cola.reintento', `Intento ${job.attempts} de ${job.action} falló: ${error}`, jobRefs(job));
}

function jobRefs(job: Job) {
  return { job_id: job.id, ...(job.item_id ? { item_id: job.item_id } : {}) };
}

export function runFailed(ctx: Context, job: Job, error: string): void {
  ctx.log.error('cola.fallo', `La ejecución de ${job.action} falló: ${error}`, jobRefs(job));
  const item = jobItem(ctx, job);
  if (!item) return;
  ctx.store.addEvent(item.id, 'error', error);
  enter(ctx, item, 'error', error);
}

function published(ctx: Context, item: Item, result: Published): void {
  ctx.store.updateItem(item.id, { permalink: result.permalink });
  ctx.store.addEvent(item.id, 'publicada', result.permalink ?? result.id);
  if (result.warning) {
    ctx.store.addEvent(item.id, 'aviso', result.warning);
    ctx.log.error('instagram.aviso', `Se publicó "${item.title}" con un problema: ${result.warning}`, { item_id: item.id });
  }
  enter(ctx, item, 'publicada');
}

function publishFailed(ctx: Context, item: Item, error: string): void {
  ctx.log.error('instagram.publicar', `No se publicó "${item.title}": ${error}`, { item_id: item.id });
  ctx.store.addEvent(item.id, 'error', error);
  enter(ctx, item, 'error', error);
}

/**
 * Publica en el Instagram de la marca las piezas aprobadas cuya fecha llegó. La que venció hace
 * más de 24 horas pasa a error sin publicarse. Sin canal conectado no toca nada.
 */
export async function publishDue(ctx: Context): Promise<void> {
  const channel = channels.brand(ctx);
  if (!channel) return;
  const now = ctx.now();
  for (const item of ctx.store.scheduledUntil('aprobada', now.toISOString())) {
    if (now.getTime() - new Date(item.scheduled_at as string).getTime() > STALE_MS) {
      publishFailed(ctx, item, 'La fecha venció hace más de 24 horas. Reprograma y aprueba de nuevo.');
      continue;
    }
    const publishing = enter(ctx, item, 'publicando');
    try {
      const result = await ctx.networks.instagram.publish(channel, {
        format: publishing.format,
        caption: publishing.copy,
        firstComment: publishing.first_comment,
        mediaUrls: publishing.assets.map(mediaFolder(ctx.config).publicUrl),
      });
      published(ctx, publishing, result);
    } catch (error) {
      publishFailed(ctx, publishing, message(error));
    }
  }
}

/** Al arrancar el servidor, deja cada pieza en un estado del que puede salir. */
export function recover(ctx: Context): void {
  // Una pieza con su producción en cola o corriendo está produciendo, aunque se haya encolado sin moverla.
  for (const item of ctx.store.listItems({ status: 'idea' })) {
    const job = ctx.store.latestJob(item.id);
    if (job?.action === 'produce' && (job.status === 'queued' || job.status === 'running')) {
      ctx.store.setStatus(item.id, 'produciendo', null);
    }
  }
  // Se cortó a mitad de publicar: no se sabe si Instagram alcanzó a publicarla.
  for (const item of ctx.store.listItems({ status: 'publicando' })) {
    publishFailed(
      ctx,
      item,
      'El servidor se detuvo mientras se publicaba. Revisa en Instagram si la pieza salió antes de aprobarla de nuevo.',
    );
  }
}

/** Borra la pieza: cancela su ejecución, y después su fila, su historial y sus medios. */
export async function remove(ctx: Context, id: string): Promise<void> {
  if (!ctx.store.getItem(id)) return;
  const active = ctx.store.latestJob(id);
  if (active) await ctx.queue.cancel(active.id);
  ctx.store.deleteItem(id);
  mediaFolder(ctx.config).remove(id);
}

/** Un archivo que sube la persona: reemplaza los medios de la pieza o se agrega al final. */
export function attach(ctx: Context, id: string, asset: string, append: boolean): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  const updated = edit(ctx, id, { assets: append ? [...item.assets, asset] : [asset] });
  ctx.store.addEvent(id, 'archivo', asset);
  return updated;
}

export type Version = {
  /** Un copy y un primer comentario por canal activo de la pieza. */
  copies: ChannelCopy[];
  cta_word: string;
  spec: Spec;
  /** Escribe los medios de la versión en `files` y devuelve sus assets. Sin render, la versión conserva los medios actuales. */
  render?: (files: Files) => Promise<string[]>;
};

/**
 * Guarda la versión siguiente de la pieza. En este orden: renderiza, se detiene si la ejecución
 * se canceló, guarda, y solo entonces borra los medios de la versión anterior. Si algo falla
 * antes de guardar, la pieza sigue apuntando a archivos que existen.
 */
export async function recordVersion(
  ctx: Context,
  item: Item,
  version: Version,
  signal?: AbortSignal,
): Promise<Item> {
  const media = mediaFolder(ctx.config);
  const iteration = item.iteration + 1;
  const assets = version.render ? await version.render(media.version(item.id, iteration)) : item.assets;
  let updated: Item;
  try {
    signal?.throwIfAborted();
    // Mientras la pieza conserve su copy, es el de la publicación de Instagram de su dueño.
    const own = version.copies.find(({ channel }) => channel === channelKey({ profile_id: item.profile_id, network: 'instagram' })) ?? version.copies[0];
    updated = ctx.store.updateItem(item.id, {
      copy: own?.copy ?? '',
      first_comment: own?.first_comment ?? item.first_comment,
      cta_word: version.cta_word,
      spec: version.spec,
      assets,
      iteration,
    });
    for (const { channel, copy, first_comment } of version.copies) {
      const [profile, network] = channel.split('/');
      ctx.store.updatePublication(item.id, profile, network, { copy, first_comment });
    }
  } catch (error) {
    // Sin guardar, la versión nueva sobra: se borra y la pieza sigue con sus archivos de antes.
    if (version.render) media.prune(item.id, item.assets);
    throw error;
  }
  if (version.render) media.prune(item.id, assets);
  return updated;
}

/**
 * Deja el video grabado de un reel listo para editar y devuelve su asset. Solo lo normaliza la
 * primera vez: después la pieza ya apunta al video normalizado y el original se descarta.
 */
export async function normalizeFootage(
  ctx: Context,
  item: Item,
  normalize: (source: string, target: string) => Promise<number>,
): Promise<string> {
  const media = mediaFolder(ctx.config);
  const video = media.footage(item.id);
  if (item.footage === video) return video;
  await media.normalizeFootage(item.id, item.footage, normalize);
  ctx.store.updateItem(item.id, { footage: video });
  media.discard(item.footage);
  return video;
}

export async function replaceFootage(ctx: Context, id: string, write: () => Promise<string>): Promise<Item> {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.format !== 'reel') throw new LifecycleError('Solo un reel admite video grabado.', 400);
  if (DATE_LOCKED.includes(item.status)) throw new LifecycleError('La pieza ya se publicó.', 409);
  const active = ctx.store.latestJob(id);
  if (active) await ctx.queue.cancel(active.id);
  const footage = await write();
  ctx.store.updateItem(id, { footage });
  ctx.store.addEvent(id, 'material', 'Video grabado subido');
  const current = ctx.store.getItem(id);
  if (current && RUNNABLE_FROM.produce.includes(current.status)) tryQueueRun(ctx, 'produce', current);
  return ctx.store.getItem(id) as Item;
}

/** Los estados en que la pieza ya tiene una composición que la foto nueva obliga a rehacer. */
const RECOMPOSE_FROM: Status[] = ['revision', 'ajustes', 'aprobada'];

/**
 * Guarda la foto de fondo de un post como material de la pieza. A diferencia del video grabado no cancela
 * nada: con una ejecución en curso o en cola la foto cambiaría a mitad de la composición, así que se rechaza.
 * Una pieza ya producida (en revisión, ajustes o aprobada) pasa a ajustes con la anotación automática para
 * que el revisor la recomponga; en idea la foto solo se guarda.
 */
export async function replaceBackdrop(ctx: Context, id: string, write: () => Promise<string>): Promise<Item> {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.format !== 'post') throw new LifecycleError('Solo un post admite foto de fondo.', 400);
  if (DATE_LOCKED.includes(item.status)) throw new LifecycleError('La pieza ya se publicó.', 409);
  const active = ctx.store.latestJob(id);
  if (active?.status === 'queued' || active?.status === 'running') {
    throw new LifecycleError('La pieza se está produciendo: sube la foto cuando termine.', 409);
  }
  const footage = await write();
  const current = ctx.store.getItem(id) ?? item;
  const recompose = RECOMPOSE_FROM.includes(current.status);
  const annotated = current.annotations.some(isRecompose);
  const saved = ctx.store.updateItem(
    id,
    recompose && !annotated ? { footage, annotations: [...current.annotations, RECOMPOSE] } : { footage },
  );
  ctx.store.addEvent(id, 'material', 'Foto de fondo subida');
  if (recompose) {
    // Como pedir ajustes, pero también desde aprobada: la foto nueva invalida la composición aprobada.
    if (saved.status !== 'ajustes') ctx.store.addEvent(id, 'estado', `${saved.status} → ajustes`);
    tryQueueRun(ctx, 'revise', saved);
  }
  return ctx.store.getItem(id) as Item;
}
