import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { VideoLimits } from '../shared/video-upload.ts';

export type Config = {
  port: number;
  host: string;
  publicUrl: string;
  deploymentPaused: boolean;
  adminPassword: string;
  sessionSecret: string;
  timezone: string;
  dataDir: string;
  videoUpload: VideoLimits;
  youtubeTempBytes?: number;
  webDir: string;
  claudeBin: string;
  /** Tope de gasto en dólares de cada llamada a Claude Code; al superarlo la ejecución falla. */
  agentMaxBudgetUsd: number;
  chromiumPath: string | undefined;
  ffmpegPath: string;
  headlessShellPath: string | undefined;
  transcribeModel: string;
  transcribeLanguage: string;
  /** Cuántas versiones se conservan de cada base, skill, plantilla o agente. */
  versionsKept: number;
  /** Las fuentes autorizadas para importar sonidos: el host y la licencia con la que publica. */
  soundSources: Record<string, string>;
  photoSources: Record<string, string>;
  /** Tope de aprendizajes aprobados a la vez en cada perfil: al llegar, hay que promover o archivar uno para aprobar otro. */
  learningsLimit: number;
  igUserId: string;
  igAccessToken: string;
  igGraphUrl: string;
  igAppId: string;
  igAppSecret: string;
  igConfigId: string;
  igAuthUrl: string;
  /** El commit desplegado: COMMIT_SHA o, si falta, el HEAD del repositorio. */
  commit: string;
};

function gitHead(): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'desconocido';
  }
}

/** Una lista de fuentes se configura como `host=licencia;host=licencia`. */
function licensedSources(value: string): Record<string, string> {
  const entries = value.split(';').map((part) => part.trim()).filter(Boolean);
  return Object.fromEntries(entries.map((entry) => {
    const [host, ...license] = entry.split('=');
    return [host.trim().toLowerCase(), license.join('=').trim()];
  }));
}

export function soundSources(value?: string): Record<string, string> {
  return licensedSources(value ?? 'cdn.pixabay.com=Pixabay Content License');
}

export function photoSources(value?: string): Record<string, string> {
  const hosts = licensedSources(value ?? 'images.pexels.com=Pexels License');
  return Object.fromEntries(Object.entries(hosts).filter(([host, license]) => host && license));
}

/** Tanto la búsqueda como la descarga comprueban el host exacto de la URL normalizada. */
export function licensedPhoto(url: string, sources: Record<string, string>): string | null {
  if (!URL.canParse(url) || /[\r\n]/.test(url)) return null;
  const { protocol, hostname, username, password, port, pathname } = new URL(url);
  if (protocol !== 'https:' || username || password || port || !Object.hasOwn(sources, hostname)) return null;
  if (hostname === 'images.pexels.com' && !/^\/photos\/\d+\//.test(pathname)) return null;
  return sources[hostname]?.trim() || null;
}

/** AGENT_MAX_BUDGET_USD, 3 dólares por defecto. Lo lee también el set de regresión. */
export function agentMaxBudgetUsd(env: NodeJS.ProcessEnv): number {
  const value = Number(env.AGENT_MAX_BUDGET_USD ?? 3);
  if (!(value > 0)) {
    throw new Error(`AGENT_MAX_BUDGET_USD debe ser un número de dólares mayor que cero: ${env.AGENT_MAX_BUDGET_USD}`);
  }
  return value;
}

/** Cuántas versiones de cada archivo del workspace se conservan si no se configura VERSIONES_POR_ARCHIVO. */
export const DEFAULT_VERSIONS_KEPT = 20;

function uploadLimit(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const value = Number(env[key] || fallback);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${key} debe ser un entero de bytes mayor que 0.`);
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 8787);
  const adminPassword = env.ADMIN_PASSWORD ?? '';
  const sessionSecret = env.SESSION_SECRET ?? '';
  const graphVersion = env.IG_GRAPH_VERSION ?? 'v26.0';
  if (!adminPassword || !sessionSecret) {
    throw new Error('ADMIN_PASSWORD y SESSION_SECRET son obligatorios.');
  }
  const versionsKept = Number(env.VERSIONES_POR_ARCHIVO ?? DEFAULT_VERSIONS_KEPT);
  if (!Number.isInteger(versionsKept) || versionsKept < 1) {
    throw new Error(`VERSIONES_POR_ARCHIVO debe ser un entero mayor que 0: ${env.VERSIONES_POR_ARCHIVO}`);
  }
  const learningsLimit = Number(env.APRENDIZAJES_ACTIVOS ?? 30);
  if (!Number.isInteger(learningsLimit) || learningsLimit < 1) {
    throw new Error(`APRENDIZAJES_ACTIVOS debe ser un entero mayor que 0: ${env.APRENDIZAJES_ACTIVOS}`);
  }
  const timezone = env.TIMEZONE ?? 'America/Bogota';
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw new Error(`TIMEZONE no es una zona horaria válida: ${timezone}`);
  }
  return {
    port,
    host: env.HOST ?? '127.0.0.1',
    publicUrl: (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, ''),
    deploymentPaused: env.DEPLOY_PAUSED === '1',
    adminPassword,
    sessionSecret,
    timezone,
    dataDir: resolve(env.DATA_DIR ?? 'data'),
    youtubeTempBytes: env.YOUTUBE_TEMP_MAX_BYTES ? uploadLimit(env, 'YOUTUBE_TEMP_MAX_BYTES', 0) : undefined,
    videoUpload: {
      requestBytes: Math.min(
        uploadLimit(env, 'CLOUDFLARE_UPLOAD_MAX_BYTES', 95 * 1024 * 1024),
        uploadLimit(env, 'SERVER_UPLOAD_MAX_BYTES', 16 * 1024 * 1024),
      ),
      videoBytes: uploadLimit(env, 'VIDEO_UPLOAD_MAX_BYTES', 500 * 1024 * 1024),
    },
    webDir: resolve('dist/web'),
    claudeBin: env.CLAUDE_BIN ?? 'claude',
    agentMaxBudgetUsd: agentMaxBudgetUsd(env),
    chromiumPath: env.CHROMIUM_PATH || undefined,
    ffmpegPath: env.FFMPEG_PATH || 'ffmpeg',
    headlessShellPath: env.HEADLESS_SHELL_PATH || undefined,
    transcribeModel: env.TRANSCRIBE_MODEL || 'small',
    transcribeLanguage: env.TRANSCRIBE_LANGUAGE || 'es',
    versionsKept,
    soundSources: soundSources(env.FUENTES_DE_SONIDO),
    photoSources: photoSources(env.FUENTES_DE_FOTOS),
    learningsLimit,
    igUserId: env.IG_USER_ID ?? '',
    igAccessToken: env.IG_ACCESS_TOKEN ?? '',
    igGraphUrl: (env.IG_GRAPH_URL ?? `https://graph.facebook.com/${graphVersion}`).replace(/\/$/, ''),
    igAppId: env.IG_APP_ID ?? '',
    igAppSecret: env.IG_APP_SECRET ?? '',
    igConfigId: env.IG_CONFIG_ID ?? '',
    igAuthUrl: env.IG_AUTH_URL ?? `https://www.facebook.com/${graphVersion}/dialog/oauth`,
    commit: env.COMMIT_SHA || gitHead(),
  };
}
