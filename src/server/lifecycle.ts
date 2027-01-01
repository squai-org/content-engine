import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import * as automations from './automations.ts';
import type { Context } from './context.ts';
import type { ItemPatch, ItemSeed, PublicationPatch } from './db.ts';
import {
  type Action,
  type Annotation,
  type Assignment,
  type CopyText,
  type CopyVersion,
  isVideo,
  isVisual,
  type ChannelCopy,
  FIN_DE_VIDA_MS,
  type Allowed,
  type Channel,
  type ChannelKey,
  decimal,
  durationKey,
  formatsFor,
  missingMaterial,
  preproductionRequired,
  type Range,
  SISTEMA_DE_VIDEO,
  type Slide,
  annotationLabel,
  annotationList,
  annotationUnit,
  annotatableParts,
  canActivate,
  type ChannelOption,
  channelId,
  type Figure,
  type FinalFile,
  type Format,
  formatFits,
  formatIn,
  isConnected,
  isSent,
  isUnresolved,
  sentNotice,
  type Item,
  type ItemVersion,
  type Propuesta,
  type ItemView,
  type Job,
  type Look,
  hasRecordedVideo,
  NETWORK_LABEL,
  type Network,
  type Publication,
  isRecompose,
  RECOMPOSE,
  isPieceAction,
  onlyCopy,
  type PieceAction,
  slideLines,
  type Spec,
  type Status,
  type Submission,
  CANVAS,
  composesOnPhoto,
  publishesPhotoAsIs,
  materialNeed,
  type MaterialNeed,
  takesBackdrop,
  recordsVideo,
  storyMaterial,
  takesVoice,
  type SoundCredit,
  RENEWED_EVENT,
} from './domain.ts';
import * as channels from './channels.ts';
import { type Files, isUpload, mediaFolder, readBackdrop, type StagedRecording } from './media.ts';
import { READER } from './resource-reading.ts';
import { sharedMediaUrl } from './media-access.ts';
import { filesFor, missing, updateFile } from './final-files.ts';
import * as reviews from './copy-review.ts';
import { inspect } from './output-review.ts';
import { destinationProblems } from './capabilities.ts';
import { documentBytes, documentFor } from './documents.ts';
import * as facts from './memory-facts.ts';
import { MEMORY_AGENT } from './memory-notes.ts';
import { storyPhotoHtml } from './render.ts';
import { borrarInsumos, captureInsumos, guardarReproduccion, perfilDePieza, renewInstructions } from './insumos.ts';
import { compositionFolder } from './composicion.ts';
import { SLIDES_SKILL } from './laminas.ts';
import { missingSkills, missingSkillsMessage, normalizeProposal } from './preproduccion.ts';
import { ChannelDisconnected, type Found, NoAnswer } from './networks.ts';
import { ANSWER_MS, CHECK_MINUTES, destinationsOf, isStale, recoveryOf } from './destinations.ts';

const RUNNABLE_FROM: Record<PieceAction, Status[]> = {
  produce: ['idea', 'preproduccion', 'revision', 'error'],
  revise: ['revision', 'ajustes'],
};

const RUNNING_STATUS: Record<PieceAction, Status> = {
  produce: 'produciendo',
  revise: 'ajustes',
};

/**
 * Producir la primera versión de una pieza sin preproducción aprobada es preproducirla: el productor escribe
 * guion, copy y campos sin renderizar y la pieza espera la aprobación. Así ninguna vía (a mano, una
 * automatización, una subida, un reintento desde error) produce lo que nadie aprobó.
 */
export function preproducing(item: Pick<Item, 'iteration' | 'approved_at'>): boolean {
  return item.iteration === 0 && !item.approved_at;
}

/** El estado de la pieza mientras corre `action`: preproducción o produciendo, según si ya se aprobó. */
function runningStatus(action: PieceAction, item: Item): Status {
  return action === 'produce' && preproducing(item) ? 'preproduccion' : RUNNING_STATUS[action];
}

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
  let updated = ctx.store.setStatus(item.id, status, error);
  // Publicada en todos sus canales, la pieza termina su vida: desde ahí corre la espera antes de limpiarla.
  const finished = status === 'publicada' ? (updated.finished_at ?? ctx.now().toISOString()) : null;
  if (finished !== updated.finished_at) updated = ctx.store.updateItem(item.id, { finished_at: finished });
  if (item.status !== status) fireAutomations(ctx, updated);
  return updated;
}

function fireAutomations(ctx: Context, item: Item): void {
  if (item.final_file) return;
  for (const hook of automations.onStatus(ctx.store, item.status)) {
    const current = ctx.store.getItem(item.id);
    if (!current || !RUNNABLE_FROM[hook.action].includes(current.status)) continue;
    // Una idea que espera material de la persona (un reel sin video) no se produce sola: la persona la preproduce.
    if (current.status === 'idea' && missingMaterial(current)) continue;
    // La de preproducción aprueba, no encola: se decide al terminar de preproducir (recordPreproduction).
    if (current.status === 'preproduccion') continue;
    // La ejecución que movió la pieza ya está en cola: no se encola otra.
    const pending = ctx.store.latestJob(current.id);
    if (pending?.action === hook.action && (pending.status === 'queued' || pending.status === 'running')) continue;
    const job = tryQueueRun(ctx, hook.action, current);
    if (job) automations.logFired(ctx, hook, { item_id: item.id, job_id: job.id });
  }
}

export const FINAL = 'Es un archivo terminado: no se produce ni se edita. Para cambiarlo, adjunta otro en el chat.';

/** Encola la acción de una automatización o de una subida; si no puede, lo deja como aviso en el historial. */
function tryQueueRun(ctx: Context, action: PieceAction, item: Item): Job | null {
  try {
    return queueRun(ctx, action, item);
  } catch (error) {
    ctx.store.addEvent(item.id, 'aviso', message(error));
    return null;
  }
}

function agentFor(ctx: Context, action: Action): string {
  const agent = automations.agentFor(ctx.store, action);
  if (!agent) throw new LifecycleError('Sin agente para la acción.', 400);
  return agent;
}

/**
 * Exige las skills con que se escribe la preproducción de un video y con que se compone. Una pieza aprobada antes de
 * que existieran las toma del perfil de ahora: se fijan de nuevo sus insumos y queda en el historial.
 */
export function requireVideoSkills(ctx: Context, item: Item): Item {
  if (durationKey(item) === null) return item;
  const composing = !preproducing(item);
  const missing = missingSkills(item, perfilDePieza(ctx, item), composing);
  if (!missing.length) return item;
  const gone = missingSkills(item, ctx.workspace.profile(item.profile_id), composing);
  if (gone.length) throw new LifecycleError(missingSkillsMessage(gone), 409);
  const updated = ctx.store.updateItem(item.id, { insumos: fixInsumos(ctx, { ...item, insumos: null }) });
  ctx.store.addEvent(item.id, 'aviso', 'Se aprobó con el motor de video anterior: se produce con la marca y las skills actuales del perfil.');
  return updated;
}

/**
 * Las láminas de una pieza aprobada antes de componerse en carpeta: sus instrucciones de entonces hablan de otra forma de
 * hacerlas, así que toma las de ahora y conserva su marca.
 */
export function withSlidesSkill(ctx: Context, item: Item): Item {
  if (!item.insumos || perfilDePieza(ctx, item).read('skills', SLIDES_SKILL) || !ctx.workspace.profile(item.profile_id).read('skills', SLIDES_SKILL)) return item;
  const updated = renew(ctx, { ...item, insumos: item.insumos });
  ctx.store.addEvent(item.id, RENEWED_EVENT, 'Se aprobó antes de componer las láminas en carpeta: usa las instrucciones de ahora, con la marca con que se aprobó.');
  return updated;
}

/**
 * Cambia las instrucciones fijadas de la pieza (agentes, skills con sus auxiliares y manifiesto) por las de ahora, porque
 * la persona lo pide. La marca, las plantillas y lo ya producido quedan como estaban.
 */
export function renewSkills(ctx: Context, id: string): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (!item.insumos || !allowed(item, busy(ctx, id)).renew) throw new LifecycleError('Esta pieza no tiene instrucciones que renovar ahora.', 409);
  const updated = renew(ctx, { ...item, insumos: item.insumos });
  ctx.store.addEvent(id, RENEWED_EVENT, 'Se renovaron las instrucciones: la pieza usa las de ahora, con la marca con que se aprobó.');
  return updated;
}

function queueRun(
  ctx: Context,
  action: PieceAction,
  item: Item,
  target: Job['target'] = null,
): Job | null {
  if (item.final_file) throw new LifecycleError(FINAL, 409);
  const agent = agentFor(ctx, action);
  if (action === 'revise' && target === null && !item.annotations.length) {
    throw new LifecycleError('Escribe las anotaciones antes de pedir ajustes.', 400);
  }
  // Corregir solo el copy de un video no compone de nuevo.
  if (!(action === 'revise' && onlyCopy(item.annotations))) item = requireVideoSkills(ctx, item);
  // Lo aprobado se produce sobre el material: sin él, la pieza espera en lugar de producirse con otra cosa.
  if (action === 'produce' && !preproducing(item) && missingMaterial(item)) {
    throw new LifecycleError(`La pieza espera su material: sube ${MATERIAL_NAME[materialNeed(item) as MaterialNeed]} para producirla.`, 409);
  }
  // La pieza que nació de su material y no se completó no tiene de qué preproducirse: la vuelve a completar el planner.
  const job = action === 'produce' && preproducing(item) && !item.title && !missingMaterial(item)
    ? ctx.store.enqueue('plan', agentFor(ctx, 'plan'), item.id)
    : ctx.store.enqueue(action, agent, item.id, target);
  if (job) enter(ctx, item, runningStatus(action, item));
  return job;
}

export function create(ctx: Context, input: ItemSeed, channels?: ChannelKey[]): Item {
  let item = ctx.store.createItem(input, channels);
  if (input.keep_visible) item = ctx.store.updateItem(item.id, { keep_visible: input.keep_visible });
  fireAutomations(ctx, item);
  return ctx.store.getItem(item.id) as Item;
}

/** Lo que queda en el historial al llegar el material de la persona. */
const MATERIAL_EVENT: Record<MaterialNeed, string> = { video: 'Video grabado subido', foto: 'Foto subida', voz: 'Voz en off subida' };
/** El material como se le pide a la persona. */
const MATERIAL_NAME: Record<MaterialNeed, string> = { video: 'el video', foto: 'la foto', voz: 'la voz en off' };

/** Guarda el material con que nace una pieza. Si no se guarda, la pieza no queda. */
async function bornWith(ctx: Context, item: Item, need: MaterialNeed, write: (id: string) => Promise<string>): Promise<Item> {
  let saved: Item;
  try {
    saved = ctx.store.updateItem(item.id, { footage: await write(item.id) });
  } catch (error) {
    ctx.store.deleteItem(item.id);
    mediaFolder(ctx.config).remove(item.id);
    throw error;
  }
  ctx.store.addEvent(item.id, 'material', MATERIAL_EVENT[need]);
  return saved;
}

/**
 * Crea a nombre del perfil una pieza desde el material de la persona (un video grabado o una foto), sin título:
 * toma el primer formato que se produce sobre ese material y queda en preproducción con él y con el planner por
 * pieza en cola, que la completa mirando el material. Como el material ya está, al aprobarla no lo espera. Si el
 * material no se guarda, la pieza no queda.
 */
export async function createFromMaterial(
  ctx: Context,
  need: MaterialNeed,
  profileId: string,
  channels: ChannelKey[],
  write: (id: string) => Promise<string>,
): Promise<Item> {
  const agent = agentFor(ctx, 'plan');
  const [format] = formatsFor(need);
  const item = await bornWith(ctx, ctx.store.createItem({ title: '', format, profile_id: profileId }, channels), need, write);
  ctx.store.enqueue('plan', agent, item.id);
  return ctx.store.setStatus(item.id, 'preproduccion', null);
}

