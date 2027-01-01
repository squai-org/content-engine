/**
 * Las propuestas de acción: lo que tiene consecuencias lo prepara el coordinador y lo ejecuta el servidor solo cuando la
 * persona lo confirma. Aquí vive el contrato (versión esperada, una sola ejecución, qué pasa si falla); cada acción se
 * suma en `ACTION_KINDS` y no lo repite.
 */
import { approveEdit } from './youtube.ts';
import { pieceOf } from './assignments.ts';
import { changeLogo, useGuide } from './brand.ts';
import { replaceTemplateCites, savedTemplate } from './plantillas.ts';
import { citedPieces, missingNotice, missingTemplates, requireCited, retiredResources, withCitedNames } from './citas.ts';
import { compositionFolder } from './composicion.ts';
import type { Context } from './context.ts';
import { type ActionProposal, type Card, composesOnPhoto, type CopyRef, durationKey, InputError, instant, isInstant, isVideo, isVisual, type Item, NETWORK_LABEL, type PieceWork, type SkillContents, type SkillPackage, spokenSlides } from './domain.ts';
import { resolvePending } from './editorial.ts';
import { changeFiles, settledChange } from './file-changes.ts';
import { changeLearning, saveLearning } from './learning-cards.ts';
import { missing } from './final-files.ts';
import { adaptVideo } from './final-video.ts';
import * as lifecycle from './lifecycle.ts';
import { undoMemory } from './memory.ts';
import { photoStory } from './photo-stories.ts';
import { ownPiece, requirePiece, versionOfPiece } from './pieces.ts';
import { describeTemplate, saveTemplate } from './plantillas-acciones.ts';
import * as profiles from './profiles.ts';
import { useRecording } from './recordings.ts';
import { saveRoutine, switchRoutine } from './routines.ts';
import { changeResource, saveResource } from './resource-saving.ts';
import { changeSound } from './sound-saving.ts';
import { confirmOutput, publicationOf } from './scheduling.ts';
import { ofPiece } from './work.ts';
import { installSkill } from './skill-install.ts';
import { changeSkill, comparedFiles, type Payload as SkillChangePayload } from './skill-changes.ts';
import { createSpecialist } from './specialists.ts';
import { channelOfPiece } from './texts.ts';
import { changeVoice } from './voiceover.ts';

export type Prepared<P> = Pick<ActionProposal, 'summary'> & {
  payload: P;
  /** Sobre qué actúa, si actúa sobre algo que ya existe. */
  target?: string;
  /** La pieza que abre la tarjeta. */
  item_id?: string;
};
type Done = { outcome: string; item_id?: string; resource_id?: string; undo?: unknown };
/** Qué fue de algo confirmado: rige, se cambió después, o se quitó del perfil y no debe volver al agente. */
export type Standing = 'vigente' | 'corregida' | 'retirada';
/** Una acción confirmable. Se declara con métodos: así `ActionKind<P>` cabe en el registro sin conversiones. */
export type ActionKind<P = unknown> = {
  /** Lee lo que mandó el agente y arma lo que leerá la persona. Lanza `InputError` si no se puede proponer. */
  prepare(ctx: Context, profile: string, input: Record<string, unknown>): Prepared<P>;
  /** La versión de ahora de aquello sobre lo que actúa; null si ya no existe para el perfil. Sin ella, no caduca. */
  version?(ctx: Context, profile: string, payload: P): string | null;
  /** Qué fue de lo que hizo al confirmarse. Sin ella, rige mientras no repita algo quitado de la memoria. */
  standing?(ctx: Context, profile: string, payload: P, proposal: ActionProposal): Standing;
  /** Los adjuntos que volvió material del perfil: si se retira, tampoco se leen en el hilo que los trajo. */
  attachments?(payload: P): string[];
  /** Confirmarla otra vez se suma a lo anterior en vez de sustituirlo. */
  adds?: boolean;
  /** Lo que la persona corrigió en la tarjeta antes de confirmar, sobre lo propuesto. Lanza `InputError` si no vale. */
  choose?(payload: P, choice: unknown): P;
  /** Validación sin escrituras. Si tarda, se vuelve a comprobar la versión antes de ejecutar. */
  validate?(ctx: Context, payload: P): Promise<void>;
  /**
   * La ejecuta y devuelve qué pasó, en una frase, con la pieza que haya creado, el recurso que haya guardado o con qué se deshace. `InputError` o `LifecycleError`
   * significan que no llegó a hacer nada y se puede confirmar otra vez. Con cualquier otro error no se sabe: no se repite. Un envío externo usa `id` como clave.
   * `choice` es lo que la persona eligió en la tarjeta, ya comprobado; vacío si no ofrece opciones.
   */
  run(ctx: Context, payload: P, id: string, choice: string): string | Done | Promise<string | Done>;
  /** Deshace lo que hizo `run` con el `undo` que devolvió, y dice qué pasó. Lanza `InputError` si ya no se puede. No necesita a ningún agente. */
  undo?(ctx: Context, undo: unknown): string;
  /** Lo que además hay que dejar hecho cuando la persona la descarta. */
  discard?(ctx: Context, payload: P): void;
  /** Pone a trabajar la pieza: la tarjeta sigue contando cómo va y abre lo que quedó. */
  tracksPiece?: true;
};

