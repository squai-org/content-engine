/**
 * Las propuestas de acción: lo que tiene consecuencias lo prepara el coordinador y lo ejecuta el servidor solo cuando la
 * persona lo confirma. Aquí vive el contrato (versión esperada, una sola ejecución, qué pasa si falla); cada acción se
 * suma en `ACTION_KINDS` y no lo repite.
 */
import { createHash } from 'node:crypto';
import { pieceOf } from './assignments.ts';
import type { Context } from './context.ts';
import { type ActionProposal, type Card, type CopyRef, InputError, type Item, NETWORK_LABEL } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { channelOfPiece } from './texts.ts';

export type Prepared<P> = Pick<ActionProposal, 'summary'> & {
  payload: P;
  /** Sobre qué actúa, si actúa sobre algo que ya existe. */
  target?: string;
  /** La pieza que abre la tarjeta. */
  item_id?: string;
};
/** Una acción confirmable. Se declara con métodos: así `ActionKind<P>` cabe en el registro sin conversiones. */
export type ActionKind<P = unknown> = {
  /** Lee lo que mandó el agente y arma lo que leerá la persona. Lanza `InputError` si no se puede proponer. */
  prepare(ctx: Context, profile: string, input: Record<string, unknown>): Prepared<P>;
  /** La versión de ahora de aquello sobre lo que actúa; null si ya no existe para el perfil. Sin ella, no caduca. */
  version?(ctx: Context, profile: string, payload: P): string | null;
  /**
   * La ejecuta y devuelve qué pasó, en una frase. `InputError` o `LifecycleError` significan que no llegó a hacer nada y
   * se puede confirmar otra vez. Con cualquier otro error no se sabe: no se repite. Un envío externo usa `id` como clave.
   */
  run(ctx: Context, payload: P, id: string): string | Promise<string>;
};

/** Lo que una persona ve de una pieza al decidir: cambia con su contenido o su estado, no con sus métricas. */
export function pieceVersion(ctx: Context, item: Item): string {
  const { updated_at: _updated, conversions: _conversions, ...seen } = item;
  const channels = ctx.store.listPublications(item.id).map(({ profile_id, network, copy, first_comment, status }) => [profile_id, network, copy, first_comment, status]);
  return createHash('sha256').update(JSON.stringify([seen, channels])).digest('hex').slice(0, 16);
}

function ownPiece(ctx: Context, profile: string, id: unknown): Item | null {
  const item = ctx.store.getItem(String(id));
  return item?.profile_id === profile ? item : null;
}

const produce: ActionKind<{ item: string }> = {
  prepare(ctx, profile, { pieza }) {
    const item = ownPiece(ctx, profile, pieza);
    if (!item) throw new InputError('No existe esa pieza en este perfil.', 404);
    const { missing_template, allowed } = lifecycle.view(ctx, item);
    if (missing_template) throw new InputError('Al perfil le falta la plantilla de ese formato.', 409);
    const working = ctx.store.latestJob(item.id);
    if (!allowed.runs.includes('produce') || working?.status === 'queued' || working?.status === 'running') {
      throw new InputError(`«${item.title}» no se puede producir ahora: está en ${item.status}.`, 409);
    }
    return {
      payload: { item: item.id },
      target: item.id,
      item_id: item.id,
      summary: { title: `Producir «${item.title}»`, detail: 'Los agentes trabajan en la pieza. Podrás revisarla antes de aprobarla.', confirm: 'Producir' },
    };
  },
  version(ctx, profile, { item: id }) {
    const item = ownPiece(ctx, profile, id);
    return item && pieceVersion(ctx, item);
  },
  run(ctx, { item }) {
    lifecycle.requestRun(ctx, 'produce', item);
    return 'La producción está en marcha.';
  },
};

const restore: ActionKind<CopyRef & { item: string; working: number | null }> = {
  prepare(ctx, profile, { pieza, canal, version }) {
    const item = ownPiece(ctx, profile, pieza);
    if (!item) throw new InputError('No existe esa pieza en este perfil.', 404);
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
  version(ctx, profile, { item: id }) {
    const item = ownPiece(ctx, profile, id);
    return item && pieceVersion(ctx, item);
  },
  run(ctx, { item, profile_id, network, number, working }) {
    lifecycle.restoreCopy(ctx, item, profile_id, network, number, working);
    return `La versión ${number} está en uso.`;
  },
};

export const ACTION_KINDS: Record<string, ActionKind> = { producir: produce, 'recuperar-texto': restore };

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
export async function confirm(ctx: Context, profile: string, id: string, by: string): Promise<Card> {
  const { coordination } = ctx.store;
  const proposal = own(ctx, profile, id);
  const { status, kind, payload, expected_version } = proposal;
  if (status === 'vencida') throw new InputError(STALE, 409);
  if (status === 'descartada' || status === 'reemplazada') throw new InputError('Esa propuesta ya no está vigente.', 409);
  if (status === 'propuesta') {
    const action = ACTION_KINDS[kind];
    if (action.version && action.version(ctx, profile, payload) !== expected_version) {
      coordination.settle(id, 'propuesta', 'vencida', { error: STALE });
      throw new InputError(STALE, 409);
    }
    if (coordination.claim(id, by)) {
      try {
        const outcome = await action.run(ctx, payload, id);
        coordination.settle(id, 'confirmando', 'confirmada', { outcome });
      } catch (error) {
        const refused = error instanceof InputError || error instanceof lifecycle.LifecycleError;
        if (!refused) ctx.log.error('propuesta.fallo', `La acción ${kind} falló: ${error instanceof Error ? error.message : String(error)}`);
        coordination.settle(id, 'confirmando', refused ? 'propuesta' : 'fallida', {
          error: refused ? error.message : 'No se pudo completar. Revisa si llegó a hacerse antes de pedirla otra vez.',
        });
      }
    }
  }
  return card(ctx, own(ctx, profile, id));
}

export function discard(ctx: Context, profile: string, id: string): Card {
  const { status } = own(ctx, profile, id);
  if (status === 'confirmando' || status === 'confirmada') throw new InputError('Ya se confirmó: descartarla no la deshace.', 409);
  ctx.store.coordination.settle(id, 'propuesta', 'descartada');
  return card(ctx, own(ctx, profile, id));
}

export function card(ctx: Context, { id, kind, summary, status, error, outcome, profile_id, item_id }: ActionProposal): Card {
  return { type: 'propuesta', id, kind, summary, status, error, outcome, piece: pieceOf(ctx, profile_id, item_id) };
}
