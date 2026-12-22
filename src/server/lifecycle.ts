import * as automations from './automations.ts';
import type { Context } from './context.ts';
import type { ItemPatch, ItemSeed } from './db.ts';
import {
  type Action,
  AWAITING_APPROVAL,
  awaitingApproval,
  isVisual,
  type ChannelCopy,
  DAY_MS,
  FIN_DE_VIDA_MS,
  type Allowed,
  carriesMusic,
  type Channel,
  type ChannelKey,
  beatSeconds,
  decimal,
  durationKey,
  formatsFor,
  guionRules,
  missingMaterial,
  preproductionRequired,
  type Range,
  SISTEMA_DE_VIDEO,
  type Slide,
  withTargetSeconds,
  annotationLabel,
  annotationList,
  annotationUnit,
  annotatableParts,
  canActivate,
  type ChannelOption,
  type Format,
  formatFits,
  isConnected,
  type Item,
  type Propuesta,
  type ItemView,
  type Job,
  hasRecordedVideo,
  type Music,
  isNetwork,
  NETWORK_LABEL,
  type Network,
  type Publication,
  isRecompose,
  needLabel,
  normalizeCtaWord,
  RECOMPOSE,
  isPieceAction,
  type PieceAction,
  type RegenerationTarget,
  type Spec,
  type Status,
  templateNeed,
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
  type SkillCategory,
  skillFormat,
  type SkillMode,
  type SkillPreferences,
} from './domain.ts';
import * as channels from './channels.ts';
import * as sounds from './sounds.ts';
import * as seleccion from './seleccion.ts';
import { animationAllowed, animationZone, checkAnimation } from './animacion.ts';
import { type Files, mediaFolder, readBackdrop } from './media.ts';
import { type CompositionJob, storyPhotoHtml } from './render.ts';
import { borrarInsumos, captureInsumos, guardarReproduccion, perfilDePieza } from './insumos.ts';
import * as sketches from './sketch.ts';
import { composesNatively, compositionFolder } from './composicion.ts';
import { proposesComposition } from './preproduccion.ts';
import { ChannelDisconnected, type Published } from './networks.ts';
import type { ReadableStream } from 'node:stream/web';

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
  let updated = ctx.store.setStatus(item.id, status, error);
  // Publicada en todos sus canales, la pieza termina su vida: desde ahí corre la espera antes de limpiarla.
  const finished = status === 'publicada' ? (updated.finished_at ?? ctx.now().toISOString()) : null;
  if (finished !== updated.finished_at) updated = ctx.store.updateItem(item.id, { finished_at: finished });
  // El boceto vive mientras se produce y, si el render final falló, hasta reintentarlo; otra etapa lo descarta.
  if (updated.spec?.sketch && status !== 'produciendo' && status !== 'error') {
    const { sketch: _, ...spec } = updated.spec;
    updated = ctx.store.updateItem(item.id, { spec });
  }
  if (item.status !== status) fireAutomations(ctx, updated);
  return updated;
}

