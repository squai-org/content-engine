// El informe de la evaluación. Cada medida va por separado: una sola nota escondería que una versión ganó en originalidad
// y perdió en marca.
import { FORMATS } from '../server/domain.ts';
import { type Case, isRequired } from './cases.ts';
import { comparisonOf, flaw } from './conditions.ts';
import { type Agreement, type Criterion, MIN_AGREEMENT } from './judge.ts';
import { interval, type Interval, pairedDifference, type Similarity } from './measures.ts';
import type { Choice, Grade, Pair, Review } from './review.ts';
import type { Failure, RunInfo, SavedTrial } from './runs.ts';
import { costPerAccepted, regressions, type Share, type Tally, tally } from './tally.ts';

export type VersionResult = { info: RunInfo; trials: SavedTrial[]; failures: Failure[]; similarities: Similarity[] };
/** Una nota del juez, con la carpeta del intento que calificó. */
export type JudgedGrade = Grade & { trial: string; version: string; case_id: string; cost_usd: number; /** El modelo que respondió. Falta en las notas de antes de guardarlo. */ model?: string };

const percent = (value: number) => `${Math.round(value * 100)} %`;
const points = (value: number) => `${value > 0 ? '+' : ''}${Math.round(value * 100)}`;
const usd = (value: number) => `$${value.toFixed(2)}`;
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** La diferencia con su intervalo. Solo se afirma si el intervalo no pasa por cero. */
function difference(result: Interval | null): string {
  if (!result) return 'faltan casos';
  const clear = result.low > 0 || result.high < 0;
  return `${points(result.mean)} puntos (de ${points(result.low)} a ${points(result.high)}, ${result.cases} casos)${clear ? '' : ', no concluyente'}`;
}

/** Qué versión eligió la persona en un par; `null` si no eligió ninguna. */
export function preferred(pair: Pick<Pair, 'sides' | 'choice'>): string | null {
  const side: Partial<Record<Choice, number>> = { izquierda: 0, derecha: 1 };
  const index = pair.choice ? side[pair.choice] : undefined;
  return index === undefined ? null : pair.sides[index].version;
}

/** Lo que falta para terminar la revisión. Decir quién va ganando a la mitad deja de ser a ciegas. */
function unfinished({ pairs, singles, accepted, pieces }: Review, criteria: Criterion[]): string | null {
  const shown = new Set([...pairs.flatMap((pair) => pair.sides.map((side) => side.trial)), ...singles.map((single) => single.trial)]);
  const grades = pieces.flatMap((piece) => criteria.map((criterion) => piece.grades.some((grade) => grade.criterion === criterion.name && grade.fingerprint === criterion.fingerprint)));
  const left = [
    [pairs.filter((pair) => !pair.choice).length, pairs.length, 'comparaciones'],
    [[...shown].filter((trial) => !(trial in accepted)).length, shown.size, 'aceptaciones'],
    [grades.filter((done) => !done).length, grades.length, 'notas'],
  ].filter(([missing]) => missing).map(([missing, total, what]) => `${missing} de ${total} ${what}`);
  return left.length ? `Faltan ${left.join(', ')}. El resultado se muestra al terminarlas.` : null;
}

const of = ({ yes, known, unknown }: Share) => `${yes} de ${known}${unknown ? ` (${unknown} sin datos)` : ''}`;
const minutes = (ms: number) => (ms / 60000).toFixed(1);
function latency(durations: number[]): string {
  if (!durations.length) return 'sin datos';
  const middle = durations.length / 2;
  const median = average([durations[Math.ceil(middle) - 1], durations[Math.floor(middle)]]);
  return `${minutes(median)} min (de ${minutes(durations[0])} a ${minutes(durations.at(-1) as number)})`;
}
/** Un importe del que falta una parte es un mínimo. */
const money = (value: number, { spend: { reported, entries } }: Tally) => (reported === entries ? usd(value) : `al menos ${usd(value)} (importe de ${reported} de ${entries} intentos)`);

function unitCost(result: Tally): string {
  const value = costPerAccepted(result);
  if (value !== null) return money(value, result);
  if (result.accepted.unknown) return `sin calcular: faltan ${result.accepted.unknown} decisiones`;
  return result.accepted.yes ? 'sin calcular: no hay importes' : 'sin calcular: ninguna aceptada';
}

