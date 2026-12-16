// El catálogo de skills por función (ADR 0004). Cada entrada es un SKILL.md: su bloque declara versión,
// categoría, formatos, capacidades de render, parámetros, recursos, procedencia, licencia y ejemplo local, y su
// texto son las instrucciones creativas. El motor aporta las capacidades con adaptadores: una opción solo se
// ofrece como ejecutable en los formatos donde el motor tiene todas las que pide. Una instrucción por sí sola
// no implementa un efecto. Explorar el catálogo no llama a Claude ni instala nada.

import { type CapabilityAdapter, type CatalogEntry, type CatalogOption, FORMATS, type Format, SISTEMA_DE_VIDEO, SKILL_CATEGORIES, SKILL_RESOURCES } from './domain.ts';
import { parameterLimits, parseValue, typeOf, valueBlock, withoutValueBlock } from './valores.ts';

/** Un SKILL.md del catálogo tal como lo entrega su fuente; `path` lo identifica dentro de ella. */
export type CatalogFile = { path: string; text: string };

/** El puerto del catálogo: de dónde salen sus entradas. El workspace es una fuente. */
export type CatalogSource = {
  entries(): CatalogFile[];
  /** El archivo `name` junto al SKILL.md de `path` (el ejemplo); null si no existe. */
  file(path: string, name: string): Buffer | null;
};

const PARAMETER = 'parametros.';
const FIELD = /^([a-z0-9][a-z0-9_.-]*)\s*:\s*(.*)$/;
const ID = /^[a-z0-9][a-z0-9-]*$/;
const VERSION = /^\d+(?:\.\d+){0,2}$/;
/** El ejemplo es un archivo suelto junto a la entrada: un video o una imagen, sin rutas. */
const EXAMPLE = /^[a-z0-9][a-z0-9_-]*\.(?:mp4|png|jpe?g|webp)$/i;
const REQUIRED = ['name', 'description', 'version', 'categoria', 'formatos', 'capacidades', 'origen', 'licencia', 'ejemplo'];
const FIELDS = [...REQUIRED, 'recursos', 'seleccion'];

const list = (raw = '') => raw.split(',').map((item) => item.trim()).filter(Boolean);

/** La entrada de un SKILL.md y lo que su declaración tiene mal. */
function readEntry({ path, text }: CatalogFile): { entry: CatalogEntry; problems: string[] } {
  const problems: string[] = [];
  const fields = new Map<string, string>();
  const block = valueBlock(text);
  if (block === null) problems.push('No empieza con el bloque de la entrada (--- … ---).');
  for (const line of (block ?? '').split(/\r?\n/).map((raw) => raw.trim())) {
    if (!line || line.startsWith('#')) continue;
    const field = FIELD.exec(line);
    if (!field) problems.push(`La línea «${line}» no es «clave: valor».`);
    else if (!FIELDS.includes(field[1]) && !field[1].startsWith(PARAMETER)) problems.push(`${field[1]} no es parte de una entrada del catálogo.`);
    else if (fields.has(field[1])) problems.push(`${field[1]} está repetido.`);
    else fields.set(field[1], field[2].trim());
  }
  if (fields.has('seleccion') && fields.get('seleccion') !== 'manual') problems.push('seleccion solo admite manual.');
  const entry: CatalogEntry = {
    manual: fields.get('seleccion') === 'manual',
    id: fields.get('name') ?? '',
    version: fields.get('version') ?? '',
    category: fields.get('categoria') ?? '',
    description: fields.get('description') ?? '',
    formats: list(fields.get('formatos')),
    capabilities: list(fields.get('capacidades')),
    resources: list(fields.get('recursos')),
    parameters: Object.fromEntries(
      [...fields].filter(([key]) => key.startsWith(PARAMETER)).map(([key, value]) => [key.slice(PARAMETER.length), value]),
    ),
    origin: fields.get('origen') ?? '',
    license: fields.get('licencia') ?? '',
    example: fields.get('ejemplo') ?? '',
    instructions: withoutValueBlock(text).replace(/\r\n/g, '\n').trim(),
    path,
  };
  for (const key of REQUIRED) if (block !== null && !fields.get(key)) problems.push(`Falta ${key}.`);
  if (entry.id && !ID.test(entry.id)) problems.push(`name va en minúsculas, números y guiones; dice «${entry.id}».`);
  if (entry.version && !VERSION.test(entry.version)) problems.push(`version es un número de versión, como 1.2.0; dice «${entry.version}».`);
  if (entry.category && !(entry.category in SKILL_CATEGORIES)) {
    problems.push(`categoria es una de ${Object.keys(SKILL_CATEGORIES).join(', ')}; dice «${entry.category}».`);
  }
  const unknown = entry.formats.filter((format) => !(FORMATS as readonly string[]).includes(format));
  if (unknown.length) problems.push(`Formatos que no existen: ${unknown.join(', ')}.`);
  if (entry.example && !EXAMPLE.test(entry.example)) problems.push(`ejemplo es un video .mp4 o una imagen .png, .jpg o .webp junto a la entrada; dice «${entry.example}».`);
  const resources = entry.resources.filter((resource) => !(resource in SKILL_RESOURCES));
  if (resources.length) problems.push(`recursos son de ${Object.keys(SKILL_RESOURCES).join(', ')}; dice ${resources.join(', ')}.`);
  if (['sí', 'si'].includes(entry.parameters['graficos.cierre.logo']?.toLowerCase()) && !entry.resources.includes('logo')) entry.resources.push('logo');
  if (!entry.instructions) problems.push('Faltan las instrucciones creativas después del bloque.');
  return { entry, problems };
}

