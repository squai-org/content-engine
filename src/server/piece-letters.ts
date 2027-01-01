/**
 * Lo que la persona le escribe a quien ya entregó una pieza. Le responde en la misma sesión en que la hizo. Si pide un
 * cambio, la pieza se corrige con sus palabras, como con una anotación. Mientras trabaja, lo escrito va por `work-messages.ts`.
 */
import { setTimeout as wait } from 'node:timers/promises';
import { ask, type Execution, type Run } from './agents.ts';
import * as automations from './automations.ts';
import { compositionFolder } from './composicion.ts';
import type { Context } from './context.ts';
import { type Annotation, FinalError, InputError, type Item, type Job, type PieceLetter, type ProviderSession, SessionLostError } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { askedOf, requirePiece } from './pieces.ts';
import { remembersRemoved } from './session-store.ts';
import { keyOf, textOf } from './work-messages.ts';

/** Lo que dura una respuesta: es un turno de conversación, como los del chat. */
const ANSWER_MINUTES = 5;
/** Cada cuánto mira un trabajo de la pieza si ya se respondió. */
const SETTLED_MS = 250;

type Answer = { respuesta: string; cambia: ('pieza' | 'copy')[] };
const ANSWER_SCHEMA = {
  type: 'object',
  properties: {
    respuesta: { type: 'string', description: 'Lo que le respondes a la persona.' },
    cambia: {
      type: 'array',
      items: { type: 'string', enum: ['pieza', 'copy'] },
      description: 'Lo que pide cambiar: `pieza` es lo que se ve y se oye, y `copy`, el texto con que se publica. Vacío si no pide ningún cambio. El cambio no se hace en este turno: empieza después de tu respuesta, con sus mismas palabras.',
    },
  },
  required: ['respuesta', 'cambia'],
  additionalProperties: false,
};

const producer = (ctx: Context) => automations.agentFor(ctx.store, 'produce') ?? 'productor';
const ownerOf = (ctx: Context, { id, profile_id }: Item) => ({ item_id: id, profile_id, agent: producer(ctx) });

/** La sesión en que se hizo la pieza, si sigue y no recuerda algo que la persona quitó de la memoria. */
function sessionOf(ctx: Context, item: Item): ProviderSession | null {
  const saved = ctx.store.sessions.get(ownerOf(ctx, item));
  return saved && !remembersRemoved(ctx.store.memory.epoch(item.profile_id), saved) ? saved : null;
}

/** Si queda con quién hablar de la pieza y todavía se puede corregir. En los demás casos se habla con el coordinador. */
export const writable = (ctx: Context, item: Item): boolean =>
  lifecycle.allowed(item).moves.includes('ajustes') && !lifecycle.busy(ctx, item.id) && sessionOf(ctx, item) !== null;

/** Guarda lo escrito y pide la respuesta. Un envío repetido no lo duplica. */
export function write(ctx: Context, profile: string, id: string, body: unknown): void {
  const item = requirePiece(ctx, profile, id);
  const [text, key] = [textOf(body), keyOf(body)];
  const letters = ctx.store.pieceLetters.of(item.id);
  if (letters.some((letter) => letter.key === key)) return;
  if (letters.some(({ status }) => status === 'pendiente')) throw new InputError('Espera la respuesta anterior.', 409);
  if (!writable(ctx, item)) throw new InputError('Ahora no se le puede escribir a quien hizo la pieza. Pídelo en el chat.', 409);
  ctx.store.atomic(() => {
    const job = ctx.store.enqueue('chat', producer(ctx), null) as Job;
    ctx.store.pieceLetters.add({ key, item_id: item.id, version: item.iteration, job_id: job.id, text });
  });
}

/** Lo que se corrige con lo que escribió. Una story sale sin copy: en ella todo es la pieza. */
function corrections(item: Item, text: string, parts: Answer['cambia']): Annotation[] {
  const targets = parts.length && item.format === 'story' ? ['general' as const] : [...new Set(parts)].map((part) => (part === 'copy' ? 'copy' as const : 'general' as const));
  return targets.map((target) => ({ target, text }));
}