function fireAutomations(ctx: Context, item: Item): void {
  for (const hook of automations.onStatus(ctx.store, item.status)) {
    const current = ctx.store.getItem(item.id);
    if (!current || !RUNNABLE_FROM[hook.action].includes(current.status)) continue;
    // Una idea que espera material de la persona (un reel sin video) no se produce sola: la persona la preproduce.
    if (current.status === 'idea' && missingMaterial(current)) continue;
    // La de preproducción aprueba, no encola: se decide al terminar de preproducir (recordPreproduction).
    if (current.status === 'preproduccion') continue;
    // La del boceto tampoco encola: se decide al generar la hoja de escenas.
    if (hook.id === 'aprobar-boceto') continue;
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
function missingTemplate(ctx: Pick<Context, 'workspace' | 'config'>, item: Item): string | null {
  // La story de foto no usa plantilla: el productor compone el texto sobre la foto.
  if (item.format !== 'post' && item.format !== 'carrusel') return null;
  const need = templateNeed(item);
  if (perfilDePieza(ctx, item).templatesFor(need).length) return null;
  return `Formato sin plantilla: el perfil ${item.profile_id} no tiene una plantilla para ${needLabel(need)}.`;
}

function agentFor(ctx: Context, action: Action): string {
  const agent = automations.agentFor(ctx.store, action);
  if (!agent) throw new LifecycleError('Sin agente para la acción.', 400);
  return agent;
}

/** Si la preproducción de la pieza lleva propuesta de composición, que la persona aprueba una sola vez. */
const proposes = (ctx: Pick<Context, 'workspace' | 'config'>, item: Item): boolean => proposesComposition(item, perfilDePieza(ctx, item));

/**
 * Si la persona elige la música de la pieza: es de video y su selección de skills no la deja fuera. Una pieza que
 * se compone en carpeta no: el productor dispone el audio con lo que haya en Sonidos.
 */
const withMusic = (ctx: Pick<Context, 'workspace' | 'store' | 'catalog' | 'capabilities' | 'config'>, item: Item): boolean =>
  carriesMusic(item) && !composesNatively(item, perfilDePieza(ctx, item)) && !proposes(ctx, item) && seleccion.pieceSelection(ctx, item).on('musica');

function requireMusic(ctx: Context, item: Item, action: PieceAction) {
  if (!withMusic(ctx, item) || (action === 'produce' && preproducing(item))) return;
  const id = (action === 'revise' && item.annotations.find(a => a.target === 'musica')?.text) || item.music_id;
  if (!id || !ctx.store.getMusic(id)) throw new LifecycleError('Elige la música de la pieza antes de producir.', 409);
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
  requireMusic(ctx, item, action);
  const noTemplate = action === 'produce' ? missingTemplate(ctx, item) : null;
  if (noTemplate) throw new LifecycleError(noTemplate, 400);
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
  const item = ctx.store.createItem({ title: '', format, profile_id: profileId }, channels);
  try {
    ctx.store.updateItem(item.id, { footage: await write(item.id) });
  } catch (error) {
    ctx.store.deleteItem(item.id);
    mediaFolder(ctx.config).remove(item.id);
    throw error;
  }
  ctx.store.addEvent(item.id, 'material', MATERIAL_EVENT[need]);
  ctx.store.enqueue('plan', agent, item.id);
  return ctx.store.setStatus(item.id, 'preproduccion', null);
}

/**
 * Lo que completa el planner por pieza desde el material: los campos y la fecha, el guion (o el texto sobre la
 * foto), la palabra de CTA, un copy por canal y los temas que propone como música.
 */
export type PiecePlan = { fields: ItemPatch; spec: Spec; cta_word: string; copies: ChannelCopy[]; music: string[] };

/** Guarda lo que completó el planner por pieza: la pieza queda en preproducción, lista para que la persona la apruebe. */
export function recordPiecePlan(ctx: Context, item: Item, plan: PiecePlan, signal?: AbortSignal): Item {
  signal?.throwIfAborted();
  const saved = ctx.store.updateItem(item.id, { ...plan.fields, cta_word: plan.cta_word, spec: plan.spec, music_options: plan.music });
  saveCopies(ctx, item.id, plan.copies);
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

/**
 * Deja la preproducción aprobada, con quién la aprobó en el historial y la etapa a la que pasa. Una pieza de video
 * guarda en su plan la selección de skills tal como se aprobó: revisión, boceto y producción parten de ella.
 */
function markApproved(ctx: Context, item: Item, by: string, next?: Status, insumos?: string): Item {
  const skills = proposes(ctx, item) ? null : seleccion.resolvePiece(ctx, item);
  const spec = skills && item.spec ? { ...item.spec, skills } : item.spec;
  const approved = ctx.store.updateItem(item.id, { approved_at: ctx.now().toISOString(), spec, insumos: insumos ?? fixInsumos(ctx, { ...item, spec }) });
  ctx.store.addEvent(item.id, 'aprobacion', `Preproducción aprobada por ${by}`);
  ctx.store.addEvent(item.id, 'estado', `preproduccion → ${next ?? approvedStage(approved)}`);
  return approved;
}

/**
 * Fija los insumos de producción de la pieza y devuelve su huella. Una versión de recurso que la plantilla nombra y el
 * perfil no tiene queda como aviso: no se sustituye por otra.
 */
function fixInsumos(ctx: Context, item: Item): string {
  const { hash, missing } = captureInsumos(ctx, item);
  if (missing.length) {
    ctx.store.addEvent(item.id, 'aviso', `Faltan en el perfil ${missing.map((key) => `recurso:${key}`).join(', ')}: no se sustituyen por otra versión.`);
  }
  return hash;
}

/** La pieza cuya preproducción la persona puede aprobar ahora; si no, por qué no. */
function approvable(ctx: Context, id: string): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.status !== 'preproduccion') throw new LifecycleError(`La pieza está en ${item.status}; solo se aprueba en preproducción.`, 409);
  if (busy(ctx, id)) throw new LifecycleError('La preproducción todavía se está escribiendo.', 409);
  if (!item.spec) throw new LifecycleError('La pieza todavía no tiene una preproducción que aprobar.', 409);
  // Con propuesta de composición no hay nada más que elegir ni aceptar.
  if (proposes(ctx, item)) return item;
  if (withMusic(ctx, item) && !item.music_id) throw new LifecycleError('Elige la música de la pieza antes de aprobar.', 409);
  const choices = seleccion.resolvePiece(ctx, item);
  const skills = seleccion.selectionProblems(choices);
  if (skills.length) throw new LifecycleError(`Revisa las skills antes de aprobar. ${skills.join(' ')}`, 409);
  const { animation } = item.spec;
  if (animation) {
    if ('problem' in animation) throw new LifecycleError(animation.problem + ' Vuelve a los componentes.', 409);
    if (!animation.accepted) throw new LifecycleError('Acepta la animación o vuelve a los componentes antes de aprobar.', 409);
    if (!animationAllowed(choices)) throw new LifecycleError('Las skills elegidas no permiten esta animación. Vuelve a los componentes.', 409);
    try {
      checkAnimation(animation, item.spec.guion?.beats ?? [], animationZone(perfilDePieza(ctx, item), choices));
    } catch (error) {
      throw new LifecycleError((error as Error).message, 409);
    }
  }
  const noTemplate = missingTemplate(ctx, item);
  if (noTemplate) throw new LifecycleError(noTemplate, 400);
  return item;
}

/**
 * La persona aprueba la preproducción: guion, mensaje, copy y campos tal como quedaron. La pieza pasa a la etapa
 * siguiente y, si es producir, se encola la producción, que usa lo aprobado sin escribirlo de nuevo.
 */
export function reviewSketch(ctx: Context, id: string, body: { id?: string; approve?: boolean; annotations?: Item['annotations'] }): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  const sketch = item.spec?.sketch;
  if (item.status !== 'produciendo' || !sketch || sketch.id !== body?.id || sketch.approved || busy(ctx, id)) {
    throw new LifecycleError('El boceto ya no está disponible para revisión.', 409);
  }
  const approved = body.approve === true;
  const notes = body.annotations ?? [];
  if (!Array.isArray(notes) || approved === !!notes.length || notes.some(note =>
    !sketch.scenes.some(scene => scene.number === note?.target) || typeof note.text !== 'string' || !note.text.trim())) {
    throw new LifecycleError('Aprueba el boceto o anota escenas de esta hoja por número.', 400);
  }
  if (!queueRun(ctx, 'produce', item)) throw new LifecycleError('La pieza ya está en cola.', 409);
  if (approved) ctx.store.addEvent(id, 'aprobacion-boceto', 'Boceto aprobado por la persona.');
  else ctx.store.addEvent(id, 'anotacion-boceto', annotationList(notes, 'Escena'));
  return ctx.store.updateItem(id, { spec: { ...item.spec!, sketch: { ...sketch, approved, notes } } });
}