/** Crea una story de foto con la foto que confirmó la persona y la pone a producir. */
export async function createPhotoStory(ctx: Context, input: ItemSeed, write: (id: string) => Promise<string>): Promise<Item> {
  // Sin quien la produzca no se crea: confirmar otra vez dejaría otra pieza a medias.
  agentFor(ctx, 'produce');
  const item = ctx.store.createItem({ ...input, format: 'story', story_material: 'foto' });
  await bornWith(ctx, item, 'foto', write);
  return makePhotoStory(ctx, item.id);
}

/**
 * Crea un reel o una story de video y pone a escribir su guion y su propuesta: a partir de la grabación que confirmó la
 * persona o, si `write` es null, para que grabe con ellos.
 */
export async function createRecorded(ctx: Context, input: ItemSeed, channels: ChannelKey[], write: ((id: string) => Promise<string>) | null): Promise<Item> {
  agentFor(ctx, 'produce');
  let item = ctx.store.createItem(input, channels);
  try {
    requireVideoSkills(ctx, item);
  } catch (error) {
    // Sin las skills no se podría escribir nada: la pieza no queda y se puede confirmar otra vez.
    ctx.store.deleteItem(item.id);
    throw error;
  }
  if (write) item = await bornWith(ctx, item, 'video', write);
  queueRun(ctx, 'produce', item);
  return ctx.store.getItem(item.id) as Item;
}

/** Qué hace una foto en una story de foto: hacerla por primera vez o rehacer lo que ya se ve. */
export type PhotoStep = 'hacer' | 'cambiar';

/** null si por su estado no recibe una foto. */
export function photoStep(ctx: Context, item: Item): PhotoStep | null {
  if (item.iteration > 0) return recomposes(ctx, item) ? 'cambiar' : null;
  return ['idea', 'preproduccion', 'esperando-material', 'error'].includes(item.status) ? 'hacer' : null;
}

/**
 * Suma a una story lo que pidió la persona junto con su foto. Con versión es otra anotación; sin ella, el texto se
 * escribe de nuevo a partir del que hubiera.
 */
export function askInStory(ctx: Context, id: string, request: string): void {
  let item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.iteration > 0) {
    edit(ctx, id, { annotations: [...item.annotations, { target: 'general', text: request }] });
  } else {
    if (item.status === 'esperando-material') item = edit(ctx, id, { status: 'preproduccion' });
    const before = item.spec?.slides.flatMap(slideLines).join(' ');
    const message = [item.message, before && `Texto que ya tenía: ${before}`, `Solo en esta pieza: ${request}`].filter(Boolean).join('\n\n');
    ctx.store.updateItem(id, { message, spec: null });
  }
  keepCited(ctx, id);
}

/**
 * Produce la primera versión de una story que ya tiene su foto, porque la persona lo confirmó. Sin un texto escrito, el
 * productor lo escribe mirando la foto y lo compone en el mismo encargo; con uno, confirmar lo aprueba.
 */
export function makePhotoStory(ctx: Context, id: string): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (!composesOnPhoto(item) || missingMaterial(item)) throw new LifecycleError('Solo una story con su foto se hace así.', 409);
  if (item.status === 'preproduccion' && item.spec) return approve(ctx, id);
  if (item.iteration > 0 || !RUNNABLE_FROM.produce.includes(item.status) || busy(ctx, id)) throw new LifecycleError(`La pieza está en ${item.status}; no se puede hacer ahora.`, 409);
  const confirmed = ctx.store.updateItem(id, { approved_at: ctx.now().toISOString(), insumos: fixInsumos(ctx, item) });
  ctx.store.addEvent(id, 'aprobacion', 'La persona confirmó hacerla con su foto');
  ctx.store.addEvent(id, 'estado', `${item.status} → produciendo`);
  queueRun(ctx, 'produce', confirmed);
  return ctx.store.getItem(id) as Item;
}

/**
 * Lo que completa el planner por pieza desde el material: los campos y la fecha, el guion (o el texto sobre la
 * foto) y un copy por canal.
 */
export type PiecePlan = { fields: ItemPatch; spec: Spec; copies: ChannelCopy[] };

/** Guarda lo que completó el planner por pieza: la pieza queda en preproducción, lista para que la persona la apruebe. */
export function recordPiecePlan(ctx: Context, item: Item, plan: PiecePlan, signal?: AbortSignal): Item {
  signal?.throwIfAborted();
  const saved = ctx.store.updateItem(item.id, { ...plan.fields, spec: plan.spec });
  facts.drafted(ctx, saved);
  saveCopies(ctx, item.id, plan.copies, plan.spec.figures);
  const from = MATERIAL_NAME[materialNeed(item) ?? 'video'];
  ctx.store.addEvent(item.id, 'planner', `Título, ${plan.spec.slides.length ? 'texto' : 'guion'}, copy, campos y fecha completados desde ${from}`);
  return saved;
}

/**
 * La etapa que sigue a una preproducción aprobada: esperando material si a la pieza le falta el que necesita
 * (el video del reel), si no produciendo.
 */
function approvedStage(item: Item): Status {
  return missingMaterial(item) ? 'esperando-material' : 'produciendo';
}

/** Deja la preproducción aprobada, con quién la aprobó en el historial y la etapa a la que pasa. */
function markApproved(ctx: Context, item: Item, by: string, next?: Status, insumos?: string): Item {
  const approved = ctx.store.updateItem(item.id, { approved_at: ctx.now().toISOString(), insumos: insumos ?? fixInsumos(ctx, item) });
  ctx.store.addEvent(item.id, 'aprobacion', `Preproducción aprobada por ${by}`);
  ctx.store.addEvent(item.id, 'estado', `preproduccion → ${next ?? approvedStage(approved)}`);
  return approved;
}

function warnRejected(ctx: Context, item: Item, rejected: string[] = []): void {
  if (rejected.length) ctx.store.addEvent(item.id, 'aviso', `No se fijan como auxiliares de skills, por su tipo o su tamaño: ${rejected.join(', ')}.`);
}

/** Fija las instrucciones de ahora en los insumos de la pieza y avisa lo que quedó fuera. */
function renew(ctx: Context, item: Item & { insumos: string }): Item {
  const { hash, missing, rejected } = renewInstructions(ctx, item);
  warnRejected(ctx, item, rejected);
  if (missing.length) ctx.store.addEvent(item.id, 'aviso', `Las instrucciones citan recursos que no están: ${missing.map((key) => `recurso:${key}`).join(', ')}.`);
  return ctx.store.updateItem(item.id, { insumos: hash });
}

/**
 * Fija los insumos de producción de la pieza y devuelve su huella. Una versión de recurso que la plantilla nombra y el
 * perfil no tiene queda como aviso: no se sustituye por otra.
 */
function fixInsumos(ctx: Context, item: Item): string {
  const { hash, missing, rejected } = captureInsumos(ctx, item);
  warnRejected(ctx, item, rejected);
  if (missing.length) {
    ctx.store.addEvent(item.id, 'aviso', `Faltan en el perfil ${missing.map((key) => `recurso:${key}`).join(', ')}: no se sustituyen por otra versión.`);
  }
  return hash;
}

/**
 * Antes de cambiar los archivos de un perfil, o los Generales con `null`, fija los vigentes en las piezas que ya empezaron
 * con ellos y todavía los leen del workspace: las que tienen o están escribiendo su preproducción y las aprobadas antes
 * de conservar sus insumos.
 */
export function keepInputs(ctx: Context, profile: string | null): void {
  for (const item of ctx.store.listItems()) {
    if ((profile !== null && item.profile_id !== profile) || item.insumos || item.cleaned_at || item.status === 'publicada') continue;
    const started = item.approved_at !== null || busy(ctx, item.id) || (item.status === 'preproduccion' && item.spec !== null);
    if (started) ctx.store.updateItem(item.id, { insumos: fixInsumos(ctx, item) });
  }
}

/** Suma a los insumos de la pieza los recursos que ahora cita, para que un ajuste pueda usarlos. */
export function keepCited(ctx: Context, id: string): void {
  const item = ctx.store.getItem(id);
  if (item?.insumos) ctx.store.updateItem(id, { insumos: fixInsumos(ctx, item) });
}

/** Un video que todavía no se aprueba: producirlo es escribir su preproducción. */
export const preproduces = (item: Item): boolean => durationKey(item) !== null && preproducing(item);
/** Lo que lee la persona al ponerla en marcha. */
export const WRITING = 'Se están escribiendo el guion y la propuesta.';

/** La pieza cuya preproducción la persona puede aprobar ahora; si no, por qué no. */
function approvable(ctx: Context, id: string): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.status !== 'preproduccion') throw new LifecycleError(`La pieza está en ${item.status}; solo se aprueba en preproducción.`, 409);
  if (busy(ctx, id)) throw new LifecycleError('La preproducción todavía se está escribiendo.', 409);
  if (!item.spec) throw new LifecycleError('La pieza todavía no tiene una preproducción que aprobar.', 409);
  requireVideoSkills(ctx, item);
  return item;
}

export function approve(ctx: Context, id: string): Item {
  const approved = markApproved(ctx, approvable(ctx, id), 'la persona');
  facts.draftApproved(ctx, approved);
  const next = approvedStage(approved);
  // Aprobar es una orden de la persona: encola aunque la automatización de producir esté apagada.
  if (next !== 'produciendo' || !queueRun(ctx, 'produce', approved)) enter(ctx, approved, next);
  return ctx.store.getItem(id) as Item;
}

/** Guarda la versión de una story que es su foto tal cual, sin texto y sin Claude. `check` corre justo antes de guardarla. */
export function recordPhotoAsIs(ctx: Context, item: Item, check: () => void = () => {}, signal?: AbortSignal): Promise<Item> {
  const photo = readBackdrop(mediaFolder(ctx.config).path(item.footage));
  const tokens = perfilDePieza(ctx, item).tokens();
  return recordVersion(ctx, item, {
    copies: [],
    spec: { ...(item.spec as Spec), slides: [] },
    render: async (files) => {
      const assets = files.images(1);
      await ctx.renderer([{ html: storyPhotoHtml(photo, tokens), width: CANVAS.width, height: CANVAS.height, path: files.path(assets[0]) }]);
      check();
      return assets;
    },
  }, signal);
}

/**
 * La persona solo refina la información de una story de foto y la aprueba tal cual: sin producción, la pieza pasa
 * a revisión con su primera versión, que es la foto original sola como lámina de la story, sin texto encima. El
 * copy y los campos quedan como los dejó la preproducción.
 */
export async function approveAsIs(ctx: Context, id: string): Promise<Item> {
  const item = approvable(ctx, id);
  if (!publishesPhotoAsIs(item)) throw new LifecycleError('Solo una story con su foto se aprueba tal cual, sin producirla.', 409);
  const insumos = fixInsumos(ctx, item);
  // Se guarda la versión antes de aprobar: si la lámina no se arma, la pieza sigue en preproducción sin aprobar.
  const version = await recordPhotoAsIs(ctx, { ...item, insumos }, () => {
    // Mientras se armaba la lámina la persona pudo aprobarla de otra forma: no se guarda una segunda versión.
    if (approvable(ctx, id).approved_at) throw new LifecycleError('La pieza ya se aprobó.', 409);
  });
  const approved = enter(ctx, markApproved(ctx, version, 'la persona', 'revision', insumos), 'revision');
  // Medir espera: va con la pieza ya aprobada, para que nadie la apruebe otra vez en medio.
  await inspect(ctx, id);
  return ctx.store.getItem(id) ?? approved;
}

/** Lo que escribe el productor en la preproducción: guion o láminas y copy por canal, sin render. */
export type Preproduction = Omit<Version, 'render'>;

/**
 * Guarda la preproducción de la pieza sin crear una versión. Si la pieza no la necesita aprobar a mano y la
 * automatización «Aprobar preproducción» está prendida, la aprueba y la deja produciendo dentro de la misma
 * ejecución; si no, la pieza queda en preproducción esperando a la persona.
 */
