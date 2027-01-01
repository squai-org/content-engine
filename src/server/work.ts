/**
 * El trabajo de un perfil que corre aparte del chat: qué corre, qué espera turno, qué terminó hoy y cómo va cada uno por
 * dentro. No guarda nada: se arma con la cola y con lo que registra cada ejecución, así que dice lo mismo en todos los
 * hilos y tras un reinicio.
 */
import { assignmentNow } from './activity.ts';
import * as assignments from './assignments.ts';
import { unchecked } from './claude-version.ts';
import type { Context } from './context.ts';
import { cardPiece } from './destinations.ts';
import { type Assignment, type ConversationSummary, dayStart, durationKey, InputError, type Item, type Job, type Pending, type Work, type WorkBoard, type WorkDetail } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { reviewable } from './proposals.ts';
import { LANES, laneOf, MAX_ATTEMPTS } from './queue.ts';
import { exhaustedReason, readsNext, researchView } from './research.ts';
import type { Store } from './db.ts';
import { say } from './work-messages.ts';
import { helpers, said, tell } from './work-steps.ts';

/** Lo que hace el servidor para sí mismo, y las respuestas del chat, que se ven en su hilo. */
const INTERNAL: Job['action'][] = ['chat', 'describe', 'memoria'];
/** Lo que arma el servidor sin un agente. */
const SERVER_ONLY: Job['action'][] = ['report', 'video'];
/** Los trabajos de toda la semana, que no son de un perfil: se ven en todos. */
const WEEKLY: Partial<Record<Job['action'], string>> = { plan: 'Plan de la semana', report: 'Informe semanal' };

export const NO_WORK = 'No existe ese trabajo.';

type Subject = { id: string; job: Job; item: Item | null; assignment: Assignment | null };

/** El id del trabajo al que pertenece una ejecución; null si es interna. */
export function workOfJob(store: Store, job: Job): string | null {
  if (INTERNAL.includes(job.action)) return null;
  if (job.item_id) return `pieza-${job.item_id}`;
  if (WEEKLY[job.action]) return `ejecucion-${job.id}`;
  const assignment = store.coordination.assignmentOfJob(job.id);
  return assignment && `encargo-${assignment.id}`;
}

/** De qué trabajo de este perfil es una ejecución; null si es de otro, es interna o ya la reemplazó otra del mismo encargo. */
function subjectOf(ctx: Context, profile: string, job: Job): Subject | null {
  if (INTERNAL.includes(job.action)) return null;
  if (job.item_id) {
    const item = ctx.store.getItem(job.item_id);
    return item?.profile_id === profile ? { id: `pieza-${item.id}`, job, item, assignment: null } : null;
  }
  if (WEEKLY[job.action]) return { id: `ejecucion-${job.id}`, job, item: null, assignment: null };
  const assignment = ctx.store.coordination.assignmentOfJob(job.id);
  if (assignment?.profile_id !== profile) return null;
  return { id: `encargo-${assignment.id}`, job, item: ctx.store.getItem(assignment.target?.item_id ?? assignment.item_id ?? ''), assignment };
}

export function statusOf({ status, error }: Job): Work['status'] {
  if (status === 'running') return 'en-curso';
  // Lo que cortó un reinicio también vuelve a la cola, pero no falló.
  if (status === 'queued') return error ? 'reintento' : 'en-espera';
  return status === 'done' ? 'hecho' : status === 'failed' ? 'fallido' : 'detenido';
}

/** Lo que va antes de una ejecución en su carril. */
function aheadOf(ctx: Context, profile: string, job: Job): Work['ahead'] {
  const lane = ctx.store.activeJobs().filter(({ action }) => laneOf(action) === laneOf(job.action));
  const before = lane.slice(0, lane.findIndex(({ id }) => id === job.id));
  if (before.length < LANES[laneOf(job.action)]) return null;
  const last = before[before.length - 1];
  const item = last.item_id ? ctx.store.getItem(last.item_id) : null;
  return { title: item?.profile_id === profile ? item.title : null, count: before.length };
}

