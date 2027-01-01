/**
 * Los encargos: trabajo que el coordinador delega en un especialista. Cada uno corre como una ejecución de la cola, con
 * su historial y su costo, y sobrevive a un reinicio. El especialista no publica, no abre hilos ni pide confirmaciones:
 * devuelve un resultado o una pregunta. Un especialista nuevo se suma en `ASSIGNMENT_KINDS`.
 */
import { assignmentNow } from './activity.ts';
import { type Execution, log, type Run } from './agents.ts';
import { citeOf, missingNotice, pieceCite } from './citas.ts';
import { identify, type Opened, readTools } from './catalog.ts';
import type { Context } from './context.ts';
import type { Outcome } from './coordination-store.ts';
import { cardPiece } from './destinations.ts';
import { type Assignment, type Card, channelId, FinalError, InputError, type Item, type Job, LimitReachedError, ProviderAuthError } from './domain.ts';
import { agendaTool } from './agenda.ts';
import { cleanupEdit, youtubeAssignments } from './youtube.ts';
import { videoAssignments } from './video-analysis.ts';
import { idea } from './ideas.ts';
import { investigacion, plan, planView } from './plans.ts';
import { requireSource, type Source } from './derivadas.ts';
import { DEFAULT_MINUTES, exhaustedReason, limitsOf } from './research.ts';
import type { NewSource } from './research-store.ts';
import { copyDeArchivo } from './final-file-copy.ts';
import { correccion, texto } from './texts.ts';
import { LifecycleError } from './lifecycle.ts';
import { serveTools } from './mcp.ts';
import { publicationOf } from './scheduling.ts';
import { especialista, specialistMinutes } from './specialists.ts';
import { openReferences, type References } from './referencias.ts';
import { type Materials } from './web-sources.ts';
import { threadFiles } from './thread.ts';
import { givenFiles } from './work-folders.ts';
import { ofAssignment } from './work.ts';

/** Lo que dura un encargo si su agente no declara `maxMinutes`: acota también cuánto retiene un despliegue. */
const ASSIGNMENT_MINUTES = DEFAULT_MINUTES;
const MAX_BRIEF = 4000;
/** Cuántos encargos puede abrir un solo mensaje. */
const MAX_PER_MESSAGE = 5;
const MAX_REFS = 10;
/** El servidor de herramientas propias: llegan al agente como `mcp__contenido__<herramienta>`. */
export const TOOLS_SERVER = 'contenido';

export type AssignmentKind = {
  /** Quien lo atiende siempre. Sin él lo dice `contexto/encargos.md`: solo se fija en los encargos de video: el montaje y el análisis de un adjunto. */
  agent?: string;
  /** Cuánto puede durar, si no alcanza con los minutos de su agente. */
  minutes?: number;
  /** Los turnos de codificación no necesitan copiar de nuevo los videos de referencia. */
  needsReferences?(ctx: Context, assignment: Assignment): boolean;
  /** `opened`: lo que el agente abrió con las herramientas de consulta. */
  run(run: Run, assignment: Assignment, materials: Materials, opened: Map<string, Opened>): Promise<Outcome | { more: true }>;
};
export const ASSIGNMENT_KINDS: Record<string, AssignmentKind> = { idea, texto, correccion, investigacion, plan, copy: copyDeArchivo, especialista, ...youtubeAssignments, ...videoAssignments };

/** Lo que el agente lee de una herramienta que falló: lo que puede corregir, nunca el detalle interno. */
export const toolError = (ctx: Context) => (error: unknown) => {
  if (error instanceof InputError || error instanceof LifecycleError) return error.message;
  ctx.log.error('herramientas', error instanceof Error ? error.message : String(error));
  return 'No se pudo completar. Sigue sin esta herramienta.';
};

const enqueue = (ctx: Context, { kind, specialist }: Pick<Assignment, 'kind' | 'specialist'>) => () => ctx.store.enqueue(Object.hasOwn(youtubeAssignments, kind) ? 'montaje' : 'encargo', specialist ?? ASSIGNMENT_KINDS[kind].agent ?? ctx.workspace.attendant(kind), null) as Job;

function text(value: unknown, name: string): string {
  const read = typeof value === 'string' ? value.trim() : '';
  if (!read) throw new InputError(`Falta ${name}.`);
  if (read.length > MAX_BRIEF) throw new InputError(`${name} supera los ${MAX_BRIEF} caracteres.`);
  return read;
}

type Origin = Pick<Assignment, 'profile_id' | 'conversation_id' | 'message_id'>;

/** Comprueba que el mensaje todavía puede abrir esos encargos. */
export function requireRoom(ctx: Context, { conversation_id, message_id }: Origin, more = 1): void {
  const open = ctx.store.coordination.assignments(conversation_id).filter((assignment) => assignment.message_id === message_id).length;
  if (open + more > MAX_PER_MESSAGE) throw new InputError(`Un mensaje admite hasta ${MAX_PER_MESSAGE} encargos.`);
}