const produce: ActionKind<{ item: string }> = {
  tracksPiece: true,
  prepare(ctx, profile, { pieza }) {
    const item = requirePiece(ctx, profile, pieza);
    if (composesOnPhoto(item) && !item.iteration) throw new InputError(`«${item.title}» es una story de foto: se hace con su foto, con \`proponer_story_de_foto\`.`, 409);
    const { allowed } = lifecycle.view(ctx, item);
    const working = ctx.store.latestJob(item.id);
    if (!allowed.runs.includes('produce') || working?.status === 'queued' || working?.status === 'running') {
      throw new InputError(`«${item.title}» no se puede producir ahora: está en ${item.status}.`, 409);
    }
    const [lost] = ['post', 'carrusel'].includes(item.format) ? missingTemplates(ctx, profile, item.message) : [];
    if (lost) throw new InputError(`«${item.title}» pide la plantilla ${lost.cite}, que ya no está. Pregunta a la persona cuál usar, o si se hace sin ella, y déjalo en la pieza con \`proponer_ajuste\`. No la cambies por otra.`, 409);
    const { unavailable } = citedPieces(ctx, profile, item.message, item.id);
    const missing = [
      ...unavailable.map((each) => ` Se hará sin una referencia: ${missingNotice(ctx, item.conversation_id, each)}.`),
      ...(retiredResources(ctx, profile, item.message).length ? [' Cita un recurso que ya se retiró de la Biblioteca: se usará la versión que se citó.'] : []),
    ].join('');
    return {
      payload: { item: item.id },
      target: item.id,
      item_id: item.id,
      summary: {
        title: `Producir «${item.title}»`,
        detail: (lifecycle.preproduces(item) ? 'Se escriben el guion y la propuesta. Los apruebas en este hilo antes de producir el video.' : 'Los agentes trabajan en la pieza. Podrás revisarla antes de aprobarla.') + missing,
        ...(missing && { short: missing.trim() }),
        confirm: 'Producir',
      },
    };
  },
  version: versionOfPiece,
  run(ctx, { item: id }) {
    const item = ctx.store.getItem(id);
    lifecycle.requestRun(ctx, 'produce', id);
    return item && lifecycle.preproduces(item) ? lifecycle.WRITING : 'La producción está en marcha.';
  },
};

const createProfile: ActionKind<{ name: string; type: string }> = {
  adds: true,
  prepare(ctx, _profile, { nombre, tipo }) {
    const { name, type } = profiles.draft(ctx, { name: nombre, type: tipo });
    return {
      payload: { name, type },
      // Un alta por hilo espera confirmación: la corregida reemplaza a la anterior, cambie o no el nombre.
      target: 'alta',
      summary: {
        title: `Crear el perfil «${name}»`,
        detail: `Perfil de ${type}. Nace sin identidad, instrucciones, cuentas ni piezas de otra marca. Las referencias generales siguen disponibles y las cuentas se conectan después.`,
        confirm: 'Crear perfil',
      },
    };
  },
  run(ctx, payload) {
    const { name } = profiles.create(ctx, payload);
    return `El perfil «${name}» ya está creado. Elígelo en el selector de perfil.`;
  },
};

