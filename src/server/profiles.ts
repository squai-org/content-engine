import type { Context } from './context.ts';
import { InputError, PROFILE_TYPES, type Profile, type ProfileType, slug } from './domain.ts';

const MAX_NAME = 80;

/**
 * Crea un perfil desde el asistente: nombre y tipo, su carpeta con los archivos mínimos y, si se pide,
 * la configuración visual copiada de otro perfil. El id sale del nombre ("José Rico" → `jose-rico`).
 */
export function create(ctx: Pick<Context, 'store' | 'workspace'>, input: unknown): Profile {
  const { name, type, copyFrom } = (input ?? {}) as { name?: unknown; type?: unknown; copyFrom?: unknown };
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || trimmed.length > MAX_NAME) throw new InputError(`El nombre es obligatorio, de hasta ${MAX_NAME} caracteres.`);
  if (!PROFILE_TYPES.includes(type as ProfileType)) throw new InputError(`El tipo debe ser ${PROFILE_TYPES.join(' o ')}.`);
  const source = copyFrom === undefined || copyFrom === null || copyFrom === '' ? undefined : copyFrom;
  if (source !== undefined && (typeof source !== 'string' || !ctx.store.getProfile(source))) {
    throw new InputError('No existe el perfil a copiar.');
  }
  const id = slug(trimmed);
  if (!id) throw new InputError('El nombre necesita al menos una letra o un número.');
  if (ctx.store.getProfile(id)) throw new InputError('Ya existe un perfil con ese nombre.', 409);
  const profile: Profile = { id, name: trimmed, type: type as ProfileType, avatar: '' };
  ctx.workspace.createProfile(id, source as string | undefined);
  ctx.store.createProfile(profile);
  return profile;
}