/** El mensaje que es todo lo que se pidió en una versión, si se le pidió a quien la hizo. */
export const orderOf = (item: Item, letters: PieceLetter[], asked: string | null): PieceLetter | undefined =>
  letters.findLast(({ changes, text }) => changes && (['pieza', 'copy'] as const).some((part) => askedOf({ ...item, annotations: corrections(item, text, [part]) }, true) === asked));

/** Responde lo que le escribieron. Si ya se respondió (un reinicio justo después de guardar), no repite nada. */
export async function answer({ ctx, job, signal }: Execution): Promise<void> {
  const { pieceLetters, sessions } = ctx.store;
  const letter = pieceLetters.ofJob(job.id);
  const item = letter && ctx.store.getItem(letter.item_id);
  if (!item || letter.status !== 'pendiente') return;
  const owner = ownerOf(ctx, item);
  const saved = sessionOf(ctx, item);
  try {
    if (!saved) throw new FinalError('Ya no está la sesión en que se hizo la pieza.');
    const run: Run = { ctx, job: { ...job, item_id: item.id }, profile: item.profile_id, signal };
    const { respuesta, cambia } = await ask<Answer>(run, `La persona te escribe sobre esta pieza, que ya entregaste:\n\n${letter.text}`, ANSWER_SCHEMA, {
      agent: owner.agent,
      limits: { maxMinutes: ANSWER_MINUTES },
      tools: ['Read', 'Glob', 'Grep', 'Skill'],
      dirs: [compositionFolder(ctx.config).work(item.id)],
      session: { resume: saved.id, spentUsd: saved.spent_usd },
      onSession: (session) => sessions.open(owner, { ...saved, id: session }),
      onUsage: ({ cost_usd }) => sessions.spend(owner, cost_usd),
    });
    signal?.throwIfAborted();
    if (typeof respuesta !== 'string' || !respuesta.trim()) throw new FinalError('Quien hizo la pieza respondió sin texto.');
    // La persona pudo aprobarla o pedir otra cosa mientras tanto: vale la pieza de ahora.
    const now = ctx.store.getItem(item.id);
    const asked = now ? corrections(now, letter.text, Array.isArray(cambia) ? cambia : []) : [];
    try {
      ctx.store.atomic(() => {
        pieceLetters.answer(letter.key, respuesta.trim(), asked.length > 0);
        if (now && asked.length) lifecycle.edit(ctx, now.id, { status: 'ajustes', annotations: [...now.annotations, ...asked] });
      });
    } catch (error) {
      if (!(error instanceof lifecycle.LifecycleError)) throw error;
      pieceLetters.unapplied(letter.key, respuesta.trim());
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    // Sin su sesión ya no recuerda la pieza: lo que siga se habla con el coordinador.
    if (error instanceof SessionLostError) sessions.forget(owner);
    pieceLetters.fail(letter.key);
    // La persona decide si lo escribe otra vez: la espera de la cola entre intentos no sirve en una conversación.
    throw new FinalError(error instanceof Error ? error.message : String(error));
  }
}

/** Espera a que se responda lo que se escribió sobre la pieza: dos trabajos no siguen la misma sesión a la vez. */
export async function settled(ctx: Context, { item_id }: Job, signal?: AbortSignal): Promise<void> {
  while (item_id && ctx.store.pieceLetters.attending(item_id)) await wait(SETTLED_MS, undefined, { signal });
}

/** Detiene la respuesta que se espera. Lo escrito queda sin responder. */
export async function stop(ctx: Context, profile: string, id: string): Promise<void> {
  const job = ctx.store.pieceLetters.attending(requirePiece(ctx, profile, id).id);
  if (job) await ctx.queue.cancel(job);
}

/** Si la ejecución es de una de estas respuestas. Detenida, queda sin responder. */
export const attends = (ctx: Context, job: Job): boolean => ctx.store.pieceLetters.ofJob(job.id) !== null;
export function cancelled(ctx: Context, job: Job): void {
  const letter = ctx.store.pieceLetters.ofJob(job.id);
  if (letter) ctx.store.pieceLetters.fail(letter.key);
}
