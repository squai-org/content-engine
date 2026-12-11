import type { Store } from './db.ts';
import { type AppField, type AppView, InputError } from './domain.ts';

/**
 * Las apps de las redes que el admin configura en Ajustes. La de la página de empresa de LinkedIn va aparte:
 * puede ser otra app o la misma, si una sola tiene ambos productos.
 */
export const APPS = [
  {
    id: 'linkedin',
    label: 'LinkedIn de perfiles personales',
    fields: [
      { key: 'clientId', label: 'Client ID', secret: false },
      { key: 'clientSecret', label: 'Client Secret', secret: true },
    ],
  },
  {
    id: 'linkedin-empresa',
    label: 'LinkedIn de páginas de empresa',
    fields: [
      { key: 'clientId', label: 'Client ID', secret: false },
      { key: 'clientSecret', label: 'Client Secret', secret: true },
    ],
  },
] as const satisfies readonly { id: string; label: string; fields: readonly AppField[] }[];

export type AppId = (typeof APPS)[number]['id'];


const key = (app: AppId) => `credenciales:${app}`;

function find(id: string) {
  const app = APPS.find((entry) => entry.id === id);
  if (!app) throw new InputError('No existe esa app.', 404);
  return app;
}

/** Las credenciales guardadas de la app, con sus secrets: solo para hablar con la red. */
export function read(store: Pick<Store, 'getSetting'>, app: AppId): Record<string, string> {
  return store.getSetting<Record<string, string>>(key(app), {});
}

/** La app tiene todos sus datos cargados. */
export function complete(store: Pick<Store, 'getSetting'>, app: AppId): boolean {
  const saved = read(store, app);
  return find(app).fields.every((field) => Boolean(saved[field.key]));
}

/** Las apps como las ve la pantalla de Ajustes: los secrets solo dicen si están configurados. */
export function list(store: Pick<Store, 'getSetting'>): AppView[] {
  return APPS.map((app) => {
    const saved = read(store, app.id);
    return {
      id: app.id,
      label: app.label,
      fields: app.fields.map((field) => ({
        ...field,
        ...(field.secret ? {} : { value: saved[field.key] ?? '' }),
        configured: Boolean(saved[field.key]),
      })),
    };
  });
}

/**
 * Cambia los datos que llegan: un texto los reemplaza y null los borra. Un secret vacío no cuenta, así la
 * pantalla puede guardar sin volver a escribirlo.
 */
export function save(store: Pick<Store, 'getSetting' | 'setSetting'>, id: string, input: unknown): AppView {
  const app = find(id);
  const body = (input ?? {}) as Record<string, unknown>;
  const saved = { ...read(store, app.id) };
  for (const field of app.fields) {
    const value = body[field.key];
    if (value === null) delete saved[field.key];
    else if (typeof value === 'string' && (value.trim() || !field.secret)) saved[field.key] = value.trim();
    else if (value !== undefined && typeof value !== 'string') throw new InputError(`${field.label} debe ser texto.`);
  }
  store.setSetting(key(app.id), saved);
  return list(store).find((entry) => entry.id === app.id) as AppView;
}
