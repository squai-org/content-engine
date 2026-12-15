import type { Context } from './context.ts';
import type { Store } from './db.ts';
import { type Action, type Hook, InputError, isPieceAction, type Job, isTime, localClock, type PieceAction, type Status } from './domain.ts';

/**
 * Automatizaciones: qué agente corre cada acción y cuándo una acción se dispara sola (al entrar
 * una pieza a un estado, o cada semana a una hora).
 *
 * Prendida o apagada decide solo si se dispara sola. El agente lo elige igual aunque esté apagada:
 * cuando la persona pide una ejecución a mano, la corre el agente de la automatización de esa acción.
 *
 * No importa el ciclo de vida: el ciclo de vida la consulta a ella.
 */

/** Las automatizaciones de fábrica. Se crean una vez; después manda lo que edite la persona. */
export const DEFAULT_AUTOMATIONS: Omit<Hook, 'last_fired'>[] = [
  {
    id: 'parrilla-semanal',
    name: 'Parrilla semanal',
    trigger: 'weekly',
    status: null,
    weekday: 0,
    time: '18:00',
    action: 'plan',
    agent: 'planner',
    enabled: true,
  },
  {
    id: 'informe-semanal',
    name: 'Informe semanal',
    trigger: 'weekly',
    status: null,
    weekday: 1,
    time: '08:00',
    action: 'report',
    agent: '',
    enabled: true,
  },
  {
    id: 'producir-propuesta',
    name: 'Producir propuesta',
    trigger: 'status',
    status: 'idea',
    weekday: null,
    time: null,
    action: 'produce',
    agent: 'productor',
    enabled: true,
  },
  {
    // Al terminar la preproducción de una pieza que no necesita material, la aprueba sola y la produce.
    // Apagada, la pieza se detiene en preproducción hasta que la persona apruebe.
    id: 'aprobar-preproduccion',
    name: 'Aprobar preproducción',
    trigger: 'status',
    status: 'preproduccion',
    weekday: null,
    time: null,
    action: 'produce',
    agent: 'productor',
    enabled: true,
  },
  {
    id: 'aprobar-boceto',
    name: 'Aprobar boceto',
    trigger: 'status',
    status: 'produciendo',
    weekday: null,
    time: null,
    action: 'produce',
    agent: 'productor',
    enabled: false,
  },
  {
    id: 'aplicar-ajustes',
    name: 'Aplicar ajustes',
    trigger: 'status',
    status: 'ajustes',
    weekday: null,
    time: null,
    action: 'revise',
    agent: 'revisor',
    enabled: true,
  },
];

/** Crea las automatizaciones de fábrica que falten sin tocar las que ya existen. */
export function seedDefaults(store: Store): void {
  store.seedHooks(DEFAULT_AUTOMATIONS);
}

/**
 * El agente que corre `action`: el de la primera automatización con esa acción, esté prendida o
 * apagada. Sin automatización para la acción, null.
 */
export function agentFor(store: Store, action: Action): string | null {
  return store.listHooks().find((hook) => hook.action === action)?.agent ?? null;
}

/** Las automatizaciones que se disparan solas sobre la pieza cuando entra a `status`. */
export function onStatus(store: Store, status: Status): (Hook & { action: PieceAction })[] {
  return store
    .listHooks()
    .filter((hook): hook is Hook & { action: PieceAction } =>
      hook.enabled && hook.trigger === 'status' && hook.status === status && isPieceAction(hook.action),
    );
}

function enqueue(store: Store, hook: Hook): Job | null {
  return store.enqueue(hook.action, hook.agent, null);
}

/** Deja el registro de que `hook` se disparó, con su pieza si es de una pieza y la ejecución que encoló. */
export function logFired(ctx: Pick<Context, 'log'>, hook: Hook, refs: { item_id?: string; job_id?: string }): void {
  ctx.log.info('automatizacion.disparada', `Se disparó la automatización "${hook.name}"`, {
    ...refs,
    details: { automation: hook.id },
  });
}

/**
 * Dispara las automatizaciones semanales prendidas cuyo día y hora ya llegaron en el reloj local.
 * Cada una se dispara una vez por día aunque el reloj pase varias veces. Devuelve las que disparó.
 */
export function tickWeekly(ctx: Pick<Context, 'store' | 'now' | 'config' | 'log'>): Hook[] {
  const clock = localClock(ctx.now(), ctx.config.timezone);
  const fired: Hook[] = [];
  for (const hook of ctx.store.listHooks()) {
    if (!hook.enabled || hook.trigger !== 'weekly' || hook.time === null) continue;
    if (hook.weekday !== clock.weekday || clock.time < hook.time) continue;
    if (hook.last_fired === clock.date) continue;
    ctx.store.updateHook(hook.id, { last_fired: clock.date });
    const job = enqueue(ctx.store, hook);
    logFired(ctx, hook, job ? { job_id: job.id } : {});
    fired.push(hook);
  }
  return fired;
}

/**
 * Disparo a mano de una automatización semanal: es una orden de la persona, así que corre aunque
 * esté apagada y no cuenta como el disparo de la semana. False si no existe o no es semanal.
 */
export function fire(store: Store, id: string): boolean {
  const hook = store.getHook(id);
  if (!hook || hook.trigger !== 'weekly') return false;
  enqueue(store, hook);
  return true;
}

export type AutomationEdit = Partial<Pick<Hook, 'enabled' | 'agent' | 'weekday' | 'time'>>;

/**
 * Valida el cambio que pide la persona sobre `hook`. Solo se cambian prendida, agente y, en las
 * semanales, día y hora. Lanza un Error con el motivo si algo no vale.
 */
export function parseEdit(hook: Hook, body: unknown, agents: string[]): AutomationEdit {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new InputError('Cambio inválido.');
  const patch: AutomationEdit = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === 'enabled') {
      if (typeof value !== 'boolean') throw new InputError('enabled debe ser verdadero o falso.');
      patch.enabled = value;
    } else if (key === 'agent') {
      if (hook.action === 'report') throw new InputError('El informe semanal no usa agente.');
      if (typeof value !== 'string' || !agents.includes(value)) throw new InputError(`No existe el agente ${value}.`);
      patch.agent = value;
    } else if (key === 'weekday' || key === 'time') {
      if (hook.trigger !== 'weekly') throw new InputError('Solo una automatización semanal tiene día y hora.');
      if (key === 'weekday') {
        if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 6) {
          throw new InputError('El día va de 0 (domingo) a 6.');
        }
        patch.weekday = value as number;
      } else {
        if (!isTime(value)) throw new InputError('La hora va como HH:MM.');
        patch.time = value;
      }
    } else {
      throw new InputError(`${key} no se puede cambiar.`);
    }
  }
  return patch;
}

/** Aplica el cambio de la persona. Null si la automatización no existe; lanza si el cambio no vale. */
export function edit(ctx: Pick<Context, 'store' | 'workspace'>, id: string, body: unknown): Hook | null {
  const hook = ctx.store.getHook(id);
  if (!hook) return null;
  const agents = ctx.workspace
    .list('agents')
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.slice(0, -'.md'.length));
  ctx.store.updateHook(id, parseEdit(hook, body, agents));
  return ctx.store.getHook(id);
}
