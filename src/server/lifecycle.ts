import * as automations from './automations.ts';
import type { Context } from './context.ts';
import type { ItemPatch, ItemSeed } from './db.ts';
import {
  type Action,
  type ChannelCopy,
  channelId,
  DAY_MS,
  type Allowed,
  type Channel,
  type ChannelKey,
  annotationLabel,
  annotationList,
  annotationUnit,
  canActivate,
  type ChannelOption,
  formatFits,
  isConnected,
  type Item,
  type ItemView,
  type Job,
  hasRecordedVideo,
  isNetwork,
  NETWORK_LABEL,
  type Network,
  type Publication,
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
import { ChannelDisconnected, type Published } from './networks.ts';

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

export function create(ctx: Context, input: ItemSeed, channels?: ChannelKey[]): Item {
  let item = ctx.store.createItem(input, channels);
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
  // Aprobar de nuevo vuelve a programar las publicaciones que fallaron; las que salieron no se repiten.
  if (moved === 'aprobada') {
    for (const publication of ctx.store.listPublications(id)) {
      if (publication.status !== 'error') continue;
      ctx.store.updatePublication(id, publication.profile_id, publication.network, { status: 'programada', error: null });
    }
  }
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
export function view(ctx: Pick<Context, 'workspace' | 'store'>, item: Item): ItemView {
  const noTemplate = missingTemplate(ctx, item) !== null;
  const can = allowed(item);
  const name = (profile: string) => ctx.store.getProfile(profile)?.name ?? profile;
  return {
    ...item,
    allowed: noTemplate ? { ...can, runs: can.runs.filter((action) => action !== 'produce') } : can,
    missing_template: noTemplate,
    owner: name(item.profile_id),
    active_channels: ctx.store.listPublications(item.id).map((publication) => {
      const channel = ctx.store.getChannel(publication.profile_id, publication.network);
      return {
        profile_id: publication.profile_id,
        profile_name: name(publication.profile_id),
        network: publication.network,
        username: channel?.username ?? '',
        avatar: channel?.avatar ?? '',
        status: publication.status,
      };
    }),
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

/** Dónde sale la publicación: el perfil en la red. */
function where(ctx: Context, publication: Publication): string {
  const name = ctx.store.getProfile(publication.profile_id)?.name ?? publication.profile_id;
  return `${name} en ${NETWORK_LABEL[publication.network]}`;
}

/** Con un solo canal el texto queda como antes; con varios dice de qué canal habla. */
function about(ctx: Context, item: Item, publication: Publication, text: string): string {
  return ctx.store.listPublications(item.id).length > 1 ? `${where(ctx, publication)}: ${text}` : text;
}

function publicationDone(ctx: Context, item: Item, publication: Publication, result: Published): void {
  ctx.store.updatePublication(item.id, publication.profile_id, publication.network, {
    status: 'publicada',
    permalink: result.permalink,
    error: null,
  });
  // La analítica cruza la pieza con Instagram por el permalink de su canal dueño.
  if (publication.profile_id === item.profile_id && publication.network === 'instagram') {
    ctx.store.updateItem(item.id, { permalink: result.permalink });
  }
  ctx.store.addEvent(item.id, 'publicada', about(ctx, item, publication, result.permalink ?? result.id));
  if (result.warning) {
    ctx.store.addEvent(item.id, 'aviso', about(ctx, item, publication, result.warning));
    ctx.log.error(`${publication.network}.aviso`, `Se publicó "${item.title}" en ${where(ctx, publication)} con un problema: ${result.warning}`, {
      item_id: item.id,
    });
  }
}

function publicationFailed(ctx: Context, item: Item, publication: Publication, error: string): void {
  ctx.log.error(`${publication.network}.publicar`, `No se publicó "${item.title}" en ${where(ctx, publication)}: ${error}`, {
    item_id: item.id,
  });
  ctx.store.addEvent(item.id, 'error', about(ctx, item, publication, error));
  ctx.store.updatePublication(item.id, publication.profile_id, publication.network, { status: 'error', error });
}

/** El canal de la publicación no está conectado: queda esperando reconexión, con un aviso la primera vez. */
function publicationWaiting(ctx: Context, item: Item, publication: Publication): void {
  ctx.store.updatePublication(item.id, publication.profile_id, publication.network, { status: 'esperando-reconexion' });
  if (publication.status === 'esperando-reconexion') return;
  const text = `El canal ${where(ctx, publication)} está desconectado: la publicación espera a que se reconecte.`;
  ctx.log.error(`${publication.network}.reconexion`, `"${item.title}": ${text}`, { item_id: item.id });
  ctx.store.addEvent(item.id, 'aviso', text);
}

/**
 * La pieza sigue a sus publicaciones: publicada cuando todas lo están, en error si alguna falló. Si alguna
 * espera reconexión, la pieza vuelve a aprobada para salir cuando su canal se reconecte.
 */
function settle(ctx: Context, item: Item): void {
  const publications = ctx.store.listPublications(item.id);
  const failed = publications.filter((publication) => publication.status === 'error');
  if (failed.length) {
    const error = failed.map((publication) => about(ctx, item, publication, publication.error ?? '')).join('\n');
    enter(ctx, item, 'error', error);
  } else if (publications.every((publication) => publication.status === 'publicada')) {
    enter(ctx, item, 'publicada');
  } else if (item.status !== 'aprobada') {
    ctx.store.setStatus(item.id, 'aprobada', null);
  }
}

/**
 * Publica las piezas aprobadas cuya fecha llegó: en cada canal conectado donde la publicación sigue
 * programada o esperando reconexión, con el copy y el primer comentario de esa publicación. La que venció
 * hace más de 24 horas pasa a error sin publicarse. Si el canal está desconectado, o la red dice que su
 * token ya no sirve, la publicación queda esperando reconexión y los demás canales siguen su curso.
 */
export async function publishDue(ctx: Context): Promise<void> {
  const now = ctx.now();
  for (const item of ctx.store.scheduledUntil('aprobada', now.toISOString())) {
    const due: { publication: Publication; channel: Channel }[] = [];
    for (const publication of ctx.store.listPublications(item.id)) {
      if (publication.status !== 'programada' && publication.status !== 'esperando-reconexion') continue;
      const channel = channels.connected(ctx, publication.profile_id, publication.network);
      if (channel) due.push({ publication, channel });
      else publicationWaiting(ctx, item, publication);
    }
    if (!due.length) continue;
    const stale = now.getTime() - new Date(item.scheduled_at as string).getTime() > STALE_MS;
    const publishing = stale ? item : enter(ctx, item, 'publicando');
    for (const { publication, channel } of due) {
      if (stale) {
        publicationFailed(ctx, item, publication, 'La fecha venció hace más de 24 horas. Reprograma y aprueba de nuevo.');
        continue;
      }
      ctx.store.updatePublication(item.id, publication.profile_id, publication.network, {
        status: 'publicando',
        attempts: publication.attempts + 1,
      });
      try {
        const result = await ctx.networks[publication.network].publish(channel, {
          format: publishing.format,
          caption: publication.copy,
          firstComment: publication.first_comment,
          mediaUrls: publishing.assets.map(mediaFolder(ctx.config).publicUrl),
        });
        publicationDone(ctx, publishing, publication, result);
      } catch (error) {
        if (error instanceof ChannelDisconnected) {
          ctx.store.disconnectChannel(publication.profile_id, publication.network);
          publicationWaiting(ctx, publishing, publication);
        } else {
          publicationFailed(ctx, publishing, publication, message(error));
        }
      }
    }
    const current = ctx.store.getItem(item.id);
    if (current) settle(ctx, current);
  }
}

/**
 * Vuelve a programar una publicación que falló, sin tocar las demás: los canales donde la pieza ya salió no
 * se publican de nuevo. Si la pieza estaba en error vuelve a aprobada para que el programador la tome.
 */
export function retryPublication(ctx: Context, id: string, profile: string, network: Network): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  const publication = ctx.store
    .listPublications(id)
    .find((entry) => entry.profile_id === profile && entry.network === network);
  if (!publication) throw new LifecycleError('La pieza no sale en ese canal.', 404);
  if (publication.status !== 'error') throw new LifecycleError('Solo se reintenta una publicación con error.', 409);
  ctx.store.updatePublication(id, profile, network, { status: 'programada', error: null });
  ctx.store.addEvent(id, 'reintento', where(ctx, publication));
  if (item.status === 'error') {
    ctx.store.addEvent(id, 'estado', 'error → aprobada');
    enter(ctx, item, 'aprobada');
  }
  return ctx.store.getItem(id) as Item;
}

/**
 * Los canales donde la pieza puede salir: los del perfil dueño y, si es de una empresa, los de las personas,
 * en las redes que admiten su formato. Primero los del dueño.
 */
export function channelOptions(ctx: Context, item: Item): ChannelOption[] {
  const owner = ctx.store.getProfile(item.profile_id);
  if (!owner) return [];
  const profiles = ctx.store
    .listProfiles()
    .filter((profile) => canActivate(owner, profile))
    .sort((a, b) => Number(b.id === owner.id) - Number(a.id === owner.id));
  return profiles.flatMap((profile) =>
    ctx.store
      .listChannels(profile.id)
      .filter((channel) => formatFits(item.format, channel.network))
      .map((channel) => ({
        profile: profile.id,
        profile_name: profile.name,
        network: channel.network,
        username: channel.username,
        avatar: channel.avatar,
        connected: isConnected(channel, ctx.now()),
      })),
  );
}

/** La pieza cuyos canales se cambian: existe y su estado deja editar el contenido. */
function channelsEditable(ctx: Context, id: string): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (!allowed(item).content) throw new LifecycleError(`La pieza está en ${item.status}; no se cambian sus canales.`, 409);
  return item;
}

function publicationOf(ctx: Context, id: string, profile: string, network: Network): Publication {
  const publication = ctx.store
    .listPublications(id)
    .find((entry) => entry.profile_id === profile && entry.network === network);
  if (!publication) throw new LifecycleError('La pieza no sale en ese canal.', 404);
  return publication;
}

/** Activa la pieza en un canal conectado donde puede salir: queda una publicación vacía para su copy. */
export function activateChannel(ctx: Context, id: string, profile: string, network: Network): Item {
  const item = channelsEditable(ctx, id);
  if (ctx.store.listPublications(id).some((entry) => entry.profile_id === profile && entry.network === network)) return item;
  const owner = ctx.store.getProfile(item.profile_id);
  const target = ctx.store.getProfile(profile);
  if (!owner || !target) throw new LifecycleError('Perfil no encontrado.', 404);
  if (!canActivate(owner, target)) {
    throw new LifecycleError(`Una pieza de ${owner.name} no sale en los canales de ${target.name}.`, 409);
  }
  if (!formatFits(item.format, network)) {
    throw new LifecycleError(`Una ${item.format} no sale en ${NETWORK_LABEL[network]}.`, 409);
  }
  if (!channels.connected(ctx, profile, network)) {
    throw new LifecycleError(`${target.name} no tiene ${NETWORK_LABEL[network]} conectado.`, 409);
  }
  ctx.store.addPublication(id, profile, network);
  ctx.store.addEvent(id, 'canal', `Sale también en ${target.name} en ${NETWORK_LABEL[network]}`);
  return item;
}

/** Desactiva la pieza en un canal donde todavía no salió; siempre le queda al menos uno. */
export function deactivateChannel(ctx: Context, id: string, profile: string, network: Network): Item {
  const item = channelsEditable(ctx, id);
  const publication = publicationOf(ctx, id, profile, network);
  if (publication.status === 'publicada' || publication.status === 'publicando') {
    throw new LifecycleError('La pieza ya salió en ese canal.', 409);
  }
  if (ctx.store.listPublications(id).length === 1) throw new LifecycleError('La pieza necesita al menos un canal.', 409);
  ctx.store.removePublication(id, profile, network);
  ctx.store.addEvent(id, 'canal', `Ya no sale en ${where(ctx, publication)}`);
  return item;
}

/**
 * Guarda el copy y el primer comentario de la pieza en un canal. Los del Instagram del dueño siguen siendo
 * también los de la pieza mientras ella guarde copy.
 */
export function editPublication(
  ctx: Context,
  id: string,
  profile: string,
  network: Network,
  text: Partial<Pick<Publication, 'copy' | 'first_comment'>>,
): Item {
  const item = channelsEditable(ctx, id);
  publicationOf(ctx, id, profile, network);
  if (profile === item.profile_id && network === 'instagram') return ctx.store.updateItem(id, text);
  ctx.store.updatePublication(id, profile, network, text);
  return ctx.store.getItem(id) as Item;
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
  // Se cortó a mitad de publicar: no se sabe si la red alcanzó a publicar las que estaban saliendo.
  for (const item of ctx.store.listItems({ status: 'publicando' })) {
    for (const publication of ctx.store.listPublications(item.id)) {
      if (publication.status !== 'publicando') continue;
      const network = NETWORK_LABEL[publication.network];
      publicationFailed(
        ctx,
        item,
        publication,
        `El servidor se detuvo mientras se publicaba. Revisa en ${network} si la pieza salió antes de reintentarla.`,
      );
    }
    settle(ctx, item);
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
    const own = version.copies.find(({ channel }) => channel === channelId({ profile_id: item.profile_id, network: 'instagram' })) ?? version.copies[0];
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
      if (isNetwork(network)) ctx.store.updatePublication(item.id, profile, network, { copy, first_comment });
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