export function approve(ctx: Context, id: string): Item {
  const approved = markApproved(ctx, approvable(ctx, id), 'la persona');
  const next = approvedStage(approved);
  // Aprobar es una orden de la persona: encola aunque la automatización de producir esté apagada.
  if (next !== 'produciendo' || !queueRun(ctx, 'produce', approved)) enter(ctx, approved, next);
  return ctx.store.getItem(id) as Item;
}

/**
 * La persona solo refina la información de una story de foto y la aprueba tal cual: sin producción, la pieza pasa
 * a revisión con su primera versión, que es la foto original sola como lámina de la story, sin texto encima. El
 * copy y los campos quedan como los dejó la preproducción.
 */
export async function approveAsIs(ctx: Context, id: string): Promise<Item> {
  const item = approvable(ctx, id);
  if (!publishesPhotoAsIs(item)) throw new LifecycleError('Solo una story con su foto se aprueba tal cual, sin producirla.', 409);
  const photo = readBackdrop(mediaFolder(ctx.config).path(item.footage));
  const insumos = fixInsumos(ctx, item);
  const tokens = perfilDePieza(ctx, { ...item, insumos }).tokens();
  // Se guarda la versión antes de aprobar: si la lámina no se arma, la pieza sigue en preproducción sin aprobar.
  const version = await recordVersion(ctx, { ...item, insumos }, {
    copies: [],
    cta_word: item.cta_word,
    spec: { ...(item.spec as Spec), slides: [] },
    render: async (files) => {
      const assets = files.images(1);
      await ctx.renderer([{ html: storyPhotoHtml(photo, tokens), width: CANVAS.width, height: CANVAS.height, path: files.path(assets[0]) }]);
      // Mientras se armaba la lámina la persona pudo aprobarla de otra forma: no se guarda una segunda versión.
      if (approvable(ctx, id).approved_at) throw new LifecycleError('La pieza ya se aprobó.', 409);
      return assets;
    },
  });
  return enter(ctx, markApproved(ctx, version, 'la persona', 'revision', insumos), 'revision');
}

/**
 * Lo que escribe el productor en la preproducción: guion o láminas, copy por canal y palabra de CTA, sin render; y
 * los temas que propone como música de la pieza, por id.
 */
export type Preproduction = Omit<Version, 'render'> & { music: string[] };

/**
 * Guarda la preproducción de la pieza sin crear una versión. Si la pieza no la necesita aprobar a mano y la
 * automatización «Aprobar preproducción» está prendida, la aprueba y la deja produciendo dentro de la misma
 * ejecución; si no, la pieza queda en preproducción esperando a la persona.
 */
export function recordPreproduction(ctx: Context, job: Job, item: Item, preproduction: Preproduction, signal?: AbortSignal): Item {
  signal?.throwIfAborted();
  // Las propuestas nuevas reemplazan a las anteriores; la música ya elegida queda elegida.
  const saved = ctx.store.updateItem(item.id, { cta_word: preproduction.cta_word, spec: preproduction.spec, music_options: preproduction.music });
  saveCopies(ctx, item.id, preproduction.copies);
  ctx.store.addEvent(item.id, 'preproduccion', 'Guion, copy y campos listos para aprobar');
  const hook = preproductionRequired(saved) || saved.spec?.animation
    ? undefined
    : automations.onStatus(ctx.store, 'preproduccion').find((candidate) => candidate.action === 'produce');
  if (!hook) return saved;
  const approved = markApproved(ctx, saved, `la automatización ${hook.name}`);
  automations.logFired(ctx, hook, { item_id: item.id, job_id: job.id });
  return enter(ctx, approved, approvedStage(approved));
}

/** Una versión anterior a la biblioteca puede necesitar su primera elección antes de volver a producir. */
function canChooseMusic(item: Item) {
  return carriesMusic(item) && (item.status === 'preproduccion' ||
    (!item.music_id && item.iteration > 0 && (item.status === 'revision' || item.status === 'error')));
}

