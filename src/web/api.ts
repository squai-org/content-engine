/// <reference types="vite/client" />
import { annotationLabel, type AttachmentView, type Format, type ItemView, type Job, type JobStatus, type ResourceKind, type Status } from '../server/domain.ts';

export type {
  AgentRun,
  AgentSummary,
  Propuesta,
  ResourceKind,
  VisualResource,
  AppView,
  Annotation,
  AnnotationTarget,
  AppStatus,
  ChannelInfo,
  ChannelKey,
  ChannelOption,
  DiffLine,
  FileVersion,
  Format,
  GridFilter,
  Hook,
  InsightsView,
  ItemChannel,
  ItemEvent,
  FileLink,
  ItemView,
  Job,
  JobEvent,
  Learning,
  LearningScope,
  LogEntry,
  LogLevel,
  MediaInsight,
  Music,
  SoundLibrary,
  PerformanceDimension,
  RankedPiece,
  Planning,
  PlannerProfiles,
  Network,
  Profile,
  ProfileIdentity,
  ProfileType,
  Publication,
  PublicationStatus,
  Recovery,
  ServerSnapshot,
  Slide,
  Status,
  Usage,
  VersionOrigin,
  WorkspaceUpdateInfo,
} from '../server/domain.ts';
export type { RoutineCard, RoutineView, Activity, ActivityStep, AttachmentUse, AttachmentView, Card, CardPiece, CardPublication, ConversationSummary, CopyRef, ConversationView, Mention, ModelChoice, ModelOptions, Output, Pending, Work, WorkBoard, WorkDetail, WorkHelper, TurnChoice, TurnModel } from '../server/domain.ts';
export { ATTACHMENT_MAX_MB, contextTokens, LINK_NOTICE, MAX_ATTACHMENTS } from '../server/domain.ts';
export {
  accountName,
  principalOf,
  RESOURCE_KINDS,
  resourceKey,
  canActivate,
  channelId,
  conversionsSummary,
  currentFigures,
  DAY_MS,
  DEFAULT_TIME,
  FORMATS,
  formatIn,
  freeSlotsByDay,
  fromZonedInput,
  guionText,
  hasBackdrop,
  hasRecordedVideo,
  hasVoice,
  readSchedule,
  nextRun,
  spokenDate,
  spokenRhythm,
  recordsVideo,
  STORY_MATERIALS,
  takesBackdrop,
  takesVoice,
  inGrid,
  instant,
  interactionsOf,
  isTime,
  isVideo,
  isVideoFormat,
  missingMaterial,
  localClock,
  LOG_LEVELS,
  logLine,
  MAX_CAPTION,
  NETWORK_LABEL,
  PERFORMANCE_DIMENSIONS,
  PLANNING_NUMBERS,
  ruleFile,
  SQUAI,
  toZonedInput,
  zonedToUtc,
  durationKey,
} from '../server/domain.ts';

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
export const STATUS_LABEL: Record<Status, string> = {
  idea: 'Idea',
  preproduccion: 'Preproducción',
  'esperando-material': 'Esperando material',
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
  motion: 'Motion',
  story: 'Story',
  texto: 'Texto',
};
export const RESOURCE_LABEL: Record<ResourceKind, string> = {
  fuente: 'Fuente', logo: 'Logo', imagen: 'Imagen', svg: 'Forma', icono: 'Ícono', ilustracion: 'Ilustración',
};
/** Costo en dólares: centavos, y cuatro decimales cuando es menos de un centavo. */
export function usd(amount: number): string {
  return `US$ ${amount.toFixed(amount > 0 && amount < 0.01 ? 4 : 2)}`;
}

/** Tokens en miles ("12,3 k") desde mil. */
export function tokens(count: number): string {
  return count < 1000 ? String(count) : `${(count / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} k`;
}

/** Duración corta: «45 s», «3 min 20 s». */
export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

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
  report: 'Informe semanal',
  describe: 'Leer recursos de la Biblioteca',
  chat: 'Responder en el chat',
  encargo: 'Encargo del chat',
  montaje: 'Edición de YouTube',
  memoria: 'Ordenar la memoria',
  video: 'Cortar o convertir un video',
};
/** Qué hace una ejecución; una regeneración dice qué parte regenera. */
export function jobLabel(job: Pick<Job, 'action' | 'target'>): string {
  return job.target != null ? `Regenerar ${annotationLabel(job.target).toLowerCase()}` : ACTION_LABEL[job.action];
}
export const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

