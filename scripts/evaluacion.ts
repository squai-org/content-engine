// Evaluación creativa. Se lanza a mano, nunca en CI: `producir` y `calificar` llaman a Claude Code de verdad y gastan.
//   npm run evaluacion -- copiar <versión> <carpeta de datos>
//   npm run evaluacion -- reunir <versión> [--maximo 30]
//   npm run evaluacion -- producir <versión> [--app carpeta] [--datos versión] [--modelo opus --esfuerzo high] [--agente productor]
//                                  [--veces 3] [--solo id,id] [--gasto USD]
//   npm run evaluacion -- revisar <versión> <versión> [--puerto 8790]
//   npm run evaluacion -- calificar <versión> <versión> [--gasto USD]
//   npm run evaluacion -- informe <versión> <versión>
// Sin --gasto, `producir` y `calificar` solo dicen cuánto costaría. Todo queda en EVALUACION_DIR, fuera de git: son
// encargos reales. Ver docs/evaluacion-creativa.md.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { inCleanCopy, JUDGE, loadApp, snapshot } from '../src/evaluation/app.ts';
import { type Case, collectCases, estimateCost, MAX_CASES, readJson, writeJson } from '../src/evaluation/cases.ts';
import { agreement, brandOf, judge, MIN_AGREEMENT, readCriteria } from '../src/evaluation/judge.ts';
import { isVideo, similarities, visualHash } from '../src/evaluation/measures.ts';
import { type JudgedGrade, renderEvaluation, type VersionResult } from '../src/evaluation/report.ts';
import { openReview, reviewServer } from '../src/evaluation/review.ts';
import { Budget, BudgetSpent, budgeted, pendingTrials, readFailures, readTrials, recentPieces, runCases, runInfo, withoutClaude } from '../src/evaluation/runs.ts';
import { claudeExecutor } from '../src/server/claude.ts';
import { claudeAdapter } from '../src/server/claude-models.ts';
import { checkChoice } from '../src/server/models.ts';
import { videoFrames } from '../src/server/video-frames.ts';
import { agentSettings } from '../src/server/workspace.ts';

const ROOT = resolve(process.env.EVALUACION_DIR ?? join('data', 'evaluacion'));
const CASES = join(ROOT, 'casos.json');
const JUDGED = join(ROOT, 'notas-del-modelo.jsonl');
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
/** Lo más que gasta un juez en una pieza y un criterio. */
const JUDGE_USD = 0.5;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    app: { type: 'string' }, maximo: { type: 'string' }, veces: { type: 'string' }, solo: { type: 'string' },
    gasto: { type: 'string' }, puerto: { type: 'string' }, datos: { type: 'string' }, modelo: { type: 'string' }, esfuerzo: { type: 'string' }, agente: { type: 'string' },
  },
});
const [command, ...args] = positionals;
const usd = (value: number) => `$${value.toFixed(2)}`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function version(name: string | undefined): string {
  if (!name || !/^[a-z0-9][a-z0-9-]*$/.test(name)) fail('El nombre de una versión lleva minúsculas, números y guiones: main, v2.');
  return name;
}
const versions = (): [string, string] => [version(args[0]), version(args[1])];

function whole(value: string | undefined, fallback: number, max: number): number {
  const number = Number(value ?? fallback);
  if (!Number.isInteger(number) || number < 1 || number > max) fail(`Se espera un entero de 1 a ${max}: ${value}.`);
  return number;
}

const dataOf = (name: string) => join(ROOT, 'datos', name);
/** Los criterios vigentes: los del workspace copiado de la versión que los tiene. */
function workspaceWithCriteria(names: string[]): string {
  // Las variantes de un mismo modelo comparten la copia de datos: la corrida dice cuál usó.
  return names.map((name) => join(ROOT, runInfo(ROOT, name).data ?? join('datos', name), 'workspace')).reverse().find((path) => existsSync(join(path, '.claude', 'agents', `${JUDGE}.md`)))
    ?? fail(`Ninguna copia tiene el agente «${JUDGE}», donde están los criterios. Se crea al arrancar v2: copia sus datos después.`);
}

function budget(): Budget | null {
  if (values.gasto === undefined) return null;
  if (process.env.CI) fail('La evaluación llama a Claude Code y cuesta dinero: no corre en CI.');
  return new Budget(Number(values.gasto));
}

const readJudged = (): JudgedGrade[] => (existsSync(JUDGED) ? readFileSync(JUDGED, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as JudgedGrade) : []);