export function recordPreproduction(ctx: Context, job: Job, item: Item, preproduction: Preproduction, signal?: AbortSignal): Item {
  signal?.throwIfAborted();
  const saved = ctx.store.updateItem(item.id, { spec: preproduction.spec });
  saveCopies(ctx, item.id, preproduction.copies, preproduction.spec.figures);
  facts.drafted(ctx, saved);
  ctx.store.addEvent(item.id, 'preproduccion', 'Guion, copy y campos listos para aprobar');
  const hook = preproductionRequired(saved)
    ? undefined
    : automations.onStatus(ctx.store, 'preproduccion').find((candidate) => candidate.action === 'produce');
  if (!hook) return saved;
  const approved = markApproved(ctx, saved, `la automatización ${hook.name}`);
  automations.logFired(ctx, hook, { item_id: item.id, job_id: job.id });
  return enter(ctx, approved, approvedStage(approved));
}

/** Lo que la persona corrige de la preproducción: el texto de las láminas o el guion, las tomas y la propuesta de un video. */
export type PreproductionEdit = { script?: string; tomas?: string; propuesta?: Propuesta; slides?: Pick<Slide, 'kicker' | 'title' | 'body'>[] };

/**
 * Corrige la preproducción antes de aprobarla, sin cambiar su forma: las mismas láminas.
 */
export function editPreproduction(ctx: Context, id: string, edit: PreproductionEdit): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.status !== 'preproduccion' || !item.spec) {
    throw new LifecycleError(`La pieza está en ${item.status}; el guion se corrige en preproducción.`, 409);
  }
  if (busy(ctx, id)) throw new LifecycleError('La preproducción todavía se está escribiendo.', 409);
  const spec = structuredClone(item.spec);
  if (edit.script !== undefined) {
    spec.script = edit.script;
    // El guion por beats del motor anterior queda reemplazado por el texto que escribió la persona.
    delete spec.guion;
  }
  if (edit.tomas !== undefined) spec.tomas = edit.tomas;
  if (edit.propuesta) spec.propuesta = normalizeProposal(edit.propuesta);
  if (edit.slides) {
    if (edit.slides.length !== spec.slides.length) throw new LifecycleError(`La pieza tiene ${spec.slides.length} láminas.`, 400);
    spec.slides = spec.slides.map((slide, index) => ({ ...slide, ...edit.slides?.[index] }));
  }
  return ctx.store.updateItem(id, { spec });
}

const HUMAN_MOVES: Record<Status, Status[]> = {
  idea: [],
  preproduccion: [],
  // Esperando el material, la persona puede volver a corregir el guion (y aprobarlo de nuevo) o dejarla en idea.
  'esperando-material': ['idea', 'preproduccion'],
  produciendo: [],
  revision: ['ajustes', 'aprobada'],
  ajustes: [],
  aprobada: ['revision'],
  publicando: [],
  publicada: [],
  // Sin versión, una pieza con su preproducción vuelve a preproducción para revisarla y aprobarla de nuevo.
  error: ['idea', 'preproduccion', 'revision', 'aprobada'],
};

/** Lo aprobado no se toca mientras espera su material: para cambiarlo, la pieza vuelve a preproducción. */
const CONTENT_LOCKED: Status[] = ['esperando-material', 'produciendo', 'ajustes', 'publicando', 'publicada'];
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
  const can = allowed(item, busy(ctx, id));
  const unit = annotationUnit(item);
  const parts = annotatableParts(item);
  const missing = patch.annotations?.find((annotation) => typeof annotation.target === 'number' && annotation.target > parts);
  if (missing) throw new LifecycleError(`La pieza no tiene ${unit.toLowerCase()} ${missing.target}.`, 400);
  for (const key of changed(item, patch)) {
    if (key === 'format' && can.content && !can.format) {
      throw new LifecycleError('La pieza ya tiene una versión; el formato no cambia.', 409);
    }
    const editable = { scheduled_at: can.date, format: can.format, story_material: can.format, voiceover: can.format, conversions: can.conversions }[key as string] ?? can.content;
    if (!editable) {
      throw new LifecycleError(`La pieza está en ${item.status}; no se puede editar ${key}.`, 409);
    }
    const format = patch.format as Format;
    const misfit = key === 'format' && ctx.store.listPublications(id).find((publication) => !formatFits(format, publication.network));
    if (misfit) throw new LifecycleError(`El formato ${format} no sale en ${NETWORK_LABEL[misfit.network]}.`, 409);
    if (key === 'target_seconds') checkTargetSeconds(ctx, { ...item, ...patch });
  }
  const moved = status && status !== item.status ? status : null;
  requireFuture(ctx, item, patch, moved);
  // Un instante de otro MP4 no se corrige. Uno que ya estaba guardado no impide editar lo demás.
  const saved = (annotation: Annotation) => item.annotations.some(({ at, text, version }) => at === annotation.at && text === annotation.text && version === annotation.version);
  const outdated = (patch.annotations ?? item.annotations).find((annotation) => annotation.version !== undefined && (moved === 'ajustes' || !saved(annotation)) && !showsSameVideo(ctx, item, annotation.version));
  if (outdated) throw new LifecycleError(`Ese instante es del video de la versión ${outdated.version} y la pieza ya tiene otro. Míralo en el video de ahora y vuelve a pedirlo.`, 409);
  if (moved) {
    if (!HUMAN_MOVES[item.status].includes(moved)) {
      throw new LifecycleError(`No se puede pasar de ${item.status} a ${moved}.`, 409);
    }
    if (!can.moves.includes(moved)) {
      const reason = moved === 'preproduccion'
        ? 'La pieza no tiene una preproducción a la que volver.'
        : item.iteration > 0 ? 'La pieza no tiene video ni imágenes que aprobar.' : 'La pieza todavía no tiene una versión.';
      throw new LifecycleError(reason, 409);
    }
    if (moved === 'ajustes' && !(patch.annotations ?? item.annotations).length) {
      throw new LifecycleError('Escribe las anotaciones antes de pedir ajustes.', 400);
    }
    if (moved === 'ajustes' && !onlyCopy(patch.annotations ?? item.annotations)) requireVideoSkills(ctx, item);
    const scheduled = 'scheduled_at' in patch ? patch.scheduled_at : item.scheduled_at;
    if (moved === 'aprobada' && !scheduled) {
      throw new LifecycleError('Define fecha y hora antes de aprobar.', 400);
    }
    if (moved === 'aprobada') requireComplete(ctx, item);
  }
  // La preproducción de otro formato ya no sirve: se aprueba de nuevo la que se escriba para el formato nuevo.
  const reshaped = changed(item, patch).some((key) => key === 'format' || (key === 'story_material' && (patch.format ?? item.format) === 'story'));
  if (reshaped && item.iteration === 0) {
    Object.assign(patch, { spec: null, approved_at: null, insumos: null, music_id: null, music_options: [] });
  }
  // Volver a idea o a preproducción deja la pieza sin aprobar: producirla otra vez pide aprobación. Sin versión, sus
  // insumos se fijan de nuevo al aprobarla; con versiones, las siguientes parten de los aprobados.
  if (moved === 'idea' || moved === 'preproduccion') {
    patch.approved_at = null;
    if (item.iteration === 0) patch.insumos = null;
  }
  // Al cambiar el formato el material queda: solo cuenta como foto de fondo o video grabado si es del formato.
  const updated = Object.keys(patch).length ? ctx.store.updateItem(id, patch) : item;
  if (!moved) return updated;
  ctx.store.addEvent(id, 'estado', `${item.status} → ${moved}`);
  if (moved === 'aprobada') {
    linkOutput(ctx, updated);
    facts.approved(ctx, updated);
  }
  // Desde un error se vuelve a idea porque algo falló, no porque la propuesta no gustara.
  if (moved === 'idea' && item.status === 'esperando-material') facts.discarded(ctx, updated, 'La persona la devolvió a idea');
  // Pedir ajustes es una orden de la persona: encola al revisor aunque su automatización esté apagada
  // (apagada solo deja de dispararse sola; sigue eligiendo el agente).
  if (moved !== 'ajustes' || !queueRun(ctx, 'revise', updated)) enter(ctx, updated, moved);
  return ctx.store.getItem(id) as Item;
}

/** Cuánto puede tardar en llegar un «ahora» que puso el reloj del navegador. */
const NOW_MARGIN_MS = 5 * 60 * 1000;

/** Una fecha vencida no se vuelve un envío inmediato, ni al aprobar ni al mover lo aprobado: se elige otra o se pide que salga ahora. */
function requireFuture(ctx: Context, item: Item, patch: ItemPatch, moved: Status | null): void {
  const given = patch.scheduled_at !== undefined && patch.scheduled_at !== item.scheduled_at;
  if (moved ? moved !== 'aprobada' : !given || item.status !== 'aprobada') return;
  const at = given ? patch.scheduled_at : item.scheduled_at;
  const limit = new Date(ctx.now().getTime() - (given ? NOW_MARGIN_MS : 0)).toISOString();
  if (at && at <= limit) throw new LifecycleError('La fecha ya pasó. Elige otra o publica ahora.', 409);
}

/** La cuenta de un destino, también si se desconectó; null si nunca tuvo. */
export const accountOf = (ctx: Context, { profile_id, network }: Publication): string | null =>
  ctx.store.getChannel(profile_id, network)?.accountId || null;

/** Si lo aprobado puede salir en esa cuenta sin confirmarlo otra vez. Lo aprobado antes de anotar la cuenta sale en cualquiera. */
export const approvedFor = ({ approved_account }: Pick<Publication, 'approved_account'>, account: string): boolean =>
  !approved_account || approved_account === account;

/** Lo que queda aprobado en un destino: su texto de ahora, para la cuenta que tiene ahora. */
const approval = (ctx: Context, publication: Publication) => ({ withdrawn: false, approved_account: accountOf(ctx, publication) });

/** El PDF que queda fijado para un destino con esas láminas; null si no recibe uno. */
function documentToSend(ctx: Context, item: Item, publication: Publication, assets: string[]): string | null {
  const made = documentFor(ctx, item, publication, assets);
  if (made && 'problem' in made) throw new LifecycleError(made.problem, 409);
  return made?.asset ?? null;
}

/**
 * Aprobar vincula cada publicación pendiente a la salida aprobada y vuelve a programar las que fallaron; las que
 * salieron, o pudieron salir, conservan su archivo y no se repiten.
 */
function linkOutput(ctx: Context, item: Item): void {
  for (const publication of ctx.store.listPublications(item.id)) {
    if (isSent(publication)) continue;
    const assets = filesFor(item, publication);
    ctx.store.updatePublication(item.id, publication.profile_id, publication.network, {
      assets,
      document: documentToSend(ctx, item, publication, assets),
      ...approval(ctx, publication),
      ...(publication.status === 'error' ? { status: 'programada', error: null } : {}),
    });
    reviews.keep(ctx, item.id, publication);
  }
  // Cuándo sale ya se confirmó: una corrección posterior parte de esa fecha y no de la que se pidió antes.
  if (item.final_file?.when) updateFile(ctx, item.id, { when: null });
}

/**
 * Aprueba lo que falta por salir de la pieza y le pone su hora, también si ya estaba aprobada con otra. Que sea lo que
 * vio la persona lo comprueba `scheduling.ts`.
 */
export function approveOutput(ctx: Context, id: string, at: string): Item {
  const item = ctx.store.getItem(id);
  if (item?.status !== 'aprobada') return edit(ctx, id, { status: 'aprobada', scheduled_at: at });
  requireComplete(ctx, item);
  linkOutput(ctx, edit(ctx, id, { scheduled_at: at }));
  return ctx.store.getItem(id) as Item;
}

/** Lo que falta para aprobar la pieza: de un archivo terminado, cualquier dato de cualquier destino; de las demás, un copy que quepa en cada red. */
function requireComplete(ctx: Context, item: Item): void {
  if (item.final_file) {
    const problems = missing(ctx, item);
    if (problems.length) throw new LifecycleError(problems.join(' '), 409);
  }
  const pending = ctx.store.listPublications(item.id).filter((publication) => !isSent(publication));
  for (const publication of pending) {
    const [problem] = destinationProblems(ctx, item, publication).file;
    if (problem) throw new LifecycleError(about(ctx, item, publication, problem), 409);
  }
  if (item.final_file || item.format === 'story') return;
  for (const publication of pending.filter(({ copy }) => copy.trim())) {
    const [problem] = destinationProblems(ctx, item, publication).text;
    if (problem) throw new LifecycleError(about(ctx, item, publication, problem), 409);
  }
  const empty = pending.filter((publication) => !publication.copy.trim());
  if (!empty.length) return;
  throw new LifecycleError(`Falta el copy de ${empty.map((publication) => channels.where(ctx, publication)).join(' y de ')}. Escríbelo, pide ajustes en el copy o desactiva ese canal.`, 409);
}

