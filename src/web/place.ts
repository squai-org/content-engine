import { principalOf, SQUAI } from './api.ts';

/** Las vistas de la app. Cada una tiene su entrada en `views.tsx`. */
const VIEW_IDS = [
  'principal',
  'chat',
  'calendario',
  'aprendizajes',
  'analitica',
  'perfiles',
  'biblioteca',
  'automatizacion',
  'ajustes',
  'servidor',
] as const;
export type View = (typeof VIEW_IDS)[number];

/** Lo que va en el lugar del id de una pieza mientras se escribe una idea nueva. */
export const NEW_PIECE = 'nueva';

/** Lo que va en el lugar del id de un trabajo cuando se mira la lista de Producción entera. */
export const LIST = 'lista';

/** Dónde está el usuario. Es lo que guarda la URL: recargar, compartir el enlace o volver atrás llevan al mismo sitio. */
export type Place = {
  view: View;
  /** El perfil activo en Estudio y en el chat, el abierto en Perfiles, el filtro del Calendario o el ámbito de la Biblioteca (`general` o un perfil). */
  profile?: string;
  thread?: string;
  /** El mensaje del hilo que se busca. */
  message?: number;
  /** La pieza abierta en el centro, en el lugar de la vista, o `NEW_PIECE`. */
  piece?: string;
  /** El trabajo que se mira en Producción, el panel de la derecha: su id, o `LIST`. */
  work?: string;
  /** El día consultado en el Calendario (YYYY-MM-DD), y si se mira por semana en vez de por mes. */
  day?: string;
  week?: boolean;
};

/** La conversación fija de un perfil se ve en Estudio (la vista `principal`), también con un enlace que la trata como un hilo más. */
export function settled(place: Place): Place {
  if (place.view !== 'chat' || !place.profile || place.thread !== principalOf(place.profile)) return place;
  return { ...place, view: 'principal', thread: undefined };
}

/** El perfil y el hilo acaban en rutas de la API: lo que no es un id se descarta. */
const id = (value: string | null) => (value && /^[a-z0-9-]+$/i.test(value) ? value : undefined);

const isDay = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export function parsePlace(search: string): Place {
  const params = new URLSearchParams(search);
  const linked = params.get('vista');
  // Dos vistas que ya no están: las ejecuciones de la Cola se ven en Servidor, y lo que listaba Revisión, en Producción.
  const reviewing = linked === 'revision';
  const asked = linked === 'cola' ? 'servidor' : linked;
  // De vuelta de conectar una cuenta, el servidor manda `?conexion=...&profile=...`.
  if (params.has('conexion')) return { view: 'perfiles', profile: id(params.get('profile')) ?? SQUAI.id, thread: undefined };
  const message = Number(params.get('mensaje'));
  const piece = id(params.get('pieza'));
  const work = id(params.get('trabajo')) ?? (reviewing ? LIST : undefined);
  const day = params.get('dia') ?? '';
  return settled({
    view: VIEW_IDS.find((view) => view === asked) ?? 'principal',
    profile: id(params.get('perfil')),
    thread: id(params.get('hilo')),
    ...(Number.isSafeInteger(message) && message > 0 && { message }),
    ...(piece && { piece }),
    ...(work && { work }),
    ...(isDay(day) && { day }),
    ...(params.get('modo') === 'semana' && { week: true }),
  });
}

/** La URL de un lugar. `base` es la ruta pública de la app (`appBase`). */
export function placeHref({ view, profile, thread, message, piece, work, day, week }: Place, base: string): string {
  const params = new URLSearchParams({ vista: view });
  if (profile) params.set('perfil', profile);
  if (thread) params.set('hilo', thread);
  if (message) params.set('mensaje', String(message));
  if (piece) params.set('pieza', piece);
  if (work) params.set('trabajo', work);
  if (day) params.set('dia', day);
  if (week) params.set('modo', 'semana');
  return `${base}?${params}`;
}
