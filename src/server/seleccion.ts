// La selección de skills de una pieza de video (ADR 0004). Cada función se resuelve con la prioridad: excepción de
// la pieza, red y formato, perfil y, si nadie decidió, la elección del productor según la idea. Un desactivado
// explícito gana a lo heredado; automático solo toma opciones que el motor ejecuta en el formato; una opción fija
// que no se ejecuta dice por qué y frena la aprobación. Al aprobar, la selección queda en el plan con la versión,
// los parámetros y las instrucciones de cada opción: un cambio del catálogo no altera lo aprobado.

import { catalog, choiceProblems } from './catalogo.ts';
import type { Context } from './context.ts';
import {
  type CatalogOption,
  type Item,
  isSkillMode,
  type Network,
  NETWORK_LABEL,
  NETWORKS,
  type ProfileSkillPreferences,
  SKILL_CATEGORIES,
  SKILL_FORMATS,
  type SkillCategory,
  type SkillChoice,
  type SkillFormat,
  type SkillMode,
  type SkillPreferences,
  type SkillProposal,
  type SkillSource,
  skillFormat,
} from './domain.ts';

const CATEGORIES = Object.keys(SKILL_CATEGORIES) as SkillCategory[];
const label = (category: SkillCategory) => SKILL_CATEGORIES[category].toLowerCase();
const fixed = (mode: SkillMode): string | null => (mode.startsWith('fijo:') ? mode.slice('fijo:'.length) : null);
const modeLabel = (mode: SkillMode) => fixed(mode) ?? (mode === 'automatico' ? 'automático' : 'desactivado');

/** Lo que dicen los niveles sobre las funciones de una pieza: la pieza, cada una de sus redes y el perfil dueño. */
export type SkillLevels = {
  piece: SkillPreferences;
  networks: Partial<Record<Network, SkillPreferences>>;
  profile: SkillPreferences;
};

type Decision = { mode: SkillMode; source: SkillSource; where: string; conflict?: string };

/**
 * El modo que manda en la función y quién lo puso. Cada red de la pieza hereda del perfil lo que no dice; si las
 * redes terminan pidiendo distinto, no hay una salida común y la persona decide en la pieza.
 */
function decide(category: SkillCategory, levels: SkillLevels): Decision {
  const piece = levels.piece[category];
  if (piece) return { mode: piece, source: 'pieza', where: 'en la pieza' };
  const profile = levels.profile[category];
  const networks = Object.entries(levels.networks) as [Network, SkillPreferences][];
  const said = networks.filter(([, preferences]) => preferences[category]);
  if (said.length) {
    const effective = networks.map(([network, preferences]) => [network, preferences[category] ?? profile ?? 'automatico'] as const);
    const where = `en ${said.map(([network]) => NETWORK_LABEL[network]).join(' y ')}`;
    if (new Set(effective.map(([, mode]) => mode)).size === 1) return { mode: effective[0][1], source: 'red', where };
    const asked = effective.map(([network, mode]) => `${NETWORK_LABEL[network]} pide ${modeLabel(mode)}`).join(' y ');
    return { mode: effective[0][1], source: 'red', where, conflict: `Las redes de la pieza piden distinto: ${asked}. Decide la función en la pieza.` };
  }
  if (profile) return { mode: profile, source: 'perfil', where: 'en el perfil' };
  return { mode: 'automatico', source: 'productor', where: '' };
}

/** La función resuelta con una opción del catálogo, con su versión, parámetros e instrucciones de ahora. */
const withOption = (choice: SkillChoice, option: CatalogOption, reason: string): SkillChoice => ({
  ...choice,
  option: option.id,
  version: option.version,
  parameters: { ...option.parameters },
  instructions: option.instructions,
  reason,
});

/**
 * Resuelve cada función de una pieza de `format` con sus niveles y lo que propuso el productor. Es puro: la misma
 * entrada da siempre la misma selección.
 */