/** Si la pieza tiene una ejecución en cola o corriendo. */
export function busy(ctx: Pick<Context, 'store'>, id: string): boolean {
  const job = ctx.store.latestJob(id);
  return job?.status === 'queued' || job?.status === 'running';
}

/**
 * Lo que una persona puede hacer con la pieza en su estado actual. `working`: el productor la está
 * preproduciendo, así que su contenido espera a que termine.
 */
export function allowed(item: Item, working = false): Allowed {
  const content = !CONTENT_LOCKED.includes(item.status) && !(item.status === 'preproduccion' && working);
  if (item.final_file) {
    // El archivo ya está hecho: se revisa y se aprueba, y nadie lo produce ni lo corrige.
    const moves = HUMAN_MOVES[item.status].filter((to) => item.assets.length > 0 && (to === 'revision' || to === 'aprobada'));
    return { moves, runs: [], content, format: false, date: !DATE_LOCKED.includes(item.status), footage: false, conversions: item.status === 'publicada', approve: false, as_is: false, renew: false };
  }
  return {
    // Sin una versión no hay nada que revisar; sin medios (un reel cuyo render falló), nada que aprobar. Un texto es solo copy.
    moves: HUMAN_MOVES[item.status].filter((to) =>
      to === 'idea' ||
      (to === 'preproduccion'
        ? item.iteration === 0 && item.spec !== null
        : item.iteration > 0 && (to !== 'aprobada' || item.assets.length > 0 || !isVisual(item.format))),
    ),
    runs: (['produce', 'revise'] as const).filter((action) => RUNNABLE_FROM[action].includes(item.status)),
    content,
    format: content && item.iteration === 0,
    date: !DATE_LOCKED.includes(item.status),
    footage: (recordsVideo(item) || takesBackdrop(item) || takesVoice(item)) && !DATE_LOCKED.includes(item.status),
    conversions: item.status === 'publicada',
    approve: item.status === 'preproduccion' && item.spec !== null && !working,
    as_is: item.status === 'preproduccion' && item.spec !== null && !working && publishesPhotoAsIs(item),
    renew: item.insumos !== null && item.cleaned_at === null && item.status !== 'publicada' && !working,
  };
}

/** La pieza tal como la entrega la API: con lo que permite su estado. */
export function view(ctx: Pick<Context, 'config' | 'workspace' | 'store' | 'now'>, item: Item): ItemView {
  const name = (profile: string) => ctx.store.getProfile(profile)?.name ?? profile;
  return {
    ...item,
    allowed: allowed(item, busy(ctx, item.id)),
    versions: item.cleaned_at ? [] : ctx.store.listItemVersions(item.id).filter((version) => version.insumos !== null).map(({ iteration, created_at }) => ({ iteration, created_at })),
    perfil_actual: item.approved_at !== null && item.insumos === null && item.cleaned_at === null,
    duration_range: durationRange(ctx, item),
    owner: name(item.profile_id),
    active_channels: destinationsOf(ctx, item),
  };
}

/** El rango de duración del formato de video de la pieza, del sistema de video de su perfil dueño; null si no es de video o falta. */
export function durationRange(ctx: Pick<Context, 'workspace' | 'config'>, item: Item): Range | null {
  const key = durationKey(item);
  if (!key || item.final_file) return null;
  const values = perfilDePieza(ctx, item).values(SISTEMA_DE_VIDEO);
  return values.has(key) ? values.range(key) : null;
}

/** El rango que motiva el aviso y obliga a conservar la grabación completa, incluso si el agente sugiere recortes. */
export function exceededRange(ctx: Pick<Context, 'workspace' | 'config'>, item: Item, seconds: number): Range | null {
  const range = durationRange(ctx, item);
  return range && (seconds < range.min || seconds > range.max) ? range : null;
}

/** La duración objetivo es de una pieza de video y cae dentro del rango de su formato. */
function checkTargetSeconds(ctx: Pick<Context, 'workspace' | 'config'>, item: Item): void {
  const target = item.target_seconds;
  const key = durationKey(item);
  if (!key) {
    if (target === null) return;
    throw new LifecycleError('Solo una pieza de video tiene duración objetivo.', 400);
  }
  if (target === null) return;
  const { min, max } = perfilDePieza(ctx, item).values(SISTEMA_DE_VIDEO).range(key);
  if (!Number.isFinite(target) || target < min || target > max) {
    throw new LifecycleError(`La duración objetivo va de ${decimal(min)} a ${decimal(max)} s.`, 400);
  }
}

/** El MP4 de una versión guardada, si se conserva: el de su carpeta entregada o el que todavía usa la pieza o una publicación. */
export function versionVideo(ctx: Pick<Context, 'config' | 'store'>, id: string, iteration: number): string | null {
  const delivered = compositionFolder(ctx.config).deliveredVideo(id, iteration);
  if (delivered) return delivered;
  const asset = ctx.store.listItemVersions(id).find((version) => version.iteration === iteration)?.assets.find(isVideo);
  const path = asset && mediaFolder(ctx.config).path(asset);
  return path && existsSync(path) ? path : null;
}

/** Si la pieza sigue con el MP4 de esa versión: entre las dos pudo cambiar solo el copy. */
export function showsSameVideo(ctx: Pick<Context, 'store'>, item: Item, iteration: number): boolean {
  const seen = ctx.store.listItemVersions(item.id).find((version) => version.iteration === iteration)?.assets.find(isVideo);
  return seen !== undefined && seen === item.assets.find(isVideo);
}

/** Los archivos de una versión que lleva uno subido por la persona: se vuelve a ella con esos mismos, sin componer nada. */
export function ownFiles(ctx: Pick<Context, 'config'>, { assets }: Pick<ItemVersion, 'assets'>): string[] | null {
  const media = mediaFolder(ctx.config);
  return assets.some(isUpload) && assets.every(media.has) ? assets : null;
}

/** Las versiones guardadas que todavía se pueden volver a dibujar, de la primera a la última. */
export function redrawable(ctx: Context, item: Item): number[] {
  if (item.cleaned_at || item.final_file) return [];
  const folder = compositionFolder(ctx.config);
  return ctx.store.listItemVersions(item.id).filter((version) => {
    const { iteration, insumos, spec } = version;
    if (ownFiles(ctx, version)) return true;
    if (!insumos) return false;
    if (durationKey(item) !== null) return versionVideo(ctx, item.id, iteration) !== null;
    // Las de antes de componer en carpeta se dibujan con su plantilla o con la caja de su texto.
    return folder.delivery(item.id, iteration) !== null || !!spec.template || !!spec.slides[0]?.box || (composesOnPhoto(item) && !spec.slides.length);
  }).map(({ iteration }) => iteration);
}

/** Las versiones de las láminas o del video de la pieza; de un video, las que se conservan. De las que solo cambiaron el copy cuenta la última, que lo trae. */
export function looks(ctx: Context, item: Item): Look[] {
  if (item.cleaned_at || !isVisual(item.format)) return [];
  const usable = redrawable(ctx, item);
  const versions = ctx.store.listItemVersions(item.id).filter(({ assets }) => assets.length);
  let from = 0;
  return versions.flatMap(({ iteration, assets }, index) => {
    if (assets.join() !== versions[index - 1]?.assets.join()) from = iteration;
    if (assets.join() === versions[index + 1]?.assets.join() || (assets.some(isVideo) && !versionVideo(ctx, item.id, iteration))) return [];
    return [{ from, iteration, assets, usable: usable.includes(iteration) }];
  });
}

/** Si la pieza puede volver ahora a una versión guardada. */
export const canReproduce = ({ status }: Pick<Item, 'status'>): boolean => status === 'revision' || status === 'error';

/**
 * Encola la reproducción de una versión guardada de la pieza: su plan final con sus insumos, sin Claude ni selección
 * nueva. Va como producción con destino, la versión: corre desde revisión o error como cualquier producción.
 */
export function reproduceVersion(ctx: Context, id: string, iteration: number): Job {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.cleaned_at) throw new LifecycleError(`La pieza terminó y el ${item.cleaned_at.slice(0, 10)} se borraron sus insumos: sus versiones ya no se reproducen.`, 409);
  if (!canReproduce(item)) throw new LifecycleError('Solo se reproduce una versión de una pieza en revisión o en error.', 409);
  const version = ctx.store.listItemVersions(id).find((entry) => entry.iteration === iteration);
  if (!version || (!version.insumos && !ownFiles(ctx, version))) throw new LifecycleError(`La pieza no tiene la versión ${iteration} con sus insumos.`, 404);
  const job = queueRun(ctx, 'produce', item, iteration);
  // Tras un fallo, lo anotado era el pedido que se deja atrás: si queda, vuelve en la siguiente corrección.
  if (job && item.status === 'error') ctx.store.updateItem(id, { annotations: [] });
  if (!job) throw new LifecycleError('Ya hay una ejecución en curso para esta pieza.', 400);
  return job;
}

/** Si la pieza está en un estado desde el que se puede repetir esa ejecución. */
export const canRerun = (job: Job, item: Item): boolean => item.status === 'error' || (isPieceAction(job.action) && RUNNABLE_FROM[job.action].includes(item.status));

/** Repite una ejecución que terminó, falló o se detuvo, con el mismo alcance. */
export function rerun(ctx: Context, job: Job): Job {
  if (job.status === 'queued' || job.status === 'running') throw new LifecycleError('La ejecución sigue en curso.', 409);
  if (job.action === 'produce' && typeof job.target === 'number' && job.item_id) return reproduceVersion(ctx, job.item_id, job.target);
  return requestRun(ctx, job.action, job.item_id);
}

export function requestRun(ctx: Context, action: Action, itemId: string | null): Job {
  if (action === 'plan') return ctx.store.enqueue('plan', agentFor(ctx, 'plan'), null) as Job;
  // El informe lo arma el servidor, sin agente.
  if (action === 'report') return ctx.store.enqueue('report', '', null) as Job;
  if (action === 'describe' || action === 'memoria') {
    const job = ctx.store.enqueue(action, action === 'describe' ? READER : MEMORY_AGENT, null);
    if (!job) throw new LifecycleError(`Ya hay ${action === 'describe' ? 'una lectura de recursos' : 'un orden de la memoria'} en cola.`, 400);
    return job;
  }
  if (action === 'chat' || action === 'encargo' || action === 'montaje' || action === 'video') throw new LifecycleError('Lo que se pidió en el chat se reintenta desde su hilo.', 409);
  const item = itemId ? ctx.store.getItem(itemId) : null;
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (!RUNNABLE_FROM[action].includes(item.status)) {
    throw new LifecycleError('La pieza no está en un estado que permita esta ejecución.', 400);
  }
  const failed = action === 'produce' && item.status === 'error' ? ctx.store.latestJob(item.id) : null;
  // Reintentar una corrección la continúa: producir empezaría otra pieza y dejaría sin aplicar lo que se anotó.
  // Si solo se regeneraba una parte, se repite esa ejecución: avisa que ya no existe y la pieza vuelve a revisión.
  const again = failed?.action === 'revise' && (failed.target !== null || item.annotations.length > 0);
  const job = again ? queueRun(ctx, 'revise', item, item.annotations.length ? null : failed.target) : queueRun(ctx, action, item);
  if (!job) throw new LifecycleError('Ya hay una ejecución en curso para esta pieza.', 400);
  return job;
}

function jobItem(ctx: Context, job: Job): Item | null {
  return job.item_id ? ctx.store.getItem(job.item_id) : null;
}

