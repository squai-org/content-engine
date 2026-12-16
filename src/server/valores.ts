// El bloque de valores: los números y las listas de las reglas de copy, guion y diseño viven al inicio de
// los documentos del perfil, no en el código. Aquí solo está el mecanismo: leer el bloque, validar el tipo
// de cada valor y entregarlo a quien calcula, valida o arma la regla del agente. Sin valores de respaldo:
// lo que falta hace fallar la ejecución con su nombre y su documento.

import type { OrderStep, Range, Values, ValueSchema, ValueType } from './domain.ts';

const BLOCK = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const ENTRY = /^([a-z0-9][a-z0-9_.-]*)\s*:\s*(.*)$/;
const NUMBER = /^-?\d+(?:[.,]\d+)?$/;
const STEP = /^([a-z0-9][a-z0-9-]*)([?+*]?)$/;

/** El texto del bloque de valores al inicio del documento; null si no empieza con uno. */
export function valueBlock(text: string): string | null {
  return BLOCK.exec(text)?.[1] ?? null;
}

/** El documento sin su bloque de valores: lo que se explica en prosa. */
export function withoutValueBlock(text: string): string {
  return text.replace(BLOCK, '');
}

const toNumber = (raw: string) => Number(raw.replace(',', '.'));
const items = (raw: string) => raw.split(',').map((item) => item.trim());

/** El valor de `raw` según su tipo, o el motivo por el que no es de ese tipo. */
export function parseValue(type: ValueType, raw: string): { value: unknown } | { problem: string } {
  switch (type) {
    case 'numero':
      return NUMBER.test(raw) ? { value: toNumber(raw) } : { problem: 'es un número, como 1,5' };
    case 'si-no': {
      const answer = raw.toLowerCase();
      return answer === 'sí' || answer === 'si' ? { value: true } : answer === 'no' ? { value: false } : { problem: 'es sí o no' };
    }
    case 'lista': {
      const list = items(raw);
      return list.every(Boolean) ? { value: list } : { problem: 'es una lista separada por comas, sin elementos vacíos' };
    }
    case 'rango': {
      const [min, max] = raw.split(/\s+a\s+/);
      if (max === undefined || !NUMBER.test(min) || !NUMBER.test(max)) return { problem: 'es un rango, como 30 a 45' };
      const range = { min: toNumber(min), max: toNumber(max) };
      return range.min <= range.max ? { value: range } : { problem: 'es un rango cuyo mínimo no pasa del máximo' };
    }
    case 'orden': {
      const steps = items(raw).map((item) => STEP.exec(item));
      if (steps.some((step) => !step)) return { problem: 'es una lista separada por comas; cada paso puede terminar en ?, + o *' };
      return {
        value: steps.map((step) => {
          const [, name, mark] = step as RegExpExecArray;
          return { name, optional: mark === '?' || mark === '*', repeat: mark === '+' || mark === '*' };
        }),
      };
    }
  }
}

/** El tipo de la clave en el esquema, también por un patrón `.*`; undefined si no es suya. */
export function typeOf(schema: ValueSchema, key: string): ValueType | undefined {
  if (schema.keys[key]) return schema.keys[key];
  const pattern = Object.keys(schema.keys).find((name) => name.endsWith('.*') && key.startsWith(name.slice(0, -1)) && key.length > name.length - 1);
  return pattern ? schema.keys[pattern] : undefined;
}

/** Lee el bloque: los valores con su tipo y los problemas de lo que no se pudo leer. */
function parse(schema: ValueSchema, text: string): { values: Map<string, unknown>; problems: string[] } {
  const values = new Map<string, unknown>();
  const problems: string[] = [];
  const block = valueBlock(text);
  if (block === null) return { values, problems };
  for (const line of block.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const entry = ENTRY.exec(line.trim());
    if (!entry) {
      problems.push(`La línea «${line.trim()}» no es «clave: valor».`);
      continue;
    }
    const [, key, raw] = entry;
    const type = typeOf(schema, key);
    if (!type) problems.push(`${key} no es un valor de ${schema.document}.`);
    else if (values.has(key)) problems.push(`${key} está repetido.`);
    else if (!raw.trim()) problems.push(`${key} no tiene valor.`);
    else {
      const parsed = parseValue(type, raw.trim());
      if ('problem' in parsed) problems.push(`${key} ${parsed.problem}; dice «${raw.trim()}».`);
      else values.set(key, parsed.value);
    }
  }
  return { values, problems };
}

