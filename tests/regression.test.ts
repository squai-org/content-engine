import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Executor, ExecutorInput } from '../src/server/agents.ts';
import { normalizeNewItem } from '../src/server/domain.ts';
import { SQUAI_TAXONOMY } from '../src/server/workspace-updates/117-planificacion-y-taxonomia.ts';
import {
  compareRuns,
  type Fixture,
  loadFixtures,
  renderReport,
  runRegression,
} from '../src/server/regression.ts';
import { copies, fixtureWorkspace, guiones, proposal, reelProposal, words } from './support.ts';

const workspace = () => fixtureWorkspace(mkdtempSync(join(tmpdir(), 'ce-reg-')));

const base = { origen: 'reconstruida' as const, pillar: 'Anti-humo', service: 'One', funnel: 'TOFU', cta: 'Lista de espera' };
const carrusel: Fixture = { ...base, id: 'carrusel-a', title: 'Qué delegar a un agente', message: 'Tres tareas.', format: 'carrusel' };
const post: Fixture = { ...base, id: 'post-a', title: 'La IA no piensa por ti', message: 'Tesis.', format: 'post' };
const reel: Fixture = { ...base, id: 'reel-a', title: 'Qué es un agente', message: 'Explicación.', format: 'motion' };
const grabado: Fixture = {
  ...base,
  id: 'reel-grabado-a',
  title: 'Mi primer agente',
  message: 'Lo grabé yo.',
  format: 'reel',
  transcript: 'Hoy les cuento qué es un agente Es un proceso que decide solo',
};

const goodPlan = {
  copies: copies('Tesis directa.'),
  cta_word: 'AGENTE',
  template: 'componentes.html',
  script: 'Hoy les cuento qué es un agente',
  trim: { start: 0, end: 5 },
  fixes: [],
  emphasis: [3],
    graphics: [{ kind: 'tag', text: 'Qué es un [[agente]]', x: 540, y: 500, from: 0, to: 2 }],
};

