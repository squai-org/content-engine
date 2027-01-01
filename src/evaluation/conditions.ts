// En qué condiciones se hizo cada corrida. Una diferencia entre dos corridas solo es del modelo si fue lo único que cambió,
// y solo vale si el agente evaluado respondió de verdad con lo que se eligió.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { sameModel } from '../server/models.ts';
import { historyPath } from '../server/workspace.ts';
import { CRITERIA_FILE } from './app.ts';
import type { Case } from './cases.ts';
import type { Failure, RunInfo, Trial } from './runs.ts';

/** El agente que se evalúa y con qué trabaja. `resolves`: los modelos a los que lleva el pedido. `chosen`: si se eligió para esta corrida. */
export type Evaluated = { agent: string; model: string; effort: string; resolves: string[]; chosen: boolean };
/** `data` es la huella de la copia de datos: marca, perfiles, referencias, skills y herramientas de cada agente. `cases`, la de cada pedido. */
export type Conditions = {
  cli: string;
  data: string;
  settings: Record<string, string>;
  limits: { call_usd: number; trial_ms: number };
  evaluated: Evaluated;
  cases: Record<string, string>;
};

const sha = () => createHash('sha256');

/** Lo que se le pide a quien produce. Lo que salió mal o costó la primera vez no cambia el pedido. */
export const caseHash = ({ failed: _failed, cost_usd: _cost, required: _required, ...brief }: Case): string =>
  sha().update(JSON.stringify(Object.entries(brief).sort(([a], [b]) => (a < b ? -1 : 1)))).digest('hex').slice(0, 16);

/** La huella de una copia de datos, sin el documento de criterios: se puede corregir entre corridas y quien produce nunca lo ve. */
export function dataHash(data: string): string {
  const workspace = join(data, 'workspace');
  const hidden = new Set([join(workspace, CRITERIA_FILE), historyPath(workspace, CRITERIA_FILE)]);
  const files = readdirSync(data, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name)).filter((file) => !hidden.has(file))
    .map((file) => ({ file, name: relative(data, file).replaceAll('\\', '/') })).sort((a, b) => (a.name < b.name ? -1 : 1));
  const hash = sha();
  for (const { file, name } of files) hash.update(`${name}\n${sha().update(readFileSync(file)).digest('hex')}\n`);
  return hash.digest('hex').slice(0, 16);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Lo que cambió alrededor del modelo y el esfuerzo. Solo compara los pedidos que están en las dos. */
function environment(a: Conditions, b: Conditions): string[] {
  return [
    a.cli === b.cli ? '' : 'la versión de Claude Code',
    a.data === b.data ? '' : 'los datos o los documentos',
    same(a.settings, b.settings) ? '' : 'los ajustes de la instalación',
    same(a.limits, b.limits) ? '' : 'los topes',
    a.evaluated.agent === b.evaluated.agent ? '' : 'el agente evaluado',
    Object.entries(a.cases).some(([id, hash]) => id in b.cases && b.cases[id] !== hash) ? 'los pedidos' : '',
  ].filter(Boolean);
}

const choiceChanges = ({ evaluated: a }: Conditions, { evaluated: b }: Conditions) =>
  [a.model === b.model ? '' : 'el modelo', a.effort === b.effort ? '' : 'el esfuerzo'].filter(Boolean);

/** Qué cambió desde que empezó la corrida. */
export const changedSince = (saved: Conditions, now: Conditions): string[] => [...environment(saved, now), ...choiceChanges(saved, now)];

/** Qué se está comparando, según lo que cambió entre las dos corridas. */
export function comparisonOf(a: RunInfo, b: RunInfo): string {
  const code = a.commit === b.commit ? [] : ['el código'];
  if (!a.conditions || !b.conditions) return 'Comparación de configuraciones. Una de las corridas no guardó sus condiciones: no se sabe qué más cambió.';
  const around = [...code, ...environment(a.conditions, b.conditions)];
  const chosen = choiceChanges(a.conditions, b.conditions);
  if (!around.length && !chosen.length) return 'Misma configuración: las diferencias son variación entre intentos.';
  if (!around.length && chosen.length === 1) return `Comparación de ${chosen[0] === 'el modelo' ? 'modelos' : 'esfuerzos'}: lo demás no cambió.`;
  return `Comparación de configuraciones. Cambió: ${[...chosen, ...around].join(', ')}.`;
}

/** Por qué un intento invalida su corrida, o null. Uno sin respuesta no dice nada. */
export function flaw({ conditions }: RunInfo, entry: Trial | Failure): string | null {
  const kind = 'kind' in entry ? entry.kind : null;
  if (kind === 'publicacion') return 'algo intentó publicar.';
  if (kind === 'modelo') return entry && 'error' in entry ? entry.error : null;
  const { agent, resolves, chosen } = conditions?.evaluated ?? {};
  if (!chosen) return null;
  const calls = (entry.calls ?? []).filter((call) => call.agent === agent);
  const other = calls.find((call) => call.model && !resolves?.some((model) => sameModel(model, call.model)));
  if (other) return `el agente ${agent} respondió con ${other.model} y no con el modelo elegido.`;
  if (kind && kind !== 'aplicacion') return null;
  if (!calls.length) return `el agente ${agent} no intervino.`;
  return calls.some((call) => call.ok && !call.model) ? `no consta con qué modelo respondió el agente ${agent}.` : null;
}