/** Cómo recibe la pieza una indicación: una versión en revisión se ajusta; antes de tenerla, se suma a su mensaje. */
function adjustable(ctx: Context, item: Item): 'version' | 'mensaje' | null {
  const { allowed } = lifecycle.view(ctx, item);
  if (allowed.moves.includes('ajustes')) return 'version';
  return allowed.content && ['idea', 'preproduccion'].includes(item.status) ? 'mensaje' : null;
}

/** Las láminas que nombró la persona, o ninguna si habla de toda la pieza. */
function slidesAsked({ title, spec }: Item, asked: unknown = []): number[] {
  const count = spec?.slides.length ?? 0;
  if (!Array.isArray(asked) || asked.some((number) => !Number.isInteger(number) || number < 1 || number > count)) {
    throw new InputError(count ? `«${title}» tiene ${count === 1 ? 'una lámina' : `${count} láminas`}.` : `«${title}» todavía no tiene láminas: pídelo para toda la pieza.`);
  }
  // La única lámina es toda la pieza.
  return count === 1 ? [] : [...new Set(asked as number[])].sort((a, b) => a - b);
}

type Moment = { at: number; text: string };

/** Los instantes del video que nombró la persona, con lo que cambia en cada uno. */
function momentsAsked(asked: unknown = []): Moment[] {
  if (!Array.isArray(asked)) throw new InputError('Los instantes van en una lista.');
  return asked.map((entry) => {
    const { segundo, cambio } = (entry ?? {}) as Record<string, unknown>;
    if (!isInstant(segundo) || typeof cambio !== 'string' || !cambio.trim()) throw new InputError('Cada instante lleva su segundo, contado desde el principio del video, y qué cambia ahí.');
    return { at: segundo, text: cambio.trim() };
  });
}

/** Lo que cambia en una pieza: lo general primero y después cada instante. */
const spokenChange = (text: string, moments: Moment[]) => [text, ...moments.map((moment) => `En ${instant(moment.at)}: ${moment.text}`)].filter(Boolean).join('\n');

/** Qué se ajusta y qué queda igual, para que la persona confirme el alcance además del cambio. */
function adjustScope(item: Item, way: 'version' | 'mensaje', slides: number[]): { title: string; keeps: string } {
  // Sin versión producida no hay archivos que devolver: es una indicación, y la tarjeta no promete más.
  const keeps = way === 'version'
    ? 'Las demás láminas y el copy siguen igual. La marca y las demás piezas, también.'
    : `Queda como indicación para ${spokenSlides(slides)} al producirla. La marca y las demás piezas siguen igual.`;
  if (way === 'version' && item.assets.some(isVideo)) return { title: `Ajustar el video «${item.title}»`, keeps: `Se hace un video nuevo. El copy de cada canal sigue igual y el video de la versión ${item.iteration} se conserva. La marca y las demás piezas siguen igual.` };
  if (slides.length) return { title: `Ajustar ${spokenSlides(slides)} de «${item.title}»`, keeps };
  if (way === 'version' && item.format === 'carrusel') return { title: `Ajustar todo el carrusel «${item.title}»`, keeps: 'Pueden cambiar todas sus láminas, cuántas láminas son y su orden. La marca y las demás piezas siguen igual.' };
  return { title: `Ajustar «${item.title}»`, keeps: 'Solo cambia esta pieza. La marca y las demás piezas siguen igual.' };
}

