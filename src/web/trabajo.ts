/** Cómo se lee un trabajo que corre aparte del chat, y cómo se sigue desde la interfaz. */
import { useEffect, useState } from 'react';
import { ACTION_LABEL, api, type PieceWork, type Work, type WorkBoard, type WorkDetail, type WorkHelper } from './api.ts';
import type { Tono } from './components/Insignia.tsx';
import { spent } from './writing.ts';

/** Cómo se llama lo que se encargó, mientras no tiene título propio. */
export const ASSIGNMENT_NAME: Record<string, string> = {
  'guion-youtube': 'Selección de tomas', 'corte-youtube': 'Vista previa del montaje', 'final-youtube': 'Video final de YouTube',
  idea: 'Idea nueva', texto: 'Texto nuevo', copy: 'Texto de la publicación', correccion: 'Otra versión del texto', investigacion: 'Investigación', plan: 'Plan de contenido',
  'resumen-de-video': 'Resumen del video', 'ficha-de-produccion': 'Ficha de producción' };

export const workTitle = ({ title, kind }: Pick<Work, 'title' | 'kind'>): string => title ?? ASSIGNMENT_NAME[kind] ?? ACTION_LABEL[kind] ?? 'Trabajo';

export const WORK_STATUS: Record<Work['status'], [string, Tono]> = {
  'en-curso': ['En curso', 'acento'],
  'en-espera': ['Espera turno', 'neutra'],
  reintento: ['Reintenta', 'advertencia'],
  hecho: ['Terminado', 'exito'],
  fallido: ['Falló', 'error'],
  detenido: ['Detenido', 'neutra'],
};

export const isActive = ({ status }: Pick<Work, 'status'>): boolean => status === 'en-curso' || status === 'en-espera' || status === 'reintento';

const clock = (iso: string) => new Intl.DateTimeFormat('es', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** Qué pasa con él, en una frase. */
export function workLine({ status, now, ahead, retry, seconds }: Work): string {
  if (status === 'en-curso') return now ?? 'Trabajando';
  if (status === 'reintento' && retry) return `Un intento falló. Se repite solo a las ${clock(retry.at)} (intento ${retry.attempt} de ${retry.of}).`;
  if (status === 'en-espera') return ahead ? `Empieza cuando termine ${ahead.title ? `«${ahead.title}»` : 'otro trabajo'}.` : 'Empieza en un momento.';
  if (status === 'detenido') return seconds === null ? 'Se detuvo antes de empezar.' : `Se detuvo a los ${spent(seconds)}.`;
  return status === 'hecho' && seconds !== null ? `Trabajó ${spent(Math.max(seconds, 1))}.` : WORK_STATUS[status][0];
}

/** Qué pasa con un subagente, en una frase. */
export function helperLine({ status, now }: WorkHelper): string {
  if (status === 'en-curso') return now ?? 'Trabajando';
  return status === 'hecho' ? 'Terminó' : status === 'fallido' ? 'No pudo terminar' : 'Se detuvo con el trabajo';
}

const BOARD_MS = 4000;
const DETAIL_MS = 1000;

/** Pide algo cada cierto tiempo. `pulse`: al cambiar, lo pide de inmediato. */
function usePolled<T>(path: string | null, every: (value: T | null) => number | null, pulse: string) {
  const [state, setState] = useState<{ path: string; value: T } | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll(url: string) {
      let next: T | null = null;
      try {
        next = await api<T>(url);
        if (!live) return;
        setState({ path: url, value: next });
        setError('');
      } catch (failure) {
        if (!live) return;
        setError((failure as Error).message);
      }
      const wait = every(next);
      if (wait !== null) timer = setTimeout(poll, wait, url);
    }
    poll(path);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [path, round, pulse]);
  const value = state && state.path === path ? state.value : null;
  return { value, error, set: (next: T) => path && setState({ path, value: next }), reload: () => setRound((current) => current + 1) };
}

/** Lo que hay en Producción de un perfil. */
export const useBoard = (profile: string | null, pulse: string) => usePolled<WorkBoard>(profile && `/profiles/${profile}/work`, () => BOARD_MS, pulse);

/** Un trabajo por dentro, al segundo mientras corre. */
export const useWorkDetail = (profile: string, id: string, pulse: string) =>
  usePolled<WorkDetail>(`/profiles/${profile}/work/${id}`, (work) => (work && !isActive(work) ? null : DETAIL_MS), pulse);

/** Lo que queda del trabajo en una pieza: qué se pidió, dónde, el informe de cada versión y lo que se habló con quien la hizo. Se vuelve a leer al cambiar `pulse`, y mientras espera una respuesta. */
export const usePieceWork = (profile: string, piece: string | null, pulse: string) =>
  usePolled<PieceWork>(piece && `/profiles/${profile}/pieces/${piece}/work`, (work) => (work?.letters.some(({ status }) => status === 'pendiente') ? DETAIL_MS : null), pulse);