function musicItem(ctx: Context, id: string): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (!carriesMusic(item)) throw new LifecycleError(`Una pieza de formato ${item.format} no lleva música.`, 409);
  if (proposes(ctx, item)) throw new LifecycleError('El productor consigue la música de esta pieza: no se elige a mano.', 409);
  if (!withMusic(ctx, item)) throw new LifecycleError('La música está desactivada en esta pieza: actívala en sus skills para elegir un tema.', 409);
  if (!canChooseMusic(item)) throw new LifecycleError(`La pieza está en ${item.status}; la música se elige en preproducción.`, 409);
  if (busy(ctx, id)) throw new LifecycleError('La preproducción todavía se está escribiendo.', 409);
  return item;
}

/** La persona elige con un check la música de la pieza: un tema de la biblioteca, propuesto o no. */
export function chooseMusic(ctx: Context, id: string, musicId: string): Item {
  const item = musicItem(ctx, id);
  const track = sounds.track(ctx, musicId);
  if (!track) throw new LifecycleError('Ese tema ya no está en la biblioteca de sonidos.', 404);
  if (item.music_id === track.id) return item;
  const chosen = ctx.store.updateItem(id, { music_id: track.id });
  ctx.store.addEvent(id, 'musica', `Música elegida: ${track.title}`);
  return chosen;
}

/**
 * La persona sube otro tema desde la pieza cuando ninguna propuesta le sirve: entra a la biblioteca de sonidos y
 * queda como opción elegible de la pieza.
 */
export async function uploadMusic(ctx: Context, id: string, name: string, body: ReadableStream | null): Promise<Item> {
  const item = musicItem(ctx, id);
  const track = await sounds.addMusic(ctx, name, body);
  ctx.store.addEvent(id, 'musica', `Tema subido a la biblioteca: ${track.title}`);
  return ctx.store.updateItem(id, { music_options: [...item.music_options, track.id] });
}

/**
 * La persona fija, desactiva o deja en automático una función solo para esta pieza, o la devuelve a lo que hereda
 * (`mode` null). La excepción no cambia otras piezas ni las preferencias del perfil.
 */
export function chooseSkill(ctx: Context, id: string, category: unknown, mode: unknown): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (!skillFormat(item)) throw new LifecycleError(`Una pieza de formato ${item.format} no lleva skills de video.`, 409);
  if (item.status !== 'preproduccion') throw new LifecycleError(`La pieza está en ${item.status}; las skills se eligen en preproducción.`, 409);
  if (busy(ctx, id)) throw new LifecycleError('La preproducción todavía se está escribiendo.', 409);
  if (proposes(ctx, item)) throw new LifecycleError('La dirección de esta pieza está en su propuesta de composición: no lleva skills por elegir.', 409);
  const problem = seleccion.modeProblem(seleccion.catalogOptions(ctx), category, mode);
  if (problem) throw new LifecycleError(problem, 400);
  const key = category as SkillCategory;
  const { [key]: _previous, ...rest } = item.skill_overrides;
  const overrides: SkillPreferences = mode === null ? rest : { ...rest, [key]: mode as SkillMode };
  ctx.store.addEvent(id, 'skills', `${seleccion.describeMode(key, (mode ?? null) as SkillMode | null)} en la pieza`);
  return ctx.store.updateItem(id, { skill_overrides: overrides });
}

/** La decisión nombra la propuesta vista. Un render fallido se puede reintentar sin ella con las mismas skills. */
export function reviewAnimation(ctx: Context, id: string, hash: unknown, accept: unknown): Item {
  const item = ctx.store.getItem(id);
  if (!item?.spec?.animation) throw new LifecycleError('No hay animación propuesta.', 404);
  const { animation, ...spec } = item.spec;
  const retry = item.status === 'error' && ctx.store.latestJob(id)?.status === 'failed' && accept === false;
  if (busy(ctx, id) || (item.status !== 'preproduccion' && !retry)) throw new LifecycleError('La animación no se puede cambiar ahora.', 409);
  if (typeof accept !== 'boolean' || hash !== ('hash' in animation ? animation.hash : null)) {
    throw new LifecycleError('La propuesta cambió. Revisa la animación actual.', 409);
  }
  if (accept) {
    if ('problem' in animation) throw new LifecycleError(animation.problem, 409);
    if (!animationAllowed(seleccion.resolvePiece(ctx, item))) throw new LifecycleError('Las skills elegidas no permiten esta animación.', 409);
    ctx.store.addEvent(id, 'animacion', 'Animación aceptada · ' + animation.hash);
    return ctx.store.updateItem(id, { spec: { ...spec, animation: { ...animation, accepted: true } } });
  }
  ctx.store.addEvent(id, 'animacion', 'Animación descartada. Se usan solo los componentes.');
  // Una versión anterior todavía conserva el artefacto de su MP4 hasta que se produzca el siguiente.
  if (item.iteration && 'artifact' in animation) {
    return ctx.store.updateItem(id, { spec: { ...spec, animation: { ...animation, accepted: false } } });
  }
  return ctx.store.updateItem(id, { spec });
}

/** Lo que la persona corrige de la preproducción: el texto de las láminas, el guion del video o el texto de cada beat. */
export type PreproductionEdit = { script?: string; tomas?: string; propuesta?: Partial<Propuesta>; slides?: Pick<Slide, 'kicker' | 'title' | 'body'>[]; beats?: string[] };

/**
 * Corrige la preproducción antes de aprobarla, sin cambiar su forma: las mismas láminas y los mismos beats.
 * Los segundos de cada beat se calculan de nuevo con el texto nuevo.
 */
