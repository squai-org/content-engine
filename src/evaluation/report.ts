// El informe de la evaluación. Cada medida va por separado: una sola nota escondería que una versión ganó en originalidad
// y perdió en marca.
import type { Case } from './cases.ts';
import { type Agreement, type Criterion, MIN_AGREEMENT } from './judge.ts';
import { interval, type Interval, pairedDifference, type Similarity } from './measures.ts';
import type { Choice, Grade, Pair, Review } from './review.ts';
import type { Failure, RunInfo, Trial } from './runs.ts';

export type VersionResult = { info: RunInfo; trials: Trial[]; failures: Failure[]; similarities: Similarity[] };
/** Una nota del juez, con la carpeta del intento que calificó. */
export type JudgedGrade = Grade & { trial: string; version: string; case_id: string; cost_usd: number };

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
function unfinished({ pairs }: Review): string | null {
  const left = pairs.filter((pair) => !pair.choice).length;
  return left ? `Faltan ${left} de ${pairs.length} comparaciones. El resultado se muestra al terminarlas.` : null;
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

function outcome({ info, trials, failures }: VersionResult): string {
  const rejected = failures.filter((failure) => failure.kind === 'aplicacion');
  const silent = failures.length - rejected.length;
  const spent = [...trials, ...failures].reduce((sum, entry) => sum + entry.cost_usd, 0);
  return `| ${info.version} | ${info.commit.slice(0, 7)} | ${trials.length} | ${rejected.length} | ${silent} | ${usd(spent)} | ${trials.length ? usd(average(trials.map((trial) => trial.cost_usd))) : 'n/d'} | ${trials.length ? `${(average(trials.map((trial) => trial.duration_ms)) / 60000).toFixed(1)} min` : 'n/d'} |`;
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
  const waiting = unfinished(review);
  const grades = [
    `Parte de las piezas que cumple. Las notas del modelo solo cuentan en un criterio si coincide al menos el ${percent(MIN_AGREEMENT)} con la persona.`,
    ...(own ? ['', `El modelo que califica (${judgeModel}) es el mismo que produjo piezas. Conviene usar otro: se cambia en el agente \`evaluador\`.`] : []),
    '',
    `| Criterio | Quién | ${names[0]} | ${names[1]} | Diferencia |`,
    '| --- | --- | --- | --- | --- |',
    ...graded(review, criteria, agreements, judged),
  ];
  const titles = new Map(cases.map((entry) => [entry.id, entry.title]));
  return [
    `# Evaluación creativa: ${names.join(' y ')}`,
    '',
    `${cases.length} casos. Las diferencias son ${names[1]} menos ${names[0]}, caso a caso, con intervalo del 95 %.`,
    '',
    '## Elección a ciegas',
    '',
    ...(waiting ? [waiting] : preference(review)),
    '',
    '## Criterios',
    '',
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
    '| Versión | Commit | Piezas | Rechazadas por la app | Sin respuesta | Costo | Por pieza | Duración |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    outcome(a),
    outcome(b),
    ...(rejections.length ? ['', 'Rechazadas:', '', ...rejections.map(({ version, failure }) => `- ${version}, «${titles.get(failure.case_id) ?? failure.case_id}»: ${failure.error.replaceAll('\n', ' ')}`)] : []),
    '',
  ].join('\n');
}