export function resolveSkills(input: {
  format: SkillFormat;
  options: readonly CatalogOption[];
  levels: SkillLevels;
  proposals: Partial<Record<SkillCategory, SkillProposal>>;
}): SkillChoice[] {
  const { format, options, levels, proposals } = input;
  return CATEGORIES.map((category) => {
    const { mode, source, where, conflict } = decide(category, levels);
    const base: SkillChoice = { category, mode, source, option: null, version: '', parameters: {}, instructions: '', reason: '', problem: null };
    if (conflict) return { ...base, reason: conflict, problem: conflict };
    if (mode === 'desactivado') return { ...base, reason: `Desactivada ${where}: la pieza va sin ${label(category)}.` };
    const id = fixed(mode);
    if (id) {
      const option = options.find((candidate) => candidate.id === id);
      const problems = option && option.category !== category
        ? [`${id} es de ${label(option.category as SkillCategory)}, no de ${label(category)}.`]
        : choiceProblems(options, format, [id]);
      if (!option || problems.length) {
        return { ...base, option: id, version: option?.version ?? '', reason: `Fijada ${where}.`, problem: problems.join(' ') };
      }
      return withOption(base, option, `Fijada ${where}.`);
    }
    const executable = options.filter((option) => option.category === category && option.executable.includes(format));
    if (!executable.length) return { ...base, reason: `Ninguna opción de ${label(category)} se ejecuta en ${format}: la función queda fuera.` };
    const proposal = proposals[category];
    const option = executable.find((candidate) => candidate.id === proposal?.option);
    const automatic = source === 'productor' ? 'Claude la eligió según la idea' : `Automático ${where}: Claude la eligió según la idea`;
    if (!option || !proposal) {
      return { ...base, reason: `Claude no eligió entre ${executable.map((candidate) => candidate.id).join(', ')}: fija una opción o vuelve a preproducir.` };
    }
    return withOption(base, option, `${automatic}. ${proposal.reason}`);
  });
}

/** Las opciones que el productor puede elegir en automático, por función: solo las que el motor ejecuta en el formato. */
export function automaticMenu(options: readonly CatalogOption[], format: SkillFormat): Partial<Record<SkillCategory, CatalogOption[]>> {
  return Object.fromEntries(
    CATEGORIES.map((category) => [category, options.filter((option) => option.category === category && option.executable.includes(format))])
      .filter(([, executable]) => executable.length),
  );
}

/** Las propuestas del productor que valen: una opción de su menú por función, con un motivo. */
export function validProposals(answer: unknown, menu: Partial<Record<SkillCategory, CatalogOption[]>>): Partial<Record<SkillCategory, SkillProposal>> {
  const given = (answer && typeof answer === 'object' ? answer : {}) as Record<string, { option?: unknown; reason?: unknown } | undefined>;
  return Object.fromEntries(
    Object.entries(menu).flatMap(([category, executable]) => {
      const { option, reason } = given[category] ?? {};
      return typeof option === 'string' && typeof reason === 'string' && reason.trim() && executable?.some((candidate) => candidate.id === option)
        ? [[category, { option, reason: reason.trim() }]]
        : [];
    }),
  );
}

/** Las opciones del catálogo como el motor las ejecuta ahora. */
export const catalogOptions = (ctx: Pick<Context, 'catalog' | 'capabilities'>): CatalogOption[] => catalog(ctx.catalog, ctx.capabilities);

type SelectionContext = Pick<Context, 'store' | 'catalog' | 'capabilities'>;

/** Las skills de la pieza resueltas ahora, con las preferencias de su perfil y sus redes; null si no es de video. */
export function resolvePiece(ctx: SelectionContext, item: Item): SkillChoice[] | null {
  const format = skillFormat(item);
  if (!format) return null;
  const preferences = ctx.store.getSkillPreferences(item.profile_id);
  const networks = [...new Set(ctx.store.listPublications(item.id).map((publication) => publication.network))];
  return resolveSkills({
    format,
    options: catalogOptions(ctx),
    levels: {
      piece: item.skill_overrides,
      networks: Object.fromEntries(networks.map((network) => [network, preferences.networks[network]?.[format] ?? {}])),
      profile: preferences.formats[format] ?? {},
    },
    proposals: item.spec?.skill_proposals ?? {},
  });
}

/** Las skills que muestra la pieza: las aprobadas si ya se aprobó; si no, como quedarían al aprobar. */
export function pieceSkills(ctx: SelectionContext, item: Item): SkillChoice[] | null {
  return item.approved_at ? (item.spec?.skills ?? null) : resolvePiece(ctx, item);
}

/** Por qué la selección no se puede aprobar, una línea por función. */
export const selectionProblems = (choices: SkillChoice[] | null): string[] =>
  (choices ?? []).flatMap((choice) => (choice.problem ? [`${SKILL_CATEGORIES[choice.category]}: ${choice.problem}`] : []));

/** Lo que el modo dice de la función, para el historial. */
export const describeMode = (category: SkillCategory, mode: SkillMode | null): string =>
  `${SKILL_CATEGORIES[category]}: ${mode ? modeLabel(mode) : 'hereda'}`;