const ASPECTS: Record<string, string> = { limite: 'límite', cifras: 'cifras', tono: 'tono' };
const aspects = ({ aspects: found }: Tally) => Object.entries(found).map(([aspect, count]) => `${ASPECTS[aspect] ?? aspect} ${count}`).join(', ');
type Row = [string, (result: Tally) => string];
const FACTS: Row[] = [
  ['Piezas terminadas', ({ pieces, attempts }) => `${pieces} de ${attempts}`],
  ['Rechazadas por la app', ({ failures, attempts }) => `${failures.aplicacion} de ${attempts}`],
  ['Sin respuesta', ({ failures }) => String(failures.claude)],
  ['Fuera de tiempo', ({ failures }) => String(failures.tiempo)],
  ['Cortados por el gasto', ({ failures }) => String(failures.gasto)],
  ['Con un bloqueo técnico', ({ blocked }) => of(blocked)],
  ['Con cifras sin respaldo', ({ unsupported }) => of(unsupported)],
  ['Con algo sin verificar', (result) => [of(result.unverified), aspects(result)].filter(Boolean).join(': ')],
  ['Costo', (result) => money(result.spend.usd, result)],
  ['Duración de una pieza, mediana', ({ durations }) => latency(durations)],
];
const ACCEPTANCE: Row[] = [
  ['Intentos aceptados', ({ accepted }) => of(accepted)],
  ['Casos aceptados a la primera', ({ first }) => of(first)],
  ['Casos aceptados en todos los intentos', ({ every }) => of(every)],
  ['Casos que cambian entre intentos', ({ uneven }) => of(uneven)],
  ['Costo por pieza aceptada', unitCost],
];
const table = (names: string[], rows: string[][]) => [`| | ${names.join(' | ')} |`, `| --- |${' --- |'.repeat(names.length)}`, ...rows.map((cells) => `| ${cells.join(' | ')} |`)];

/** Los mismos casos, repartidos: los obligatorios aparte de la exploración, y por formato y red. Uno que sale en dos redes cuenta en las dos. */
function groupsOf(cases: Case[]): [string, Case[]][] {
  const outputs = new Map<string, Case[]>();
  for (const entry of cases) {
    for (const network of new Set((entry.channels ?? []).map((channel) => channel.network))) {
      const name = `${entry.format} en ${network}`;
      outputs.set(name, [...(outputs.get(name) ?? []), entry]);
    }
  }
  return ([['Regresión obligatoria', cases.filter(isRequired)], ['Exploración creativa', cases.filter((entry) => !isRequired(entry))], ...[...outputs].sort(([a], [b]) => (a < b ? -1 : 1))] as [string, Case[]][])
    .filter(([, group]) => group.length);
}

/** Con qué se trabajó en cada corrida y qué modelo respondió de verdad. */
function conditions(results: [VersionResult, VersionResult]): string[] {
  const rows: [string, (result: VersionResult) => string][] = [
    ['Código', ({ info }) => info.commit.slice(0, 7)],
    ['Claude Code', ({ info }) => info.conditions?.cli || 'sin registro'],
    ['Agente evaluado', ({ info }) => info.conditions?.evaluated.agent ?? 'sin registro'],
    ['Modelo pedido', ({ info }) => info.conditions?.evaluated.model || info.models.join(', ') || 'el predeterminado'],
    ['Esfuerzo', ({ info }) => info.conditions?.evaluated.effort || 'el predeterminado'],
    ['Modelo que respondió', ({ info, trials, failures }) => [...new Set([...trials, ...failures].flatMap((entry) => entry.calls ?? [])
      .filter((call) => call.agent === info.conditions?.evaluated.agent && call.model).map((call) => call.model))].sort().join(', ') || 'sin registro'],
  ];
  return [comparisonOf(results[0].info, results[1].info), '', ...table(results.map(({ info }) => info.version), rows.map(([name, value]) => [name, ...results.map(value)]))];
}

/** Por qué no se pueden comparar, con cuántos intentos lo dicen. Sin nombrar los casos: la revisión sigue siendo a ciegas. */
function invalid(results: VersionResult[]): string[] {
  return results.flatMap(({ info, trials, failures }) => {
    const reasons = [...trials, ...failures].flatMap((entry) => flaw(info, entry) ?? []);
    return [...new Set(reasons)].map((reason) => `- ${info.version}: ${reason} Intentos: ${reasons.filter((other) => other === reason).length}.`);
  });
}

