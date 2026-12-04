import type {
  Format,
  ItemView,
  JobStatus,
  Planning,
  Status,
  Taxonomy,
} from '../server/domain.ts';

export type {
  Allowed,
  Format,
  Hook,
  Insights,
  ItemEvent,
  ItemView,
  Job,
  JobEvent,
  JobStatus,
  MediaInsight,
  Planning,
  Slide,
  Slot,
  Status,
  Taxonomy,
} from '../server/domain.ts';
export { FORMATS, isVideo, MAX_CAPTION } from '../server/domain.ts';

export type AppStatus = {
  instagram: boolean;
  timezone: string;
  taxonomy: Taxonomy;
  planning: Planning;
  paused: string;
};
export type Engine = 'nativo' | 'hyperframes';
export type TemplatePreview = {
  width: number;
  height: number;
  formats: string[];
  engine: Engine;
  footage: boolean;
  duration?: number;
  slides: string[];
};
export type Notice = { id: number; text: string; busy?: boolean; error?: boolean; video?: string };
export type Sample = { at: number; cpu: number; memory: number };
export type ServerSnapshot = {
  limits: { ocpu: number; memoryGb: number; storageGb: number; egressTb: number };
  cpu: { used: number; cores: number; load: number };
  memory: { used: number; total: number };
  disk: { total: number; used: number; media: number; workspace: number; database: number };
  egress: { month: string; bytes: number };
  uptime: number;
  jobsToday: number;
  warnings: string[];
  history: Sample[];
};
/** Lo que devuelve /api/connections sobre Instagram. */
export type InstagramStatus = {
  configured: boolean;
  redirectUri: string;
  connected: boolean;
  username: string | null;
  expiresAt: number | null;
};

export const STATUS_LABEL: Record<Status, string> = {
  idea: 'Idea',
  produciendo: 'Produciendo',
  revision: 'En revisión',
  ajustes: 'Ajustes',
  aprobada: 'Programada',
  publicando: 'Publicando',
  publicada: 'Publicada',
  error: 'Error',
};
export const FORMAT_LABEL: Record<Format, string> = {
  post: 'Post',
  carrusel: 'Carrusel',
  reel: 'Reel',
  story: 'Story',
};
export const JOB_LABEL: Record<JobStatus, string> = {
  queued: 'En cola',
  running: 'En curso',
  done: 'Hecho',
  failed: 'Falló',
  cancelled: 'Cancelada',
};
export const ACTION_LABEL: Record<string, string> = {
  plan: 'Planear semana',
  produce: 'Producir propuesta',
  revise: 'Aplicar ajustes',
};
export const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

export class Unauthorized extends Error {}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (response.status === 401) throw new Unauthorized(data.error ?? 'No autorizado.');
  if (!response.ok) throw new Error(data.error ?? `Error ${response.status}`);
  return data;
}

export async function upload(itemId: string, file: File): Promise<ItemView> {
  const response = await fetch(
    `/api/items/${itemId}/assets?name=${encodeURIComponent(file.name)}`,
    { method: 'POST', body: file },
  );
  const data = (await response.json()) as ItemView & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `Error ${response.status}`);
  return data;
}

export async function uploadFootage(itemId: string, file: File): Promise<ItemView> {
  const response = await fetch(
    `/api/items/${itemId}/footage?name=${encodeURIComponent(file.name)}`,
    { method: 'POST', body: file },
  );
  const data = (await response.json()) as ItemView & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `Error ${response.status}`);
  return data;
}


export function isBusy(status: JobStatus): boolean {
  return status === 'queued' || status === 'running';
}