export function assign(ctx: Context, origin: Origin, kind: string, input: { brief: unknown; refs: unknown; target?: Assignment['target']; specialist?: string; sources?: NewSource[]; source?: Source }): Assignment {
  const brief = text(input.brief, 'el encargo');
  const specialist = input.specialist ?? null;
  const asked = Array.isArray(input.refs) ? input.refs.map(String) : [];
  if (kind === 'guion-youtube' && asked.length > MAX_REFS) throw new InputError(`Señala hasta ${MAX_REFS} archivos. Puedes pegar el guion en el chat.`);
  // Sus referencias son adjuntos del hilo, no materiales del catálogo.
  if (kind === 'guion-youtube' || Object.hasOwn(videoAssignments, kind)) return ctx.store.coordination.assign({ ...origin, kind, brief, refs: asked, target: null }, enqueue(ctx, { kind, specialist }));
  const refs = identify(ctx, origin.profile_id, asked).map(({ id }) => id);
  const missing = asked.filter((id) => !refs.includes(id));
  if (missing.length) throw new InputError(`No existen en este perfil: ${missing.join(', ')}. Usa los id que devuelve buscar.`);
  if (refs.length > MAX_REFS) throw new InputError(`Señala hasta ${MAX_REFS} referencias.`);
  const { sources = [], source } = input;
  if (source) requireSource(ctx, origin.profile_id, source);
  return ctx.store.coordination.assign({ ...origin, kind, brief, refs, target: input.target ?? null, source, specialist }, (id) => {
    const job = enqueue(ctx, { kind, specialist })();
    if (sources.length) ctx.store.research.open(id, sources, limitsOf(ctx, job.agent, sources.length));
    return job;
  });
}

/** Retoma el mismo encargo, con la aclaración de la persona si la hay. Si ya está en marcha, no cambia nada. */
export function resume(ctx: Context, assignment: Assignment, answer = ''): Assignment {
  const { id, brief, question, status, profile_id } = assignment;
  if (status === 'hecho') throw new InputError('Ese encargo ya terminó.', 409);
  if (status !== 'pendiente') {
    const clarified = answer ? `${brief}\n\n${question ? `Pregunta: ${question}\n` : ''}Aclaración: ${text(answer, 'la aclaración')}` : brief;
    ctx.store.coordination.resume(id, clarified, () => {
      ctx.store.research.resume(id, answer !== '');
      return enqueue(ctx, assignment)();
    });
  }
  return ctx.store.coordination.assignment(profile_id, id) as Assignment;
}

function own(ctx: Context, profile: string, id: string): Assignment {
  const found = ctx.store.coordination.assignment(profile, id);
  if (!found) throw new InputError('No existe ese encargo.', 404);
  return found;
}

/** Reintento de la persona: solo de lo que falló o se detuvo; una pregunta se responde en el chat. */
export function retry(ctx: Context, profile: string, id: string): void {
  const assignment = own(ctx, profile, id);
  if (assignment.status === 'aclaracion') throw new InputError('Responde la pregunta en el chat para seguir.', 409);
  resume(ctx, assignment);
}

/** Si ya terminó, no cambia nada: la pieza creada se queda. */
export async function cancel(ctx: Context, profile: string, id: string): Promise<void> {
  const { status, job_id } = own(ctx, profile, id);
  if (status === 'pendiente') await ctx.queue.cancel(job_id);
}

function explain(error: unknown, late: boolean): string {
  if (late) return 'El encargo tardó demasiado. Reinténtalo o pídelo más concreto.';
  if (error instanceof ProviderAuthError) return 'Claude no tiene la sesión iniciada en el servidor. Iníciala allí y reinténtalo.';
  if (error instanceof LimitReachedError) return 'El encargo superó el límite de la ejecución. Pídelo más concreto.';
  if (error instanceof InputError || error instanceof LifecycleError) return error.message;
  return 'No se pudo completar el encargo. Reinténtalo.';
}

/** Corre el encargo de una ejecución de la cola. Si ya terminó (un reinicio justo después de guardar), no repite nada. */
/** Lo que cita el encargo, y lo que citó la persona en el mensaje que lo pidió. La pieza que se corrige ya va aparte. */
function citedText(ctx: Context, assignment: Assignment): string {
  const { brief, conversation_id, message_id, target, source, kind } = assignment;
  if (ASSIGNMENT_KINDS[kind].needsReferences?.(ctx, assignment) === false) return '';
  const refs = ctx.store.conversations.messages(conversation_id).find(({ id }) => id === message_id)?.refs ?? [];
  // Una idea sin producir no tiene resultado que abrir: su ficha llega con los materiales.
  return [brief, ...(source ? [pieceCite(source.item_id, source.version)] : []), ...refs.filter(({ kind, id, version }) => kind === 'pieza' && id !== target?.item_id && version > 0).map(citeOf)].join('\n');
}

