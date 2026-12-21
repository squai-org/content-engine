// Set de regresión de prompts: corre el productor o el revisor sobre piezas históricas y reporta qué reglas
// del código incumple cada respuesta, cuánto costó y cuánto tardó. La corrida real la lanza a mano
// `npm run regresion` (scripts/regresion.ts); aquí solo hay lógica, que se prueba con un executor falso.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Executor, productionRequest, type PromptContext, revisionRequest } from './agents.ts';
import {
  type Annotation,
  guionRules,
  type Format,
  type Item,
  normalizeNewItem,
  SISTEMA_DE_VIDEO,
  type Publication,
  type Slide,
  SQUAI,
  type Transcript,
} from './domain.ts';
import type { Workspace } from './workspace.ts';

/**
 * Una pieza histórica. `origen` dice de dónde sale: `reconstruida` si se armó a mano a partir de
 * piezas reales, `produccion` si es una pieza exportada tal cual. `transcript` es lo que se dice en
 * el video grabado de un reel; sin él la pieza se produce con láminas.
 */
export type Fixture = {
  id: string;
  origen: 'reconstruida' | 'produccion';
  /** Qué agente se mide: el productor (por defecto) o el revisor, que necesita `proposal` y `annotations`. */
  agent?: RegressionAgent;
  title: string;
  message: string;
  pillar: string;
  format: Format;
  service: string;
  funnel: string;
  cta: string;
  transcript?: string;
  /** La propuesta actual de la pieza, sobre la que el revisor aplica las anotaciones. */
  proposal?: { copy: string; cta_word?: string; template: string; slides: Slide[]; script?: string };
  annotations?: Annotation[];
};

export const REGRESSION_AGENTS = ['productor', 'revisor'] as const;
export type RegressionAgent = (typeof REGRESSION_AGENTS)[number];

export type PieceResult = {
  id: string;
  agent: RegressionAgent;
  format: Format;
  footage: boolean;
  /** Reglas en código que incumple la respuesta. */
  violations: string[];
  costUsd: number | null;
  durationMs: number;
  output: unknown;
  /** Por qué no hubo respuesta (el executor falló); `null` si la hubo. */
  error: string | null;
};

export type RegressionRun = { label: string; pieces: PieceResult[] };

const FIXTURES_DIR = fileURLToPath(new URL('../../regression/fixtures/', import.meta.url));

export function loadFixtures(dir = FIXTURES_DIR): Fixture[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(`${dir}${name}`, 'utf8')) as Fixture);
}

/**
 * La transcripción de un video grabado, desde el segundo 1, al ritmo de lectura del sistema de video de squai:
 * el set no tiene ritmo propio.
 */
function transcriptOf(text: string, workspace: Workspace): Transcript {
  const { wordsPerSecond } = guionRules(workspace.profile(SQUAI.id).values(SISTEMA_DE_VIDEO));
  const words = text.split(/\s+/).filter(Boolean).map((word, index) => {
    const start = 1 + index / wordsPerSecond;
    return { text: word, start, end: start + 0.8 / wordsPerSecond };
  });
  return { duration: (words.at(-1)?.end ?? 0) + 1, words };
}

/** La pieza con la taxonomía de squai, la misma que usa la ejecución real. */
function itemOf(fixture: Fixture, workspace: Workspace): Item {
  const input = normalizeNewItem(fixture, workspace.taxonomy());
  if (!input.ok) throw new Error(`Fixture ${fixture.id}: ${input.error}`);
  const revising = fixture.agent === 'revisor';
  if (revising && (!fixture.proposal || !fixture.annotations?.length || fixture.transcript)) {
    throw new Error(`Fixture ${fixture.id}: el revisor necesita proposal y annotations, y no admite video grabado.`);
  }
  const proposal = revising ? fixture.proposal : undefined;
  const { first_comment: _, ...seed } = input.item;
  return {
    ...seed,
    id: fixture.id,
    profile_id: SQUAI.id,
    status: revising ? 'ajustes' : 'produciendo',
    approved_at: null,
    insumos: null,
    finished_at: null,
    cleaned_at: null,
    music_id: null,
    music_options: [],
    skill_overrides: {},
    target_seconds: null,
    spec: proposal ? { template: proposal.template, slides: proposal.slides, script: proposal.script ?? '' } : null,
    assets: [],
    annotations: revising ? (fixture.annotations ?? []) : [],
    cta_word: proposal?.cta_word ?? '',
    conversions: null,
    iteration: 0,
    error: null,
    footage: fixture.transcript ? 'video.mp4' : '',
    created_at: AT,
    updated_at: AT,
  };
}

const AT = '2026-01-01T00:00:00.000Z';

/** La pieza sale en el Instagram de squai; el revisor parte del copy de la propuesta actual. */
function publicationOf(fixture: Fixture): Publication {
  return {
    item_id: fixture.id,
    profile_id: SQUAI.id,
    network: 'instagram',
    copy: fixture.agent === 'revisor' ? (fixture.proposal?.copy ?? '') : '',
    first_comment: '',
    status: 'programada',
    permalink: null,
    error: null,
    attempts: 0,
    assets: null,
    created_at: AT,
    updated_at: AT,
  };
}

/**
 * Corre el agente de cada fixture (el productor o el revisor), una por vez, con el mismo prompt y
 * las mismas reglas que la ejecución real. Con `store`, los prompts llevan los aprendizajes
 * aprobados que aplican a cada pieza; sin él, ninguno. Una pieza cuyo executor falla queda con su
 * error y no corta la corrida. `clock` es el reloj en milisegundos con que se mide la duración.
 */