/**
 * Las preferencias de una función que la persona pide, o el motivo por el que no valen: una función del catálogo y
 * un modo; una opción fija tiene que existir en el catálogo y ser de esa función. Si el motor no la ejecuta se
 * acepta igual y la pieza lo explica antes de aprobar.
 */
export function modeProblem(options: readonly CatalogOption[], category: unknown, mode: unknown): string | null {
  if (typeof category !== 'string' || !(category in SKILL_CATEGORIES)) return `La función es una de ${CATEGORIES.join(', ')}.`;
  if (mode === null) return null;
  if (!isSkillMode(mode)) return 'El modo es automatico, desactivado o fijo:<opción>.';
  const id = fixed(mode);
  if (!id) return null;
  const option = options.find((candidate) => candidate.id === id);
  if (!option) return `${id} no está en el catálogo.`;
  return option.category === category ? null : `${id} es de ${label(option.category as SkillCategory)}, no de ${label(category as SkillCategory)}.`;
}

/** Las preferencias del perfil que manda la persona, validadas función por función; o el primer motivo que falla. */
export function parsePreferences(options: readonly CatalogOption[], input: unknown): ProfileSkillPreferences | string {
  const body = (input && typeof input === 'object' ? input : {}) as { formats?: unknown; networks?: unknown };
  const level = (raw: unknown, where: string): SkillPreferences | string => {
    if (raw === undefined) return {};
    if (!raw || typeof raw !== 'object') return `${where}: se esperan funciones con su modo.`;
    for (const [category, mode] of Object.entries(raw)) {
      const problem = modeProblem(options, category, mode);
      if (problem) return `${where}: ${problem}`;
    }
    return raw as SkillPreferences;
  };
  const byFormat = (raw: unknown, where: string): Partial<Record<SkillFormat, SkillPreferences>> | string => {
    if (raw === undefined) return {};
    if (!raw || typeof raw !== 'object') return `${where}: se espera un objeto por formato.`;
    const result: Partial<Record<SkillFormat, SkillPreferences>> = {};
    for (const [format, preferences] of Object.entries(raw)) {
      if (!(SKILL_FORMATS as readonly string[]).includes(format)) return `${where}: ${format} no tiene skills de video; son ${SKILL_FORMATS.join(', ')}.`;
      const parsed = level(preferences, `${where} ${format}`);
      if (typeof parsed === 'string') return parsed;
      result[format as SkillFormat] = parsed;
    }
    return result;
  };
  const formats = byFormat(body.formats, 'Perfil');
  if (typeof formats === 'string') return formats;
  if (body.networks !== undefined && (!body.networks || typeof body.networks !== 'object')) return 'Redes: se espera un objeto por red.';
  const networks: ProfileSkillPreferences['networks'] = {};
  for (const [network, raw] of Object.entries(body.networks ?? {})) {
    if (!(NETWORKS as readonly string[]).includes(network)) return `${network} no es una red; son ${NETWORKS.join(', ')}.`;
    const parsed = byFormat(raw, NETWORK_LABEL[network as Network]);
    if (typeof parsed === 'string') return parsed;
    networks[network as Network] = parsed;
  }
  return { formats, networks };
}

/**
 * Las skills aprobadas como las recibe el agente: las instrucciones de cada opción elegida, con su versión y sus
 * parámetros, y las funciones que quedan fuera. Solo llega al agente lo elegido; nadie vuelve a elegir.
 */
export function skillsBrief(choices: readonly SkillChoice[]): string {
  if (!choices.length) return '';
  const chosen = choices.filter((choice) => choice.option);
  const off = choices.filter((choice) => !choice.option).map((choice) => SKILL_CATEGORIES[choice.category]);
  return [
    'Skills de video aprobadas en la preproducción, una por función. Aplícalas tal cual: no elijas otras.',
    ...chosen.map((choice) => {
      const parameters = Object.entries(choice.parameters).map(([key, value]) => `${key}: ${value}`);
      return [
        `<skill nombre="${choice.option}" funcion="${choice.category}" version="${choice.version}">`,
        choice.instructions,
        parameters.length ? `Parámetros: ${parameters.join('; ')}` : '',
        '</skill>',
      ].filter(Boolean).join('\n');
    }),
    off.length ? `Funciones fuera de esta pieza: ${off.join(', ')}. No las uses ni les reserves espacio.` : '',
  ].filter(Boolean).join('\n\n');
}
