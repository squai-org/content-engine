// Las corridas: cada caso se produce varias veces con una versión de la app, siempre desde una copia limpia de sus datos.
// Se guarda la pieza terminada, no los pasos que siguió. Cada intento se escribe al acabar: si la corrida se corta, la
// siguiente continúa donde quedó.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import type { Executor } from '../server/agents.ts';
import type { Context } from '../server/context.ts';
import { claudeAdapter } from '../server/claude-models.ts';
import type { Adapter, Item, ModelChoice } from '../server/domain.ts';
import { checkChoice } from '../server/models.ts';
import { type App, inCleanCopy, type Ports, settingsOf } from './app.ts';
import { type Case, readJson, writeJson } from './cases.ts';
import { caseHash, changedSince, type Conditions, dataHash, type Evaluated, flaw } from './conditions.ts';
import { type Piece, pieceOf } from './piece.ts';

/** Una llamada a Claude dentro de un intento. `model` y `version` son los que informó; `reported`, si dijo cuánto costó. */
export type Call = { agent: string; model: string; effort: string; version: string; ok: boolean; reported: boolean };
/** Lo que comprobó el informe del copy de cada destino. */
export type Checked = { channel: string; aspect: string; status: string };

/** `calls` y `checks` faltan en los intentos de antes de guardarlos; `checks` es null si esa versión de la app no tiene el informe. */
export type Trial = { case_id: string; attempt: number; piece: Piece; template: string; cost_usd: number; duration_ms: number; calls?: Call[]; checks?: Checked[] | null };

/**
 * Un intento sin pieza. `aplicacion`: Claude respondió y la app rechazó o no pudo armar el resultado; cuenta como
 * resultado. `claude`, `tiempo` y `gasto`: no hubo respuesta; no dice nada de la pieza y se repite en la siguiente
 * corrida. `modelo`: respondió otro modelo. `publicacion`: algo intentó publicar. Cualquiera de los dos invalida la corrida.
 */
export type Failure = { case_id: string; attempt: number; kind: 'aplicacion' | 'claude' | 'tiempo' | 'gasto' | 'modelo' | 'publicacion'; error: string; cost_usd: number; duration_ms: number; calls?: Call[] };

/** Qué versión de la app hizo la corrida, con qué modelos y en qué condiciones, que faltan en las de antes de guardarlas. `data`: su copia de datos, dentro de la evaluación. */
export type RunInfo = { version: string; commit: string; models: string[]; started_at: string; data?: string; conditions?: Conditions };

const FAILURES = 'errores.jsonl';
const INFO = 'corrida.json';
const RECENT = 'recientes.json';
const PIECE = 'pieza.json';

/** Las piezas recientes del perfil con las que se compara cada resultado. */
const RECENT_PIECES = 10;
/** Lo más que dura un intento completo. Cada llamada a Claude ya tiene su propio tope de 20 minutos. */
const TRIAL_MS = 60 * 60 * 1000;
/** Tras estos intentos seguidos sin respuesta de Claude, la corrida se detiene: el problema no es del caso. */
const MAX_SILENT = 3;

/** El gasto autorizado de una corrida. Al agotarse no se hace otra llamada. */
export class Budget {
  spent = 0;
  readonly limit: number;

  constructor(limit: number) {
    if (!(limit > 0)) throw new Error('El gasto autorizado debe ser mayor que cero.');
    this.limit = limit;
  }

  get left(): number {
    return Math.max(0, this.limit - this.spent);
  }
}

/** Para abrir los datos sin producir nada. */
export const withoutClaude: Executor = () => Promise.reject(new Error('Aquí no se llama a Claude.'));

export class BudgetSpent extends Error {}
const SPENT = 'Se agotó el gasto autorizado.';

