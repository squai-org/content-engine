// Las cuentas de una corrida, siempre con su denominador: lo que no se sabe se dice aparte y no cuenta como cero.
import type { Case } from './cases.ts';
import type { Call, Failure, SavedTrial } from './runs.ts';

/** De cuántos se sabe, en cuántos se cumple y de cuántos no hay datos. */
export type Share = { yes: number; known: number; unknown: number };
/** `reported` de `entries` intentos informaron todo lo que costaron: si faltan, `usd` es un mínimo. */
export type Spend = { usd: number; reported: number; entries: number };

/** Lo que pasó en cada intento de un caso: aceptada, no aceptada o null si falta saberlo. */
type Outcomes = Map<number, boolean | null>;

export type Tally = {
  attempts: number;
  pieces: number;
  failures: Record<Failure['kind'], number>;
  /** Intentos cuya pieza se aceptó. Un rechazo de la app cuenta como no aceptado. */
  accepted: Share;
  /** Casos aceptados al primer intento, y casos aceptados en todos. */
  first: Share;
  every: Share;
  /** Casos que unas veces se aceptan y otras no, entre los que tienen dos intentos o más. */
  uneven: Share;
  blocked: Share;
  unsupported: Share;
  unverified: Share;
  /** Cuántas piezas tienen sin verificar cada aspecto. */
  aspects: Record<string, number>;
  spend: Spend;
  durations: number[];
  byCase: Map<string, Outcomes>;
};

const share = (values: (boolean | null | undefined)[]): Share => ({
  yes: values.filter((value) => value === true).length,
  known: values.filter((value) => typeof value === 'boolean').length,
  unknown: values.filter((value) => typeof value !== 'boolean').length,
});

/** Sin el registro de las llamadas, un costo en cero no se sabe si es gratis o si no se informó. */
const reported = ({ calls, cost_usd }: { calls?: Call[]; cost_usd: number }) => (calls ? calls.every((call) => call.reported) : cost_usd > 0);

/** `attempts`: cuántos intentos se esperan de cada caso. */
export function tally(
  { trials, failures }: { trials: SavedTrial[]; failures: Failure[] }, cases: Case[], accepted: Record<string, boolean>, attempts: number,
): Tally {
  const ids = new Set(cases.map((entry) => entry.id));
  const made = trials.filter((trial) => ids.has(trial.case_id));
  const lost = failures.filter((failure) => ids.has(failure.case_id));
  const rejected = lost.filter((failure) => failure.kind === 'aplicacion');
  const byCase = new Map<string, Outcomes>(cases.map((entry) => [entry.id, new Map(Array.from({ length: attempts }, (_, index) => [index + 1, null]))]));
  for (const failure of rejected) byCase.get(failure.case_id)?.set(failure.attempt, false);
  for (const trial of made) byCase.get(trial.case_id)?.set(trial.attempt, accepted[trial.path] ?? null);
  const outcomes = [...byCase.values()].map((entry) => [...entry.values()]);
  const count = (kind: Failure['kind']) => lost.filter((failure) => failure.kind === kind).length;
  const checks = (match: (check: { aspect: string; status: string }) => boolean) => share(made.map((trial) => trial.checks?.some(match)));
  const aspects: Record<string, number> = {};
  for (const trial of made) {
    for (const aspect of new Set((trial.checks ?? []).filter(({ status }) => status === 'sin-comprobar').map((check) => check.aspect))) aspects[aspect] = (aspects[aspect] ?? 0) + 1;
  }
  const entries = [...made, ...lost];
  return {
    attempts: made.length + rejected.length,
    pieces: made.length,
    failures: { aplicacion: rejected.length, claude: count('claude'), tiempo: count('tiempo'), gasto: count('gasto'), modelo: count('modelo'), publicacion: count('publicacion') },
    accepted: share([...made.map((trial) => accepted[trial.path]), ...rejected.map(() => false)]),
    first: share([...byCase.values()].map((entry) => entry.get(1))),
    every: share(outcomes.map((values) => (values.includes(false) ? false : values.includes(null) ? null : true))),
    uneven: share(outcomes.filter((values) => values.filter((value) => value !== null).length > 1).map((values) => values.includes(true) && values.includes(false))),
    blocked: checks(({ status }) => status === 'bloqueo'),
    unsupported: checks(({ aspect, status }) => aspect === 'cifras' && status === 'aviso'),
    unverified: checks(({ status }) => status === 'sin-comprobar'),
    aspects,
    spend: { usd: entries.reduce((sum, entry) => sum + entry.cost_usd, 0), reported: entries.filter(reported).length, entries: entries.length },
    durations: made.map((trial) => trial.duration_ms).sort((a, b) => a - b),
    byCase,
  };
}

/** Lo que costó cada pieza aceptada, con todo lo que se gastó para llegar a ella. Sin aceptadas, o si faltan decisiones, no se calcula. */
export const costPerAccepted = ({ accepted, spend }: Tally): number | null =>
  (accepted.yes && !accepted.unknown && spend.reported ? spend.usd / accepted.yes : null);

/** Los casos que salieron peor en `b` que en `a`, aunque la media haya subido. */
export function regressions(a: Tally, b: Tally): { id: string; before: Share; after: Share }[] {
  return [...a.byCase].flatMap(([id, outcomes]) => {
    const [before, after] = [share([...outcomes.values()]), share([...(b.byCase.get(id)?.values() ?? [])])];
    return before.known && after.known && after.yes / after.known < before.yes / before.known ? [{ id, before, after }] : [];
  });
}