/** Lo que se pide solo para una pieza, para algunas de sus láminas o para unos instantes de su video: queda en su versión de trabajo y no toca la marca. */
const adjust: ActionKind<{ item: string; text: string; slides?: number[]; moments?: Moment[]; seen?: number; keepsScript?: boolean }> = {
  tracksPiece: true,
  prepare(ctx, profile, { pieza, indicacion, laminas, instantes, version, guion }) {
    const item = requirePiece(ctx, profile, pieza);
    const text = typeof indicacion === 'string' ? indicacion.trim() : '';
    const moments = momentsAsked(instantes);
    if (!text && !moments.length) throw new InputError('Falta la indicación para la pieza.');
    if (moments.length && !item.assets.some(isVideo)) throw new InputError(`«${item.title}» no tiene un video: pídelo sin instantes.`, 409);
    const way = adjustable(ctx, item);
    if (!way) throw new InputError(`«${item.title}» no se puede ajustar ahora: está en ${item.status}.`, 409);
    const seen = Number(version) || item.iteration;
    if (moments.length && !lifecycle.showsSameVideo(ctx, item, seen)) {
      throw new InputError(`Esos instantes son del video de la versión ${seen} y «${item.title}» ya tiene otro, el de la versión ${item.iteration}. Pide a la persona que los señale en el de ahora.`, 409);
    }
    const change = spokenChange(text, moments);
    requireCited(ctx, profile, change, item.id);
    const slides = slidesAsked(item, laminas);
    if (way === 'version' && slides.length && item.annotations.some(({ target }) => typeof target !== 'number' || !slides.includes(target))) {
      throw new InputError('Hay anotaciones pendientes fuera de esas láminas. Aplícalas o retíralas antes de pedir este cambio.', 409);
    }
    const { title, keeps } = adjustScope(item, way, slides);
    const video = way === 'version' && durationKey(item) !== null;
    if (video && guion !== 'igual' && guion !== 'cambia') throw new InputError('Di en `guion` si lo que se lee o se dice en el video queda `igual` o `cambia`. Solo cambia si la persona pidió otras palabras.');
    return {
      payload: { item: item.id, text, slides, ...(moments.length && { moments, seen }), ...(video && guion === 'igual' && { keepsScript: true }) },
      target: item.id,
      item_id: item.id,
      summary: {
        title,
        detail: `${withCitedNames(ctx, profile, change)}\n${video ? `${guion === 'igual' ? 'El guion queda igual.' : 'Cambia el guion.'} ` : ''}${keeps}`,
        short: `${withCitedNames(ctx, profile, change).split('\n')[0]}\n${video && guion === 'cambia' ? 'Cambia el guion. ' : ''}${keeps.split(/(?<=\.) /)[0]}`,
        confirm: 'Ajustar la pieza',
      },
    };
  },
  version: versionOfPiece,
  run(ctx, { item: id, text, slides = [], moments = [], seen, keepsScript }) {
    const item = ctx.store.getItem(id);
    const way = item && adjustable(ctx, item);
    if (!way) throw new InputError('La pieza ya no se puede ajustar.', 409);
    // Entre proponerlo y confirmarlo una referencia pudo dejar de estar.
    requireCited(ctx, item.profile_id, spokenChange(text, moments), id);
    if (way === 'version') {
      const kept = keepsScript && { keepsScript: true as const };
      const asked = slides.length ? slides.map((target) => ({ target, text, scoped: true as const })) : text ? [{ target: 'general' as const, text, ...kept }] : [];
      lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [...item.annotations, ...asked, ...moments.map((moment) => ({ target: 'general' as const, ...moment, version: seen, ...kept }))] });
    } else {
      // La persona ya decidió qué hacer sin la plantilla que falta: su cita deja de pedirse.
      const files = ctx.workspace.profile(item.profile_id);
      const before = replaceTemplateCites(item.message, (ref) => savedTemplate(files, ref) === null ? `la plantilla retirada (${ref.id}, versión ${ref.version})` : ref.cite);
      lifecycle.edit(ctx, id, { message: [before, `Solo en ${slides.length ? spokenSlides(slides) : 'esta pieza'}: ${text}`].filter(Boolean).join('\n\n') });
    }
    lifecycle.keepCited(ctx, id);
    // Lo escrito de un video es lo que la persona va a aprobar: la indicación lo cambia ahora.
    if (way === 'mensaje' && item.status === 'preproduccion' && lifecycle.preproduces(item)) {
      lifecycle.requestRun(ctx, 'produce', id);
      return `${lifecycle.WRITING} La marca sigue igual.`;
    }
    return way === 'version'
      ? 'El ajuste está en marcha. La marca sigue igual.'
      : 'La indicación quedó en la pieza y se usará al producirla. La marca sigue igual.';
  },
};