/** Llama a Claude sin pasarse de lo que queda autorizado y suma lo que costó. `failed` recibe un fallo de la llamada. */
export function budgeted(budget: Budget, perCall: number, claude: (maxUsd: number) => Executor, failed: (error: unknown) => void = () => {}): Executor {
  return async (input) => {
    const own = input.maxBudgetUsd ?? perCall;
    const allowed = Math.min(own, budget.left);
    try {
      if (allowed <= 0) throw new BudgetSpent(SPENT);
      return await claude(allowed)({
        ...input,
        maxBudgetUsd: allowed,
        onUsage: (usage) => {
          budget.spent += usage.cost_usd;
          input.onUsage?.(usage);
        },
      });
    } catch (error) {
      // Un tope propio del agente es un resultado de la app. El que puso la evaluación al quedarse sin gasto, no.
      const capped = (error as Error).constructor.name === 'LimitReachedError';
      const reason = capped && allowed < own ? new BudgetSpent(SPENT) : error;
      if (!capped || reason !== error) failed(reason);
      throw reason;
    }
  };
}

export type RunOptions = {
  app: App;
  /** El nombre de la versión: `main`, `v2`. */
  version: string;
  /** La copia de datos de esa versión. */
  data: string;
  /** La carpeta de la evaluación. */
  root: string;
  cases: Case[];
  attempts: number;
  budget: Budget;
  /** El Claude de verdad, con su tope por llamada. */
  claude?: (maxUsd: number) => Executor;
  ports?: Ports;
  trialMs?: number;
  /** El agente que se evalúa; si falta, el que produce. */
  agent?: string;
  /** El modelo y el esfuerzo con que trabaja ese agente, y solo ese. */
  choice?: ModelChoice;
  /** Lo que hay instalado para hablar con Claude. */
  adapter?: Adapter;
  log?: (line: string) => void;
};

export const runDir = (root: string, version: string) => join(root, 'corridas', version);
const trialDir = (root: string, version: string, id: string, attempt: number) => join(runDir(root, version), id, String(attempt));

export function readFailures(root: string, version: string): Failure[] {
  const file = join(runDir(root, version), FAILURES);
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Failure) : [];
}

export const runInfo = (root: string, version: string): RunInfo => readJson(join(runDir(root, version), INFO));
export const recentPieces = (root: string, version: string): Piece[] => readJson(join(runDir(root, version), RECENT));

/** `dir` es la carpeta del intento; `path`, la misma dentro de la evaluación. */
export type SavedTrial = Trial & { dir: string; path: string };

/** Los intentos con pieza de una corrida. */
export function readTrials(root: string, version: string): SavedTrial[] {
  const base = runDir(root, version);
  if (!existsSync(base)) throw new Error(`No hay una corrida de ${version}.`);
  return readdirSync(base, { withFileTypes: true }).filter((entry) => entry.isDirectory()).flatMap((entry) =>
    // Una carpeta `.parcial` es de un intento que se cortó al guardarse.
    readdirSync(join(base, entry.name)).filter((attempt) => /^\d+$/.test(attempt)).map((attempt) => join(base, entry.name, attempt))
      .map((dir) => ({ ...readJson<Trial>(join(dir, PIECE)), dir, path: relative(root, dir) })));
}

/** Los intentos que faltan: ni tienen pieza ni terminaron en un rechazo de la app. */
export function pendingTrials(root: string, version: string, cases: Case[], attempts: number): { entry: Case; attempt: number }[] {
  const settled = new Set(readFailures(root, version).filter((failure) => failure.kind === 'aplicacion').map((failure) => `${failure.case_id} ${failure.attempt}`));
  // Una vuelta completa a los casos antes de repetirlos: si el gasto se agota, todos tienen al menos un intento.
  return Array.from({ length: attempts }, (_, index) => index + 1).flatMap((attempt) => cases.map((entry) => ({ entry, attempt })))
    .filter(({ entry, attempt }) => !settled.has(`${entry.id} ${attempt}`) && !existsSync(join(trialDir(root, version, entry.id, attempt), PIECE)));
}