export function editPreproduction(ctx: Context, id: string, edit: PreproductionEdit): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.status !== 'preproduccion' || !item.spec) {
    throw new LifecycleError(`La pieza está en ${item.status}; el guion se corrige en preproducción.`, 409);
  }
  if (busy(ctx, id)) throw new LifecycleError('La preproducción todavía se está escribiendo.', 409);
  const spec = structuredClone(item.spec);
  if (edit.script !== undefined) spec.script = edit.script;
  if (edit.tomas !== undefined) spec.tomas = edit.tomas;
  if (edit.propuesta) spec.propuesta = { visual: '', animaciones: '', recursos: '', sonido: '', ...spec.propuesta, ...edit.propuesta };
  if (edit.slides) {
    if (edit.slides.length !== spec.slides.length) throw new LifecycleError(`La pieza tiene ${spec.slides.length} láminas.`, 400);
    spec.slides = spec.slides.map((slide, index) => ({ ...slide, ...edit.slides?.[index] }));
  }
  if (edit.beats) {
    const beats = spec.guion?.beats ?? [];
    if (edit.beats.length !== beats.length) throw new LifecycleError(`El guion tiene ${beats.length} beats.`, 400);
    const rules = withTargetSeconds(guionRules(perfilDePieza(ctx, item).values(SISTEMA_DE_VIDEO), durationKey(item) ?? undefined), item.target_seconds);
    for (const [index, beat] of beats.entries()) {
      beat.text = (edit.beats[index] ?? '').trim();
      beat.seconds = beatSeconds(beat, rules);
    }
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
  if (can.content && (patch.cta !== undefined || patch.cta_word !== undefined)) {
    if (!ctx.workspace.requiresCtaWord({ ...item, ...patch })) {
      patch.cta_word = '';
    } else if (patch.cta_word !== undefined) {
      patch.cta_word = normalizeCtaWord(patch.cta_word);
      if (/\s/.test(patch.cta_word)) throw new LifecycleError('La palabra de CTA es una sola palabra.', 400);
    }
  }
  const music = patch.annotations?.filter(a => a.target === 'musica') ?? [];
  if (music.length && (!hasRecordedVideo(item) || !item.spec?.edit || !item.assets.length || music.length > 1 ||
      music[0].text === item.music_id || !ctx.store.getMusic(music[0].text))) {
    throw new LifecycleError('Elige otro tema de la biblioteca para el video grabado.', 400);
  }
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
    if (moved === 'ajustes') requireMusic(ctx, { ...item, annotations: patch.annotations ?? item.annotations }, 'revise');
    const scheduled = 'scheduled_at' in patch ? patch.scheduled_at : item.scheduled_at;
    if (moved === 'aprobada' && !scheduled) {
      throw new LifecycleError('Define fecha y hora antes de aprobar.', 400);
    }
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
  // Aprobar vincula cada publicación pendiente a la salida aprobada y vuelve a programar las que fallaron;
  // las que salieron conservan su archivo y no se repiten.
  if (moved === 'aprobada') {
    for (const publication of ctx.store.listPublications(id)) {
      if (publication.status === 'publicada') continue;
      ctx.store.updatePublication(id, publication.profile_id, publication.network, {
        assets: updated.assets,
        ...(publication.status === 'error' ? { status: 'programada', error: null } : {}),
      });
    }
  }
  // Pedir ajustes es una orden de la persona: encola al revisor aunque su automatización esté apagada
  // (apagada solo deja de dispararse sola; sigue eligiendo el agente).
  if (moved !== 'ajustes' || !queueRun(ctx, 'revise', updated)) enter(ctx, updated, moved);
  return ctx.store.getItem(id) as Item;
}

/** Si la pieza tiene una ejecución en cola o corriendo. */
function busy(ctx: Pick<Context, 'store'>, id: string): boolean {
  const job = ctx.store.latestJob(id);
  return job?.status === 'queued' || job?.status === 'running';
}

/**
 * Lo que una persona puede hacer con la pieza en su estado actual. `working`: el productor la está
 * preproduciendo, así que su contenido espera a que termine.
 */
export function allowed(item: Item, working = false): Allowed {
  const content = !CONTENT_LOCKED.includes(item.status) && !(item.status === 'preproduccion' && working);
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
    regenerate: canRegenerate(item),
    conversions: item.status === 'publicada',
    approve: item.status === 'preproduccion' && item.spec !== null && !working,
    as_is: item.status === 'preproduccion' && item.spec !== null && !working && publishesPhotoAsIs(item),
    music: canChooseMusic(item) && !working,
    skills: item.status === 'preproduccion' && skillFormat(item) !== null && !working,
  };
}