/** Por qué los parámetros no sirven a las capacidades de la entrada; solo se puede saber con todas instaladas. */
function parameterProblems(entry: CatalogEntry, adapters: readonly CapabilityAdapter[]): string[] {
  const used = entry.capabilities.map((id) => adapters.find((adapter) => adapter.id === id));
  if (used.some((adapter) => !adapter)) return [];
  const values = new Map<string, unknown>();
  const problems = Object.entries(entry.parameters).flatMap(([key, raw]) => {
    const type = used.map((adapter) => typeOf({ document: '', keys: (adapter as CapabilityAdapter).parameters }, key)).find(Boolean);
    if (!type) return [`${PARAMETER}${key} no es un parámetro de ${entry.capabilities.join(', ')}.`];
    const parsed = parseValue(type, raw);
    if ('problem' in parsed) return [`${PARAMETER}${key} ${parsed.problem}; dice «${raw}».`];
    if (typeOf(SISTEMA_DE_VIDEO, key)) values.set(key, parsed.value);
    return [];
  });
  return problems.concat(parameterLimits(SISTEMA_DE_VIDEO, values));
}

/** Por qué el motor no ejecuta la entrada en `format`: las capacidades que no tiene ahí. */
function formatProblems(entry: CatalogEntry, format: Format, adapters: readonly CapabilityAdapter[]): string[] {
  return entry.capabilities.flatMap((id) => {
    const adapter = adapters.find((candidate) => candidate.id === id);
    if (!adapter) return [`En ${format}: el motor no tiene la capacidad ${id}.`];
    return adapter.formats.includes(format) ? [] : [`En ${format}: ${id} solo está para ${adapter.formats.join(', ')}.`];
  });
}

/** Lee las entradas de todas las fuentes, cada una con la fuente que la trajo. */
function readAll(sources: readonly CatalogSource[]) {
  return sources.flatMap((source) => source.entries().map((file) => ({ source, ...readEntry(file) })));
}

/**
 * El catálogo con lo que el motor puede ejecutar de cada entrada. Una entrada mal declarada, con identificador
 * repetido, sin su ejemplo o con parámetros inválidos no se ofrece en ningún formato; las demás, en los formatos
 * donde el motor tiene todas sus capacidades. `reasons` explica cada formato que no se ofrece.
 */
export function catalog(sources: readonly CatalogSource[], adapters: readonly CapabilityAdapter[]): CatalogOption[] {
  const read = readAll(sources);
  return read.map(({ source, entry: declared, problems }) => {
    // Lo que piden sus adaptadores también lo pide la opción, aunque la entrada no lo declare.
    const needed = declared.capabilities.flatMap((id) => adapters.find((adapter) => adapter.id === id)?.resources ?? []);
    const entry = { ...declared, resources: [...new Set([...declared.resources, ...needed])] };
    const copies = read.filter((other) => other.entry.id && other.entry.id === entry.id).map((other) => other.entry.path);
    const reasons = [
      ...problems,
      ...(copies.length > 1 ? [`El identificador ${entry.id} se repite en ${copies.join(' y ')}: ninguna se ofrece hasta que quede una.`] : []),
      ...(EXAMPLE.test(entry.example) && !source.file(entry.path, entry.example) ? [`No está el ejemplo ${entry.example} junto a la entrada.`] : []),
      ...parameterProblems(entry, adapters),
    ];
    if (reasons.length) return { ...entry, executable: [], reasons };
    const executable = (entry.formats as Format[]).filter((format) => {
      const why = formatProblems(entry, format, adapters);
      reasons.push(...why);
      return !why.length;
    });
    return { ...entry, executable, reasons };
  });
}

/** Por qué un plan de `format` no puede usar las opciones `ids`; vacío si el motor las ejecuta todas. */
export function choiceProblems(options: readonly CatalogOption[], format: Format, ids: readonly string[]): string[] {
  return ids.flatMap((id) => {
    const option = options.find((candidate) => candidate.id === id);
    if (!option) return [`${id} no está en el catálogo.`];
    if (option.executable.includes(format)) return [];
    const why = option.reasons.filter((reason) => !reason.startsWith('En ') || reason.startsWith(`En ${format}:`));
    return [`${id} no se ejecuta en ${format}. ${why.join(' ') || `No admite ${format}.`}`];
  });
}

/** El ejemplo local de la entrada `id`, si es la única con ese identificador; null si no hay. */
export function catalogExample(sources: readonly CatalogSource[], id: string): { name: string; content: Buffer } | null {
  const matches = readAll(sources).filter(({ entry }) => entry.id === id);
  if (matches.length !== 1) return null;
  const [{ source, entry }] = matches;
  const content = EXAMPLE.test(entry.example) ? source.file(entry.path, entry.example) : null;
  return content ? { name: entry.example, content } : null;
}
