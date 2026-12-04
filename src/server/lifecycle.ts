import type { Context } from './agents.ts';
import type { ItemPatch, NewItem } from './db.ts';
import type { Action, Allowed, Item, ItemView, Job, Status } from './domain.ts';
import type { Published } from './instagram.ts';

const RUNNABLE_FROM: Record<Exclude<Action, 'plan'>, Status[]> = {
  produce: ['idea', 'revision', 'error'],
  revise: ['revision', 'ajustes'],
};

const RUNNING_STATUS: Record<Exclude<Action, 'plan'>, Status> = {
  produce: 'produciendo',
  revise: 'ajustes',
};

export class LifecycleError extends Error {
  readonly code: 400 | 404 | 409;

  constructor(message: string, code: 400 | 404 | 409) {
    super(message);
    this.code = code;
  }
}

function enter(ctx: Context, item: Item, status: Status, error: string | null = null): Item {
  const updated = ctx.store.setStatus(item.id, status, error);
  if (item.status !== status) fireAutomations(ctx, updated);
  return updated;
}

function fireAutomations(ctx: Context, item: Item): void {
  for (const hook of ctx.store.listHooks()) {
    if (!hook.enabled || hook.trigger !== 'status' || hook.status !== item.status) continue;
    if (hook.action === 'plan') continue;
    const current = ctx.store.getItem(item.id);
    if (!current || !RUNNABLE_FROM[hook.action].includes(current.status)) continue;
    try {
      queueRun(ctx, hook.action, current);
    } catch (error) {
      ctx.store.addEvent(item.id, 'aviso', error instanceof Error ? error.message : String(error));
    }
  }
}

function queueRun(ctx: Context, action: Exclude<Action, 'plan'>, item: Item): Job | null {
  const hook = ctx.store.listHooks().find((entry) => entry.action === action);
  if (!hook) throw new LifecycleError('Sin agente para la acción.', 400);
  if (action === 'revise' && !item.notes.trim()) {
    throw new LifecycleError('Escribe las anotaciones antes de pedir ajustes.', 400);
  }
  const job = ctx.queue.enqueue(action, hook.agent, item.id);
  if (job) enter(ctx, item, RUNNING_STATUS[action]);
  return job;
}

export function create(ctx: Context, input: NewItem & { first_comment?: string }): Item {
  let item = ctx.store.createItem(input);
  if (input.first_comment) item = ctx.store.updateItem(item.id, { first_comment: input.first_comment });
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
  for (const key of changed(item, patch)) {
    if (key === 'format' && can.content && !can.format) {
      throw new LifecycleError('La pieza ya tiene una versión; el formato no cambia.', 409);
    }
    if (!(key === 'scheduled_at' ? can.date : key === 'format' ? can.format : can.content)) {
      throw new LifecycleError(`La pieza está en ${item.status}; no se puede editar ${key}.`, 409);
    }
  }
  const moved = status && status !== item.status ? status : null;
  if (moved) {
    if (!HUMAN_MOVES[item.status].includes(moved)) {
      throw new LifecycleError(`No se puede pasar de ${item.status} a ${moved}.`, 409);
    }
    if (!can.moves.includes(moved)) {
      throw new LifecycleError('La pieza todavía no tiene una versión.', 409);
    }
    if (moved === 'ajustes' && !(patch.notes ?? item.notes).trim()) {
      throw new LifecycleError('Escribe las anotaciones antes de pedir ajustes.', 400);
    }
    const scheduled = 'scheduled_at' in patch ? patch.scheduled_at : item.scheduled_at;
    if (moved === 'aprobada' && !scheduled) {
      throw new LifecycleError('Define fecha y hora antes de aprobar.', 400);
    }
  }
  const updated = Object.keys(patch).length ? ctx.store.updateItem(id, patch) : item;
  if (!moved) return updated;
  ctx.store.addEvent(id, 'estado', `${item.status} → ${moved}`);
  // Pedir ajustes es una orden de la persona: encola al revisor aunque la automatización esté apagada.
  if (moved !== 'ajustes' || !queueRun(ctx, 'revise', updated)) enter(ctx, updated, moved);
  return ctx.store.getItem(id) as Item;
}

/** Lo que una persona puede hacer con la pieza en su estado actual. */
export function allowed(item: Item): Allowed {
  const content = !CONTENT_LOCKED.includes(item.status);
  return {
    moves: HUMAN_MOVES[item.status].filter((to) => to === 'idea' || item.iteration > 0),
    runs: (['produce', 'revise'] as const).filter((action) => RUNNABLE_FROM[action].includes(item.status)),
    content,
    format: content && item.iteration === 0,
    date: !DATE_LOCKED.includes(item.status),
    footage: item.format === 'reel' && !DATE_LOCKED.includes(item.status),
  };
}

/** La pieza tal como la entrega la API: con lo que permite su estado. */
export function view(item: Item): ItemView {
  return { ...item, allowed: allowed(item) };
}

export function requestRun(ctx: Context, action: Action, itemId: string | null): Job {
  if (action === 'plan') {
    const hook = ctx.store.listHooks().find((entry) => entry.action === 'plan');
    if (!hook) throw new LifecycleError('Sin agente para la acción.', 400);
    return ctx.queue.enqueue('plan', hook.agent, null) as Job;
  }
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
  if (!item || job.action === 'plan' || item.status !== RUNNING_STATUS[job.action]) return;
  if (job.action === 'produce') {
    ctx.store.addEvent(item.id, 'propuesta', `Versión ${item.iteration}`);
  } else {
    ctx.store.addEvent(item.id, 'ajustes', item.notes);
    ctx.store.updateItem(item.id, { notes: '' });
  }
  enter(ctx, item, 'revision');
}

export function runCancelled(ctx: Context, job: Job): void {
  const item = jobItem(ctx, job);
  if (!item || job.action === 'plan' || item.status !== RUNNING_STATUS[job.action]) return;
  // Volver atrás no dispara automatizaciones: si no, entrar a idea encolaría otra producción y desharía la cancelación.
  const back: Status = job.action === 'produce' && item.iteration === 0 ? 'idea' : 'revision';
  ctx.store.setStatus(item.id, back, null);
  ctx.store.addEvent(item.id, 'cancelada', 'Ejecución del agente cancelada');
}

export function runFailed(ctx: Context, job: Job, error: string): void {
  const item = jobItem(ctx, job);
  if (!item) return;
  ctx.store.addEvent(item.id, 'error', error);
  enter(ctx, item, 'error', error);
}

export function publishStarted(ctx: Context, item: Item): Item {
  return enter(ctx, item, 'publicando');
}

export function published(
  ctx: Context,
  item: Item,
  result: Published,
): void {
  ctx.store.updateItem(item.id, { permalink: result.permalink });
  ctx.store.addEvent(item.id, 'publicada', result.permalink ?? result.id);
  if (result.warning) ctx.store.addEvent(item.id, 'aviso', result.warning);
  enter(ctx, item, 'publicada');
}

export function publishFailed(ctx: Context, item: Item, error: string): void {
  ctx.store.addEvent(item.id, 'error', error);
  enter(ctx, item, 'error', error);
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
  if (current && RUNNABLE_FROM.produce.includes(current.status)) queueRun(ctx, 'produce', current);
  return ctx.store.getItem(id) as Item;
}
