// La selección de skills de una pieza de video (ADR 0004). Cada función se resuelve con la prioridad: excepción de
// la pieza, red y formato, perfil y, si nadie decidió, la elección del productor según la idea. Un desactivado
// explícito gana a lo heredado; automático solo toma opciones que el motor ejecuta en el formato; una opción fija
// que no se ejecuta dice por qué y frena la aprobación. Al aprobar, la selección queda en el plan con la versión,
// los parámetros y las instrucciones de cada opción: un cambio del catálogo no altera lo aprobado.

import { perfilDePieza, type PiezaContext } from './insumos.ts';
import { catalog, choiceProblems } from './catalogo.ts';
import type { Context } from './context.ts';
import { effectFiles } from './sounds.ts';
import { withParameters } from './valores.ts';
import {
  CAPTION_STYLES,
  type CaptionRules,
  captionRules,
  type CaptionStyle,
  type CatalogOption,
  type Item,
  isSkillMode,
  type Network,
  NETWORK_LABEL,
  NETWORKS,
  type ProfileSkillPreferences,
  SKILL_CATEGORIES,
  SISTEMA_DE_VIDEO,
  SKILL_FORMATS,
  SKILL_RESOURCES,
  type SkillCategory,
  type SkillChoice,
  type SkillFormat,
  type SkillMode,
  type SkillPreferences,
  type SkillProposal,
  type SkillResource,
  type SkillSource,
  skillFormat,
  takesVoice,
  type Values,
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
  capabilities: [...option.capabilities],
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
  /** Los recursos que pide la opción y la pieza no tiene, ya en palabras; sin esto, ninguno falta. */
  missing?: (option: CatalogOption) => string[];
}): SkillChoice[] {
  const { format, options, levels, proposals, missing = () => [] } = input;
  const lacking = (option: CatalogOption) => {
    const absent = missing(option);
    return absent.length ? `Falta ${absent.join(' y ')} para ${option.id}.` : '';
  };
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
      // Antes del render: una opción fija que pide un recurso que la pieza no tiene frena la aprobación con el motivo.
      const absent = lacking(option);
      if (absent) return { ...base, option: id, version: option.version, reason: `Fijada ${where}.`, problem: `${absent} Agrégalo o elige otra opción.` };
      return withOption(base, option, `Fijada ${where}.`);
    }
    const executable = options.filter((option) => !option.manual && option.category === category && option.executable.includes(format));
    if (!executable.length) {
      const manual = options.some(option => option.manual && option.category === category && option.executable.includes(format));
      return { ...base, reason: manual
        ? `Elige una opción fija de ${label(category)} para activarla en ${format}.`
        : `Ninguna opción de ${label(category)} se ejecuta en ${format}: la función queda fuera.` };
    }
    const proposal = proposals[category];
    const option = executable.find((candidate) => candidate.id === proposal?.option);
    const automatic = source === 'productor' ? 'Claude la eligió según la idea' : `Automático ${where}: Claude la eligió según la idea`;
    if (!option || !proposal) {
      return { ...base, reason: `Claude no eligió entre ${executable.map((candidate) => candidate.id).join(', ')}: fija una opción o vuelve a preproducir.` };
    }
    // En automático solo vale lo realizable: sin el recurso, la función queda fuera y la pieza dice qué falta.
    const absent = lacking(option);
    if (absent) return { ...base, reason: `${absent} La función queda fuera.` };
    return withOption(base, option, `${automatic}. ${proposal.reason}`);
  });
}