const restore: ActionKind<CopyRef & { item: string; working: number | null }> = {
  prepare(ctx, profile, { pieza, canal, version }) {
    const item = requirePiece(ctx, profile, pieza);
    const channel = channelOfPiece(ctx, item.id, canal);
    const { base: current } = lifecycle.copyToCorrect(ctx, item.id, channel.profile_id, channel.network, null);
    const number = Number(version) || current.base;
    if (!number) throw new InputError('El texto en uso es el primero: no hay uno anterior.', 409);
    if (number === current.number) throw new InputError('Esa versión ya está en uso.', 409);
    const { publication, base } = lifecycle.copyToCorrect(ctx, item.id, channel.profile_id, channel.network, number);
    const where = `${ctx.store.getProfile(channel.profile_id)?.name ?? channel.profile_id} en ${NETWORK_LABEL[channel.network]}`;
    return {
      payload: { item: item.id, ...channel, number, working: publication.copy_version },
      target: `${item.id}:${channel.profile_id}/${channel.network}`,
      item_id: item.id,
      summary: {
        title: `Volver a la versión ${number} del texto de «${item.title}»`,
        detail: `${where}: «${base.copy.split('\n')[0].slice(0, 160)}». La versión ${current.number} se conserva y los demás canales no cambian.${lifecycle.isApproved(item, publication) ? ' El texto queda por aprobar.' : ''}`,
        confirm: 'Usar esta versión',
      },
    };
  },
  version: versionOfPiece,
  run(ctx, { item, profile_id, network, number, working }) {
    lifecycle.restoreCopy(ctx, item, profile_id, network, number, { working });
    return `La versión ${number} está en uso.`;
  },
};

/** Las versiones guardadas que se pueden volver a dibujar, y la última que se veía distinta de la de ahora. */
function visualVersions(ctx: Context, item: Item): { numbers: number[]; previous: number | undefined } {
  const numbers = lifecycle.redrawable(ctx, item);
  // Tras un fallo, la última que salió bien es la que está en pantalla.
  if (item.status === 'error') return { numbers, previous: numbers.at(-1) };
  const folder = compositionFolder(ctx.config);
  const print = (iteration: number) => folder.visualPrint(item.id, iteration) ?? String(iteration);
  return { numbers, previous: numbers.filter((number) => number < item.iteration && print(number) !== print(item.iteration)).at(-1) };
}

const spokenList = new Intl.ListFormat('es');

/** Las láminas y el copy de una versión guardada vuelven como versión nueva: ninguna se pierde. */
const restoreVisual: ActionKind<{ item: string; iteration: number }> = {
  tracksPiece: true,
  prepare(ctx, profile, { pieza, version }) {
    const item = requirePiece(ctx, profile, pieza);
    if (!isVisual(item.format)) throw new InputError(`«${item.title}» solo lleva texto: para eso está \`proponer_version\`.`, 409);
    const { numbers, previous } = visualVersions(ctx, item);
    if (!numbers.length) throw new InputError(`«${item.title}» no guarda versiones que se puedan recuperar.`, 409);
    const iteration = Number(version) || previous;
    if (!iteration) throw new InputError('La pieza no tiene una versión anterior que se vea distinta.', 409);
    if (iteration === item.iteration && item.status !== 'error') throw new InputError('Esa versión ya está en uso.', 409);
    if (!numbers.includes(iteration)) throw new InputError(`La pieza guarda las versiones ${spokenList.format(numbers.map(String))}.`, 404);
    if (!lifecycle.canReproduce(item)) throw new InputError(`«${item.title}» no puede volver a otra versión ahora: está en ${item.status}.`, 409);
    return {
      payload: { item: item.id, iteration },
      target: item.id,
      item_id: item.id,
      summary: {
        title: `Volver a la versión ${iteration} de «${item.title}»`,
        detail: `La pieza vuelve a verse como en la versión ${iteration}, con sus textos y su copy.${iteration === item.iteration ? '' : ` La versión ${item.iteration} se conserva.`}`,
        confirm: 'Usar esta versión',
      },
    };
  },
  version: versionOfPiece,
  run(ctx, { item, iteration }) {
    lifecycle.reproduceVersion(ctx, item, iteration);
    return `La versión ${iteration} se está dibujando de nuevo.`;
  },
};

