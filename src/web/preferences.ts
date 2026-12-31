import { SQUAI } from './api.ts';

/** Lo que cada navegador recuerda de la persona. No va al servidor: no cambia la cuenta ni el contenido. */

export type Theme = 'system' | 'light' | 'dark';

declare global {
  interface Window {
    /** Pinta el tema. Está en `index.html`, que lo necesita antes del primer pintado. */
    applyTheme: (theme: Theme) => void;
  }
}

const THEME = 'contenido.tema';
const PROFILE = 'contenido.perfil';
const TASKS = 'contenido.trabajo';
const TASKS_WIDTH = 'contenido.tareas-ancho';
const MENU = 'contenido.menu';
const FOLDED = 'contenido.carpetas-cerradas';

// Con el almacenamiento bloqueado, la elección dura lo que la pestaña.
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function savedTheme(): Theme {
  const theme = read(THEME);
  return theme === 'light' || theme === 'dark' ? theme : 'system';
}

export function saveTheme(theme: Theme) {
  save(THEME, theme);
  window.applyTheme(theme);
}

/** El último perfil elegido. Puede que ya no exista. */
export const savedProfile = () => read(PROFILE) ?? SQUAI.id;
export const saveProfile = (id: string) => save(PROFILE, id);

/** Si la persona cerró el panel Producción: sigue cerrado hasta que lo abra. */
export const tasksClosed = () => read(TASKS) === 'cerrado';
export const saveTasksClosed = (closed: boolean) => save(TASKS, closed ? 'cerrado' : 'abierto');

/** El ancho que la persona le dio al panel Producción; null si nunca lo cambió. */
export const tasksWidth = () => Number(read(TASKS_WIDTH)) || null;
export const saveTasksWidth = (width: number | null) => save(TASKS_WIDTH, width === null ? '' : String(width));

/** Si el menú está recogido en íconos. */
export const menuFolded = () => read(MENU) === 'iconos';
export const saveMenuFolded = (folded: boolean) => save(MENU, folded ? 'iconos' : 'completo');

/** Los perfiles cuya lista de chats está cerrada en el menú. */
export const foldedProfiles = () => (read(FOLDED) ?? '').split(',').filter(Boolean);
export const saveFoldedProfiles = (ids: string[]) => save(FOLDED, ids.join(','));