export function runFinished(ctx: Context, job: Job): void {
  const item = jobItem(ctx, job);
  // Una preproducción que terminó sin aprobarse sola queda esperando a la persona: ya dejó su registro.
  if (!item || !isPieceAction(job.action) || item.status !== RUNNING_STATUS[job.action]) return;
  if (job.action === 'produce' && job.target !== null) {
    ctx.store.addEvent(item.id, 'reproducida', `Versión ${item.iteration} desde la versión ${job.target}`);
  } else if (job.action === 'produce') {
    ctx.store.addEvent(item.id, 'propuesta', `Versión ${item.iteration}`);
  } else if (job.target !== null) {
    // Quedó en cola cuando se regeneraba una parte de la pieza: no hizo nada, y lo anotado espera la corrección.
    ctx.store.addEvent(item.id, 'aviso', `${annotationLabel(job.target)}: regenerar una sola parte ya no existe. La pieza quedó como estaba; pide el cambio en el chat.`);
  } else {
    facts.corrected(ctx, item, item.annotations);
    ctx.store.addEvent(item.id, 'ajustes', annotationList(item.annotations, annotationUnit(item)));
    ctx.store.updateItem(item.id, { annotations: [] });
  }
  enter(ctx, item, 'revision');
}

export function runCancelled(ctx: Context, job: Job): void {
  const item = jobItem(ctx, job);
  if (!item || !isPieceAction(job.action) || item.status !== runningStatus(job.action, item)) return;
  // Volver atrás no dispara automatizaciones: si no, entrar a idea encolaría otra producción y desharía la cancelación.
  // Sin versión, la pieza vuelve a su preproducción si tiene una, sin aprobar: producirla pide aprobarla otra vez.
  const back: Status = job.action === 'produce' && item.iteration === 0 ? (item.spec ? 'preproduccion' : 'idea') : 'revision';
  if (item.iteration === 0) ctx.store.updateItem(item.id, { approved_at: null, insumos: null });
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

/** Con un solo canal el texto queda como antes; con varios dice de qué canal habla. */
function about(ctx: Context, item: Item, publication: Publication, text: string): string {
  return ctx.store.listPublications(item.id).length > 1 ? `${channels.where(ctx, publication)}: ${text}` : text;
}

/** `result` lleva `at` si se supo después de enviarla. */
function publicationDone(ctx: Context, item: Item, publication: Publication, result: { id: string | null; permalink: string | null; warning?: string; at?: string }, account?: string): void {
  ctx.store.updatePublication(item.id, publication.profile_id, publication.network, {
    status: 'publicada',
    permalink: result.permalink,
    external_id: result.id,
    error: null,
  }, account, result.at);
  ctx.store.addEvent(item.id, 'publicada', about(ctx, item, publication, result.permalink ?? result.id ?? 'Sin enlace'));
  if (result.warning) {
    ctx.store.addEvent(item.id, 'aviso', about(ctx, item, publication, result.warning));
    ctx.log.error(`${publication.network}.aviso`, `Se publicó "${item.title}" en ${channels.where(ctx, publication)} con un problema: ${result.warning}`, {
      item_id: item.id,
    });
  }
}

/** Se le pidió a la red y no se sabe si salió: se averigua antes de poder repetirla. */
function publicationUncertain(ctx: Context, item: Item, publication: Publication, error: string): void {
  const where = channels.where(ctx, publication);
  ctx.log.error(`${publication.network}.incierta`, `No se sabe si salió "${item.title}" en ${where}: ${error}`, { item_id: item.id });
  ctx.store.addEvent(item.id, 'aviso', about(ctx, item, publication, `${error} No se sabe si salió.`));
  ctx.store.updatePublication(item.id, publication.profile_id, publication.network, { status: 'por-comprobar', error });
}

function publicationFailed(ctx: Context, item: Item, publication: Publication, error: string): void {
  ctx.log.error(`${publication.network}.publicar`, `No se publicó "${item.title}" en ${channels.where(ctx, publication)}: ${error}`, {
    item_id: item.id,
  });
  ctx.store.addEvent(item.id, 'error', about(ctx, item, publication, error));
  ctx.store.updatePublication(item.id, publication.profile_id, publication.network, { status: 'error', error });
}

/** El canal de la publicación no está conectado: queda esperando reconexión, con un aviso la primera vez. */
function publicationWaiting(ctx: Context, item: Item, publication: Publication): void {
  ctx.store.updatePublication(item.id, publication.profile_id, publication.network, { status: 'esperando-reconexion' });
  if (publication.status === 'esperando-reconexion') return;
  const text = `El canal ${channels.where(ctx, publication)} está desconectado: la publicación espera a que se reconecte.`;
  ctx.log.error(`${publication.network}.reconexion`, `"${item.title}": ${text}`, { item_id: item.id });
  ctx.store.addEvent(item.id, 'aviso', text);
}

/**
 * La pieza sigue a sus publicaciones: publicada cuando todas lo están, en error si alguna falló o no se sabe si salió. Si alguna
 * espera reconexión, la pieza vuelve a aprobada para salir cuando su canal se reconecte.
 */
function settle(ctx: Context, item: Item): void {
  const publications = ctx.store.listPublications(item.id);
  const failed = publications.filter(isUnresolved);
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
 * token ya no sirve, la publicación queda esperando reconexión y los demás canales siguen su curso. Antes averigua lo que
 * se envió sin respuesta.
 */
export async function publishDue(ctx: Context): Promise<void> {
  const unanswered = ctx.store.uncertainPublications();
  if (unanswered.length) await checkUncertain(ctx, unanswered);
  const now = ctx.now();
  const until = now.toISOString();
  const media = mediaFolder(ctx.config);
  for (const { id } of ctx.store.scheduledUntil('aprobada', until)) {
    const item = ctx.store.getItem(id);
    if (!item || item.status !== 'aprobada' || !item.scheduled_at || item.scheduled_at > until) continue;
    const due: { publication: Publication; channel: Channel }[] = [];
    for (const publication of ctx.store.listPublications(item.id)) {
      if (publication.withdrawn || (publication.status !== 'programada' && publication.status !== 'esperando-reconexion')) continue;
      const channel = channels.connected(ctx, publication.profile_id, publication.network);
      if (channel && !approvedFor(publication, channel.accountId)) {
        ctx.store.updatePublication(item.id, publication.profile_id, publication.network, { withdrawn: true });
        approvalLost(ctx, item, publication, `${channels.where(ctx, publication)} tiene otra cuenta conectada: confirma si sale en ella.`);
      } else if (channel) due.push({ publication, channel });
      else publicationWaiting(ctx, item, publication);
    }
    if (!due.length) continue;
    const stale = isStale({ now: () => now }, item);
    const publishing = stale ? item : enter(ctx, item, 'publicando');
    for (const { publication, channel } of due) {
      if (stale) {
        publicationFailed(ctx, item, publication, EXPIRED);
        continue;
      }
      // La salida queda fijada en la publicación: los reintentos y la reconexión envían ese mismo archivo.
      const assets = publication.assets ?? filesFor(publishing, publication);
      let submission: Submission = { at: ctx.now().toISOString(), account: channel.accountId, sent: false, ref: null, checks: 0 };
      const note = (patch: PublicationPatch) => ctx.store.updatePublication(item.id, publication.profile_id, publication.network, { ...patch, submission });
      note({ status: 'publicando', attempts: publication.attempts + 1, assets });
      try {
        if (!ctx.store.getItem(item.id)) break;
        // Lo aprobado antes de #296 no trae su PDF: se hace aquí y desde entonces es el que se reintenta.
        const document = publication.document ?? documentToSend(ctx, publishing, publication, assets);
        if (document !== publication.document) note({ document });
        const result = await ctx.networks[publication.network].publish(channel, {
          format: formatIn(publishing, publication),
          title: publishing.title,
          caption: publication.copy,
          firstComment: publication.first_comment,
          mediaUrls: assets.map((asset) => sharedMediaUrl(ctx.config, asset, ctx.now())),
          files: assets.map(media.path),
          ...(document && { document: documentBytes(ctx, document) }),
        }, (ref) => {
          // La borraron mientras se subía el archivo: todavía se puede no publicar.
          if (!ctx.store.getItem(item.id)) throw new Error('La pieza se borró antes de enviarla.');
          submission = { ...submission, at: ctx.now().toISOString(), sent: true, ref };
          note({});
        });
        publicationDone(ctx, publishing, publication, result, channel.accountId);
      } catch (error) {
        if (error instanceof ChannelDisconnected) {
          ctx.store.disconnectChannel(publication.profile_id, publication.network, channel.token);
          publicationWaiting(ctx, publishing, publication);
        } else if (error instanceof NoAnswer && submission.sent) {
          publicationUncertain(ctx, publishing, publication, message(error));
        } else {
          publicationFailed(ctx, publishing, publication, message(error));
        }
      }
    }
    const current = ctx.store.getItem(item.id);
    if (current) settle(ctx, current);
  }
  // Un video se limpia al confirmarse su último destino; aquí se retoma también la limpieza que quedó cortada.
  purgeFinished(ctx, ctx.store.listItems({ status: 'publicada' }).filter((item) => durationKey(item) !== null));
}

const EXPIRED = 'La fecha venció hace más de 24 horas. Prográmala otra vez.';
const UNCERTAIN = 'Todavía no se sabe si salió en ese canal. Compruébalo antes de repetirla.';

/**
 * Vuelve a programar una publicación que falló, sin tocar las demás: los canales donde la pieza ya salió no
 * se publican de nuevo. Si la pieza estaba en error vuelve a aprobada para que el programador la tome. Repetirlo mientras
 * espera su turno o está saliendo no cambia nada.
 */
export function retryPublication(ctx: Context, id: string, profile: string, network: Network): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  const publication = publicationOf(ctx, id, profile, network);
  if (publication.status === 'publicando' || (publication.status === 'programada' && item.status === 'aprobada' && !publication.withdrawn)) return item;
  if (publication.status === 'por-comprobar') throw new LifecycleError(UNCERTAIN, 409);
  if (publication.status !== 'error' && recoveryOf(ctx, item, publication) !== 'reintentar') throw new LifecycleError('Solo se reintenta una publicación que no salió.', 409);
  if (isStale(ctx, item)) throw new LifecycleError(EXPIRED, 409);
  const { text, file } = destinationProblems(ctx, item, publication, publication);
  const problem = text.join(' ') || file[0];
  if (problem) throw new LifecycleError(problem, 409);
  // Con otro video elegido, reintentar sacaría el que ya no quiere: se confirma en su tarjeta.
  if (item.final_file && publication.assets && publication.assets.join() !== filesFor(item, publication).join()) {
    throw new LifecycleError('Cambió el video de ese destino. Confírmalo en su tarjeta del chat para que salga.', 409);
  }
  // Reintentar es decidir que salga con el texto de ahora.
  ctx.store.updatePublication(id, profile, network, { status: 'programada', error: null, withdrawn: false });
  ctx.store.addEvent(id, 'reintento', channels.where(ctx, publication));
  if (item.status === 'error') {
    ctx.store.addEvent(id, 'estado', 'error → aprobada');
    enter(ctx, item, 'aprobada');
  }
  return ctx.store.getItem(id) as Item;
}

/** Le pregunta a la red, a su ritmo, por cada envío del que no llegó la respuesta. */
async function checkUncertain(ctx: Context, unanswered: ReturnType<Context['store']['uncertainPublications']>): Promise<void> {
  for (const { item_id, profile_id, network } of unanswered) {
    const item = ctx.store.getItem(item_id);
    if (!item || busy(ctx, item_id)) continue;
    const publication = publicationOf(ctx, item_id, profile_id, network);
    const { submission } = publication;
    if (!submission || recoveryOf(ctx, item, publication) !== 'comprobar') continue;
    if (ctx.now().getTime() < Date.parse(submission.at) + CHECK_MINUTES[submission.checks] * 60_000) continue;
    await checkPublication(ctx, item, publication, submission);
  }
}

/** Averigua en la red si salió un envío y deja el destino como está allá. No publica nada. `asked`: lo pidió la persona, y no gasta las veces que se pregunta sola. */
async function checkPublication(ctx: Context, item: Item, publication: Publication, submission: Submission, asked = false): Promise<void> {
  const { profile_id, network, copy, first_comment } = publication;
  const channel = channels.connected(ctx, profile_id, network) as Channel;
  const format = formatIn(item, publication);
  let found: Found | null = null;
  try {
    found = await ctx.networks[network].find(channel, { at: submission.at, ref: submission.ref, format, caption: copy });
  } catch (error) {
    if (error instanceof ChannelDisconnected) {
      ctx.store.disconnectChannel(profile_id, network, channel.token);
      return;
    }
    ctx.log.error(`${network}.comprobar`, `No se pudo comprobar "${item.title}" en ${channels.where(ctx, publication)}: ${message(error)}`, { item_id: item.id });
  }
  // Mientras la red contestaba se pudo resolver por otro lado.
  const now = ctx.store.listPublications(item.id).find((entry) => entry.profile_id === profile_id && entry.network === network);
  if (now?.status !== 'por-comprobar' || now.submission?.at !== submission.at) return;
  if (found?.state === 'salio') {
    const warning = first_comment.trim() && format !== 'story' ? 'No se sabe si alcanzó a salir el primer comentario.' : undefined;
    publicationDone(ctx, item, publication, { ...found, warning, at: submission.at }, submission.account);
  } else if (found?.state === 'no-salio' && ctx.now().getTime() - Date.parse(submission.at) >= ANSWER_MS) {
    publicationFailed(ctx, item, publication, `${NETWORK_LABEL[network]} no la publicó: no salió.`);
  } else {
    ctx.store.updatePublication(item.id, profile_id, network, {
      submission: { ...submission, checks: asked ? Math.max(submission.checks, 1) : submission.checks + 1, ...(found?.state === 'ilegible' && { unreadable: true as const }) },
    });
    return;
  }
  resolved(ctx, item.id);
}

/** Ya se sabe qué pasó con un destino: la pieza lo sigue, salvo que esté esperando otro o la persona la esté cambiando. */
function resolved(ctx: Context, id: string): void {
  const item = ctx.store.getItem(id);
  if (!item) return;
  const publications = ctx.store.listPublications(id);
  const out = publications.every(({ status }) => status === 'publicada');
  const waiting = publications.some(({ status }) => status === 'programada' || status === 'esperando-reconexion' || status === 'publicando');
  if (out || item.status === 'error' || (item.status === 'aprobada' && !waiting)) settle(ctx, item);
}

/** La persona pide averiguar ahora si salió un envío sin respuesta. */
export async function checkNow(ctx: Context, id: string, profile: string, network: Network): Promise<Item> {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  const publication = publicationOf(ctx, id, profile, network);
  if (publication.status !== 'por-comprobar') return item;
  if (!publication.submission || recoveryOf(ctx, item, publication) !== 'comprobar') {
    throw new LifecycleError('Desde aquí no se puede comprobar ahora si salió en ese canal.', 409);
  }
  await checkPublication(ctx, item, publication, publication.submission, true);
  return ctx.store.getItem(id) ?? item;
}

/** La persona miró la cuenta y dice si salió, porque la red no deja comprobarlo desde aquí. */
export function decideOutcome(ctx: Context, id: string, profile: string, network: Network, sent: boolean): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  const publication = publicationOf(ctx, id, profile, network);
  if (publication.status === (sent ? 'publicada' : 'error')) return item;
  if (recoveryOf(ctx, item, publication) !== 'decidir') throw new LifecycleError('Ese destino no espera que digas si salió.', 409);
  const { submission } = publication;
  if (sent) publicationDone(ctx, item, publication, { id: null, permalink: null, at: submission?.at }, submission?.account);
  else publicationFailed(ctx, item, publication, 'No salió, según lo que viste en la cuenta.');
  resolved(ctx, id);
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
        profile_id: profile.id,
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
  if (!allowed(item, busy(ctx, id)).content) throw new LifecycleError(`La pieza está en ${item.status}; no se cambian sus canales.`, 409);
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
export function activateChannel(ctx: Context, id: string, profile: string, network: Network, format?: Format): Item {
  const item = channelsEditable(ctx, id);
  if (ctx.store.listPublications(id).some((entry) => entry.profile_id === profile && entry.network === network)) return item;
  const owner = ctx.store.getProfile(item.profile_id);
  const target = ctx.store.getProfile(profile);
  if (!owner || !target) throw new LifecycleError('No existe ese perfil.', 404);
  const refused = channels.refusal(ctx, owner, { profile_id: profile, network }, format ?? item.format);
  if (refused) throw new LifecycleError(refused, 409);
  ctx.store.addPublication(id, profile, network);
  // Lo que se suma a una pieza ya aprobada lleva la misma salida que sus demás destinos, pero nadie lo confirmó todavía.
  if (item.status === 'aprobada' || item.status === 'error') ctx.store.updatePublication(id, profile, network, { assets: filesFor(item, { profile_id: profile, network }), withdrawn: true });
  ctx.store.addEvent(id, 'canal', `Sale también en ${target.name} en ${NETWORK_LABEL[network]}`);
  return item;
}

/** Desactiva la pieza en un canal donde todavía no salió; siempre le queda al menos uno. */
export function deactivateChannel(ctx: Context, id: string, profile: string, network: Network): Item {
  const item = channelsEditable(ctx, id);
  const publication = publicationOf(ctx, id, profile, network);
  if (isSent(publication)) {
    throw new LifecycleError(publication.status === 'por-comprobar' ? UNCERTAIN : 'La pieza ya salió en ese canal.', 409);
  }
  if (ctx.store.listPublications(id).length === 1) throw new LifecycleError('La pieza necesita al menos un canal.', 409);
  ctx.store.removePublication(id, profile, network);
  ctx.store.addEvent(id, 'canal', `Ya no sale en ${channels.where(ctx, publication)}`);
  // La versión del video era para ese destino: si vuelve, empieza con el original.
  const { [channelId(publication)]: dropped, ...versions } = item.final_file?.versions ?? {};
  const making = item.final_file?.making;
  const waiting = making?.channels.filter((channel) => channel !== channelId(publication)) ?? [];
  if (dropped || making) updateFile(ctx, id, { versions, making: making && waiting.length ? { ...making, channels: waiting } : undefined });
  // Si lo que se quitó era lo único que faltaba o fallaba, la pieza deja de esperarlo.
  const published = ctx.store.listPublications(id).every(({ status }) => status === 'publicada');
  if (published || (item.status === 'error' && publication.status === 'error')) settle(ctx, item);
  return ctx.store.getItem(id) as Item;
}

export { isSent };

/** Si lo que saldría por ese canal está aprobado. Una pieza en error lo está si falló al publicarse, no al producirse. */
export const isApproved = (item: Item, { withdrawn, assets }: Publication) =>
  !withdrawn && (item.status === 'aprobada' || (item.status === 'error' && assets !== null));

/** El canal de la pieza cuyo texto se cambia: lo que ya salió conserva el texto con que salió. */
function copyEditable(ctx: Context, id: string, profile: string, network: Network): { item: Item; publication: Publication } {
  const item = channelsEditable(ctx, id);
  const publication = publicationOf(ctx, id, profile, network);
  if (isSent(publication)) throw new LifecycleError(`${channels.where(ctx, publication)} ${sentNotice(publication)}: su texto no cambia.`, 409);
  return { item, publication };
}

/** Un destino perdió su aprobación y no sale. Si ningún otro aprobado queda por salir, la pieza vuelve a revisión. */
function approvalLost(ctx: Context, item: Item, publication: Publication, reason: string): Item {
  ctx.store.addEvent(item.id, 'aviso', reason);
  const others = ctx.store.listPublications(item.id).some((entry) => isSent(entry) || !entry.withdrawn);
  if (item.status !== 'aprobada' || others) return item;
  ctx.store.addEvent(item.id, 'estado', 'aprobada → revision');
  return enter(ctx, item, 'revision');
}

/** Un destino deja de estar aprobado porque cambió lo que saldría por él. Los demás conservan su aprobación. */
export function withdraw(ctx: Context, id: string, { profile_id, network }: ChannelKey, reason: string): void {
  const { item, publication } = copyEditable(ctx, id, profile_id, network);
  if (!isApproved(item, publication)) return;
  ctx.store.updatePublication(id, profile_id, network, { withdrawn: true });
  approvalLost(ctx, item, publication, about(ctx, item, publication, reason));
}

/** Pone una versión como texto de trabajo de un canal; los demás no cambian. Si estaba aprobado, deja de estarlo. */
function useCopy(ctx: Context, item: Item, publication: Publication, number: number): Item {
  const approved = isApproved(item, publication);
  ctx.store.copies.use(publication, number, approved);
  return approved ? approvalLost(ctx, item, publication, about(ctx, item, publication, 'El texto cambió y perdió su aprobación.')) : item;
}

export const COPY_CHANGED = 'El texto cambió mientras lo mirabas. Revisa el actual.';

/** Lo que estaba en uso para quien escribe. Lo guardado antes de tener revisiones solo sabe el número de versión. */
type Seen = { revision?: number; working?: number | null };
const unchanged = (publication: Publication, { revision, working }: Seen) =>
  revision === undefined ? publication.copy_version === working : publication.revision === revision;

/**
 * Guarda el copy y el primer comentario que escribió la persona en un canal. Lo que sigue escribiendo va a la misma
 * versión; un texto aprobado, o del agente, queda como estaba y el cambio abre otra. `expected` es la revisión que veía:
 * si ya es otra, no escribe nada. Sin ella se escribe sobre lo que haya. Con `keep`, lo que estaba en uso no se reescribe:
 * queda como estaba, para poder volver.
 */
export function editPublication(ctx: Context, id: string, profile: string, network: Network, text: Partial<CopyText>, expected?: number, keep = false): Item {
  return ctx.store.atomic(() => {
    const { item, publication } = copyEditable(ctx, id, profile, network);
    const { copy, first_comment, copy_version } = { ...publication, ...text };
    // Repetir una escritura que ya entró no es un conflicto.
    if (copy === publication.copy && first_comment === publication.first_comment) return item;
    if (expected !== undefined && publication.revision !== expected) throw new LifecycleError(COPY_CHANGED, 409);
    const current = copy_version === null ? null : ctx.store.copies.find(publication, copy_version);
    const approved = isApproved(item, publication);
    if (!keep && current?.author === 'persona' && !approved && !ctx.store.copies.continued(publication, current.number)) {
      ctx.store.copies.rewrite(publication, current.number, { copy, first_comment });
      return item;
    }
    const number = ctx.store.copies.add(publication, { copy, first_comment, base: copy_version, author: 'persona', request: '', assignment_id: null });
    return useCopy(ctx, item, publication, number);
  });
}

/** Guarda un texto completo como versión nueva de un canal. Sin `use`, queda aparte y no cambia lo que estaba en uso. */
export function writeCopy(
  ctx: Context,
  id: string,
  { profile_id, network }: ChannelKey,
  text: CopyText,
  origin: Pick<CopyVersion, 'author' | 'request' | 'assignment_id'> & { figures?: Figure[] },
  use = true,
): Item {
  return ctx.store.atomic(() => {
    const { item, publication } = copyEditable(ctx, id, profile_id, network);
    const number = ctx.store.copies.add(publication, { ...text, ...origin, base: publication.copy_version });
    return use ? useCopy(ctx, item, publication, number) : item;
  });
}

/** La versión de la que parte una corrección, comprobada. Sin `number`, la que está en uso. */
export function copyToCorrect(ctx: Context, id: string, profile: string, network: Network, number: number | null) {
  const { item, publication } = copyEditable(ctx, id, profile, network);
  const base = ctx.store.copies.find(publication, number ?? publication.copy_version ?? 0);
  if (!base) throw new LifecycleError(number ? 'Esa versión del texto ya no está.' : 'Ese canal todavía no tiene texto.', 404);
  return { item, publication, base };
}

/**
 * Guarda la versión que escribió el agente a partir de otra. Queda en uso si lo que estaba en uso al pedirla sigue ahí;
 * si el texto cambió entretanto, se guarda aparte y no pisa nada.
 */
export function correctCopy(
  ctx: Context,
  target: NonNullable<Assignment['target']>,
  text: CopyText,
  origin: Pick<CopyVersion, 'request' | 'assignment_id'> & { figures?: Figure[] },
): Item {
  return ctx.store.atomic(() => {
    const { item, publication, base } = copyToCorrect(ctx, target.item_id, target.profile_id, target.network, target.number);
    const number = ctx.store.copies.add(publication, { ...text, ...origin, base: base.number, author: 'agente' });
    return unchanged(publication, target) ? useCopy(ctx, item, publication, number) : item;
  });
}

/** Vuelve a una versión guardada del texto de un canal, si lo que veía quien lo pidió sigue en uso. */
export function restoreCopy(ctx: Context, id: string, profile: string, network: Network, number: number, seen: Seen): Item {
  return ctx.store.atomic(() => {
    const { item, publication } = copyToCorrect(ctx, id, profile, network, number);
    if (publication.copy_version === number) return item;
    if (!unchanged(publication, seen)) throw new LifecycleError(COPY_CHANGED, 409);
    ctx.store.addEvent(id, 'copy', about(ctx, item, publication, `Vuelve a la versión ${number} del texto`));
    return useCopy(ctx, item, publication, number);
  });
}

/** Guarda un texto ya escrito como pieza: nace en revisión, con la primera versión de cada canal. */
export function createText(ctx: Context, input: ItemSeed, channels: ChannelKey[], text: CopyText & { figures?: Figure[] }, assignment_id: string): Item {
  const { id } = ctx.store.createItem({ ...input, format: 'texto' }, channels);
  const spec: Spec = { template: '', slides: [], script: '' };
  const item = ctx.store.updateItem(id, { spec, iteration: 1 });
  ctx.store.addItemVersion(id, { iteration: 1, spec, insumos: null, music_id: null, replay: null });
  for (const publication of ctx.store.listPublications(id)) {
    ctx.store.copies.use(publication, ctx.store.copies.add(publication, { ...text, base: null, author: 'agente', request: '', assignment_id }), false);
  }
  return enter(ctx, item, 'revision');
}

/** Borra las hojas de escenas que el motor de video anterior dejó de la pieza. */
const discardSketches = (ctx: Pick<Context, 'config'>, id: string) => rmSync(join(ctx.config.dataDir, 'bocetos', id), { recursive: true, force: true });

/**
 * Lo que dejó a medias el motor de video anterior. Una pieza que esperaba la revisión de su boceto ya está aprobada: se
 * produce con la composición en carpeta y, si le faltan las skills, queda en error con cómo recuperarla. Un cambio de
 * música pendiente pasa a ser una anotación general con el título del tema.
 */
function resumeOldVideos(ctx: Context): void {
  for (const item of ctx.store.listItems()) {
    if (!item.annotations.some(({ target }) => (target as string) === 'musica')) continue;
    ctx.store.updateItem(item.id, {
      annotations: item.annotations.map((annotation) => ((annotation.target as string) === 'musica'
        ? { target: 'general', text: `Cambia la música por «${ctx.store.getMusic(annotation.text)?.title ?? annotation.text}».` }
        : annotation)),
    });
  }
  for (const item of ctx.store.listItems({ status: 'produciendo' })) {
    if (!item.spec || !('sketch' in item.spec)) continue;
    const { sketch: _, ...spec } = item.spec as Spec & { sketch?: unknown };
    const updated = ctx.store.updateItem(item.id, { spec });
    if (busy(ctx, item.id)) continue;
    try {
      queueRun(ctx, 'produce', updated);
    } catch (error) {
      enter(ctx, updated, 'error', message(error));
    }
  }
}

/** Al arrancar el servidor, deja cada pieza en un estado del que puede salir. */
export function recover(ctx: Context): void {
  resumeOldVideos(ctx);
  // Una pieza con su producción en cola o corriendo está produciendo, aunque se haya encolado sin moverla.
  for (const item of ctx.store.listItems({ status: 'idea' })) {
    const job = ctx.store.latestJob(item.id);
    if (job?.action === 'produce' && (job.status === 'queued' || job.status === 'running')) {
      ctx.store.setStatus(item.id, runningStatus('produce', item), null);
    }
  }
  // Se cortó a mitad de publicar: solo pudo salir lo que ya se le había pedido a la red.
  for (const item of ctx.store.listItems({ status: 'publicando' })) {
    for (const publication of ctx.store.listPublications(item.id)) {
      if (publication.status !== 'publicando') continue;
      const { profile_id, network, submission, updated_at } = publication;
      if (submission && !submission.sent) {
        publicationFailed(ctx, item, publication, `El servidor se detuvo antes de enviarla a ${NETWORK_LABEL[network]}: no salió.`);
        continue;
      }
      // Lo que salía con una versión de antes no anotó con qué buscarlo.
      if (!submission) ctx.store.updatePublication(item.id, profile_id, network, { submission: { at: updated_at, account: accountOf(ctx, publication) ?? '', sent: true, ref: null, checks: 0 } });
      publicationUncertain(ctx, item, publication, `El servidor se detuvo mientras se publicaba en ${NETWORK_LABEL[network]}.`);
    }
    settle(ctx, item);
  }
}

/**
 * Borra la pieza: cancela su ejecución, y después su fila, su historial, sus medios, sus composiciones, sus hojas de
 * escenas y sus insumos.
 * Todo enseguida: sin fila no hay publicación que reintentar ni versión que restaurar, que es lo que cuida la espera.
 */
export async function remove(ctx: Context, id: string): Promise<void> {
  if (!ctx.store.getItem(id)) return;
  const active = ctx.store.latestJob(id);
  if (active) await ctx.queue.cancel(active.id);
  // Se lee otra vez: cancelar pudo dejarla en otro estado. En una idea sola Claude no propuso nada, y lo publicado no se descarta.
  const item = ctx.store.getItem(id);
  if (item?.spec && item.status !== 'publicada') facts.discarded(ctx, item, 'La persona la borró');
  ctx.store.deleteItem(id);
  mediaFolder(ctx.config).remove(id);
  compositionFolder(ctx.config).remove(id);
  discardSketches(ctx, id);
  borrarInsumos(ctx, { id });
}

/**
 * Limpia las piezas que terminaron, publicadas en todos sus canales: un video enseguida, lo demás pasado
 * `FIN_DE_VIDA_MS`. Corre en el ciclo diario y, para los videos, tras cada pasada del programador. Repetirla no cambia
 * nada, y `cleaned_at` se guarda al final: una limpieza cortada a la mitad se retoma y termina igual.
 */
export function purgeFinished(ctx: Context, items = ctx.store.listItems({ status: 'publicada' })): string[] {
  const cleaned: string[] = [];
  for (const item of items) {
    if (item.status !== 'publicada' || !item.finished_at || item.cleaned_at) continue;
    const video = durationKey(item) !== null;
    if (!video && new Date(item.finished_at).getTime() > ctx.now().getTime() - FIN_DE_VIDA_MS) continue;
    if (ctx.store.listPublications(item.id).some((publication) => publication.status !== 'publicada')) continue;
    if (video && busy(ctx, item.id)) continue;
    try {
      clean(ctx, item, video);
      cleaned.push(item.id);
    } catch (error) {
      // Un archivo en uso no frena a las demás piezas: esta queda sin `cleaned_at` y se reintenta en la pasada siguiente.
      ctx.log.error('limpieza', `No se terminó de limpiar "${item.title}": ${message(error)}`, { item_id: item.id });
    }
  }
  return cleaned;
}

/**
 * Borra los insumos, las hojas de escenas y los medios de la pieza salvo lo que recibió cada destino y lo que usa otra
 * pieza, con sus composiciones. De un video borra además sus versiones. Los registros van antes que los archivos: si se
 * corta, la pieza no ofrece versiones vacías ni busca insumos que ya no están.
 */
function clean(ctx: Context, item: Item, video: boolean): void {
  const media = mediaFolder(ctx.config);
  const publications = ctx.store.listPublications(item.id);
  const received = publications.length ? publications.flatMap((publication) => publication.assets ?? filesFor(item, publication)) : item.assets;
  // Lo que muestra la pieza es algo que salió de verdad: un archivo que ningún destino recibió no se conserva.
  const assets = video && !item.assets.every((asset) => received.includes(asset)) ? (publications[0].assets ?? item.assets) : item.assets;
  const credits = video ? soundCredits(ctx, item, received) : [];
  ctx.store.updateItem(item.id, { insumos: null, assets, ...(item.spec && credits.length ? { spec: { ...item.spec, credits } } : {}) });
  if (video) ctx.store.deleteItemVersions(item.id);
  borrarInsumos(ctx, item);
  discardSketches(ctx, item.id);
  compositionFolder(ctx.config).remove(item.id);
  ctx.store.sessions.forgetPiece(item.id);
  media.keepOnly(item.id, [...assets, ...received, ...publications.flatMap(({ document }) => document ?? []), ...ctx.store.mediaSharedWithOthers(item.id)]);
  ctx.store.updateItem(item.id, { cleaned_at: ctx.now().toISOString() });
  ctx.store.addEvent(
    item.id,
    'limpieza',
    video
      ? 'Se borraron sus versiones, su material y sus archivos intermedios; queda el video que recibió cada destino.'
      : 'Se borraron sus insumos y archivos intermedios; queda el archivo publicado.',
  );
}

/**
 * La procedencia de los sonidos de la pieza y de cada versión que recibió algún destino: un destino pudo salir con una
 * versión anterior y otra música. Lo ya fijado por una limpieza cortada se conserva.
 */
function soundCredits(ctx: Context, item: Item, received: string[]): SoundCredit[] {
  const media = mediaFolder(ctx.config);
  const sent = ctx.store.listItemVersions(item.id).filter(({ iteration }) => received.includes(media.version(item.id, iteration).video));
  const ids = [...sent, item].flatMap(({ spec, music_id }) => [...(spec?.sounds ?? []), ...(music_id ? [music_id] : [])]);
  const credits = new Map((item.spec?.credits ?? []).map((credit) => [credit.id, credit]));
  for (const id of ids) {
    const track = credits.has(id) ? null : ctx.store.getMusic(id);
    if (!track) continue;
    const { title, author, source, license, attribution } = track;
    credits.set(id, { id, title, author, source, license, attribution });
  }
  return [...credits.values()];
}

/**
 * Un archivo que sube la persona: reemplaza los medios de la pieza o se agrega al final. Si ya tenía una versión, queda como
 * la siguiente y la de antes se conserva, para compararlas o volver a ella.
 */
export function attach(ctx: Context, id: string, asset: string, append: boolean): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.final_file) throw new LifecycleError(FINAL, 409);
  const assets = append ? [...item.assets, asset] : [asset];
  const updated = edit(ctx, id, { assets });
  if (!updated.iteration || !updated.spec) {
    ctx.store.addEvent(id, 'archivo', asset);
    return updated;
  }
  const iteration = updated.iteration + 1;
  const { spec, insumos, music_id } = updated;
  ctx.store.addItemVersion(id, { iteration, spec, insumos, music_id, replay: null, assets });
  ctx.store.addEvent(id, 'archivo', `Versión ${iteration} con un archivo propio`);
  return ctx.store.updateItem(id, { iteration });
}