export const ACTION_KINDS: Record<string, ActionKind> = { montaje: approveEdit, producir: produce, crear_perfil: createProfile, archivo: changeFiles, 'deshacer-memoria': undoMemory, aprendizaje: saveLearning, 'cambio-aprendizaje': changeLearning, logo: changeLogo, guia: useGuide, recurso: saveResource, 'estado-de-recurso': changeResource, sonido: changeSound, 'story-de-foto': photoStory, ajustar: adjust, voz: changeVoice, grabacion: useRecording, 'recuperar-texto': restore, 'recuperar-visual': restoreVisual, publicar: confirmOutput, 'version-de-video': adaptVideo, plantilla: saveTemplate, 'contexto-plantilla': describeTemplate, especialista: createSpecialist, skill: installSkill, 'cambio-de-skill': changeSkill, pendientes: resolvePending, rutina: saveRoutine, 'estado-de-rutina': switchRoutine };

export const RESTARTED = 'El servidor se detuvo mientras se ejecutaba. Revisa si llegó a hacerse antes de pedirla otra vez.';
const STALE = 'Cambió desde que se preparó esta propuesta. Revisa cómo está ahora y pídela otra vez.';

type Origin = Pick<ActionProposal, 'profile_id' | 'conversation_id' | 'message_id'>;

export function propose(ctx: Context, origin: Origin, kind: string, input: Record<string, unknown>): ActionProposal {
  const action = ACTION_KINDS[kind];
  const { payload, summary, target = null, item_id = null } = action.prepare(ctx, origin.profile_id, input);
  const expected_version = action.version?.(ctx, origin.profile_id, payload) ?? null;
  return ctx.store.coordination.propose({ ...origin, kind, payload, summary, target, item_id, expected_version });
}

function own(ctx: Context, profile: string, id: string): ActionProposal {
  const found = ctx.store.coordination.proposal(profile, id);
  if (!found) throw new InputError('No existe esa propuesta.', 404);
  return found;
}

/** Ejecuta la propuesta una sola vez. Repetir la confirmación devuelve lo que pasó con la primera. */
export async function confirm(ctx: Context, profile: string, id: string, by: string, choice?: unknown): Promise<Card> {
  const { coordination } = ctx.store;
  const proposal = own(ctx, profile, id);
  const { status, kind, expected_version, summary: { choices } } = proposal;
  let { payload } = proposal;
  if (status === 'vencida') throw new InputError(STALE, 409);
  if (status === 'descartada' || status === 'reemplazada') throw new InputError('Esa propuesta ya no está vigente.', 409);
  if (status === 'propuesta') {
    const action = ACTION_KINDS[kind];
    const chosen = String(choice ?? choices?.value ?? '');
    if (choices && !choices.options.some(({ value }) => value === chosen)) throw new InputError('Esa opción no está en la propuesta.');
    // Una acción que ya no existe la dejó una versión anterior de la app: se pide otra vez.
    if (stale(ctx, proposal)) {
      coordination.settle(id, 'propuesta', 'vencida', { error: STALE });
      throw new InputError(STALE, 409);
    }
    if (action.choose && choice !== undefined) payload = action.choose(payload, choice);
    if (coordination.claim(id, by)) {
      let started = false;
      try {
        if (action.validate) {
          await action.validate(ctx, payload);
          if (action.version && action.version(ctx, profile, payload) !== expected_version) {
            coordination.settle(id, 'confirmando', 'vencida', { error: STALE });
            return card(ctx, own(ctx, profile, id));
          }
        }
        started = true;
        const done = await action.run(ctx, payload, id, choices ? chosen : '');
        coordination.settle(id, 'confirmando', 'confirmada', typeof done === 'string' ? { outcome: done } : done);
      } catch (error) {
        const refused = error instanceof InputError || error instanceof lifecycle.LifecycleError;
        if (!refused) ctx.log.error('propuesta.fallo', `La acción ${kind} falló: ${error instanceof Error ? error.message : String(error)}`);
        // Si `run` no empezó, no hay nada que revisar: se puede confirmar otra vez.
        coordination.settle(id, 'confirmando', refused || !started ? 'propuesta' : 'fallida', {
          error: refused ? error.message : started ? 'No se pudo completar. Revisa si llegó a hacerse antes de pedirla otra vez.' : 'No se pudo comprobar. Confirma otra vez.',
        });
      }
    }
  }
  return card(ctx, own(ctx, profile, id));
}