async function collect(name: string): Promise<void> {
  if (existsSync(CASES)) fail(`Ya hay casos en ${CASES}. Bórralos para reunir otros: las corridas hechas dejan de ser comparables.`);
  const app = await loadApp(values.app ?? '.');
  const { cases, warnings } = await inCleanCopy(app, dataOf(name), join(ROOT, 'temporal', 'reunir'), withoutClaude, {}, (ctx) => collectCases(ctx.store, whole(values.maximo, 30, MAX_CASES)));
  writeJson(CASES, cases);
  console.log(`${cases.length} casos en ${CASES}. ${cases.filter((entry) => entry.failed.length).length} salieron mal la primera vez.`);
  for (const warning of warnings) console.log(`Aviso: ${warning}`);
  console.log('Revísalos y borra los que no representen el trabajo real antes de producir.');
}

async function produce(name: string): Promise<void> {
  const app = await loadApp(values.app ?? '.');
  const all = readJson<Case[]>(CASES);
  const only = values.solo?.split(',');
  const cases = all.filter((entry) => !only || only.includes(entry.id));
  if (!cases.length) fail('Ningún caso coincide con --solo.');
  const attempts = whole(values.veces, 3, 10);
  const pending = pendingTrials(ROOT, name, cases, attempts);
  const data = dataOf(version(values.datos ?? name));
  const adapter = await claudeAdapter(process.env.CLAUDE_BIN ?? 'claude');
  const choice = values.modelo || values.esfuerzo ? { model: values.modelo ?? '', effort: values.esfuerzo ?? '' } : undefined;
  const checked = checkChoice(adapter, choice);
  const estimate = estimateCost(all, pending.map(({ entry }) => entry));
  console.log(`Versión ${name}, commit ${app.commit.slice(0, 7)}: ${cases.length} casos por ${attempts} intentos. Faltan ${estimate.runs}.`);
  if (checked) console.log(`${checked.choice.name}, esfuerzo ${checked.choice.effort}.`);
  console.log(`Costo estimado: ${usd(estimate.usd)}, según lo que costó producir cada formato, también cuando falló. Hay importe de ${estimate.known} de ${all.length} casos.${estimate.unknown.length ? ` No hay registro de ${estimate.unknown.join(', ')}: costará más.` : ''}`);
  const allowed = budget();
  if (!allowed) return console.log('No se ha gastado nada. Para producir, agrega --gasto con lo máximo que autorizas, en dólares.');
  const summary = await runCases({ app, version: name, data, agent: values.agente, choice, adapter, root: ROOT, cases, attempts, budget: allowed, log: console.log });
  console.log(`${summary.produced} piezas listas, ${summary.failed} intentos fallidos, ${summary.pending} por hacer. Gasto: ${usd(allowed.spent)}.`);
  if (summary.stopped) fail(`Se detuvo: ${summary.stopped} El mismo comando continúa donde quedó.`);
}

function review(names: [string, string]): void {
  const criteria = readCriteria(workspaceWithCriteria(names));
  const port = whole(values.puerto, 8790, 65535);
  reviewServer(ROOT, names, readJson<Case[]>(CASES), criteria).listen(port, '127.0.0.1', () => {
    console.log(`Revisión abierta en http://localhost:${port}. Ctrl+C la cierra; las respuestas ya quedaron guardadas.`);
  });
}

