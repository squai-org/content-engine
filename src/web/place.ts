import { LIBRARY_SECTIONS, type LibrarySection } from '../server/domain.ts';
import { principalOf, SQUAI } from './api.ts';

/** Las vistas de la app. Cada una tiene su entrada en `views.tsx`. */
const VIEW_IDS = [
  'principal',
  'chat',
  'calendario',
  'biblioteca',
] as const;
export type View = (typeof VIEW_IDS)[number];

/** Lo que se ve en la Biblioteca: las piezas creadas o una de sus secciones. */
export type Seccion = 'piezas' | LibrarySection;

/** El ámbito de la Biblioteca que comparten todos los perfiles. */
export const GENERAL = 'general';

/** Las secciones de la ventana de Ajustes. */
export const SETTINGS = ['general', 'perfiles', 'automatizacion', 'credenciales', 'servidor'] as const;
export type SettingsSection = (typeof SETTINGS)[number];
/** Las vistas que pasaron a Ajustes, y su sección: un enlace viejo la abre. La Cola estuvo antes en Servidor. */
const MOVED: Record<string, SettingsSection> = {
  perfiles: 'perfiles',
  automatizacion: 'automatizacion',
  ajustes: 'credenciales',
  servidor: 'servidor',
  cola: 'servidor',
};

/** Lo que va en el lugar del id de una pieza mientras se escribe una idea nueva. */
export const NEW_PIECE = 'nueva';

/** Lo que va en el lugar del id de un trabajo cuando se mira la lista de Producción entera. */
export const LIST = 'lista';

/** Dónde está el usuario. Es lo que guarda la URL: recargar, compartir el enlace o volver atrás llevan al mismo sitio. */
export type Place = {
  view: View;
  /** El perfil activo en Estudio y en el chat, el filtro del Calendario o el ámbito de la Biblioteca (`general` o un perfil). */
  profile?: string;
  thread?: string;
  /** El mensaje del hilo que se busca. */
  message?: number;
  /** La pieza abierta en el centro, en el lugar de la vista, o `NEW_PIECE`. */
  piece?: string;
  /** El trabajo que se mira en Producción, el panel de la derecha: su id, o `LIST`. */
  work?: string;
  /** El subagente que se mira dentro de ese trabajo. */
  helper?: string;
  /** El día consultado en el Calendario (YYYY-MM-DD), y si se mira por semana en vez de por mes. */
  day?: string;
  week?: boolean;
  /** La sección abierta en la Biblioteca; sin ella, las piezas. */
  section?: LibrarySection;
  /** La ventana de Ajustes, encima de la vista: en una sección, o `inicio` recién abierta. */
  settings?: SettingsSection | 'inicio';
  /** El perfil abierto en su sección Perfiles. */
  settingsProfile?: string;
};

/** La conversación fija de un perfil se ve en Estudio (la vista `principal`), también con un enlace que la trata como un hilo más. */
export function settled(asked: Place): Place {
  // Un subagente solo se mira dentro de su trabajo.
  const place = asked.helper && !asked.work ? { ...asked, helper: undefined } : asked;
  if (place.view !== 'chat' || !place.profile || place.thread !== principalOf(place.profile)) return place;
  return { ...place, view: 'principal', thread: undefined };
}

/** El perfil y el hilo acaban en rutas de la API: lo que no es un id se descarta. */
const id = (value: string | null) => (value && /^[a-z0-9-]+$/i.test(value) ? value : undefined);

/** El de un subagente lo pone Claude Code. Solo se busca entre los de su trabajo. */
const call = (value: string | null) => (value && /^[\w-]+$/.test(value) ? value : undefined);

const isDay = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

/** Una vista que ya no existe, y dónde quedó lo suyo. */
const RETIRED: Record<string, Pick<Place, 'view' | 'section'>> = {
  aprendizajes: { view: 'biblioteca', section: 'memoria' },
};

/** Analítica tuvo su vista: un enlace guardado a ella abre su ventana. */
export const asksAnalytics = (search: string) => new URLSearchParams(search).get('vista') === 'analitica';

export function parsePlace(search: string): Place {
  const params = new URLSearchParams(search);
  const asked = params.get('vista') ?? '';
  // De vuelta de conectar una cuenta, el servidor manda `?conexion=...&profile=...`.
  if (params.has('conexion')) return { view: 'principal', profile: undefined, thread: undefined, settings: 'perfiles', settingsProfile: id(params.get('profile')) ?? SQUAI.id };
  const moved = Object.hasOwn(MOVED, asked) ? MOVED[asked] : undefined;
  const retired = Object.hasOwn(RETIRED, asked) ? RETIRED[asked] : undefined;
  const settings = moved ?? (['inicio', ...SETTINGS] as const).find((section) => section === params.get('ajustes'));
  const settingsProfile = settings === 'perfiles' ? id(params.get(moved ? 'perfil' : 'ajustes-perfil')) : undefined;
  const message = Number(params.get('mensaje'));
  const piece = id(params.get('pieza'));
  const work = id(params.get('trabajo')) ?? (asked === 'revision' ? LIST : undefined); // Revisión tuvo su vista: lo que listaba está en Producción.
  const helper = call(params.get('subagente'));
  const day = params.get('dia') ?? '';
  const section = retired?.section ?? LIBRARY_SECTIONS.find((each) => each === params.get('seccion'));
  return settled({
    view: retired?.view ?? VIEW_IDS.find((view) => view === asked) ?? 'principal',
    // El de un enlace viejo a Ajustes es el que se ajusta, no el activo.
    profile: moved ? undefined : id(params.get('perfil')),
    thread: id(params.get('hilo')),
    ...(Number.isSafeInteger(message) && message > 0 && { message }),
    ...(piece && { piece }),
    ...(work && { work }),
    ...(work && helper && { helper }),
    ...(isDay(day) && { day }),
    ...(params.get('modo') === 'semana' && { week: true }),
    ...(section && { section }),
    ...(settings && { settings }),
    ...(settingsProfile && { settingsProfile }),
  });
}

/** La URL de un lugar. `base` es la ruta pública de la app (`appBase`). */
export function placeHref({ view, profile, thread, message, piece, work, helper, day, week, section, settings, settingsProfile }: Place, base: string): string {
  const params = new URLSearchParams({ vista: view });
  if (profile) params.set('perfil', profile);
  if (thread) params.set('hilo', thread);
  if (message) params.set('mensaje', String(message));
  if (piece) params.set('pieza', piece);
  if (work) params.set('trabajo', work);
  if (work && helper) params.set('subagente', helper);
  if (day) params.set('dia', day);
  if (week) params.set('modo', 'semana');
  if (section) params.set('seccion', section);
  if (settings) params.set('ajustes', settings);
  if (settings && settingsProfile) params.set('ajustes-perfil', settingsProfile);
  return `${base}?${params}`;
}

/** Los dos lugares muestran lo mismo debajo de la ventana de Ajustes. */
export function sameUnder(one: Place, other: Place): boolean {
  const [a, b] = [one, other].map((place) => placeHref({ ...place, settings: undefined, settingsProfile: undefined }, ''));
  return a === b;
}