/** La pieza tal como la entrega la API: con lo que permite su estado. */
export function view(ctx: Pick<Context, 'config' | 'workspace' | 'store' | 'catalog' | 'capabilities'>, item: Item): ItemView {
  const noTemplate = missingTemplate(ctx, item) !== null;
  const all = allowed(item, busy(ctx, item.id));
  const composition_proposal = proposes(ctx, item);
  const can = { ...all, music: all.music && withMusic(ctx, item), skills: all.skills && !composition_proposal };
  const name = (profile: string) => ctx.store.getProfile(profile)?.name ?? profile;
  return {
    ...item,
    allowed: noTemplate ? { ...can, runs: can.runs.filter((action) => action !== 'produce') } : can,
    missing_template: noTemplate,
    composition_proposal,
    versions: item.cleaned_at ? [] : ctx.store.listItemVersions(item.id).filter((version) => version.insumos !== null).map(({ iteration, created_at }) => ({ iteration, created_at })),
    perfil_actual: item.approved_at !== null && item.insumos === null && item.cleaned_at === null,
    duration_range: durationRange(ctx, item),
    music_choices: musicChoices(ctx, item),
    skills: composition_proposal ? null : seleccion.pieceSkills(ctx, item),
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

/** Los temas de la biblioteca entre los que se elige la música de la pieza, sin los que ya no están en ella. */
function musicChoices(ctx: Pick<Context, 'config' | 'store'>, item: Item): Music[] {
  if ((item.status === 'revision' && hasRecordedVideo(item) && item.spec?.edit) || (item.iteration && canChooseMusic(item))) return sounds.music(ctx);
  const ids = [...new Set([...item.music_options, ...(item.music_id ? [item.music_id] : [])])];
  return ids.flatMap((id) => sounds.track(ctx, id) ?? []);
}

/** El rango de duración del formato de video de la pieza, del sistema de video de su perfil dueño; null si no es de video o falta. */
export function durationRange(ctx: Pick<Context, 'workspace' | 'config'>, item: Item): Range | null {
  const key = durationKey(item);
  if (!key) return null;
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

/**
 * Encola la reproducción de una versión guardada de la pieza: su plan final con sus insumos, sin Claude ni selección
 * nueva. Va como producción con destino, la versión: corre desde revisión o error como cualquier producción.
 */
export function reproduceVersion(ctx: Context, id: string, iteration: number): Job {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (item.cleaned_at) throw new LifecycleError(`La pieza terminó y el ${item.cleaned_at.slice(0, 10)} se borraron sus insumos: sus versiones ya no se reproducen.`, 409);
  if (item.status !== 'revision' && item.status !== 'error') throw new LifecycleError('Solo se reproduce una versión de una pieza en revisión o en error.', 409);
  const version = ctx.store.listItemVersions(id).find((entry) => entry.iteration === iteration);
  if (!version?.insumos) throw new LifecycleError(`La pieza no tiene la versión ${iteration} con sus insumos.`, 404);
  const job = queueRun(ctx, 'produce', item, iteration);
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
  // Una preproducción que terminó sin aprobarse sola queda esperando a la persona: ya dejó su registro.
  if (!item || item.spec?.sketch || !isPieceAction(job.action) || item.status !== RUNNING_STATUS[job.action]) return;
  if (job.action === 'produce' && job.target !== null) {
    ctx.store.addEvent(item.id, 'reproducida', `Versión ${item.iteration} desde la versión ${job.target}`);
  } else if (job.action === 'produce') {
    ctx.store.addEvent(item.id, 'propuesta', `Versión ${item.iteration}`);
  } else if (job.target !== null) {
    // Una regeneración usa solo la anotación de su destino; las demás quedan para los ajustes.
    const used = item.annotations.filter((annotation) => annotation.target === job.target);
    ctx.store.addEvent(item.id, 'regenerada', used.length ? annotationList(used) : annotationLabel(job.target));
    ctx.store.updateItem(item.id, { annotations: item.annotations.filter((annotation) => !used.includes(annotation)) });
  } else {
    const annotations = item.annotations.map(a => a.target === 'musica'
      ? { ...a, text: ctx.store.getMusic(a.text)?.title ?? a.text }
      : a);
    ctx.store.addEvent(item.id, 'ajustes', annotationList(annotations, annotationUnit(item)));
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
  const until = now.toISOString();
  const media = mediaFolder(ctx.config);
  for (const { id } of ctx.store.scheduledUntil('aprobada', until)) {
    const item = ctx.store.getItem(id);
    if (!item || item.status !== 'aprobada' || !item.scheduled_at || item.scheduled_at > until) continue;
    const due: { publication: Publication; channel: Channel }[] = [];
    for (const publication of ctx.store.listPublications(item.id)) {
      if (publication.status !== 'programada' && publication.status !== 'esperando-reconexion') continue;
      const channel = channels.connected(ctx, publication.profile_id, publication.network);
      if (channel) due.push({ publication, channel });
      else publicationWaiting(ctx, item, publication);
    }
    if (!due.length) continue;
    const stale = now.getTime() - new Date(item.scheduled_at).getTime() > STALE_MS;
    const publishing = stale ? item : enter(ctx, item, 'publicando');
    for (const { publication, channel } of due) {
      if (stale) {
        publicationFailed(ctx, item, publication, 'La fecha venció hace más de 24 horas. Reprograma y aprueba de nuevo.');
        continue;
      }
      // La salida queda fijada en la publicación: los reintentos y la reconexión envían ese mismo archivo.
      const assets = publication.assets ?? publishing.assets;
      ctx.store.updatePublication(item.id, publication.profile_id, publication.network, {
        status: 'publicando',
        attempts: publication.attempts + 1,
        assets,
      });
      try {
        if (!ctx.store.getItem(item.id)) break;
        const result = await ctx.networks[publication.network].publish(channel, {
          format: publishing.format,
          title: publishing.title,
          caption: publication.copy,
          firstComment: publication.first_comment,
          mediaUrls: assets.map(media.publicUrl),
          files: assets.map(media.path),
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
  // Un video se limpia al confirmarse su último destino; aquí se retoma también la limpieza que quedó cortada.
  purgeFinished(ctx, ctx.store.listItems({ status: 'publicada' }).filter((item) => durationKey(item) !== null));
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
export function activateChannel(ctx: Context, id: string, profile: string, network: Network): Item {
  const item = channelsEditable(ctx, id);
  if (ctx.store.listPublications(id).some((entry) => entry.profile_id === profile && entry.network === network)) return item;
  const owner = ctx.store.getProfile(item.profile_id);
  const target = ctx.store.getProfile(profile);
  if (!owner || !target) throw new LifecycleError('No existe ese perfil.', 404);
  const refused = channels.refusal(ctx, owner, { profile_id: profile, network }, item.format);
  if (refused) throw new LifecycleError(refused, 409);
  ctx.store.addPublication(id, profile, network);
  // Una amplificación de una pieza ya aprobada envía la misma salida que sus demás destinos.
  if (item.status === 'aprobada') ctx.store.updatePublication(id, profile, network, { assets: item.assets });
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

/** Guarda el copy y el primer comentario de la pieza en un canal. */
export function editPublication(
  ctx: Context,
  id: string,
  profile: string,
  network: Network,
  text: Partial<Pick<Publication, 'copy' | 'first_comment'>>,
): Item {
  const item = channelsEditable(ctx, id);
  publicationOf(ctx, id, profile, network);
  ctx.store.updatePublication(id, profile, network, text);
  return item;
}

/** Al arrancar el servidor, deja cada pieza en un estado del que puede salir. */
export function recover(ctx: Context): void {
  // Una pieza con su producción en cola o corriendo está produciendo, aunque se haya encolado sin moverla.
  for (const item of ctx.store.listItems({ status: 'idea' })) {
    const job = ctx.store.latestJob(item.id);
    if (job?.action === 'produce' && (job.status === 'queued' || job.status === 'running')) {
      ctx.store.setStatus(item.id, runningStatus('produce', item), null);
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

/**
 * Borra la pieza: cancela su ejecución, y después su fila, su historial, sus medios, sus composiciones, sus hojas de
 * escenas y sus insumos.
 * Todo enseguida: sin fila no hay publicación que reintentar ni versión que restaurar, que es lo que cuida la espera.
 */
export async function remove(ctx: Context, id: string): Promise<void> {
  if (!ctx.store.getItem(id)) return;
  const active = ctx.store.latestJob(id);
  if (active) await ctx.queue.cancel(active.id);
  ctx.store.deleteItem(id);
  mediaFolder(ctx.config).remove(id);
  compositionFolder(ctx.config).remove(id);
  sketches.discard(ctx, { id });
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
 * pieza. De un video borra además sus versiones y sus composiciones. Los registros van antes que los archivos: si se
 * corta, la pieza no ofrece versiones vacías ni busca insumos que ya no están.
 */
function clean(ctx: Context, item: Item, video: boolean): void {
  const media = mediaFolder(ctx.config);
  const publications = ctx.store.listPublications(item.id);
  const received = publications.length ? publications.flatMap((publication) => publication.assets ?? item.assets) : item.assets;
  // Lo que muestra la pieza es algo que salió de verdad: un archivo que ningún destino recibió no se conserva.
  const assets = video && !item.assets.every((asset) => received.includes(asset)) ? (publications[0].assets ?? item.assets) : item.assets;
  const credits = video ? soundCredits(ctx, item, received) : [];
  ctx.store.updateItem(item.id, { insumos: null, assets, ...(item.spec && credits.length ? { spec: { ...item.spec, credits } } : {}) });
  if (video) ctx.store.deleteItemVersions(item.id);
  borrarInsumos(ctx, item);
  sketches.discard(ctx, item);
  if (video) compositionFolder(ctx.config).remove(item.id);
  media.keepOnly(item.id, [...assets, ...received, ...ctx.store.mediaSharedWithOthers(item.id)]);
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

/** Un archivo que sube la persona: reemplaza los medios de la pieza o se agrega al final. */
export function attach(ctx: Context, id: string, asset: string, append: boolean): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  const updated = edit(ctx, id, { assets: append ? [...item.assets, asset] : [asset] });
  ctx.store.addEvent(id, 'archivo', asset);
  return updated;
}

export type Version = {
  music_id?: string | null;
  /** Un copy y un primer comentario por canal activo de la pieza. */
  copies: ChannelCopy[];
  cta_word: string;
  spec: Spec;
  /** Escribe los medios de la versión en `files` y devuelve sus assets. Sin render, la versión conserva los medios actuales. */
  render?: (files: Files) => Promise<string[]>;
  /**
   * Lo que dibujó la versión fuera de su plan, para reproducirla sin Claude: la composición final y la foto de fondo
   * (por defecto, la de la pieza si es una story de foto).
   */
  replay?: { compose?: CompositionJob; backdrop?: string };
};

/**
 * Guarda el copy y el primer comentario de cada canal de la respuesta. Un destino ya publicado (o publicándose)
 * conserva el texto con que salió: una versión nueva no cambia lo que ya está en la red.
 */
function saveCopies(ctx: Context, id: string, copies: ChannelCopy[]): void {
  const sent = new Set(
    ctx.store.listPublications(id).filter(({ status }) => status === 'publicada' || status === 'publicando').map((publication) => `${publication.profile_id}/${publication.network}`),
  );
  for (const { channel, copy, first_comment } of copies) {
    const [profile, network] = channel.split('/');
    if (isNetwork(network) && !sent.has(channel)) ctx.store.updatePublication(id, profile, network, { copy, first_comment });
  }
}

/** Las salidas aprobadas que tienen vinculadas las publicaciones de la pieza. */
function publicationAssets(ctx: Context, id: string): string[] {
  return ctx.store.listPublications(id).flatMap((publication) => publication.assets ?? []);
}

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
    updated = ctx.store.updateItem(item.id, {
      cta_word: version.cta_word,
      // Las versiones nuevas parten de las skills y la propuesta aprobadas: nadie las vuelve a elegir.
      spec: { ...version.spec, ...pick(item.spec, 'skills', 'skill_proposals', 'tomas', 'propuesta') },
      ...(version.music_id !== undefined ? { music_id: version.music_id } : {}),
      assets,
      iteration,
      // La versión queda con los insumos con que se produjo: los de la pieza o, al reproducir, los de la versión.
      insumos: item.insumos,
    });
    // Lo que el plan solo no reproduce queda copiado en los insumos: la composición final o la foto de la story.
    const backdrop = version.replay?.backdrop ?? (composesOnPhoto(item) && item.footage ? media.path(item.footage) : undefined);
    const compose = version.replay?.compose;
    const replay = updated.insumos && (compose || backdrop) ? guardarReproduccion(ctx, item, { compose, backdrop }) : null;
    ctx.store.addItemVersion(item.id, { iteration, spec: updated.spec as Spec, insumos: updated.insumos, music_id: updated.music_id, replay });
    saveCopies(ctx, item.id, version.copies);
  } catch (error) {
    // Sin guardar, la versión nueva sobra: se borra y la pieza sigue con sus archivos de antes.
    if (version.render) media.prune(item.id, [...item.assets, ...publicationAssets(ctx, item.id)]);
    throw error;
  }
  // Los archivos vinculados a una publicación quedan: lo publicado y lo pendiente de reintento siguen enviando su salida.
  if (version.render) media.prune(item.id, [...assets, ...publicationAssets(ctx, item.id)]);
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

/** Guarda el video grabado de un reel o una story de video y, si la pieza lo esperaba, la produce. */
export function replaceFootage(ctx: Context, id: string, write: () => Promise<string>): Promise<Item> {
  return replaceRecording(ctx, id, 'video', write);
}

/**
 * Guarda la voz en off de un motion con voz. Si la pieza aprobada la esperaba (o ya tiene una versión) se produce
 * con ella; antes de aprobar solo se guarda: el guion que leyó la persona no se vuelve a escribir.
 */
export function replaceVoice(ctx: Context, id: string, write: () => Promise<string>): Promise<Item> {
  return replaceRecording(ctx, id, 'voz', write);
}

const pickApproval = ({ approved_at, insumos }: Item) => ({ approved_at, insumos });

const RECORDING_REFUSAL: Record<'video' | 'voz', string> = {
  video: 'Solo un reel o una story de video admiten video grabado.',
  voz: 'Solo un motion con voz admite voz en off.',
};

async function replaceRecording(ctx: Context, id: string, need: 'video' | 'voz', write: () => Promise<string>): Promise<Item> {
  const item = ctx.store.getItem(id);
  if (!item) throw new LifecycleError('La pieza ya no existe.', 404);
  if (materialNeed(item) !== need) throw new LifecycleError(RECORDING_REFUSAL[need], 400);
  if (DATE_LOCKED.includes(item.status)) throw new LifecycleError('La pieza ya se publicó.', 409);
  const active = ctx.store.latestJob(id);
  const interrupted = active?.status === 'queued' || active?.status === 'running';
  if (active) await ctx.queue.cancel(active.id);
  const footage = await write();
  // El plan de edición de la preproducción era del video anterior: se escribe de nuevo sobre el nuevo.
  const spec = item.iteration === 0 && item.spec?.edit ? { ...item.spec, edit: undefined } : item.spec;
  // Con propuesta de composición, cambiar la grabación mientras se producía no deshace lo que la persona aprobó.
  const proposed = proposes(ctx, item);
  const approval = proposed && interrupted && !preproducing(item) ? pickApproval(item) : {};
  ctx.store.updateItem(id, { footage, spec, ...approval });
  ctx.store.addEvent(id, 'material', MATERIAL_EVENT[need]);
  // Con el material que esperaba, la pieza aprobada pasa a producirse sola.
  const current = ctx.store.getItem(id);
  // La propuesta ya escrita, con lo que corrigió la persona, no se reescribe por la grabación; la interrumpida se retoma.
  const pending = current && (proposed
    ? interrupted || !preproducing(current) || (need === 'video' && !current.spec)
    : need === 'video' || !preproducing(current));
  const runnable = pending && RUNNABLE_FROM.produce.includes(current.status);
  if (current && (runnable || current.status === 'esperando-material')) {
    tryQueueRun(ctx, 'produce', current);
  }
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
  if (!takesBackdrop(item)) throw new LifecycleError('Solo un post o una story de foto admiten foto de fondo.', 400);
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

/** Solo las claves de `spec` que tiene, para llevarlas a la versión siguiente. */
function pick<K extends keyof Spec>(spec: Spec | null, ...keys: K[]): Partial<Pick<Spec, K>> {
  return Object.fromEntries(keys.filter((key) => spec?.[key] !== undefined).map((key) => [key, spec?.[key]])) as Partial<Pick<Spec, K>>;
}
