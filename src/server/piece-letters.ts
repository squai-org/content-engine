/**
 * Lo que la persona le escribe a quien ya entregó una pieza. Le responde en la misma sesión en que la hizo. Si pide un
 * cambio, la pieza se corrige con sus palabras, como con una anotación. Mientras trabaja, lo escrito va por `work-messages.ts`.
 */
import { ask, type Execution, type Run } from './agents.ts';
import * as automations from './automations.ts';
import { compositionFolder } from './composicion.ts';
import type { Context } from './context.ts';
import { FinalError, InputError, type Item, type Job, SessionLostError } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { requirePiece } from './pieces.ts';
import { keyOf, textOf } from './work-messages.ts';

type Answer = { respuesta: string; cambia: boolean };
const ANSWER_SCHEMA = {
  type: 'object',
  properties: {
    respuesta: { type: 'string', description: 'Lo que le respondes a la persona.' },
    cambia: { type: 'boolean', description: 'Si pide cambiar la pieza. El cambio no se hace en este turno: empieza después de tu respuesta, con sus mismas palabras.' },
  },
  required: ['respuesta', 'cambia'],
  additionalProperties: false,
};

const producer = (ctx: Context) => automations.agentFor(ctx.store, 'produce') ?? 'productor';
const ownerOf = (ctx: Context, { id, profile_id }: Item) => ({ item_id: id, profile_id, agent: producer(ctx) });

/** Si queda con quién hablar de la pieza y todavía se puede corregir. En los demás casos se habla con el coordinador. */
export const writable = (ctx: Context, item: Item): boolean =>
  lifecycle.allowed(item).moves.includes('ajustes') && !lifecycle.busy(ctx, item.id) && ctx.store.sessions.get(ownerOf(ctx, item)) !== null;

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

/** Responde lo que le escribieron. Si ya se respondió (un reinicio justo después de guardar), no repite nada. */
export async function answer({ ctx, job, signal }: Execution): Promise<void> {
  const { pieceLetters, sessions } = ctx.store;
  const letter = pieceLetters.ofJob(job.id);
  const item = letter && ctx.store.getItem(letter.item_id);
  if (!item || letter.status !== 'pendiente') return;
  const owner = ownerOf(ctx, item);
  const saved = sessions.get(owner);
  try {
    if (!saved || !writable(ctx, item)) throw new FinalError('La pieza empezó otro trabajo antes de responder.');
    const run: Run = { ctx, job: { ...job, item_id: item.id }, profile: item.profile_id, signal };
    const { respuesta, cambia } = await ask<Answer>(run, `La persona te escribe sobre esta pieza, que ya entregaste:\n\n${letter.text}`, ANSWER_SCHEMA, {
      agent: owner.agent,
      tools: ['Read', 'Glob', 'Grep', 'Skill'],
      dirs: [compositionFolder(ctx.config).work(item.id)],
      session: { resume: saved.id, spentUsd: saved.spent_usd },
      onSession: (session) => sessions.open(owner, { ...saved, id: session }),
      onUsage: ({ cost_usd }) => sessions.spend(owner, cost_usd),
    });
    signal?.throwIfAborted();
    if (typeof respuesta !== 'string' || !respuesta.trim()) throw new FinalError('Quien hizo la pieza respondió sin texto.');
    ctx.store.atomic(() => {
      pieceLetters.answer(letter.key, respuesta.trim(), cambia === true);
      if (cambia === true) lifecycle.edit(ctx, item.id, { status: 'ajustes', annotations: [...item.annotations, { target: 'general', text: letter.text }] });
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    // Sin su sesión ya no recuerda la pieza: lo que siga se habla con el coordinador.
    if (error instanceof SessionLostError) sessions.forget(owner);
    pieceLetters.fail(letter.key);
    // La persona decide si lo escribe otra vez: la espera de la cola entre intentos no sirve en una conversación.
    throw new FinalError(error instanceof Error ? error.message : String(error));
  }
}

/** Si la ejecución es de una de estas respuestas. Detenida, queda sin responder. */
export const attends = (ctx: Context, job: Job): boolean => ctx.store.pieceLetters.ofJob(job.id) !== null;
export function cancelled(ctx: Context, job: Job): void {
  const letter = ctx.store.pieceLetters.ofJob(job.id);
  if (letter) ctx.store.pieceLetters.fail(letter.key);
}