/** Los criterios que no son los del comienzo de la revisión. Las notas de un criterio que cambió ya no cuentan. */
function ruleChanges({ criteria: first }: Review, criteria: Criterion[]): string[] {
  const now = new Map(criteria.map((criterion) => [criterion.name, criterion.fingerprint]));
  const before = new Map(first.map((criterion) => [criterion.name, criterion.fingerprint]));
  const changed = first.length ? [
    ...criteria.flatMap(({ name, fingerprint }) => (!before.has(name) ? [`${name} es nuevo`] : before.get(name) === fingerprint ? [] : [`${name} cambió (de ${before.get(name)?.slice(0, 7)} a ${fingerprint.slice(0, 7)})`])),
    ...first.filter(({ name }) => !now.has(name)).map(({ name }) => `${name} ya no está`),
  ] : [];
  return changed.length ? [`Criterios distintos a los del comienzo de la revisión: ${changed.join(', ')}.`, ''] : [];
}

function preference({ versions: [a, b], pairs: answered }: Review): string[] {
  const wins = (version: string) => answered.filter((pair) => preferred(pair) === version).length;
  const count = (choice: Choice) => answered.filter((pair) => pair.choice === choice).length;
  const byCase = new Map<string, number[]>();
  for (const pair of answered) {
    const winner = preferred(pair);
    byCase.set(pair.case_id, [...(byCase.get(pair.case_id) ?? []), winner === b ? 1 : winner === a ? -1 : 0]);
  }
  return [
    `| ${a} | ${b} | Iguales | Ninguna |`,
    '| --- | --- | --- | --- |',
    `| ${wins(a)} | ${wins(b)} | ${count('igual')} | ${count('ninguna')} |`,
    '',
    `Ventaja de ${b} sobre ${a}: ${difference(interval([...byCase.values()].map(average)))}.`,
    ...(answered.some((pair) => pair.reason) ? ['', 'Motivos:', '', ...answered.filter((pair) => pair.reason).map((pair) => `- ${preferred(pair) ?? pair.choice}: ${pair.reason.replaceAll('\n', ' ')}`)] : []),
  ];
}

/** Por caso, la parte de sus piezas que cumple. Lo que no se puede saber no cuenta. */
function passRate(grades: { case_id: string; verdict: Grade['verdict'] }[]): Map<string, number> {
  const byCase = new Map<string, number[]>();
  for (const { case_id, verdict } of grades) {
    if (verdict !== 'no se puede saber') byCase.set(case_id, [...(byCase.get(case_id) ?? []), verdict === 'cumple' ? 1 : 0]);
  }
  return new Map([...byCase].map(([id, values]) => [id, average(values)]));
}

const rate = (values: Map<string, number>) => (values.size ? percent(average([...values.values()])) : 'sin notas');

function graded(review: Review, criteria: Criterion[], agreements: Agreement[], judged: JudgedGrade[]): string[] {
  const [a, b] = review.versions;
  return criteria.flatMap((criterion, index) => {
    const valid = (grade: Grade) => grade.criterion === criterion.name && grade.fingerprint === criterion.fingerprint;
    const byPerson = (version: string) => passRate(review.pieces.filter((piece) => piece.version === version).flatMap((piece) => piece.grades.filter(valid).map(({ verdict }) => ({ case_id: piece.case_id, verdict }))));
    const byModel = (version: string) => passRate(judged.filter((grade) => grade.version === version && valid(grade)));
    const { trusted, missing } = agreements[index];
    return [
      `| ${criterion.name} | Persona | ${rate(byPerson(a))} | ${rate(byPerson(b))} | ${difference(pairedDifference(byPerson(a), byPerson(b)))} |`,
      `| | Modelo | ${trusted ? `${rate(byModel(a))} | ${rate(byModel(b))} | ${difference(pairedDifference(byModel(a), byModel(b)))}` : `no cuenta | no cuenta | ${missing}`} |`,
    ];
  });
}

function rigidity(a: VersionResult, b: VersionResult): string[] {
  return a.similarities.flatMap((one) => {
    const other = b.similarities.find((entry) => entry.measure === one.measure && entry.reference === one.reference);
    if (!other) return [];
    return [`| ${one.measure} | ${one.reference} | ${rate(one.byCase)} | ${rate(other.byCase)} | ${difference(pairedDifference(one.byCase, other.byCase))} |`];
  });
}

