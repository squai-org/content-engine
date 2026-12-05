import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { DEFAULT_VERSIONS_KEPT } from './workspace.ts';

export type Config = {
  port: number;
  host: string;
  publicUrl: string;
  adminPassword: string;
  sessionSecret: string;
  timezone: string;
  dataDir: string;
  seedDir: string;
  webDir: string;
  claudeBin: string;
  chromiumPath: string | undefined;
  ffmpegPath: string;
  headlessShellPath: string | undefined;
  transcribeModel: string;
  transcribeLanguage: string;
  /** Cuántas versiones se conservan de cada base, skill, plantilla o agente. */
  versionsKept: number;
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
    adminPassword,
    sessionSecret,
    timezone,
    dataDir: resolve(env.DATA_DIR ?? 'data'),
    seedDir: resolve('seed'),
    webDir: resolve('dist/web'),
    claudeBin: env.CLAUDE_BIN ?? 'claude',
    chromiumPath: env.CHROMIUM_PATH || undefined,
    ffmpegPath: env.FFMPEG_PATH || 'ffmpeg',
    headlessShellPath: env.HEADLESS_SHELL_PATH || undefined,
    transcribeModel: env.TRANSCRIBE_MODEL || 'small',
    transcribeLanguage: env.TRANSCRIBE_LANGUAGE || 'es',
    versionsKept,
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
