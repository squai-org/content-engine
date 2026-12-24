import { NOT_CONNECTED, refusal } from './channels.ts';
import type { Context } from './context.ts';
import {
  type ChannelId,
  channelId,
  type ChannelKey,
  type Format,
  InputError,
  isNetwork,
  PROFILE_TYPES,
  type PlannerProfiles,
  type Profile,
  type ProfileIdentity,
  type ProfileType,
  slug,
} from './domain.ts';

const MAX_NAME = 80;

/**
 * Crea un perfil desde el asistente: nombre y tipo, su carpeta con los archivos mínimos y, si se pide,
 * la configuración visual copiada de otro perfil. El id sale del nombre ("José Rico" → `jose-rico`).
 */
export function create(ctx: Pick<Context, 'store' | 'workspace'>, input: unknown): Profile {
  const { copyFrom } = (input ?? {}) as { copyFrom?: unknown };
  const source = copyFrom === undefined || copyFrom === null || copyFrom === '' ? undefined : copyFrom;
  if (source !== undefined && (typeof source !== 'string' || !ctx.store.getProfile(source))) {
    throw new InputError('No existe el perfil a copiar.');
  }
  const profile = draft(ctx, input);
  ctx.workspace.createProfile(profile.id, source as string | undefined);
  ctx.store.createProfile(profile);
  return ctx.store.getProfile(profile.id) as Profile;
}

/** El perfil que saldría de esos datos, validado y sin crear nada. */
export function draft(ctx: Pick<Context, 'store'>, input: unknown): ProfileIdentity {
  const { name, type } = (input ?? {}) as { name?: unknown; type?: unknown };
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || trimmed.length > MAX_NAME) throw new InputError(`El nombre es obligatorio, de hasta ${MAX_NAME} caracteres.`);
  if (!PROFILE_TYPES.includes(type as ProfileType)) throw new InputError(`El tipo debe ser ${PROFILE_TYPES.join(' o ')}.`);
  const id = slug(trimmed);
  if (!id) throw new InputError('El nombre necesita al menos una letra o un número.');
  if (ctx.store.getProfile(id)) throw new InputError('Ya existe un perfil con ese nombre.', 409);
  return { id, name: trimmed, type: type as ProfileType };
}

/** El perfil dueño de una pieza nueva: obligatorio, existente y activo (con algún canal donde publicarla). */
export function owner(ctx: Pick<Context, 'store'>, id: unknown): Profile {
  if (typeof id !== 'string' || !id.trim()) throw new InputError('Elige el perfil dueño de la pieza.');
  const profile = ctx.store.getProfile(id.trim());
  if (!profile) throw new InputError('No existe ese perfil.');
  if (!profile.active) throw new InputError(`${profile.name} está inactivo: conecta un canal para crearle piezas.`);
  return profile;
}

/**
 * Los canales elegidos para una pieza nueva del perfil dueño: los que la regla de activación deja
 * (`channels.refusal`). Sin elegir, son esos canales del perfil dueño.
 */
export function channels(ctx: Pick<Context, 'store' | 'now'>, owner: Profile, input: unknown, format: Format): ChannelKey[] {
  if (input === undefined || input === null) {
    const own = ctx.store
      .listChannels(owner.id)
      .filter((channel) => refusal(ctx, owner, channel, format) === null)
      .map(({ profile_id, network }) => ({ profile_id, network }));
    if (!own.length) throw new InputError(`${owner.name} no tiene un canal conectado donde salga un ${format}.`);
    return own;
  }
  if (!Array.isArray(input) || input.length === 0) throw new InputError('Elige al menos un canal.');
  const chosen = new Map<ChannelId, ChannelKey>();
  for (const entry of input) {
    const { profile_id, network } = (entry ?? {}) as Record<string, unknown>;
    if (typeof profile_id !== 'string' || typeof network !== 'string' || !isNetwork(network)) throw new InputError(NOT_CONNECTED);
    const key = { profile_id, network };
    const refused = refusal(ctx, owner, key, format);
    if (refused) throw new InputError(refused);
    chosen.set(channelId(key), key);
  }
  return [...chosen.values()];
}

/** Los perfiles que planifica el planner y los que se le pueden elegir: solo los activos. */
export function planner(ctx: Pick<Context, 'store'>): PlannerProfiles {
  return { profiles: ctx.store.getPlannerProfiles(), options: ctx.store.listProfiles().filter((profile) => profile.active) };
}

/** Guarda los perfiles del planner: al menos uno, todos existentes y activos, sin repetir. */
export function choosePlanner(ctx: Pick<Context, 'store'>, input: unknown): PlannerProfiles {
  const ids = (input as { profiles?: unknown } | null)?.profiles;
  if (!Array.isArray(ids) || ids.length === 0) throw new InputError('Elige al menos un perfil para el planner.');
  for (const id of ids) {
    const profile = typeof id === 'string' ? ctx.store.getProfile(id) : null;
    if (!profile) throw new InputError('No existe ese perfil.');
    if (!profile.active) throw new InputError(`${profile.name} está inactivo: conecta un canal para planificarle piezas.`);
  }
  ctx.store.setPlannerProfiles([...new Set(ids as string[])]);
  return planner(ctx);
}