function reader(schema: ValueSchema, path: string, values: Map<string, unknown>): Values {
  function missing(key: string): never {
    throw new Error(`Falta el valor ${key} en el bloque de valores de ${path}.`);
  }
  function get<T>(key: string): T {
    if (!values.has(key)) missing(key);
    return values.get(key) as T;
  }
  return {
    has: (key) => values.has(key),
    names: (prefix) => [...values.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)),
    number: get<number>,
    flag: get<boolean>,
    list: get<string[]>,
    range: get<Range>,
    order: get<OrderStep[]>,
    missing,
  };
}

/** Aplica los límites del documento también a parámetros ya tipados de una skill. */
export function parameterLimits(schema: ValueSchema, values: Map<string, unknown>): string[] {
  return schema.check?.(reader(schema, schema.document, values)) ?? [];
}

/** Por qué no se puede guardar el bloque de valores de `text`; vacío si se puede (también si no trae bloque). */
export function valueBlockProblems(schema: ValueSchema, text: string): string[] {
  const { values, problems } = parse(schema, text);
  if (problems.length) return problems.map((problem) => `Bloque de valores: ${problem}`);
  return parameterLimits(schema, values).map((problem) => `Bloque de valores: ${problem}`);
}

/**
 * Los valores del documento en `path` (su texto en `text`, null si no existe). Un bloque mal formado lanza con
 * sus problemas; un valor que falta lanza al pedirlo.
 */
export function readValues(schema: ValueSchema, path: string, text: string | null): Values {
  const { values, problems } = parse(schema, text ?? '');
  const all = problems.length ? problems : (schema.check?.(reader(schema, path, values)) ?? []);
  if (all.length) throw new Error(`El bloque de valores de ${path} está mal formado: ${all.join(' ')}`);
  return reader(schema, path, values);
}

/**
 * El documento con los valores de `lines` (`clave: valor`, uno por línea) en su bloque de valores: crea el bloque
 * si no tiene y agrega solo las claves que le faltan, sin tocar las que ya tienen valor.
 */
export function addValues(text: string, lines: string): string {
  const block = valueBlock(text);
  const present = new Set((block ?? '').split(/\r?\n/).map((line) => ENTRY.exec(line.trim())?.[1]).filter(Boolean));
  const missing = lines.split(/\r?\n/).filter((line) => {
    const key = ENTRY.exec(line.trim())?.[1];
    return key && !present.has(key);
  });
  if (!missing.length) return text;
  if (block === null) return `---\n${missing.join('\n')}\n---\n\n${text}`;
  const rest = withoutValueBlock(text);
  return `---\n${[block.replace(/\r\n/g, '\n').replace(/\n+$/, ''), ...missing].filter(Boolean).join('\n')}\n---\n${rest}`;
}

/**
 * Los valores de `base` con `parameters` encima: los parámetros de una skill elegida mandan sobre el documento del
 * perfil, y lo que la skill no declara sigue saliendo del documento. `origin` nombra la skill si un parámetro no se lee.
 */
export function withParameters(schema: ValueSchema, base: Values, parameters: Record<string, string>, origin: string): Values {
  const own = new Map<string, unknown>();
  for (const [key, raw] of Object.entries(parameters)) {
    const type = typeOf(schema, key);
    const parsed = type ? parseValue(type, raw.trim()) : { problem: `no es un valor de ${schema.document}` };
    if ('problem' in parsed) throw new Error(`El parámetro ${key} de ${origin} ${parsed.problem}; dice «${raw}».`);
    own.set(key, parsed.value);
  }
  const problems = parameterLimits(schema, own);
  if (problems.length) throw new Error(origin + ': ' + problems.join(' '));
  const get = <T>(read: (key: string) => T) => (key: string): T => (own.has(key) ? (own.get(key) as T) : read(key));
  return {
    has: (key) => own.has(key) || base.has(key),
    names: (prefix) => [...new Set([...[...own.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)), ...base.names(prefix)])],
    number: get(base.number),
    flag: get(base.flag),
    list: get(base.list),
    range: get(base.range),
    order: get(base.order),
    missing: base.missing,
  };
}
