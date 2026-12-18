import { annotationLabel, type Format, type ItemView, type Job, type JobStatus, type Status } from '../server/domain.ts';

export type {
  ResourceKind,
  VisualResource,
  Allowed,
  CatalogOption,
  CarouselSource,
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
  JobStatus,
  LogEntry,
  LogLevel,
  MediaInsight,
  MissingTemplate,
  Music,
  SoundLibrary,
  SkillCatalogView,
  SkillCategory,
  SkillChoice,
  SkillFormat,
  SkillMode,
  SkillPreferences,
  ProfileSkillPreferences,
  Performance,
  PerformanceDimension,
  PerformanceGroup,
  RankedPiece,
  Planning,
  PlannerProfiles,
  Network,
  Profile,
  ProfileIdentity,
  ProfileType,
  Publication,
  PublicationStatus,
  ServerSample,
  ServerSnapshot,
  Slide,
  Slot,
  Status,
  Taxonomy,
  Usage,
  VersionOrigin,
  BlockContent,
  BlockNode,
  ComponentMaster,
  FieldDef,
  FieldKind,
  Geometry,
  HtmlLayer,
  ImportReport,
  InstanceLayer,
  Layer,
  LayerChanges,
  LayerPlace,
  LayerType,
  Operation,
  Override,
  Page,
  ScanElement,
  SlideDesign,
  SvgNode,
  SvgTag,
  TemplateOrigin,
  TemplateScan,
  TextLayer,
  TemplateChat,
  TemplateConversation,
  TemplateDocument,
  TemplateTurn,
  SkillConversation,
  SkillState,
  SkillTurn,
  BrandCategory,
  BrandDocument,
  BrandEntry,
  BrandState,
  Value,
  Box,
  TemplateWarning,
  VisualTemplateState,
  VisualTemplateSummary,
  WorkspaceUpdateInfo,
} from '../server/domain.ts';
export {
  applyOperations,
  BRAND_CATEGORIES,
  parseBrandPatch,
  BRAND_GUIDES,
  blockMarkup,
  SCAN_STYLES,
  childrenOf,
  compileDocument,
  copyLayer,
  copySlide,
  DEFAULT_FIELDS,
  drawnLayers,
  FIELD_KINDS,
  fieldsOf,
  fieldUses,
  findLayer,
  freshFieldId,
  freshLayerId,
  pageOf,
  SLIDE_KIND_LABEL,
  SLIDE_KINDS,
  slideLabel,
  slidesOf,
  starterSlide,
  IMAGE_FITS,
  mainSlide,
  SHAPES,
  SLIDE_FIELDS,
  svgMarkup,
  RESOURCE_KINDS,
  resourceKey,
  canActivate,
  channelId,
  conversionsSummary,
  currentFigures,
  DAY_MS,
  FORMATS,
  fromZonedInput,
  graphicTexts,
  guionText,
  hasBackdrop,
  hasRecordedVideo,
  hasVoice,
  recordsVideo,
  STORY_MATERIALS,
  takesBackdrop,
  takesVoice,
  inGrid,
  interactionsOf,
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
  requiresCtaWord,
  SQUAI,
  toZonedInput,
  zonedToUtc,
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
/** Una página de la vista previa de una plantilla visual: la lámina del diseño, su HTML lleno y los obligatorios vacíos. */
export type VisualPreviewPage = { slide: string; label: string; html: string; missing: string[] };
export type Notice = { id: number; text: string; busy?: boolean; error?: boolean; video?: string };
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
/** Costo en dólares: centavos, y cuatro decimales cuando es menos de un centavo. */
export function usd(amount: number): string {
  return `US$ ${amount.toFixed(amount > 0 && amount < 0.01 ? 4 : 2)}`;
}

/** Tokens en miles ("12,3 k") desde mil. */
export function tokens(count: number): string {
  return count < 1000 ? String(count) : `${(count / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} k`;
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

/** La ruta de archivos de la API vista desde un perfil; sin perfil, la de squai. */
export function inProfile(path: string, profile?: string): string {
  return profile ? `${path}${path.includes('?') ? '&' : '?'}profile=${encodeURIComponent(profile)}` : path;
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined || form ? undefined : { 'Content-Type': 'application/json' },
    body: form ? body : JSON.stringify(body),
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

export async function upload(itemId: string, file: File): Promise<ItemView> {
  const response = await fetch(
    `/api/items/${itemId}/assets?name=${encodeURIComponent(file.name)}`,
    { method: 'POST', body: file },
  );
  return uploaded(response);
}

/** Sube un tema de música a la biblioteca de sonidos; queda sin etiquetas hasta que se guardan. */
export async function uploadMusic(file: File, itemId?: string): Promise<void> {
  const path = itemId ? `/api/items/${itemId}/music` : '/api/sonidos/musica';
  const response = await fetch(`${path}?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
  await uploaded(response);
}

/** Sube el material de la pieza: el video grabado de un reel o la foto de fondo de un post. */
export async function uploadMaterial(itemId: string, file: File, kind: 'footage' | 'photo' | 'voice'): Promise<ItemView> {
  const response = await fetch(
    `/api/items/${itemId}/${kind}?name=${encodeURIComponent(file.name)}`,
    { method: 'POST', body: file },
  );
  return uploaded(response);
}

/**
 * Crea a nombre del perfil una pieza desde el material de la persona (un video grabado o una foto), sin título: el
 * planner por pieza la completa.
 */
export async function createFromMaterial(kind: 'video' | 'photo', file: File, profile: string): Promise<ItemView> {
  const response = await fetch(
    `/api/items/from-${kind}?name=${encodeURIComponent(file.name)}&profile=${encodeURIComponent(profile)}`,
    { method: 'POST', body: file },
  );
  return uploaded(response);
}

export function isBusy(status: JobStatus): boolean {
  return status === 'queued' || status === 'running';
}
