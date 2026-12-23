import { SQUAI } from './api.ts';

/** Las vistas de la app. Cada una tiene su entrada en `views.tsx`. */
const VIEW_IDS = [
  'principal',
  'chat',
  'calendario',
  'revision',
  'aprendizajes',
  'analitica',
  'perfiles',
  'biblioteca',
  'cola',
  'automatizacion',
  'ajustes',
  'servidor',
] as const;
export type View = (typeof VIEW_IDS)[number];

/** Dónde está el usuario. Es lo que guarda la URL: recargar, compartir el enlace o volver atrás llevan al mismo sitio. */
export type Place = {
  view: View;
  /** El perfil activo en Principal y en el chat, el abierto en Perfiles, o el ámbito de la Biblioteca (`general` o un perfil). */
  profile?: string;
  thread?: string;
};

/** El perfil y el hilo acaban en rutas de la API: lo que no es un id se descarta. */
const id = (value: string | null) => (value && /^[a-z0-9-]+$/i.test(value) ? value : undefined);

export function parsePlace(search: string): Place {
  const params = new URLSearchParams(search);
  // De vuelta de conectar una cuenta, el servidor manda `?conexion=...&profile=...`.
  if (params.has('conexion')) return { view: 'perfiles', profile: id(params.get('profile')) ?? SQUAI.id, thread: undefined };
  return {
    view: VIEW_IDS.find((view) => view === params.get('vista')) ?? 'calendario',
    profile: id(params.get('perfil')),
    thread: id(params.get('hilo')),
  };
}

/** La URL de un lugar. `base` es la ruta pública de la app (`appBase`). */
export function placeHref({ view, profile, thread }: Place, base: string): string {
  const params = new URLSearchParams({ vista: view });
  if (profile) params.set('perfil', profile);
  if (thread) params.set('hilo', thread);
  return `${base}?${params}`;
}