async function grade(names: [string, string]): Promise<void> {
  const workspace = workspaceWithCriteria(names);
  const criteria = readCriteria(workspace);
  const opened = openReview(ROOT, names, criteria);
  const judged = readJudged();
  const trusted = new Map(agreement(criteria, opened.pieces, judged).map((entry) => [entry.criterion, entry.trusted]));
  const trials = names.flatMap((name) => readTrials(ROOT, name).map((trial) => ({ version: name, trial, path: trial.path })));
  // Mientras no coincida con la persona, el modelo solo califica lo que ella ya calificó.
  const pending = criteria.flatMap((criterion) => trials.filter(({ path }) => {
    const mine = opened.pieces.find((piece) => piece.trial === path)?.grades.some((entry) => entry.criterion === criterion.name && entry.fingerprint === criterion.fingerprint);
    const theirs = judged.some((entry) => entry.trial === path && entry.criterion === criterion.name && entry.fingerprint === criterion.fingerprint);
    return !theirs && (trusted.get(criterion.name) || mine);
  }).map((entry) => ({ ...entry, criterion })));
  if (!pending.length) return console.log('No hay nada que calificar: primero califica piezas en la revisión, o el modelo ya las calificó todas.');
  const known = judged.map((entry) => entry.cost_usd);
  const average = known.length ? known.reduce((sum, cost) => sum + cost, 0) / known.length : null;
  console.log(`${pending.length} notas por poner. ${average === null ? 'Todavía no hay registro de lo que cuesta una' : `Costo estimado: ${usd(average * pending.length)}`}; el tope es ${usd(JUDGE_USD * pending.length)}.`);
  const allowed = budget();
  if (!allowed) return console.log('No se ha gastado nada. Para calificar, agrega --gasto con lo máximo que autorizas, en dólares.');
  const cases = new Map(readJson<Case[]>(CASES).map((entry) => [entry.id, entry]));
  let model = '';
  const call = budgeted(allowed, JUDGE_USD, (maxUsd) => claudeExecutor(process.env.CLAUDE_BIN ?? 'claude', maxUsd, { isolated: true }));
  const run: typeof call = (input) => call({ ...input, onTrace: (trace) => { model = trace.model; } });
  let silent = 0;
  for (const { version: name, trial, path, criterion } of pending) {
    const brief = cases.get(trial.case_id);
    if (!brief) continue;
    const before = allowed.spent;
    model = '';
    try {
      const setting = { brief, brand: brandOf(workspace, trial.piece.profile_id), recent: recentPieces(ROOT, name).filter((piece) => piece.profile_id === trial.piece.profile_id) };
      const answer = await judge(run, FFMPEG, criterion, setting, trial.piece, trial.dir);
      appendFileSync(JUDGED, `${JSON.stringify({ ...answer, trial: path, version: name, case_id: trial.case_id, cost_usd: allowed.spent - before, model } satisfies JudgedGrade)}\n`);
      silent = 0;
    } catch (error) {
      if (error instanceof BudgetSpent) fail(`Se detuvo: ${error.message} El mismo comando continúa donde quedó.`);
      console.error(`${brief.title}, ${criterion.name}: ${(error as Error).message}`);
      silent += 1;
      if (silent === 3) fail('Se detuvo: Claude no respondió en 3 intentos seguidos.');
    }
  }
  for (const entry of agreement(criteria, opened.pieces, readJudged())) {
    console.log(`${entry.criterion}: ${entry.trusted ? `coincide con la persona al menos el ${MIN_AGREEMENT * 100} %. Ya puede calificar solo: repite el comando.` : entry.missing}`);
  }
  console.log(`Gasto: ${usd(allowed.spent)}.`);
}

async function result(name: string): Promise<VersionResult> {
  const trials = readTrials(ROOT, name);
  const seen: { trial: (typeof trials)[number]; hashes: bigint[] }[] = [];
  for (const trial of trials) {
    const folder = join(ROOT, 'temporal', 'cuadros');
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    const images: string[] = [];
    for (const file of trial.piece.files) images.push(...(isVideo(file) ? await videoFrames(FFMPEG, join(trial.dir, file), folder) : [join(trial.dir, file)]));
    const hashes = images.map((image) => visualHash(FFMPEG, image));
    rmSync(folder, { recursive: true, force: true });
    seen.push({ trial, hashes });
  }
  return { info: runInfo(ROOT, name), trials, failures: readFailures(ROOT, name), similarities: similarities(seen, recentPieces(ROOT, name)) };
}

async function report(names: [string, string]): Promise<void> {
  const workspace = workspaceWithCriteria(names);
  const criteria = readCriteria(workspace);
  const opened = openReview(ROOT, names, criteria);
  const judged = readJudged();
  const file = join(ROOT, 'informes', `${names.join('-y-')}.md`);
  const text = renderEvaluation({
    cases: readJson<Case[]>(CASES),
    results: [await result(names[0]), await result(names[1])],
    review: opened,
    criteria,
    agreements: agreement(criteria, opened.pieces, judged),
    judged,
    judgeModel: agentSettings(criteria[0].agent).settings.model ?? '',
  });
  mkdirSync(join(ROOT, 'informes'), { recursive: true });
  writeFileSync(file, text);
  console.log(text);
  console.log(`Guardado en ${file}`);
}

try {
  if (command === 'copiar' && args[1]) {
    await snapshot(resolve(args[1]), dataOf(version(args[0])));
    console.log(`Copia lista en ${dataOf(args[0])}, sin credenciales de las redes.`);
  } else if (command === 'reunir') await collect(version(args[0]));
  else if (command === 'producir') await produce(version(args[0]));
  else if (command === 'revisar') review(versions());
  else if (command === 'calificar') await grade(versions());
  else if (command === 'informe') await report(versions());
  else fail('Uso: npm run evaluacion -- copiar | reunir | producir | revisar | calificar | informe. Ver docs/evaluacion-creativa.md.');
} catch (error) {
  fail((error as Error).message);
}