/** Corre la cola hasta que la pieza esté terminada, aprobando su preproducción tal como quedó. */
async function produce(ctx: Context, app: App, entry: Case): Promise<Item> {
  // La pieza que salió de este encargo no puede estar a la vista de quien lo repite.
  ctx.store.deleteItem(entry.id);
  const { id } = app.lifecycle.create(ctx, {
    title: entry.title,
    message: entry.message,
    pillar: entry.pillar,
    format: entry.format,
    service: entry.service,
    funnel: entry.funnel,
    cta: entry.cta,
    hook: entry.hook,
    situation: entry.situation,
    scheduled_at: entry.scheduled_at,
    target_seconds: entry.target_seconds,
    profile_id: entry.profile_id,
  }, entry.channels);
  app.lifecycle.requestRun(ctx, 'produce', id);
  await ctx.queue.work();
  if (ctx.store.getItem(id)?.status === 'preproduccion' && ctx.store.latestJob(id)?.status === 'done') {
    app.lifecycle.approve(ctx, id);
    await ctx.queue.work();
  }
  const item = ctx.store.getItem(id) as Item;
  if (item.status !== 'revision') throw new Error(ctx.store.latestJob(id)?.error ?? item.error ?? `La pieza quedó en ${item.status}.`);
  return item;
}

/** Copia la pieza terminada a la carpeta de la corrida. Aparece de una vez, con todos sus archivos. */
function keepTrial(target: string, ctx: Context, app: App, item: Item, result: Pick<Trial, 'case_id' | 'attempt' | 'cost_usd' | 'duration_ms' | 'calls'>): Trial {
  const media = app.media.mediaFolder(ctx.config);
  const stage = `${target}.parcial`;
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  const files = item.assets.map((asset, index) => {
    const name = `${index + 1}${extname(asset).toLowerCase()}`;
    copyFileSync(media.path(asset), join(stage, name));
    return name;
  });
  const draftOf = app.copyReview?.draftOf;
  const checks = draftOf
    ? ctx.store.listPublications(item.id).flatMap((publication) => draftOf(ctx, item, publication).report.checks
      .map(({ aspect, status }): Checked => ({ channel: `${publication.profile_id}/${publication.network}`, aspect, status })))
    : null;
  const trial: Trial = { ...result, piece: pieceOf(ctx, item, files), template: item.spec?.template ?? '', checks };
  writeJson(join(stage, PIECE), trial);
  renameSync(stage, target);
  return trial;
}

/** Anota cada llamada y, si se eligió un modelo, lo pone solo en el agente evaluado. Con `admits`, Claude no lo cambia por otro. */
function watched(run: Executor, evaluated: Evaluated | undefined, calls: Call[]): Executor {
  return async (given) => {
    const { model, effort, resolves, chosen, agent } = evaluated ?? {} as Partial<Evaluated>;
    const input = chosen && given.agent === agent ? { ...given, model, effort, admits: resolves } : given;
    const call: Call = { agent: input.agent, model: '', effort: input.effort ?? '', version: '', ok: false, reported: false };
    calls.push(call);
    const answer = await run({
      ...input,
      onUsage: (usage) => {
        call.reported = true;
        input.onUsage?.(usage);
      },
      onTrace: (trace) => {
        call.model = trace.model;
        call.version = trace.version;
        input.onTrace?.(trace);
      },
    });
    call.ok = true;
    return answer;
  };
}

