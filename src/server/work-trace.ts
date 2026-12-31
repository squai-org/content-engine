/**
 * Con qué se hizo un trabajo: sus ejecuciones, sus intentos, quién ayudó y cuánto se sabe que gastó. Solo entrega los campos
 * que arma aquí: nunca un pedido, una respuesta, el cuerpo de una herramienta ni el texto de un error, que están en los
 * eventos de la ejecución. No sirve para aprobar nada: es un seguimiento que puede faltar.
 */
import { agentTitle } from './activity.ts';
import type { AttemptRow } from './attempts-store.ts';
import type { Context } from './context.ts';
import { LOG_RETENTION_MS } from './db.ts';
import { type AgentRun, type Assignment, InputError, type Item, type Job, type ModelCall, type TraceAnswer, type TraceAttempt, type TraceExecution, type WorkTrace } from './domain.ts';
import { NO_WORK, statusOf, workOfJob } from './work.ts';

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const between = (from: string, to: string) => Math.max(0, Date.parse(to) - Date.parse(from));
const readIn = (calls: ModelCall[]) => sum(calls.map(({ input, cache_read, cache_write }) => input + cache_read + cache_write));

function answerOf({ id, at, agent, model, effort, session, reason, ok, retries, duration_ms, cost_usd, output_tokens, calls, helper, helpers, reported }: AgentRun): TraceAnswer {
  const heard = calls.length > 0;
  return {
    id, at, agent, model, effort, session, reason, ok, retries, duration_ms,
    title: agentTitle(agent),
    assist: helper !== null,
    cost_usd: reported ? cost_usd : null,
    tokens: {
      input: heard ? sum(calls.map(({ input, cache_write }) => input + cache_write)) : null,
      cached: heard ? sum(calls.map(({ cache_read }) => cache_read)) : null,
      output: reported ? output_tokens : null,
    },
    helpers: helpers.map((each) => {
      const own = calls.filter((call) => call.helper === each.id);
      return { ...each, title: agentTitle(each.agent), calls: own.length, read: readIn(own) };
    }),
  };
}

/** Si de un intento se conoce todo lo que gastó. */
const whole = ({ record, answers }: TraceAttempt, asked: number) =>
  record === 'completo' && answers.length >= asked && answers.every(({ cost_usd }) => cost_usd !== null);

function executionOf(ctx: Context, id: string, job: Job | null, rows: AttemptRow[], since: string): { execution: TraceExecution; complete: boolean } {
  const runs = ctx.store.agentRuns.of(id);
  const last = Math.max(0, job?.attempts ?? 0, ...rows.map(({ attempt }) => attempt), ...runs.map(({ attempt }) => attempt ?? 0));
  const numbers: (number | null)[] = Array.from({ length: last }, (_, index) => index + 1);
  if (runs.some(({ attempt }) => attempt === null)) numbers.unshift(null);
  let complete = true;
  const attempts = numbers.map((attempt): TraceAttempt => {
    const row = rows.find((each) => each.attempt === attempt);
    const answers = runs.filter((run) => run.attempt === attempt).map(answerOf);
    const running = job?.status === 'running' && attempt === job.attempts;
    const asked = row?.asked ?? 0;
    const each: TraceAttempt = {
      attempt,
      record: row ? 'completo' : job && job.created_at < since ? 'caducado' : 'sin-registro',
      waited_ms: row ? between(row.ready_at, row.started_at) : null,
      // De un reinicio se sabe cuándo se notó, no cuándo se cortó.
      worked_ms: row?.ended_at && row.close !== 'reinicio' ? between(row.started_at, row.ended_at) : null,
      close: row?.close ?? null,
      missing: running ? 0 : Math.max(0, asked - answers.length),
      answers,
    };
    complete &&= whole(each, asked);
    return each;
  });
  const known = attempts.flatMap(({ answers }) => answers.flatMap(({ cost_usd }) => cost_usd ?? []));
  // La ejecución ya suma lo que informó cada respuesta, también si su seguimiento falló.
  const spent = job?.cost_usd || sum(known);
  return { execution: { job_id: id, kind: job?.action ?? rows[0].action, status: job && statusOf(job), cost_usd: complete || known.length || spent ? spent : null, attempts }, complete };
}