/** Qué está haciendo cuando su último paso no lo dice. */
function base({ job, item, assignment }: Subject): string {
  if (assignment) return 'Leyendo el encargo';
  if (job.action === 'report') return 'Armando el informe';
  if (job.action === 'video') return 'Preparando el video para su red';
  if (job.action === 'plan') return item ? 'Completando los datos de la pieza' : 'Planeando la semana';
  if (job.action === 'revise') return 'Aplicando el ajuste';
  const video = item !== null && durationKey(item) !== null;
  if (item?.status === 'preproduccion') return video ? 'Escribiendo el guion y la propuesta' : 'Escribiendo los textos';
  return video ? 'Componiendo el video' : 'Componiendo la pieza';
}

const secondsOf = (ctx: Context, { started_at, finished_at }: Job): number | null =>
  started_at ? Math.max(0, Math.round((Date.parse(finished_at ?? ctx.now().toISOString()) - Date.parse(started_at)) / 1000)) : null;

function workOf(ctx: Context, profile: string, subject: Subject, told = tell(ctx, profile, subject.job)): Work {
  const { id, job, item, assignment } = subject;
  const status = statusOf(job);
  const running = status === 'en-curso';
  return {
    id,
    title: item?.title ?? (assignment?.specialist ? `Encargo a «${assignment.specialist}»` : WEEKLY[job.action] ?? null),
    kind: assignment?.kind ?? job.action,
    status,
    now: running ? (assignment ? assignmentNow(ctx, assignment.target?.profile_id ?? profile, job) : (told.now ?? base(subject))) : null,
    percent: told.percent,
    seconds: job.status === 'queued' ? null : secondsOf(ctx, job),
    ahead: status === 'en-espera' ? aheadOf(ctx, profile, job) : null,
    retry: status === 'reintento' ? { at: job.run_after, attempt: job.attempts + 1, of: MAX_ATTEMPTS } : null,
    piece: item?.profile_id === profile ? cardPiece(ctx, item) : null,
  };
}

/** Cómo va la última ejecución de una pieza; null si nadie trabajó en ella. */
export function ofPiece(ctx: Context, item: Item): Work | null {
  const job = ctx.store.latestJob(item.id);
  return job && workOf(ctx, item.profile_id, { id: `pieza-${item.id}`, job, item, assignment: null });
}

/** Cómo va un encargo. */
export function ofAssignment(ctx: Context, assignment: Assignment): Work | null {
  const job = ctx.store.getJob(assignment.job_id);
  const subject = job && subjectOf(ctx, assignment.profile_id, job);
  return subject && workOf(ctx, assignment.profile_id, subject);
}

/** Lo que muestra el panel. `pending`: lo que espera a la persona; una pieza que está ahí no se repite entre lo terminado. */
export function board(ctx: Context, profile: string, pending: Pending[], proposals: ConversationSummary[]): WorkBoard {
  const subjects = (jobs: Job[]) => jobs.flatMap((job) => subjectOf(ctx, profile, job) ?? []);
  const active = subjects(ctx.store.activeJobs());
  const shown = new Set([...active.map(({ id }) => id), ...pending.map(({ item }) => `pieza-${item.id}`)]);
  // De cada trabajo vale la última vez que corrió.
  const ended = new Map(subjects(ctx.store.endedJobs(dayStart(ctx.now(), ctx.config.timezone).toISOString())).map((subject) => [subject.id, subject]));
  const works = active.map((subject) => workOf(ctx, profile, subject));
  return {
    pending,
    proposals,
    running: works.filter(({ status }) => status === 'en-curso'),
    waiting: works.filter(({ status }) => status !== 'en-curso'),
    ended: [...ended.values()].filter(({ id }) => !shown.has(id)).reverse().map((subject) => workOf(ctx, profile, subject)),
  };
}

/** El trabajo de la ruta. Uno de otro perfil responde como si no existiera. */
function find(ctx: Context, profile: string, id: string): Subject {
  const [, kind, key] = /^(pieza|encargo|ejecucion)-(.+)$/.exec(id) ?? [];
  const job = kind === 'pieza' ? ctx.store.latestJob(key)
    : kind === 'encargo' ? ctx.store.getJob(ctx.store.coordination.assignment(profile, key)?.job_id ?? '')
    : kind === 'ejecucion' ? ctx.store.getJob(key) : null;
  const subject = job && subjectOf(ctx, profile, job);
  if (subject?.id !== id) throw new InputError(NO_WORK, 404);
  return subject;
}

