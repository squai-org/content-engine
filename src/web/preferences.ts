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
const WORK = 'contenido.trabajo';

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

/** Si la persona cerró el panel del trabajo: entonces no se abre solo. */
export const workClosed = () => read(WORK) === 'cerrado';
export const saveWorkClosed = (closed: boolean) => save(WORK, closed ? 'cerrado' : 'abierto');