export async function runRegression(options: {
  label: string;
  fixtures: Fixture[];
  workspace: Workspace;
  run: Executor;
  store?: PromptContext['store'];
  clock?: () => number;
  timezone?: string;
  now?: () => Date;
}): Promise<RegressionRun> {
  const { label, fixtures, workspace, run, store, clock = Date.now, timezone = 'America/Bogota', now = () => new Date() } = options;
  const pieces: PieceResult[] = [];
  for (const fixture of fixtures) {
    const item = itemOf(fixture, workspace);
    const ctx: PromptContext = {
      workspace,
      config: { timezone },
      now,
      store: { listLearnings: store?.listLearnings ?? (() => []), listPublications: () => [publicationOf(fixture)] },
    };
    const agent = fixture.agent ?? 'productor';
    const request =
      agent === 'revisor'
        ? revisionRequest(ctx, agent, item)
        : productionRequest(ctx, agent, item, fixture.transcript ? transcriptOf(fixture.transcript, workspace) : undefined);
    const piece = { id: fixture.id, agent, format: fixture.format, footage: Boolean(fixture.transcript) };
    const started = clock();
    let costUsd: number | null = null;
    try {
      const output = await run({
        agent,
        prompt: request.prompt,
        schema: request.schema,
        ...workspace.agentSettings(agent),
        cwd: workspace.root,
        onUsage: (usage) => {
          costUsd = usage.cost_usd;
        },
      });
      pieces.push({ ...piece, violations: request.check(output), costUsd, durationMs: clock() - started, output, error: null });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pieces.push({ ...piece, violations: [], costUsd, durationMs: clock() - started, output: null, error: message });
    }
  }
  return { label, pieces };
}

const usd = (value: number) => `$${value.toFixed(4)}`;
const dollars = (value: number | null) => (value === null ? 'n/d' : usd(value));
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const sum = (values: (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);
const kind = (piece: PieceResult) => `${piece.agent} · ${piece.format}${piece.footage ? ' con video grabado' : ''}`;

/** El archivo que lee la persona: por pieza, sus incumplimientos, costo, duración y la respuesta completa. */
export function renderReport(run: RegressionRun): string {
  const failing = run.pieces.filter((piece) => piece.violations.length || piece.error).length;
  const lines = [
    `# Regresión ${run.label}`,
    '',
    `${run.pieces.length} piezas, ${failing} con incumplimientos o error · costo ${dollars(sum(run.pieces.map((piece) => piece.costUsd)))} · ${seconds(sum(run.pieces.map((piece) => piece.durationMs)))}`,
  ];
  for (const piece of run.pieces) {
    lines.push('', `## ${piece.id} · ${kind(piece)}`, '', `Costo ${dollars(piece.costUsd)} · ${seconds(piece.durationMs)}`, '');
    if (piece.error) lines.push(`Error: ${piece.error}`);
    else if (!piece.violations.length) lines.push('Cumple las reglas.');
    else lines.push('Incumple:', ...piece.violations.map((violation) => `- ${violation}`));
    if (!piece.error) lines.push('', '```json', JSON.stringify(piece.output, null, 2), '```');
  }
  return `${lines.join('\n')}\n`;
}

function change(before: number, after: number, format: (value: number) => string): string {
  const delta = after - before;
  const sign = delta < 0 ? '-' : '+';
  return `${format(before)} → ${format(after)} (${sign}${format(Math.abs(delta))})`;
}

const plain = (value: number) => String(value);
/** Un monto con su diferencia; si falta el costo de alguno, solo los montos. */
const money = (before: number | null, after: number | null) =>
  before === null || after === null ? `${dollars(before)} → ${dollars(after)}` : change(before, after, usd);

/** Compara dos corridas pieza por pieza: diferencia en incumplimientos y costo. */
export function compareRuns(before: RegressionRun, after: RegressionRun): string {
  const byId = (run: RegressionRun) => new Map(run.pieces.map((piece) => [piece.id, piece]));
  const left = byId(before);
  const right = byId(after);
  const ids = [...new Set([...left.keys(), ...right.keys()])];
  const rows: string[] = [];
  const resolved: string[] = [];
  const added: string[] = [];
  const both: [PieceResult, PieceResult][] = [];
  for (const id of ids) {
    const a = left.get(id);
    const b = right.get(id);
    if (!a || !b) {
      rows.push(`| ${id} | solo en ${a ? before.label : after.label} | | |`);
      continue;
    }
    both.push([a, b]);
    rows.push(
      `| ${id} | ${change(a.violations.length, b.violations.length, plain)} | ${money(a.costUsd, b.costUsd)} | ${seconds(a.durationMs)} → ${seconds(b.durationMs)} |`,
    );
    for (const violation of a.violations) if (!b.violations.includes(violation)) resolved.push(`- ${id}: ${violation}`);
    for (const violation of b.violations) if (!a.violations.includes(violation)) added.push(`- ${id}: ${violation}`);
  }
  const total = (pick: (piece: PieceResult) => number | null, side: 0 | 1) => sum(both.map((pair) => pick(pair[side])));
  const count = (piece: PieceResult) => piece.violations.length;
  return [
    `# Comparación ${before.label} → ${after.label}`,
    '',
    '| Pieza | Incumplimientos | Costo | Duración |',
    '| --- | --- | --- | --- |',
    ...rows,
    `| Total | ${change(total(count, 0), total(count, 1), plain)} | ${money(total((p) => p.costUsd, 0), total((p) => p.costUsd, 1))} | ${seconds(total((p) => p.durationMs, 0))} → ${seconds(total((p) => p.durationMs, 1))} |`,
    '',
    '## Resueltas',
    '',
    ...(resolved.length ? resolved : ['Ninguna.']),
    '',
    '## Nuevas',
    '',
    ...(added.length ? added : ['Ninguna.']),
    '',
  ].join('\n');
}
