// La versión de la app que se evalúa y la copia de datos con que corre. Una versión es una carpeta con el código de
// content-engine (`main`, `v2` o cualquier commit): se cargan sus propios módulos y cada intento pasa por su cola y su
// ciclo de vida, los mismos de producción. Lo único distinto es que aquí nada sale a una red social.
import { execFileSync } from 'node:child_process';
import { constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import type { Executor } from '../server/agents.ts';
import type { Context } from '../server/context.ts';
import type { NetworkClient } from '../server/networks.ts';
import { historyPath } from '../server/workspace.ts';

/** Los módulos de una versión que usa la evaluación. Los tipos son los de esta rama; `main` comparte sus firmas. */
export type App = {
  dir: string;
  commit: string;
  claude: typeof import('../server/claude.ts');
  config: typeof import('../server/config.ts');
  db: typeof import('../server/db.ts');
  engines: typeof import('../server/engines.ts');
  lifecycle: typeof import('../server/lifecycle.ts');
  logger: typeof import('../server/logger.ts');
  media: typeof import('../server/media.ts');
  monitor: typeof import('../server/monitor.ts');
  render: typeof import('../server/render.ts');
  wiring: typeof import('../server/wiring.ts');
  workspace: typeof import('../server/workspace.ts');
  updates: typeof import('../server/workspace-updates.ts');
  updateList: typeof import('../server/workspace-updates/index.ts');
  /** Solo existe desde v2. */
  editorial: typeof import('../server/editorial.ts') | null;
  /** El informe del copy; una versión anterior no lo tiene. */
  copyReview: Partial<Pick<typeof import('../server/copy-review.ts'), 'draftOf'>> | null;
};

/** El commit con que se marca cada corrida. La carpeta puede ser de otro usuario: en el servidor la clona quien compila. */
function commitOf(dir: string): string {
  try {
    return execFileSync('git', ['-c', `safe.directory=${dir}`, '-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    throw new Error(`No se pudo saber de qué commit es ${dir}: tiene que ser un clon de git.`);
  }
}

export async function loadApp(path: string): Promise<App> {
  const dir = resolve(path);
  const file = (name: string) => join(dir, 'src', 'server', name);
  if (!existsSync(file('wiring.ts'))) throw new Error(`No hay una versión de content-engine en ${dir}.`);
  const load = (name: string) => import(pathToFileURL(file(name)).href);
  return {
    dir,
    commit: commitOf(dir),
    claude: await load('claude.ts'),
    config: await load('config.ts'),
    db: await load('db.ts'),
    engines: await load('engines.ts'),
    lifecycle: await load('lifecycle.ts'),
    logger: await load('logger.ts'),
    media: await load('media.ts'),
    monitor: await load('monitor.ts'),
    render: await load('render.ts'),
    wiring: await load('wiring.ts'),
    workspace: await load('workspace.ts'),
    updates: await load('workspace-updates.ts'),
    updateList: await load('workspace-updates/index.ts'),
    editorial: existsSync(file('editorial.ts')) ? await load('editorial.ts') : null,
    copyReview: existsSync(file('copy-review.ts')) ? await load('copy-review.ts') : null,
  };
}

/** Lo que se copia de los datos de la app, además de la base: el workspace y los sonidos. Los medios de las piezas, no. */
const COPIED = ['workspace', join('media', '_musica')];

/**
 * Copia los datos de una instalación a `target` sin tocarla: abre la base solo para leer. La copia queda sin nada con
 * qué publicar (sin tokens ni credenciales de las redes), sin trabajos pendientes y sin automatizaciones.
 */
export async function snapshot(source: string, target: string): Promise<void> {
  if (existsSync(target)) throw new Error(`Ya hay una copia en ${target}. Bórrala para tomar otra.`);
  const database = join(source, 'content.db');
  if (!existsSync(database)) throw new Error(`No hay datos de content-engine en ${source}.`);
  mkdirSync(dirname(target), { recursive: true });
  const stage = mkdtempSync(`${target}-`);
  try {
    const live = new DatabaseSync(database, { readOnly: true });
    try {
      await backup(live, join(stage, 'content.db'));
    } finally {
      live.close();
    }
    const copy = new DatabaseSync(join(stage, 'content.db'));
    try {
      copy.exec(`
        PRAGMA journal_mode = DELETE;
        UPDATE channels SET token = '', expires_at = NULL;
        DELETE FROM settings WHERE key = 'instagram' OR key LIKE 'credenciales:%';
        UPDATE jobs SET status = 'cancelled' WHERE status IN ('queued', 'running');
        UPDATE hooks SET enabled = 0;
        VACUUM;
      `);
    } finally {
      copy.close();
    }
    for (const name of COPIED) {
      if (existsSync(join(source, name))) cpSync(join(source, name), join(stage, name), { recursive: true, filter: (path) => !lstatSync(path).isSymbolicLink() });
    }
    renameSync(stage, target);
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
}

const NEVER = 'La evaluación nunca publica.';
const refuse = async (): Promise<never> => {
  throw new Error(NEVER);
};
/** Una red que no existe: cualquier uso falla. `onSend` recibe el aviso de que se intentó publicar, aunque la app se trague el error. */
const closedNetwork = (onSend: () => void): NetworkClient => ({
  configured: () => false,
  setup: NEVER,
  redirectUri: () => '',
  authorizeUrl: () => {
    throw new Error(NEVER);
  },
  connect: refuse,
  publish: () => {
    onSend();
    return refuse();
  },
  find: refuse,
  insights: refuse,
  measure: refuse,
});

/** El documento con los criterios de la evaluación. Quien produce la pieza no lo puede leer. */
export const JUDGE = 'evaluador';
export const CRITERIA_FILE = `.claude/agents/${JUDGE}.md`;

/** Dónde está cada programa: no cambia lo que se pide ni lo que se permite. */
const PLACES = /_PATH$|^CLAUDE_BIN$/;
/** Las variables del servidor que cambian cómo se produce una pieza. Las demás, con sus llaves, no entran. */
const PASSED = [
  'TIMEZONE', 'CLAUDE_BIN', 'AGENT_MAX_BUDGET_USD', 'CHROMIUM_PATH', 'FFMPEG_PATH', 'HEADLESS_SHELL_PATH',
  'TRANSCRIBE_MODEL', 'TRANSCRIBE_LANGUAGE', 'FUENTES_DE_SONIDO', 'FUENTES_DE_FOTOS', 'APRENDIZAJES_ACTIVOS',
];

/** Los ajustes de la instalación con que se corre, para saber si dos corridas tuvieron los mismos. */
export const settingsOf = (env: NodeJS.ProcessEnv = process.env): Record<string, string> =>
  Object.fromEntries(PASSED.flatMap((key) => (env[key] && !PLACES.test(key) ? [[key, env[key]]] : [])));

export type Ports = Partial<Pick<Context, 'renderer' | 'renderFolder' | 'renderSlides' | 'settlePages' | 'photos' | 'soundSource' | 'media' | 'now'>>;

/**
 * El servidor de `app` sobre `dataDir`, sin su reloj: no corre el programador ni las automatizaciones, y las redes
 * están cerradas. `ports` reemplaza lo que en una prueba no se puede usar de verdad.
 */
export function isolatedContext(app: App, dataDir: string, executor: Executor, ports: Ports = {}, onSend: () => void = () => {}, env: NodeJS.ProcessEnv = process.env): Context {
  const config = app.config.loadConfig({
    ...Object.fromEntries(PASSED.flatMap((key) => (env[key] ? [[key, env[key]]] : []))),
    ADMIN_PASSWORD: 'evaluacion',
    SESSION_SECRET: 'evaluacion',
    DATA_DIR: dataDir,
    COMMIT_SHA: app.commit,
  });
  mkdirSync(app.media.mediaFolder(config).root, { recursive: true });
  const now = ports.now ?? (() => new Date());
  const store = app.db.createStore(join(dataDir, 'content.db'), now);
  const workspace = app.workspace.createWorkspace(join(dataDir, 'workspace'), { now, keep: config.versionsKept });
  const monitor = app.monitor.createMonitor(config, store);
  monitor.stop();
  const ctx = app.wiring.createContext({
    config,
    now,
    store,
    workspace,
    executor,
    // Solo elige modelo quien escribe en el chat, y aquí nadie escribe.
    adapter: async () => ({ name: '', version: '', models: [] }),
    renderer: ports.renderer ?? app.render.chromiumRenderer(config.chromiumPath),
    renderFolder: ports.renderFolder ?? app.engines.folderRenderer(config),
    // Una versión anterior a la composición de láminas en carpeta no lo tiene ni lo pide.
    renderSlides: ports.renderSlides ?? app.render.slidesRenderer?.(config.chromiumPath),
    settlePages: ports.settlePages ?? app.render.pageSettler?.(config.chromiumPath),
    photos: ports.photos ?? ((url) => app.engines.downloadPhoto(url, config.photoSources)),
    soundSource: ports.soundSource ?? app.engines.downloadSound,
    readPage: async () => { throw new Error('La evaluación no abre enlaces.'); },
    downloadFile: async () => { throw new Error('La evaluación no abre enlaces.'); },
    media: ports.media ?? app.engines.mediaTools(config),
    networks: { instagram: closedNetwork(onSend), linkedin: closedNetwork(onSend) },
    monitor,
    log: app.logger.createLogger(store, () => {}),
  });
  // Si los datos son más nuevos que el código, sus actualizaciones se deshacen en la copia: cada versión trabaja con las
  // instrucciones y las skills que tenía, y no con las que llegaron después.
  const known = new Set(app.updateList.WORKSPACE_UPDATES.map(({ number }) => number));
  const later = store.listWorkspaceUpdates().filter(({ number, reverted }) => !reverted && !known.has(number)).map(({ number }) => number);
  for (const number of later.sort((a, b) => b - a)) app.updates.revertWorkspaceUpdate(ctx, number);
  // Lo mismo que hace el arranque, por si el código es más nuevo que los datos.
  app.updates.applyWorkspaceUpdates(ctx, app.updateList.WORKSPACE_UPDATES);
  app.editorial?.migrateAll(ctx);
  // Nada se dispara solo en la copia, pero produce el agente que tenía prendido: una automatización apagada no lo elige.
  const producer = store.listHooks().find((hook) => hook.enabled && hook.action === 'produce');
  for (const hook of store.listHooks()) store.updateHook(hook.id, { enabled: false });
  if (producer) store.seedHooks([{ ...producer, id: 'evaluacion', name: 'Evaluación', trigger: 'weekly', status: null, weekday: null, time: null }]);
  for (const file of [join(workspace.root, CRITERIA_FILE), historyPath(workspace.root, CRITERIA_FILE)]) rmSync(file, { force: true });
  return ctx;
}

/**
 * Abre una copia nueva de `data` con la versión de la app, trabaja en ella y la borra: nada pasa de un intento a otro.
 * En un disco que lo permite, la copia comparte los bloques y no ocupa más.
 */
export async function inCleanCopy<T>(app: App, data: string, base: string, executor: Executor, ports: Ports, work: (ctx: Context) => T | Promise<T>, onSend?: () => void): Promise<T> {
  let ctx: Context | null = null;
  rmSync(base, { recursive: true, force: true });
  try {
    cpSync(data, base, { recursive: true, mode: constants.COPYFILE_FICLONE });
    ctx = isolatedContext(app, base, executor, ports, onSend);
    return await work(ctx);
  } finally {
    ctx?.store.close();
    rmSync(base, { recursive: true, force: true });
  }
}