export async function runAssignment({ ctx, job, signal }: Execution): Promise<void> {
  const { coordination } = ctx.store;
  const assignment = coordination.assignmentOfJob(job.id);
  if (assignment?.status !== 'pendiente') return;
  const limit = AbortSignal.timeout((ASSIGNMENT_KINDS[assignment.kind].minutes ?? (assignment.specialist ? specialistMinutes(ctx, assignment) : ctx.workspace.agentSettings(job.agent).maxMinutes) ?? ASSIGNMENT_MINUTES) * 60_000);
  // Corregir el texto de la cuenta de otro perfil corre como ese perfil: lee sus documentos y no los del dueño de la pieza.
  const profile = assignment.target?.profile_id ?? assignment.profile_id;
  const run: Run = { ctx, job, profile, signal: signal ? AbortSignal.any([signal, limit]) : limit };
  const current = () => coordination.assignmentOfJob(job.id)?.status === 'pendiente';
  // Entre el turno que lo encargó y este, pudo retirarse algo del hilo.
  if (givenFiles(ctx, assignment.conversation_id)) threadFiles(ctx, assignment.profile_id, assignment.conversation_id);
  const opened = new Map<string, Opened>();
  const { server, close } = await serveTools(TOOLS_SERVER, [...readTools({ ctx, profile, opened }), agendaTool(ctx, profile)], toolError(ctx));
  let references: References | null = null;
  try {
    const { unavailable, ...ready } = await openReferences(ctx, { id: assignment.id, profile, text: citedText(ctx, assignment), self: assignment.target?.item_id }, toolError(ctx), run.signal);
    references = ready;
    const outcome = await ASSIGNMENT_KINDS[assignment.kind].run(run, assignment, { server, references }, opened);
    run.signal?.throwIfAborted();
    // Un intento que terminó tarde ya no es el del encargo: lo que trae no se guarda.
    if (!current()) return;
    if ('more' in outcome) {
      // Un tramo terminado cede el carril. Sigue siendo el mismo encargo, con el mismo botón de detener.
      coordination.resume(assignment.id, assignment.brief, enqueue(ctx, assignment));
      return;
    }
    const missing = unavailable.map((each) => `No se usó una referencia: ${missingNotice(ctx, assignment.conversation_id, each)}.`);
    coordination.finish(assignment.id, 'question' in outcome ? outcome : { ...outcome, note: [outcome.note, ...missing].filter(Boolean).join('\n\n') });
    if ('montage' in outcome) {
      try { cleanupEdit(ctx, assignment); }
      catch (error) { ctx.log.error('montaje', String(error)); }
    }
    if (!('question' in outcome)) log(run, 'step', 'Encargo terminado', outcome.used.map(({ title }) => title).join('\n'));
  } catch (error) {
    if (signal?.aborted) throw error;
    if (current()) coordination.end(assignment.id, 'fallido', exhaustedReason(ctx, assignment.id) ?? explain(error, limit.aborted));
    // Como en el chat, la persona decide si reintenta.
    throw new FinalError(error instanceof Error ? error.message : String(error));
  } finally {
    close();
    references?.cleanup();
  }
}

export function assignmentCancelled(ctx: Context, job: Job): void {
  const assignment = ctx.store.coordination.assignmentOfJob(job.id);
  if (assignment) ctx.store.coordination.end(assignment.id, 'cancelado', assignment.target ? 'El encargo se detuvo. El texto quedó como estaba.' : 'El encargo se detuvo. No se creó ninguna pieza.');
}

/** El estado de los materiales usados: si cambiaron o ya no están. De una página de la web solo se sabe que se leyó. */
export function usedNow(ctx: Context, { profile_id, used }: Assignment) {
  const now = new Map(identify(ctx, profile_id, used.map(({ id }) => id)).map(({ id, version }) => [id, version]));
  return used.map((reference) => ({ ...reference, changed: !reference.url && now.get(reference.id) !== reference.version }));
}

export function pieceOf(ctx: Context, profile: string, id: string | null) {
  const item: Item | null = id ? ctx.store.getItem(id) : null;
  return item?.profile_id === profile ? cardPiece(ctx, item) : null;
}

export function card(ctx: Context, assignment: Assignment): Card {
  const { id, kind, brief, status, question, note, error, job_id, item_id, profile_id } = assignment;
  const piece = pieceOf(ctx, profile_id, item_id);
  const written = piece && ctx.store.copies.ofAssignment(id);
  const last = ctx.store.getJob(job_id);
  const job = status === 'pendiente' ? last : null;
  return {
    type: 'encargo',
    id, kind, specialist: assignment.specialist, brief, status, question, note, error,
    running: job?.status === 'running',
    worked: last !== null,
    now: job?.status === 'running' ? assignmentNow(ctx, assignment.target?.profile_id ?? profile_id, job) : null,
    progress: job && ofAssignment(ctx, assignment),
    piece,
    copy: written && { profile_id: written.profile_id, network: written.network, number: written.number },
    plan: assignment.plan && planView(ctx, assignment, assignment.plan),
    used: usedNow(ctx, assignment),
    publication: assignment.target && { ...publicationOf(ctx, profile_id, assignment.target.item_id), channel: channelId(assignment.target) },
  };
}