/** Si no hay un agente a quien escribirle: lo hace el servidor, como leer una fuente de una investigación. */
const unattended = (ctx: Context, { job, assignment }: Subject): boolean => SERVER_ONLY.includes(job.action) || (assignment !== null && readsNext(ctx, assignment.id));

/** Repetirlo solo se ofrece si lo que quedó lo admite: un guion sin aprobar se aprueba, no se vuelve a correr. */
function canRetry(ctx: Context, { job, item, assignment }: Subject): boolean {
  if (assignment && exhaustedReason(ctx, assignment.id)) return false;
  if (job.status !== 'failed' && job.status !== 'cancelled') return false;
  if (assignment) return assignment.status === 'fallido' || assignment.status === 'cancelado';
  if (!item) return true;
  if (item.status === 'preproduccion' && item.spec) return false;
  return lifecycle.canRerun(job, item);
}

export function detail(ctx: Context, profile: string, id: string): WorkDetail {
  const subject = find(ctx, profile, id);
  const { job, item, assignment } = subject;
  const owner = assignment?.target?.profile_id ?? profile;
  const told = tell(ctx, owner, job);
  const failed = job.status === 'failed';
  return {
    ...workOf(ctx, profile, subject, told),
    brief: assignment?.brief ?? null,
    origin: assignment && { thread: assignment.conversation_id, message: assignment.message_id },
    steps: told.steps,
    research: assignment && researchView(ctx, assignment.id),
    helpers: helpers(ctx, owner, job),
    // El del encargo está dicho para la persona; el de una pieza es el que ya muestra su ventana.
    error: failed ? (assignment?.error ?? item?.error ?? job.error) : null,
    messages: said(ctx, job),
    can: { stop: job.status === 'queued' || job.status === 'running', retry: canRetry(ctx, subject), write: job.status === 'running' && !unattended(ctx, subject) && !unchecked() },
    copy: job.status === 'done' && item && !assignment ? reviewable(ctx, item) : null,
  };
}

export async function stop(ctx: Context, profile: string, id: string): Promise<WorkDetail> {
  await ctx.queue.cancel(find(ctx, profile, id).job.id);
  return detail(ctx, profile, id);
}

/** Le escribe a quien trabaja. `helper`, en el cuerpo, es el subagente que la persona estaba mirando. */
export function write(ctx: Context, profile: string, id: string, body: unknown): WorkDetail {
  const subject = find(ctx, profile, id);
  const { job } = subject;
  const { helper } = (body ?? {}) as Record<string, unknown>;
  if (unattended(ctx, subject)) throw new InputError('Ese trabajo no lo hace un agente: no se le puede escribir.', 409);
  if (unchecked()) throw new InputError('La versión de Claude Code instalada no recibe mensajes mientras trabaja.', 409);
  const about = helper ? helpers(ctx, profile, job).find((each) => each.id === helper) : null;
  if (helper && !about) throw new InputError('No existe ese subagente.', 404);
  say(ctx, job, body, about?.title ?? null);
  return detail(ctx, profile, id);
}

export function retry(ctx: Context, profile: string, id: string): WorkDetail {
  const subject = find(ctx, profile, id);
  const { job, item, assignment } = subject;
  if (!canRetry(ctx, subject)) throw new InputError('Ese trabajo no se puede volver a correr ahora.', 409);
  if (assignment) assignments.retry(ctx, profile, assignment.id);
  // Lo que falló sigue con lo que estaba haciendo, aunque fuera un ajuste.
  else if (item?.status === 'error') lifecycle.requestRun(ctx, 'produce', item.id);
  else {
    const next = lifecycle.rerun(ctx, job);
    if (!item) return detail(ctx, profile, `ejecucion-${next.id}`);
  }
  return detail(ctx, profile, id);
}