/** Executor medido falso: responde según la pieza y avanza el reloj por la "duración" de cada corrida. */
function fakeRun(answers: Record<string, unknown>, tick: { now: number }, costUsd: number | null = 0.05) {
  const seen: ExecutorInput[] = [];
  const run: Executor = async (input) => {
    seen.push(input);
    const title = Object.keys(answers).find((key) => input.prompt.includes(key));
    tick.now += 2000;
    const answer = title ? answers[title] : undefined;
    if (costUsd !== null) input.onUsage?.({ cost_usd: costUsd, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 2000, session_id: 's' });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { run, seen };
}

test('las piezas de regresión cubren carrusel, post, motion y reel con video grabado', () => {
  const fixtures = loadFixtures();
  assert.ok(fixtures.length >= 8 && fixtures.length <= 12, `hay ${fixtures.length} fixtures`);
  assert.equal(new Set(fixtures.map((fixture) => fixture.id)).size, fixtures.length);
  for (const fixture of fixtures) {
    assert.equal(normalizeNewItem(fixture, SQUAI_TAXONOMY).ok, true, fixture.id);
    assert.ok(fixture.origen, fixture.id);
  }
  const kinds = new Set(fixtures.map((fixture) => `${fixture.format}${fixture.transcript ? '+video' : ''}`));
  for (const kind of ['carrusel', 'post', 'motion', 'reel+video']) assert.ok(kinds.has(kind), kind);
  assert.ok(fixtures.some((fixture) => fixture.agent === 'revisor'), 'una fixture del revisor');
  assert.ok(fixtures.filter((fixture) => fixture.transcript).every((fixture) => fixture.format === 'reel'));
});

test('el reporte de una pieza trae sus incumplimientos, costo y duración', async () => {
  const tick = { now: 0 };
  const { run, seen } = fakeRun({ 'La IA no piensa por ti': proposal }, tick);
  const result = await runRegression({ label: 'antes', fixtures: [post], workspace: workspace(), run, clock: () => tick.now });
  const piece = result.pieces[0];
  assert.equal(result.label, 'antes');
  assert.deepEqual(
    { id: piece.id, violations: piece.violations, costUsd: piece.costUsd, durationMs: piece.durationMs, error: piece.error },
    { id: 'post-a', violations: ['Un post necesita exactamente una lámina.'], costUsd: 0.05, durationMs: 2000, error: null },
  );
  // El agente real recibe lo mismo que en producción: el prompt de la pieza más el contrato.
  assert.match(seen[0].prompt, /La IA no piensa por ti/);
  assert.match(seen[0].prompt, /JSON Schema/);
  // Con la fecha de hoy y la ficha del servicio, igual que la producción (#20).
  assert.match(seen[0].prompt, /Hoy es \d{4}-\d{2}-\d{2}\./);
  assert.equal(seen[0].agent, 'productor');
});

test('el reporte lista las reglas del código que incumple la propuesta', async () => {
  const tick = { now: 0 };
  const bad = { ...proposal, copies: copies(''), slides: [] };
  const longHook = guiones.concepto.beats.map((beat, index) => (index === 0 ? { ...beat, text: words(7) } : beat));
  const { run, seen } = fakeRun({ 'Qué delegar a un agente': bad, 'Qué es un agente': { ...reelProposal, guion: { variant: 'concepto', beats: longHook } } }, tick);
  const result = await runRegression({ label: 'x', fixtures: [carrusel, reel], workspace: workspace(), run, clock: () => tick.now });
  assert.deepEqual(result.pieces[0].violations, ['El copy está vacío.', 'Un carrusel necesita entre 4 y 8 láminas.']);
  // El reel animado se mide por su guion: estructura, roles, palabras y duración.
  assert.deepEqual(result.pieces[1].violations, ['El beat 1 (gancho) tiene 7 palabras; el gancho admite máximo 6.']);
  assert.ok('guion' in (seen[1].schema as { properties: object }).properties);

  const { run: good } = fakeRun({ 'Qué es un agente': reelProposal }, tick);
  const valid = await runRegression({ label: 'x', fixtures: [reel], workspace: workspace(), run: good, clock: () => tick.now });
  assert.deepEqual(valid.pieces[0].violations, []);
});

test('un reel con video grabado recibe la transcripción y se revisa su plan de edición', async () => {
  const tick = { now: 0 };
  const { run, seen } = fakeRun({ 'Mi primer agente': { ...goodPlan, graphics: [{ ...goodPlan.graphics[0], text: '' }] } }, tick);
  const result = await runRegression({ label: 'x', fixtures: [grabado], workspace: workspace(), run, clock: () => tick.now });
  assert.match(seen[0].prompt, /\n0\t1\.00\tHoy\n/);
  assert.match(seen[0].prompt, /graficos-sobre-video/);
  assert.deepEqual(result.pieces[0].violations, ['El gráfico 1 (tag): «text» es un texto.']);
});

test('un plan de edición que cumple no deja incumplimientos', async () => {
  const tick = { now: 0 };
  const { run } = fakeRun({ 'Mi primer agente': goodPlan }, tick);
  const result = await runRegression({ label: 'x', fixtures: [grabado], workspace: workspace(), run, clock: () => tick.now });
  assert.deepEqual(result.pieces[0].violations, []);
});

test('una pieza cuyo executor falla queda con su error y las demás siguen', async () => {
  const tick = { now: 0 };
  const { run } = fakeRun({ 'La IA no piensa por ti': new Error('Claude AI usage limit reached'), 'Qué delegar a un agente': proposal }, tick, null);
  const result = await runRegression({ label: 'x', fixtures: [post, carrusel], workspace: workspace(), run, clock: () => tick.now });
  assert.equal(result.pieces[0].error, 'Claude AI usage limit reached');
  assert.equal(result.pieces[0].costUsd, null);
  assert.deepEqual(result.pieces[1].violations, []);
});

test('el archivo de salida trae la respuesta de cada pieza para la revisión humana', async () => {
  const tick = { now: 0 };
  const { run } = fakeRun({ 'Qué delegar a un agente': proposal, 'La IA no piensa por ti': new Error('falló') }, tick);
  const result = await runRegression({ label: 'antes', fixtures: [carrusel, post], workspace: workspace(), run, clock: () => tick.now });
  const text = renderReport(result);
  assert.match(text, /^# Regresión antes/);
  assert.match(text, /## carrusel-a · productor · carrusel/);
  assert.match(text, /Cumple las reglas/);
  assert.match(text, /Tesis directa\./);
  assert.match(text, /\$0\.0500/);
  assert.match(text, /2\.0 s/);
  assert.match(text, /## post-a · productor · post[\s\S]*Error: falló/);
});

test('comparar dos corridas muestra por pieza la diferencia en incumplimientos y costo', async () => {
  const tick = { now: 0 };
  const worse = { ...proposal, copies: copies('') };
  const before = await runRegression({
    label: 'antes',
    fixtures: [carrusel, post],
    workspace: workspace(),
    run: fakeRun({ 'Qué delegar a un agente': worse, 'La IA no piensa por ti': { ...proposal, slides: [proposal.slides[0]] } }, tick, 0.1).run,
    clock: () => tick.now,
  });
  const after = await runRegression({
    label: 'despues',
    fixtures: [carrusel, post],
    workspace: workspace(),
    run: fakeRun({ 'Qué delegar a un agente': proposal, 'La IA no piensa por ti': { ...proposal, copies: copies(''), slides: [proposal.slides[0]] } }, tick, 0.07).run,
    clock: () => tick.now,
  });
  const text = compareRuns(before, after);
  assert.match(text, /^# Comparación antes → despues/);
  assert.match(text, /carrusel-a \| 1 → 0 \(-1\) \| \$0\.1000 → \$0\.0700 \(-\$0\.0300\)/);
  assert.match(text, /post-a \| 0 → 1 \(\+1\) \| \$0\.1000 → \$0\.0700 \(-\$0\.0300\)/);
  assert.match(text, /Resueltas[\s\S]*El copy está vacío\./);
  assert.match(text, /Nuevas[\s\S]*El copy está vacío\./);
  assert.match(text, /Total.*\$0\.2000 → \$0\.1400/);
});

test('comparar marca las piezas que solo están en una corrida', async () => {
  const tick = { now: 0 };
  const { run } = fakeRun({ 'La IA no piensa por ti': proposal }, tick);
  const one = await runRegression({ label: 'a', fixtures: [post], workspace: workspace(), run, clock: () => tick.now });
  const two = await runRegression({ label: 'b', fixtures: [carrusel], workspace: workspace(), run: fakeRun({}, tick).run, clock: () => tick.now });
  const text = compareRuns(one, two);
  assert.match(text, /post-a \| solo en a/);
  assert.match(text, /carrusel-a \| solo en b/);
});

test('el reporte incluye las cifras sin respaldo de la respuesta', async () => {
  const tick = { now: 0 };
  const withFigure = { ...proposal, copies: copies('Delegar bien ahorra un 37 % del tiempo.') };
  const { run } = fakeRun({ 'Qué delegar a un agente': withFigure, 'Mi primer agente': { ...goodPlan, graphics: [{ ...goodPlan.graphics[0], text: 'Ahorra 8 horas' }] } }, tick);
  const result = await runRegression({ label: 'x', fixtures: [carrusel, grabado], workspace: workspace(), run, clock: () => tick.now });
  assert.match(result.pieces[0].violations.join('\n'), /Cifras sin respaldo[^\n]*"37 %"/);
  assert.match(result.pieces[1].violations.join('\n'), /Cifras sin respaldo[^\n]*"8 horas"/);
  assert.match(renderReport(result), /Incumple:\n- Cifras sin respaldo/);
});

test('una fixture del revisor corre al revisor con la propuesta y las anotaciones', async () => {
  const tick = { now: 0 };
  const revisor: Fixture = {
    ...carrusel,
    id: 'revisor-a',
    agent: 'revisor',
    proposal: { copy: 'Copy actual.', cta_word: 'LISTA', template: 'editorial.html', slides: proposal.slides },
    annotations: [{ target: 'copy', text: 'Más directo.' }],
  };
  const { run, seen } = fakeRun({ [carrusel.title]: { ...proposal, copies: copies('Copy nuevo.'), learning: '', learning_scope: 'global' } }, tick);
  const result = await runRegression({ label: 'x', fixtures: [revisor, carrusel], workspace: workspace(), run, clock: () => tick.now });
  assert.deepEqual(seen.map((input) => input.agent), ['revisor', 'productor']);
  assert.match(seen[0].prompt, /Aplica las anotaciones del revisor humano/);
  assert.match(seen[0].prompt, /Propuesta actual:[\s\S]*Copy actual\./);
  assert.match(seen[0].prompt, /Anotaciones:\n- Copy: Más directo\./);
  assert.equal(seen[0].effort, 'high');
  assert.deepEqual(result.pieces.map((piece) => [piece.agent, piece.violations]), [['revisor', []], ['productor', []]]);
  assert.match(renderReport(result), /## revisor-a · revisor · carrusel/);
  await assert.rejects(
    runRegression({ label: 'x', fixtures: [{ ...revisor, annotations: [] }], workspace: workspace(), run }),
    /el revisor necesita proposal y annotations/,
  );
});

test('con un store, los prompts del set de regresión llevan los aprendizajes aprobados', async () => {
  const tick = { now: 0 };
  const { run, seen } = fakeRun({}, tick);
  const approved = { id: 1, text: 'Nunca abras con una pregunta retórica.', status: 'aprobado', scope: { kind: 'global', value: '' }, profiles: [] };
  const store = { listLearnings: () => [approved] } as unknown as Parameters<typeof runRegression>[0]['store'];
  await runRegression({ label: 'x', fixtures: [post], workspace: workspace(), run, store, clock: () => tick.now });
  assert.match(seen[0].prompt, /Nunca abras con una pregunta retórica\./);
});

test('el set de regresión usa los valores del sistema de video de squai: el límite del gancho y el ritmo de la transcripción', async () => {
  const tick = { now: 0 };
  const files = workspace();
  const squai = files.profile('squai');
  const video = squai.read('bases', 'sistema-de-video.md') ?? '';
  const edited = video
    .replace(/^guion\.palabras_maximas_del_gancho:.*$/m, 'guion.palabras_maximas_del_gancho: 4')
    .replace(/^guion\.palabras_por_segundo:.*$/m, 'guion.palabras_por_segundo: 4');
  squai.write('bases', 'sistema-de-video.md', edited, 'archivos');
  const { run, seen } = fakeRun({ 'Qué es un agente': reelProposal, 'Mi primer agente': goodPlan }, tick);
  const result = await runRegression({ label: 'x', fixtures: [reel, grabado], workspace: files, run, clock: () => tick.now });
  assert.ok(result.pieces[0].violations.includes('El beat 1 (gancho) tiene 5 palabras; el gancho admite máximo 4.'));
  // La transcripción del video grabado avanza al mismo ritmo: una palabra cada cuarto de segundo con 4 por segundo.
  assert.match(seen[1].prompt, /\n0\t1\.00\tHoy\n1\t1\.25\tles\n/);
});