export type Version = {
  music_id?: string | null;
  /** Un copy y un primer comentario por canal activo de la pieza. */
  copies: ChannelCopy[];
  spec: Spec;
  /** Escribe los medios de la versión en `files` y devuelve sus assets. Sin render, la versión conserva los medios actuales. */
  render?: (files: Files) => Promise<string[]>;
  /** La foto de fondo con que se reproduce la versión sin Claude; por defecto, la de la pieza si es una story de foto. */
  replay?: { backdrop?: string };
};

/**
 * Guarda el copy y el primer comentario de cada canal de la respuesta. Un destino ya publicado (o publicándose)
 * conserva el texto con que salió: una versión nueva no cambia lo que ya está en la red. `declared` son las cifras de toda la
 * pieza, para los textos que no traen las suyas.
 */
function saveCopies(ctx: Context, id: string, copies: ChannelCopy[], declared?: Figure[]): void {
  const { copies: versions } = ctx.store;
  const owner = ctx.store.getItem(id)?.profile_id;
  for (const publication of ctx.store.listPublications(id)) {
    const written = copies.find(({ channel }) => channel === `${publication.profile_id}/${publication.network}`);
    if (!written || isSent(publication)) continue;
    const { copy, first_comment } = written;
    if (copy === publication.copy && first_comment === publication.first_comment) continue;
    versions.use(publication, versions.add(publication, { copy, first_comment, base: publication.copy_version, author: 'agente', request: '', assignment_id: null, figures: written.figures ?? (publication.profile_id === owner ? declared : undefined) }), false);
  }
}