type Subject = { item: Item | null; assignment: Assignment | null; jobs: Job[] };

/** De quién es el trabajo se decide con su pieza o su encargo de ahora, aunque sus ejecuciones ya no estén. */
function subjectOf(ctx: Context, profile: string, id: string, rows: AttemptRow[]): Subject {
  const { store } = ctx;
  const [, kind, key] = /^(pieza|encargo|ejecucion)-(.+)$/.exec(id) ?? [];
  if (kind === 'pieza') {
    const item = store.getItem(key);
    if (item?.profile_id === profile) return { item, assignment: null, jobs: store.listItemJobs(key) };
  } else if (kind) {
    const assignment = kind === 'encargo' ? store.coordination.assignment(profile, key) : null;
    const job = store.getJob(assignment?.job_id ?? (kind === 'ejecucion' ? key : ''));
    const own = job && workOfJob(store, job) === id;
    if (assignment || own || (kind === 'ejecucion' && rows.length)) return { item: null, assignment, jobs: own ? [job] : [] };
  }
  throw new InputError(NO_WORK, 404);
}

function resultOf(ctx: Context, profile: string, { id, item_id }: Assignment): WorkTrace['result'] {
  const copy = ctx.store.copies.ofAssignment(id);
  const item = ctx.store.getItem(copy?.item_id ?? item_id ?? '');
  if (item?.profile_id !== profile) return null;
  return { item_id: item.id, title: item.title, copy: copy && { profile_id: copy.profile_id, network: copy.network, number: copy.number } };
}

function relatedTo(ctx: Context, profile: string, item: Item): WorkTrace['related'] {
  return {
    item_id: item.id,
    title: item.title,
    versions: ctx.store.listItemVersions(item.id).map(({ iteration }) => iteration),
    proposals: ctx.store.coordination.proposalsOfItem(profile, item.id).map(({ id, kind, status }) => ({ id, kind, status })),
    publications: ctx.store.listPublications(item.id).map(({ profile_id, network, status }) => ({ profile_id, network, status })),
  };
}

export function traceOf(ctx: Context, profile: string, id: string): WorkTrace {
  const { store } = ctx;
  const since = new Date(ctx.now().getTime() - LOG_RETENTION_MS).toISOString();
  const rows = store.attempts.ofWork(id);
  const { item, assignment, jobs } = subjectOf(ctx, profile, id, rows);
  const known = new Map(jobs.map((job) => [job.id, job]));
  const ids = [...new Set([...rows.map(({ job_id }) => job_id), ...known.keys()])];
  const at = (job: string) => known.get(job)?.created_at ?? rows.find(({ job_id }) => job_id === job)?.ready_at ?? '';
  const parts = ids.sort((a, b) => at(a).localeCompare(at(b)))
    .map((job) => executionOf(ctx, job, known.get(job) ?? store.getJob(job), rows.filter(({ job_id }) => job_id === job), since));
  const costs = parts.flatMap(({ execution }) => execution.cost_usd ?? []);
  const expired = !parts.length && (assignment !== null || (item !== null && (item.iteration > 0 || item.spec !== null)));
  const result = assignment && resultOf(ctx, profile, assignment);
  const piece = item ?? (result && store.getItem(result.item_id));
  const asked = assignment ?? (item && (store.coordination.askedFrom(profile, item.id) ?? item));
  const conversation = asked?.conversation_id && asked.message_id !== null ? store.conversations.get(profile, asked.conversation_id) : null;
  return {
    id,
    profile_id: profile,
    since,
    expired,
    origin: conversation && { conversation_id: conversation.id, message_id: Number(asked?.message_id) },
    executions: parts.map(({ execution }) => execution),
    total: { cost_usd: costs.length || (parts.length && parts.every(({ complete }) => complete)) ? sum(costs) : null, complete: !expired && parts.every(({ complete }) => complete) },
    result,
    related: piece && relatedTo(ctx, profile, piece),
  };
}