/** Las opciones que el productor puede elegir en automático, por función: solo las que el motor ejecuta en el formato. */
export function automaticMenu(options: readonly CatalogOption[], format: SkillFormat): Partial<Record<SkillCategory, CatalogOption[]>> {
  return Object.fromEntries(
    CATEGORIES.map((category) => [category, options.filter((option) => !option.manual && option.category === category && option.executable.includes(format))])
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

type SelectionContext = Pick<Context, 'store' | 'catalog' | 'capabilities' | 'workspace' | 'config'>;

const LOCKUP = /<template\b[^>]*\bid="lockup"[^>]*>(?:(?!<\/template>)[\s\S])*?<svg\b/i;

/**
 * Si la pieza tiene el recurso: el logo en la biblioteca de componentes de su perfil, música o efectos en la
 * biblioteca de sonidos, una voz con tiempos por palabra (el video grabado la trae; el motion, solo con voz en off).
 */
function hasResource(ctx: SelectionContext, item: Item, resource: SkillResource): boolean {
  if (resource === 'voz') return item.format !== 'motion' || takesVoice(item);
  if (resource === 'musica') return ctx.store.listMusic().length > 0;
  if (resource === 'efectos') return effectFiles(ctx).size > 0;
  try {
    const profile = perfilDePieza(ctx, item);
    const template = profile.pickTemplate(item.spec?.template ?? '', { format: 'reel', footage: true });
    return LOCKUP.test(profile.read('templates', template.name) ?? '');
  } catch {
    return false;
  }
}

/** Los recursos que pide la opción y la pieza no tiene, en palabras. */
const missingResources = (ctx: SelectionContext, item: Item) => (option: CatalogOption): string[] =>
  option.resources.filter((resource): resource is SkillResource => resource in SKILL_RESOURCES && !hasResource(ctx, item, resource as SkillResource))
    .map((resource) => SKILL_RESOURCES[resource]);

/** Las skills de la pieza resueltas ahora, con las preferencias de su perfil y sus redes; null si no es de video. */
export function resolvePiece(ctx: SelectionContext, item: Item): SkillChoice[] | null {
  const format = skillFormat(item);
  if (!format) return null;
  const preferences = ctx.store.getSkillPreferences(item.profile_id);
  const networks = [...new Set(ctx.store.listPublications(item.id).map((publication) => publication.network))];
  const options = catalogOptions(ctx);
  // Sin catálogo (antes de la actualización o al revertirla) se conserva el flujo anterior.
  // Una excepción explícita o una opción fija que desapareció sí debe resolverse.
  if (!options.length && !Object.keys(item.skill_overrides).length && !preferences.formats[format]
      && !networks.some(network => preferences.networks[network]?.[format])) return null;
  return resolveSkills({
    format,
    options,
    levels: {
      piece: item.skill_overrides,
      networks: Object.fromEntries(networks.map((network) => [network, preferences.networks[network]?.[format] ?? {}])),
      profile: preferences.formats[format] ?? {},
    },
    proposals: item.spec?.skill_proposals ?? {},
    missing: missingResources(ctx, item),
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

/**
 * Lo que el motor usa de la selección de una pieza: qué funciones lleva y con qué valores. Una función va si su
 * selección tiene una opción; sus parámetros mandan sobre el sistema de video del perfil. `captions` es el estilo con
 * que se dibujan los subtítulos, o null si la pieza va sin ellos. Si no hay selección (una pieza que no es de video o
 * un contexto sin catálogo, como el set de regresión) van todas menos la cámara, con los valores del perfil y
 * subtítulos karaoke.
 */
export type VideoSelection = {
  on(category: SkillCategory): boolean;
  values: Values;
  captions: CaptionStyle | null;
  motion?: import('./motion.ts').MotionStyle;
};

/** El estilo que dibuja una opción de subtítulos: el de su primera capacidad que dibuja subtítulos. */
const captionStyle = ({ capabilities = ['subtitulos-karaoke'] }: SkillChoice): CaptionStyle | null =>
  capabilities.map((id) => CAPTION_STYLES[id as keyof typeof CAPTION_STYLES]).find(Boolean) ?? null;

export function selectionOf(choices: readonly SkillChoice[] | null, profile: Values): VideoSelection {
  if (!choices) return {
    // El flujo anterior al catálogo no tenía cámara: el video queda con su encuadre.
    on: (category) => category !== 'camara',
    values: withParameters(SISTEMA_DE_VIDEO, profile, { 'graficos.minimos': '1', 'graficos.cierre.logo': 'sí' }, 'video anterior'),
    captions: 'karaoke',
  };
  const active = choices.filter((choice): choice is SkillChoice & { option: string } => Boolean(choice.option) && !choice.problem);
  const subtitles = active.find((choice) => choice.category === 'subtitulos');
  const uses = (category: SkillCategory, id: string) => active.some(choice => choice.category === category && choice.capabilities?.includes(id));
  return {
    motion: {
      panels: uses('composicion', 'paneles-comparativos'),
      wipe: uses('transiciones', 'barrido-doble'),
      kinetic: uses('animaciones', 'entrada-por-palabras'),
    },
    on: (category) => active.some((choice) => choice.category === category),
    values: active.reduce((values, choice) => withParameters(SISTEMA_DE_VIDEO, values, choice.parameters, choice.option), profile),
    captions: subtitles ? captionStyle(subtitles) : null,
  };
}

/** Las reglas con que se segmentan y dibujan los subtítulos de la selección; null si la pieza va sin ellos. */
export const selectionCaptions = ({ captions, values }: VideoSelection): CaptionRules | null =>
  captions ? captionRules(values, captions) : null;

type PieceContext = PiezaContext & Partial<Pick<Context, 'catalog' | 'capabilities'>> & { store?: object };

/**
 * Las skills con que se trabaja la pieza: las aprobadas si ya se aprobó; si no, como quedarían al aprobar. Una pieza
 * aprobada antes de elegir skills se resuelve con las preferencias de ahora. Null si no es de video o si el contexto
 * no tiene catálogo ni preferencias (el set de regresión).
 */
export function pieceChoices(ctx: PieceContext, item: Item): SkillChoice[] | null {
  const resolvable = ctx.catalog && ctx.capabilities && ctx.store && 'getSkillPreferences' in ctx.store;
  return item.spec?.skills ?? (resolvable ? resolvePiece(ctx as SelectionContext, item) : null);
}

/** La selección con que el motor trabaja la pieza, sobre el sistema de video de su perfil. */
export function pieceSelection(ctx: PieceContext, item: Item): VideoSelection {
  const choices = pieceChoices(ctx, item);
  const selection = selectionOf(choices, perfilDePieza(ctx, item).values(SISTEMA_DE_VIDEO));
  // Sin selección el motion sigue como antes de los estilos de subtítulos: sin ellos.
  return choices || item.format !== 'motion' ? selection : { ...selection, captions: null };
}

/**
 * El sistema de video de un perfil con las skills que fija para `format`, sin pieza: lo que usa la vista previa de una
 * plantilla. Una función en automático toma la primera opción que el motor ejecuta en el formato.
 */
export function profileSelection(ctx: SelectionContext, profile: string, format: SkillFormat): VideoSelection {
  const options = catalogOptions(ctx);
  const profileModes = ctx.store.getSkillPreferences(profile).formats[format] ?? {};
  if (!options.length && !Object.keys(profileModes).length) return selectionOf(null, ctx.workspace.profile(profile).values(SISTEMA_DE_VIDEO));
  const first = Object.fromEntries(Object.entries(automaticMenu(options, format)).map(([category, executable]) =>
    [category, { option: executable?.[0]?.id ?? '', reason: 'Vista previa.' }]));
  const choices = resolveSkills({
    format,
    options,
    levels: { piece: {}, networks: {}, profile: profileModes },
    proposals: first,
  });
  return selectionOf(choices, ctx.workspace.profile(profile).values(SISTEMA_DE_VIDEO));
}