/** Deshace lo confirmado, una sola vez. Es la salida cuando un cambio deja al coordinador sin poder responder. */
export function undo(ctx: Context, profile: string, id: string): Card {
  const proposal = own(ctx, profile, id);
  const action = ACTION_KINDS[proposal.kind];
  if (!undoable(proposal) || !action?.undo) throw new InputError(proposal.undone_at ? 'Ya se deshizo.' : 'Esto no se puede deshacer desde aquí.', 409);
  ctx.store.coordination.undone(id, action.undo(ctx, proposal.undo));
  return card(ctx, own(ctx, profile, id));
}

const undoable = ({ status, undo }: ActionProposal) => status === 'confirmada' && undo !== null;

/** Los archivos de la skill que propone instalar o cambiar una tarjeta, para leerlos antes de confirmar y después. */
export function skillContents(ctx: Context, profile: string, id: string): SkillContents {
  const { kind, payload } = own(ctx, profile, id);
  if (kind === 'cambio-de-skill') {
    const change = payload as SkillChangePayload;
    return { name: change.name, description: '', files: comparedFiles(ctx, change) };
  }
  if (kind !== 'skill') throw new InputError('Esa propuesta no instala una skill.', 404);
  const { name, description, files } = payload as SkillPackage;
  return { name, description, files };
}

export function discard(ctx: Context, profile: string, id: string): Card {
  const { status, kind, payload } = own(ctx, profile, id);
  if (status === 'confirmando' || status === 'confirmada') throw new InputError('Ya se confirmó: descartarla no la deshace.', 409);
  if (status === 'propuesta') ACTION_KINDS[kind]?.discard?.(ctx, payload);
  ctx.store.coordination.settle(id, 'propuesta', 'descartada');
  return card(ctx, own(ctx, profile, id));
}

/** Las acciones con que un video llega a su preproducción o la cambia. */
const PREPRODUCING = ['producir', 'ajustar', 'voz', 'grabacion'];

/**
 * Si la propuesta puso a escribir la preproducción de un video, y no a producir lo aprobado. Una pieza con versiones puede
 * no tener aprobación, porque volvió a idea o es de antes de anotarla: ya no se preproduce.
 */
export const asksPreproduction = ({ kind, status, confirmed_at }: ActionProposal, item: Item): boolean =>
  PREPRODUCING.includes(kind) && status === 'confirmada' && durationKey(item) !== null && (item.approved_at ? (confirmed_at ?? '') <= item.approved_at : item.iteration === 0);

/** Cómo va la pieza que puso a trabajar la propuesta, o null si no pone a trabajar ninguna. */
export function workOf(ctx: Context, proposal: ActionProposal, item: Item): Extract<Card, { type: 'propuesta' }>['work'] {
  const { status, kind, confirmed_at } = proposal;
  if (status !== 'confirmada' || !confirmed_at || !ACTION_KINDS[kind]?.tracksPiece) return null;
  // La preproducción de un video se cuenta en su propia tarjeta (preproduction-card.ts).
  if (asksPreproduction(proposal, item)) return null;
  // Una indicación para una idea queda guardada: nadie se puso a trabajar.
  const job = ctx.store.latestJob(item.id);
  if (!job || job.created_at < confirmed_at) return null;
  // Lo que pasó después de confirmar la siguiente es de esa.
  const until = ctx.store.coordination.nextConfirmed(proposal);
  if (!until && lifecycle.busy(ctx, item.id)) return { busy: true, error: null, notices: [] };
  const notices = ctx.store.listEvents(item.id).filter(({ kind, at }) => kind === 'aviso' && at >= confirmed_at && (!until || at < until)).map(({ detail }) => detail);
  // Escribir la preproducción y producirla pueden avisar de lo mismo.
  return { busy: false, error: until ? null : item.error, notices: [...new Set(notices)] };
}