/** Las salidas aprobadas que tienen vinculadas las publicaciones de la pieza, con su PDF. */
function publicationAssets(ctx: Context, id: string): string[] {
  return ctx.store.listPublications(id).flatMap(({ assets, document }) => [...(assets ?? []), ...(document ? [document] : [])]);
}

/** Lo que se preparó de un archivo terminado para las redes que no reciben el original. */
const preparedAssets = ({ jpeg, versions = {} }: Partial<FinalFile> = {}): string[] => [...(jpeg ? [jpeg] : []), ...Object.values(versions)].map(({ asset }) => asset);

/** Lo que no se borra al cambiar de versión: lo que tiene cada publicación, lo preparado para una red, y las láminas y los archivos propios de cada versión, para compararlas. */
const keptAssets = (ctx: Context, id: string): string[] =>
  [...publicationAssets(ctx, id), ...preparedAssets(ctx.store.getItem(id)?.final_file ?? {}), ...ctx.store.listItemVersions(id).flatMap(({ assets }) => assets.filter((asset) => !isVideo(asset) || isUpload(asset)))];

/**
 * Guarda la versión siguiente de la pieza. En este orden: renderiza, se detiene si la ejecución
 * se canceló, guarda, y solo entonces borra los medios que ya no usa ninguna versión. Si algo falla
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
    updated = ctx.store.updateItem(item.id, {
      // Las versiones nuevas parten de la propuesta aprobada: nadie la vuelve a escribir.
      spec: { ...version.spec, ...pick(item.spec, 'tomas', 'propuesta') },
      ...(version.music_id !== undefined ? { music_id: version.music_id } : {}),
      assets,
      iteration,
      // La versión queda con los insumos con que se produjo: los de la pieza o, al reproducir, los de la versión.
      insumos: item.insumos,
    });
    // Lo que el plan solo no reproduce queda copiado en los insumos: la foto de la story.
    const backdrop = version.replay?.backdrop ?? (composesOnPhoto(item) && item.footage ? media.path(item.footage) : undefined);
    const replay = updated.insumos && backdrop ? guardarReproduccion(ctx, item, { backdrop }) : null;
    ctx.store.addItemVersion(item.id, { iteration, spec: updated.spec as Spec, insumos: updated.insumos, music_id: updated.music_id, replay, assets });
    saveCopies(ctx, item.id, version.copies, version.spec.figures);
  } catch (error) {
    // Sin guardar, la versión nueva sobra: se borra y la pieza sigue con sus archivos de antes.
    if (version.render) media.prune(item.id, [...item.assets, ...keptAssets(ctx, item.id)]);
    throw error;
  }
  // Los archivos vinculados a una publicación quedan: lo publicado y lo pendiente de reintento siguen enviando su salida.
  if (version.render) media.prune(item.id, [...assets, ...keptAssets(ctx, item.id)]);
  return updated;
}

/**
 * Deja el video grabado de un reel o una story de video listo para editar y devuelve su asset. Solo lo normaliza la
 * primera vez: después la pieza ya apunta al video normalizado y el original se descarta. El video se usa
 * entero: si dura fuera del rango del perfil, la pieza avisa; solo los límites de cada red lo bloquean.
 */