export class Unauthorized extends Error {}

/** Un error de la API con lo que respondió el servidor, para ofrecer salida (como un duplicado que fusionar). */
export class ApiError extends Error {
  readonly status: number;
  readonly data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export const appBase = import.meta.env?.BASE_URL ?? '/';

/** La ruta de archivos de la API vista desde un perfil; sin perfil, la de squai. */
export function inProfile(path: string, profile?: string): string {
  return profile ? `${path}${path.includes('?') ? '&' : '?'}profile=${encodeURIComponent(profile)}` : path;
}

export async function api<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch(`${appBase}api${path}`, {
    method,
    headers: body === undefined || form ? undefined : { 'Content-Type': 'application/json' },
    body: form ? body : JSON.stringify(body),
    signal,
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (response.status === 401) throw new Unauthorized(data.error ?? 'No autorizado.');
  if (!response.ok) throw new ApiError(data.error ?? `Error ${response.status}`, response.status, data);
  return data;
}

/** La pieza que devuelve una subida; un rechazo del proxy (413) llega sin cuerpo JSON. */
async function uploaded(response: Response): Promise<ItemView> {
  const data = (await response.json().catch(() => ({}))) as ItemView & { error?: string };
  if (response.ok) return data;
  throw new Error(data.error ?? (response.status === 413 ? 'El archivo pesa más de lo que admite el servidor.' : `Error ${response.status}`));
}

export const attachmentPath = (profile: string, id: string) => `${appBase}api/profiles/${profile}/attachments/${id}`;

/**
 * Sube un adjunto del chat con el id que le dio el navegador: repetirla tras un corte no lo duplica. Usa XMLHttpRequest
 * porque `fetch` no informa del avance.
 */
export function uploadAttachment(profile: string, id: string, file: File, onProgress: (percent: number) => void, signal: AbortSignal): Promise<AttachmentView> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', `${attachmentPath(profile, id)}?name=${encodeURIComponent(file.name)}`);
    request.responseType = 'json';
    request.upload.onprogress = ({ loaded, total }) => onProgress(total ? Math.round((loaded / total) * 100) : 0);
    request.onload = () => {
      const data = (request.response ?? {}) as AttachmentView & { error?: string };
      if (request.status >= 200 && request.status < 300) resolve(data);
      else reject(new ApiError(data.error ?? (request.status === 413 ? 'El archivo pesa más de lo que admite el servidor.' : `Error ${request.status}`), request.status, data));
    };
    request.onerror = () => reject(new ApiError('Se cortó la conexión.', 0, {}));
    signal.addEventListener('abort', () => request.abort(), { once: true });
    request.send(file);
  });
}

export async function upload(itemId: string, file: File): Promise<ItemView> {
  const response = await fetch(
    `${appBase}api/items/${itemId}/assets?name=${encodeURIComponent(file.name)}`,
    { method: 'POST', body: file },
  );
  return uploaded(response);
}

/** Sube un tema de música a la biblioteca de sonidos; queda sin etiquetas hasta que se guardan. */
export async function uploadMusic(file: File): Promise<void> {
  const response = await fetch(`${appBase}api/sonidos/musica?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
  await uploaded(response);
}

/** Sube el material de la pieza: el video grabado de un reel o la foto de fondo de un post. */
export async function uploadMaterial(itemId: string, file: File, kind: 'footage' | 'photo' | 'voice'): Promise<ItemView> {
  const response = await fetch(
    `${appBase}api/items/${itemId}/${kind}?name=${encodeURIComponent(file.name)}`,
    { method: 'POST', body: file },
  );
  return uploaded(response);
}

/**
 * Crea a nombre del perfil una pieza desde una foto de la persona, sin título: el planner por pieza la completa. El
 * video entra por partes (`video-upload.ts`).
 */
export async function createFromMaterial(kind: 'photo', file: File, profile: string): Promise<ItemView> {
  const response = await fetch(
    `${appBase}api/items/from-${kind}?name=${encodeURIComponent(file.name)}&profile=${encodeURIComponent(profile)}`,
    { method: 'POST', body: file },
  );
  return uploaded(response);
}

export function isBusy(status: JobStatus): boolean {
  return status === 'queued' || status === 'running';
}