async function runTrial(options: RunOptions, info: RunInfo, entry: Case, attempt: number): Promise<Trial | Failure> {
  const { app, version, data, root, budget, ports = {}, trialMs = TRIAL_MS, claude = (maxUsd) => app.claude.claudeExecutor(process.env.CLAUDE_BIN ?? 'claude', maxUsd, { isolated: true }) } = options;
  const before = budget.spent;
  const calls: Call[] = [];
  let sent = false;
  const started = Date.now();
  const cost = () => ({ case_id: entry.id, attempt, cost_usd: budget.spent - before, duration_ms: Date.now() - started, calls });
  let unanswered: unknown = null;
  let late = false;
  const executor = watched(budgeted(budget, app.config.agentMaxBudgetUsd(process.env), claude, (error) => {
    unanswered = error;
  }), info.conditions?.evaluated, calls);
  const attempted = (): Failure => ({ ...cost(), kind: 'publicacion', error: 'Algo intentó publicar.' });
  try {
    return await inCleanCopy(app, data, join(root, 'temporal', `${version}-${entry.id}-${attempt}`), executor, ports, async (ctx) => {
      const timer = setTimeout(() => {
        late = true;
        const [running] = ctx.store.listJobs(1);
        if (running) void ctx.queue.cancel(running.id);
      }, trialMs);
      try {
        const item = await produce(ctx, app, entry);
        if (sent) return attempted();
        return keepTrial(trialDir(root, version, entry.id, attempt), ctx, app, item, cost());
      } finally {
        clearTimeout(timer);
      }
    }, () => {
      sent = true;
    });
  } catch (error) {
    // Lo que ya respondió Claude y la app rechazó es un resultado; sin respuesta de Claude, no lo es.
    if (sent) return attempted();
    const reason = unanswered ?? error;
    const message = reason instanceof Error ? reason.message : String(reason);
    if (reason instanceof BudgetSpent) return { ...cost(), kind: 'gasto', error: message };
    const other = (reason as Error)?.constructor?.name === 'ModelSubstitutedError';
    return { ...cost(), kind: other ? 'modelo' : late ? 'tiempo' : unanswered ? 'claude' : 'aplicacion', error: message };
  }
}

/** El agente evaluado, comprobado antes de gastar: que exista y que el modelo elegido se pueda usar. */
function evaluatedIn(ctx: Context, { agent, choice, adapter }: RunOptions & { adapter: Adapter }): Evaluated {
  const name = agent ?? ctx.store.listHooks().find((hook) => hook.enabled && hook.action === 'produce')?.agent ?? 'productor';
  if (!existsSync(join(ctx.workspace.root, '.claude', 'agents', `${name}.md`))) throw new Error(`No existe el agente ${name}.`);
  const own = ctx.workspace.agentSettings(name);
  const checked = checkChoice(adapter, choice, { tools: true, structured: true, session: true });
  const { model = '', effort = '' } = checked?.choice ?? own;
  const resolves = adapter.models.find(({ id }) => id === model)?.resolves ?? (model.startsWith('claude-') ? [model] : []);
  return { agent: name, model, effort, resolves, chosen: checked !== null };
}