export function renderEvaluation(input: {
  cases: Case[];
  results: [VersionResult, VersionResult];
  review: Review;
  criteria: Criterion[];
  agreements: Agreement[];
  judged: JudgedGrade[];
  judgeModel: string;
}): string {
  const { cases, results, review, criteria, agreements, judged, judgeModel } = input;
  const [a, b] = results;
  const names = review.versions;
  const own = results.flatMap(({ info }) => info.models).includes(judgeModel);
  const rejections = results.flatMap(({ info, failures }) => failures.filter((failure) => failure.kind === 'aplicacion').map((failure) => ({ version: info.version, failure })));
  const broken = invalid(results);
  const waiting = broken.length ? 'La comparación no vale. El motivo está en las condiciones.' : unfinished(review, criteria);
  const used = cases.filter((entry) => results.some(({ info, trials, failures }) => info.conditions?.cases[entry.id] || [...trials, ...failures].some((other) => other.case_id === entry.id)));
  const attempts = Math.max(1, ...results.flatMap(({ trials, failures }) => [...trials, ...failures].map((entry) => entry.attempt)));
  const tallies = (group: Case[]) => results.map((result) => tally(result, group, review.accepted, attempts)) as [Tally, Tally];
  const all = tallies(used);
  const rowsOf = (rows: Row[]) => table(names, rows.map(([name, value]) => [name, ...all.map(value)]));
  const worse = regressions(...all);
  const missing = FORMATS.filter((format) => !used.some((entry) => entry.format === format));
  const judges = [...new Set(judged.flatMap((grade) => grade.model || []))].sort();
  const wins = (version: string, group: Case[]) => review.pairs.filter((pair) => preferred(pair) === version && group.some((entry) => entry.id === pair.case_id)).length;
  const grades = [
    `Parte de las piezas que cumple. Las notas del modelo solo cuentan en un criterio si coincide al menos el ${percent(MIN_AGREEMENT)} con la persona.`,
    ...(own ? ['', `El modelo que califica (${judgeModel}) es el mismo que produjo piezas. Conviene usar otro: se cambia en el agente \`evaluador\`.`] : []),
    ...(judges.length > 1 ? ['', `Calificó más de un modelo: ${judges.join(', ')}.`] : []),
    '',
    `| Criterio | Quién | ${names[0]} | ${names[1]} | Diferencia |`,
    '| --- | --- | --- | --- | --- |',
    ...graded(review, criteria, agreements, judged),
  ];
  const titles = new Map(cases.map((entry) => [entry.id, entry.title]));
  return [
    `# Evaluación creativa: ${names.join(' y ')}`,
    '',
    `${used.length} casos, hasta ${attempts} intentos de cada uno. Las diferencias son ${names[1]} menos ${names[0]}, caso a caso, con intervalo del 95 %.`,
    '',
    '## Condiciones',
    '',
    ...conditions(results),
    '',
    ...(broken.length ? ['La comparación no vale:', '', ...broken, ''] : []),
    `Fuera del conjunto: ${[...missing, 'motion con voz'].join(', ')}. Este resultado no dice nada de ellos.`,
    '',
    '## Elección a ciegas',
    '',
    ...(waiting ? [waiting] : preference(review)),
    '',
    '## Aceptación',
    '',
    ...(waiting ? [waiting] : [
      ...rowsOf(ACCEPTANCE),
      '',
      `| Grupo | Casos | Aceptados, ${names[0]} | Aceptados, ${names[1]} | Por aceptada, ${names[0]} | Por aceptada, ${names[1]} | Preferencia |`,
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...groupsOf(used).map(([name, group]) => {
        const parts = tallies(group);
        return `| ${[name, group.length, ...parts.map((part) => of(part.accepted)), ...parts.map(unitCost), `${wins(names[0], group)} a ${wins(names[1], group)}`].join(' | ')} |`;
      }),
      '',
      '## Casos que empeoran',
      '',
      ...(worse.length ? worse.map(({ id, before, after }) => {
        const entry = used.find((other) => other.id === id) as Case;
        return `- ${isRequired(entry) ? 'Obligatorio' : 'Exploración'}, «${entry.title}»: de ${of(before)} a ${of(after)} intentos aceptados.`;
      }) : ['Ninguno.']),
    ]),
    '',
    '## Criterios',
    '',
    ...ruleChanges(review, criteria),
    ...(waiting ? [waiting] : grades),
    '',
    '## Parecido',
    '',
    'Más parecido con otros casos o con las piezas recientes es más repetición. Entre intentos del mismo caso, algo de parecido es normal: el pedido es el mismo.',
    '',
    `| Medida | Comparada con | ${names[0]} | ${names[1]} | Diferencia |`,
    '| --- | --- | --- | --- | --- |',
    ...rigidity(a, b),
    '',
    '## Corridas',
    '',
    ...rowsOf(FACTS),
    // Nombrar el caso que una versión no terminó dice de cuál es su pieza sin pareja.
    ...(!waiting && rejections.length ? ['', 'Rechazadas:', '', ...rejections.map(({ version, failure }) => `- ${version}, «${titles.get(failure.case_id) ?? failure.case_id}»: ${failure.error.replaceAll('\n', ' ')}`)] : []),
    '',
  ].join('\n');
}