export function normalizeFootage(
  ctx: Context,
  item: Item,
  normalize: (source: string, target: string) => Promise<number>,
): Promise<string> {
  const of = storyMaterial(item) ? 'de la story de video' : `del ${item.format}`;
  return normalizeMaterial(ctx, item, mediaFolder(ctx.config).footage(item.id), normalize, (duration, range) =>
    `El video dura ${duration}, fuera del rango de ${range} ${of}: se usa entero.`);
}

/**
 * Deja la voz en off de un motion nivelada y limpia, y devuelve su asset; como el video grabado, solo la primera
 * vez. La voz define la duración del motion: si sale del rango del perfil, la pieza avisa pero no se corta.
 */
export function normalizeVoice(
  ctx: Context,
  item: Item,
  normalize: (source: string, target: string) => Promise<number>,
): Promise<string> {
  return normalizeMaterial(ctx, item, mediaFolder(ctx.config).voice(item.id), normalize, (duration, range) =>
    `La voz en off dura ${duration}, fuera del rango de ${range} del ${item.format}: se usa entera.`);
}

/** Normaliza el material grabado de la pieza en `target` y avisa con `warning` si dura fuera del rango de su formato. */
async function normalizeMaterial(
  ctx: Context,
  item: Item,
  target: string,
  normalize: (source: string, target: string) => Promise<number>,
  warning: (duration: string, range: string) => string,
): Promise<string> {
  if (item.footage === target) return target;
  const media = mediaFolder(ctx.config);
  const seconds = await media.normalizeFootage(item.id, item.footage, normalize, target);
  ctx.store.updateItem(item.id, { footage: target });
  const range = exceededRange(ctx, item, seconds);
  if (range) {
    ctx.store.addEvent(item.id, 'aviso', warning(`${decimal(Math.round(seconds * 10) / 10)} s`, `${decimal(range.min)} a ${decimal(range.max)} s`));
  }
  media.discard(item.footage);
  return target;
}

/**
 * Guarda el video grabado de un reel o una story de video. Si la pieza aprobada lo esperaba (o ya tiene una versión) se
 * produce con él; antes de aprobar solo se guarda, salvo que falte el guion: entonces se escribe a partir de lo grabado.
 */
export const replaceFootage = (ctx: Context, id: string, receive: () => Promise<StagedRecording>): Promise<Item> =>
  receiveRecording(ctx, id, 'video', receive);

/**
 * Guarda la voz en off de un motion con voz. Si la pieza aprobada la esperaba (o ya tiene una versión) se produce
 * con ella; antes de aprobar solo se guarda: el guion que leyó la persona no se vuelve a escribir.
 */
export const replaceVoice = (ctx: Context, id: string, receive: () => Promise<StagedRecording>): Promise<Item> =>
  receiveRecording(ctx, id, 'voz', receive);

/** Si la pieza quedó sin avanzar: entonces la misma grabación, otra vez, la retoma. */
export const stalled = (ctx: Context, item: Item): boolean =>
  !busy(ctx, item.id) && (['idea', 'error', 'esperando-material'].includes(item.status) || (item.status === 'preproduccion' && !item.spec));

async function receiveRecording(ctx: Context, id: string, need: 'video' | 'voz', receive: () => Promise<StagedRecording>): Promise<Item> {
  recordingTarget(ctx, id, need);
  // La carga puede tardar. Antes de interrumpir nada se valida y se compara con la grabación que hay al terminar.
  const recording = await receive();
  try {
    const current = recordingTarget(ctx, id, need);
    if (!stalled(ctx, current) && recording.sameAs(current.footage)) return current;
    return await replaceRecording(ctx, id, need, recording.save);
  } finally {
    recording.discard();
  }
}

const pickApproval = ({ approved_at, insumos }: Item) => ({ approved_at, insumos });

const RECORDING_REFUSAL: Record<'video' | 'voz', string> = {
  video: 'Solo un reel o una story de video admiten video grabado.',
  voz: 'Solo un motion con voz admite voz en off.',
};

function recordingTarget(ctx: Context, id: string, need: 'video' | 'voz'): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.final_file) throw new LifecycleError(FINAL, 409);
  if (materialNeed(item) !== need) throw new LifecycleError(RECORDING_REFUSAL[need], 400);
  if (DATE_LOCKED.includes(item.status)) throw new LifecycleError('La pieza ya se publicó.', 409);
  return item;
}

async function replaceRecording(ctx: Context, id: string, need: 'video' | 'voz', save: () => string): Promise<Item> {
  const item = recordingTarget(ctx, id, need);
  const active = ctx.store.latestJob(id);
  const interrupted = active?.status === 'queued' || active?.status === 'running';
  if (interrupted) await ctx.queue.cancel(active.id);
  const footage = save();
  // Cambiar la grabación mientras se producía no deshace lo que la persona aprobó.
  const approval = interrupted && !preproducing(item) ? pickApproval(item) : {};
  ctx.store.updateItem(id, { footage, ...approval });
  ctx.store.addEvent(id, 'material', MATERIAL_EVENT[need]);
  // Con el material que esperaba, la pieza aprobada pasa a producirse sola.
  const current = ctx.store.getItem(id);
  // La propuesta ya escrita, con lo que corrigió la persona, no se reescribe por la grabación; la interrumpida se retoma.
  const pending = current && (interrupted || !preproducing(current) || (need === 'video' && !current.spec));
  const runnable = pending && RUNNABLE_FROM.produce.includes(current.status);
  if (current && (runnable || current.status === 'esperando-material')) {
    tryQueueRun(ctx, 'produce', current);
  }
  return ctx.store.getItem(id) as Item;
}

/** Los estados en que la pieza ya tiene una composición que la foto nueva obliga a rehacer. */
const RECOMPOSE_FROM: Status[] = ['revision', 'ajustes', 'aprobada'];

/**
 * Si una foto nueva obliga a rehacer la pieza. También una story cuya corrección falló: la foto pudo ser la causa. Si lo
 * que falló fue el envío no, porque hay una imagen aprobada esperando.
 */
const recomposes = (ctx: Context, item: Item): boolean =>
  RECOMPOSE_FROM.includes(item.status) ||
  (composesOnPhoto(item) && item.iteration > 0 && item.status === 'error' && ctx.store.latestJob(item.id)?.status === 'failed' &&
    !ctx.store.listPublications(item.id).some(isUnresolved));

/**
 * Guarda la foto de fondo de un post o de una story como material de la pieza. A diferencia del video grabado no cancela
 * nada: con una ejecución en curso o en cola la foto cambiaría a mitad de la composición, así que se rechaza.
 * Una pieza ya producida pasa a ajustes con la anotación automática para que el revisor la recomponga (`recomposes`); en
 * idea la foto solo se guarda.
 */
export async function replaceBackdrop(ctx: Context, id: string, write: () => Promise<string>): Promise<Item> {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (!takesBackdrop(item)) throw new LifecycleError('Solo un post o una story de foto admiten foto de fondo.', 400);
  if (DATE_LOCKED.includes(item.status)) throw new LifecycleError('La pieza ya se publicó.', 409);
  const active = ctx.store.latestJob(id);
  if (active?.status === 'queued' || active?.status === 'running') {
    throw new LifecycleError('La pieza se está produciendo: sube la foto cuando termine.', 409);
  }
  const footage = await write();
  const current = ctx.store.getItem(id) ?? item;
  const recompose = recomposes(ctx, current);
  const annotated = current.annotations.some(isRecompose);
  const saved = ctx.store.updateItem(
    id,
    recompose && !annotated ? { footage, annotations: [...current.annotations, RECOMPOSE] } : { footage },
  );
  ctx.store.addEvent(id, 'material', 'Foto de fondo subida');
  // Con la foto que esperaba, la story aprobada pasa a producirse sola.
  if (saved.status === 'esperando-material') {
    tryQueueRun(ctx, 'produce', saved);
    return ctx.store.getItem(id) as Item;
  }
  if (recompose) {
    // Como pedir ajustes, pero también desde aprobada: la foto nueva invalida la composición aprobada.
    if (saved.status !== 'ajustes') ctx.store.addEvent(id, 'estado', `${saved.status} → ajustes`);
    tryQueueRun(ctx, 'revise', saved);
  }
  return ctx.store.getItem(id) as Item;
}

/** La pieza vuelve a la foto con que se hizo la versión recuperada: la siguiente corrección se compone sobre ella. */
export async function restoreBackdrop(ctx: Context, id: string, file: string): Promise<void> {
  ctx.store.updateItem(id, { footage: await mediaFolder(ctx.config).copyBackdrop(id, file) });
}

/** Solo las claves de `spec` que tiene, para llevarlas a la versión siguiente. */
function pick<K extends keyof Spec>(spec: Spec | null, ...keys: K[]): Partial<Pick<Spec, K>> {
  return Object.fromEntries(keys.filter((key) => spec?.[key] !== undefined).map((key) => [key, spec?.[key]])) as Partial<Pick<Spec, K>>;
}