/** Guarda las condiciones de la corrida y las piezas recientes de cada perfil. Una corrida no cambia de condiciones a la mitad. */
async function openRun(options: RunOptions & { adapter: Adapter }): Promise<RunInfo> {
  const { app, version, data, root, cases, ports = {}, adapter, trialMs = TRIAL_MS } = options;
  const file = join(runDir(root, version), INFO);
  const saved = existsSync(file) ? readJson<RunInfo>(file) : null;
  if (saved && saved.commit !== app.commit) throw new Error(`La corrida ${version} es del commit ${saved.commit.slice(0, 7)} y este código es ${app.commit.slice(0, 7)}. Usa otro nombre de versión.`);
  // Una corrida de antes de guardar sus condiciones continúa sin ellas, pero no puede empezar a elegir modelo.
  if (saved && !saved.conditions) {
    if (options.choice || options.agent) throw new Error(`La corrida ${version} empezó sin elegir modelo. Usa otro nombre de versión.`);
    return saved;
  }
  return inCleanCopy(app, data, join(root, 'temporal', `${version}-inicio`), withoutClaude, ports, (ctx) => {
    const absent = [...new Set(cases.map((entry) => entry.profile_id))].filter((id) => !ctx.store.getProfile(id));
    if (absent.length) throw new Error(`Los datos de ${version} no tienen estos perfiles: ${absent.join(', ')}. Quita sus casos: no se pueden comparar.`);
    const evaluated = evaluatedIn(ctx, options);
    const conditions: Conditions = {
      cli: adapter.version,
      data: dataHash(data),
      settings: settingsOf(),
      limits: { call_usd: app.config.agentMaxBudgetUsd(process.env), trial_ms: trialMs },
      evaluated,
      cases: { ...saved?.conditions?.cases, ...Object.fromEntries(cases.map((entry) => [entry.id, caseHash(entry)])) },
    };
    if (saved?.conditions) {
      const changed = changedSince(saved.conditions, conditions);
      if (changed.length) throw new Error(`La corrida ${version} empezó en otras condiciones. Cambió: ${changed.join(', ')}. Usa otro nombre de versión.`);
      const info = { ...saved, conditions };
      writeJson(file, info);
      return info;
    }
    const repeated = new Set(cases.map((entry) => entry.id));
    const items = ctx.store.listItems().filter((item) => item.iteration > 0 && !repeated.has(item.id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
    writeJson(join(runDir(root, version), RECENT), [...new Set(cases.map((entry) => entry.profile_id))]
      .flatMap((profile) => items.filter((item) => item.profile_id === profile).slice(0, RECENT_PIECES)).map((item) => pieceOf(ctx, item, [])));
    const models = evaluated.resolves.length ? evaluated.resolves : evaluated.model ? [evaluated.model] : [];
    const info: RunInfo = { version, commit: app.commit, models, started_at: new Date().toISOString(), data: relative(root, data), conditions };
    writeJson(file, info);
    return info;
  });
}

export type RunSummary = { produced: number; failed: number; pending: number; stopped: string | null };

/** Corre lo que falta de la corrida, de a un intento por vez, hasta terminar o agotar el gasto autorizado. */
export async function runCases(options: RunOptions): Promise<RunSummary> {
  const { version, root, cases, attempts, budget, log = () => {} } = options;
  const info = await openRun({ ...options, adapter: options.adapter ?? await claudeAdapter(process.env.CLAUDE_BIN ?? 'claude') });
  const flawed = [...readTrials(root, version), ...readFailures(root, version)].map((entry) => flaw(info, entry)).find(Boolean);
  if (flawed) throw new Error(`La corrida ${version} no vale: ${flawed} Usa otro nombre de versión.`);
  const pending = pendingTrials(root, version, cases, attempts);
  const errors = join(runDir(root, version), FAILURES);
  const summary: RunSummary = { produced: 0, failed: 0, pending: pending.length, stopped: null };
  let silent = 0;
  for (const { entry, attempt } of pending) {
    if (budget.left <= 0) {
      summary.stopped = SPENT;
      break;
    }
    const result = await runTrial(options, info, entry, attempt);
    const invalid = flaw(info, result);
    const spent = `$${budget.spent.toFixed(2)} de $${budget.limit.toFixed(2)}`;
    if ('piece' in result) {
      silent = 0;
      summary.produced += 1;
      summary.pending -= 1;
      log(`${entry.title} (${entry.format}), intento ${attempt}: lista. ${spent}`);
      if (!invalid) continue;
      summary.stopped = `La corrida no vale: ${invalid}`;
      break;
    }
    // Lo que alcanzó a gastar un intento cortado también es costo de la corrida.
    if (result.kind !== 'gasto' || result.cost_usd > 0) {
      mkdirSync(dirname(errors), { recursive: true });
      appendFileSync(errors, `${JSON.stringify(result)}\n`);
    }
    if (result.kind === 'gasto') {
      summary.stopped = SPENT;
      break;
    }
    summary.failed += 1;
    if (result.kind === 'aplicacion') summary.pending -= 1;
    silent = result.kind === 'claude' ? silent + 1 : 0;
    log(`${entry.title} (${entry.format}), intento ${attempt}: ${result.error} ${spent}`);
    if (invalid) {
      summary.stopped = `La corrida no vale: ${invalid}`;
      break;
    }
    if (silent === MAX_SILENT) {
      summary.stopped = `Claude no respondió en ${MAX_SILENT} intentos seguidos: ${result.error}`;
      break;
    }
  }
  return summary;
}