/** El mensaje del hilo donde se pidió por última vez que alguien trabajara en la pieza; null si no se pidió en uno. */
export function askedIn(ctx: Context, { id, profile_id, conversation_id, message_id }: Item): PieceWork['origin'] {
  const last = ctx.store.coordination.proposalsOfItem(profile_id, id)
    .filter(({ kind, confirmed_at }) => confirmed_at && ACTION_KINDS[kind]?.tracksPiece)
    .sort((a, b) => (a.confirmed_at as string).localeCompare(b.confirmed_at as string)).at(-1);
  const thread = last?.conversation_id ?? conversation_id;
  const message = last?.message_id ?? message_id;
  return thread && message && ctx.store.conversations.get(profile_id, thread) ? { thread, message } : null;
}

/** El texto con que se abre en el visor una pieza terminada: el del perfil si sale en varios canales. */
export function reviewable(ctx: Context, item: Item): CopyRef | null {
  if (!isVisual(item.format) || !item.iteration) return null;
  const written = ctx.store.listPublications(item.id).filter(({ copy_version }) => copy_version !== null);
  const text = written.find(({ profile_id }) => profile_id === item.profile_id) ?? written[0];
  return text ? { profile_id: text.profile_id, network: text.network, number: text.copy_version as number } : null;
}

/** Si cambió aquello sobre lo que actúa, o la acción ya no existe: así no se puede confirmar. */
export function stale(ctx: Context, { kind, profile_id, payload, expected_version }: ActionProposal): boolean {
  const action = ACTION_KINDS[kind];
  return !action || (!!action.version && action.version(ctx, profile_id, payload) !== expected_version);
}

/** Qué fue de lo confirmado, según su acción; null si ella no lo dice. */
export const standing = (ctx: Context, proposal: ActionProposal): Standing | null => ACTION_KINDS[proposal.kind]?.standing?.(ctx, proposal.profile_id, proposal.payload, proposal) ?? null;

/** Los adjuntos que una propuesta volvió material del perfil. */
export const attachmentsOf = ({ kind, payload }: ActionProposal): string[] => ACTION_KINDS[kind]?.attachments?.(payload) ?? [];

/** Si `later` es otra decisión sobre lo mismo y deja sin efecto la anterior. */
export const corrects = (later: ActionProposal, { kind, target }: ActionProposal): boolean =>
  later.kind === kind && target !== null && later.target === target && !ACTION_KINDS[kind]?.adds;

/** Si la tarjeta de una publicación muestra algo que ya no es lo que saldría, o a algún destino le falta un dato. */
const outdated = (ctx: Context, proposal: ActionProposal, item: Item | null): boolean =>
  proposal.kind === 'publicar' && proposal.status === 'propuesta' && !!item && (missing(ctx, item).length > 0 || stale(ctx, proposal));

export function card(ctx: Context, proposal: ActionProposal): Card {
  const { id, kind, outcome, profile_id, item_id } = proposal;
  const summary = kind === 'archivo' && !proposal.summary.change && proposal.status !== 'propuesta' ? { ...proposal.summary, change: settledChange(ctx, profile_id, proposal.payload) } : proposal.summary;
  const text = summary.output?.destinations.find(({ copy_version }) => copy_version !== null);
  const item = ownPiece(ctx, profile_id, item_id);
  const [status, error] = outdated(ctx, proposal, item) ? ['vencida' as const, STALE] : [proposal.status, proposal.error];
  const work = item && workOf(ctx, proposal, item);
  const copy = text
    ? { profile_id: text.profile_id, network: text.network, number: text.copy_version as number }
    : item && work && !work.busy ? reviewable(ctx, item) : null;
  // Una vez decidida vale la fecha de la pieza, que se pudo mover después.
  const offered = !item || status === 'propuesta' || status === 'confirmando';
  const publication = kind === 'publicar' && item_id ? publicationOf(ctx, profile_id, item_id, offered ? (proposal.payload as { at: string }).at : null) : null;
  return { type: 'propuesta', id, kind, summary, status, error, outcome, undoable: undoable(proposal), undone: proposal.undone_at !== null, piece: pieceOf(ctx, profile_id, item_id), copy, work, progress: item && work?.busy ? ofPiece(ctx, item) : null, worked: status === 'confirmada' && !!ACTION_KINDS[kind]?.tracksPiece, publication };
}
