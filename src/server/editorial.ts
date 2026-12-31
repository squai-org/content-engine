import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import {
  EDITORIAL_LABEL,
  type EditorialBalance,
  type EditorialEntry,
  type EditorialField,
  InputError,
  type Planning,
  type ProfileIdentity,
  SQUAI,
  type Taxonomy,
  withoutAccents,
} from './domain.ts';
import type { ActionKind } from './proposals.ts';
import { serviceSheetName } from './workspace.ts';
import { INITIAL_PLANNING, LEGACY_PLANNING, SQUAI_TAXONOMY } from './workspace-updates/117-planificacion-y-taxonomia.ts';

/**
 * Recupera las listas editoriales que un perfil tenía antes como contexto opcional de su estrategia, enlaza sus servicios
 * con las fichas que ya existen (#234) y retira las listas cuando no queda nada por confirmar (#236). Es lo único que las
 * lee: aquí no se crean, y la app no tiene otro uso para ellas.
 *
 * Cada perfil tiene su registro en settings, que se guarda antes de escribir la estrategia. Con él un arranque cortado
 * se reanuda, repetir no hace nada y revertir sabe qué retirar. Un dato ya registrado nunca se vuelve a escribir.
 */

type Parts = Pick<Context, 'workspace' | 'store' | 'log' | 'now'>;
type Files = ReturnType<Context['workspace']['files']>;
/** La estrategia antes y después, y el texto exacto que se añadió. */
type Change = { before: string | null; after: string; block: string };
type Saved = Omit<EditorialBalance, 'state' | 'at'> & { state: 'en curso' | 'hecho' | 'revertido'; at: string; change: Change | null };

const STRATEGY = 'estrategia.md';
const settingKey = (profile: string) => `editorial:${profile}`;
/** Donde la app guardaba las listas de squai antes de los perfiles. */
const LEGACY_KEY = 'taxonomy';

/** Las listas que pasan a la estrategia y cómo se reconoce que ella ya trata ese tema. */
const LISTS: [Exclude<keyof Taxonomy, 'services'>, string][] = [
  ['pillars', 'pilar(?:es)?'],
  ['funnel', 'etapas?|embudo'],
  ['hooks', 'ganchos?'],
  ['situations', 'situacion(?:es)?'],
  ['ctas', 'llamadas? a la accion|ctas?'],
];

const normal = (text: string) => withoutAccents(text).toLowerCase().replace(/[^\S\n]+/g, ' ');
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Si la estrategia ya trata el tema: en un título o al empezar una línea con su nombre y dos puntos. */
const covers = (strategy: string, topic: string) =>
  new RegExp(`^(?:#+ .*\\b(?:${topic})\\b|[^\\p{L}\\n]*(?:${topic})\\b[^:\\n]{0,30}:)`, 'mu').test(normal(strategy));

function names(strategy: string, value: string): boolean {
  const phrase = new RegExp(`(?<![\\p{L}\\p{N}])${escaped(normal(value))}(?![\\p{L}\\p{N}])`, 'u');
  return normal(strategy).split('\n').some((line) => phrase.test(line));
}

const clean = (values: unknown): string[] =>
  Array.isArray(values)
    ? [...new Set(values.filter((value) => typeof value === 'string').map((value) => value.trim().replace(/\s+/g, ' ')).filter(Boolean))]
    : [];

const entry = (field: EditorialField, value: string, state: EditorialEntry['state'], reason: string): EditorialEntry => ({ field, value, state, reason });
const same = (a: Pick<EditorialEntry, 'field' | 'value'>, b: Pick<EditorialEntry, 'field' | 'value'>) => a.field === b.field && a.value === b.value;

/** La frecuencia que eligió el perfil, si no es la que trae el programa: queda anotada, pero sigue solo en la planificación. */
function frequency(planning: Planning): EditorialEntry[] {
  const slots = JSON.stringify(planning.slots);
  const factory = [INITIAL_PLANNING, LEGACY_PLANNING].some((known) => known.pieces === planning.pieces && JSON.stringify(known.slots) === slots);
  if (factory) return [];
  return [entry('frequency', `${planning.pieces} piezas por semana`, 'omitido', 'Sigue en la planificación del perfil. No crea rutinas ni mueve publicaciones.')];
}

function services(files: Files, all: string[], factory: (value: string) => boolean): EditorialEntry[] {
  const sheets = files.list('servicios');
  return all.map((value) => {
    const name = serviceSheetName(value);
    const pending = (reason: string) => entry('services', value, 'pendiente', reason);
    if (!name) return pending('El nombre no alcanza para identificar una ficha.');
    if (all.some((other) => other !== value && serviceSheetName(other) === name)) return pending(`Varios nombres apuntan a la misma ficha (${name}).`);
    if (files.read('servicios', name)?.trim()) return entry('services', value, 'migrado', 'Se reutiliza su ficha.');
    if (factory(value)) return entry('services', value, 'omitido', 'Valor de fábrica que nadie confirmó.');
    const words = `-${name.slice(0, -3)}-`;
    const near = sheets.filter((sheet) => `-${sheet.slice(0, -3)}-`.includes(words) || words.includes(`-${sheet.slice(0, -3)}-`));
    return pending(near.length ? `No tiene ficha con ese nombre. Puede ser ${near.join(' o ')}.` : 'No tiene ficha.');
  });
}

/** Las listas de antes que todavía no se retiran: las de su archivo y, en squai, las que quedaron en la base. */
function listsOf({ workspace, store }: Pick<Parts, 'workspace' | 'store'>, profile: string): { stored: Partial<Taxonomy> | null; confirmed: Partial<Taxonomy>[] } {
  const { stored, confirmed } = workspace.taxonomySource(profile);
  const legacy = profile === SQUAI.id ? store.getSetting<Partial<Taxonomy> | null>(LEGACY_KEY, null) : null;
  return { stored: stored || legacy ? { ...legacy, ...stored } : null, confirmed };
}

/** Decide qué hacer con cada dato que el registro todavía no tiene. `write` dice si aún se puede añadir a la estrategia. */
function classify(parts: Parts, profile: ProfileIdentity, strategy: string, known: EditorialEntry[], write: boolean): EditorialEntry[] {
  const { workspace, store } = parts;
  const { stored, confirmed } = listsOf(parts, profile.id);
  const taxonomy = stored ?? {};
  const isFactory = (field: keyof Taxonomy, value: string) => clean(SQUAI_TAXONOMY[field]).includes(value);
  const unconfirmed = (field: keyof Taxonomy, value: string) =>
    profile.id === SQUAI.id && isFactory(field, value) && !confirmed.some((version) => clean(version[field]).includes(value));

  const lists = LISTS.flatMap(([field, topic]) => {
    const covered = covers(strategy, topic);
    const values = clean(taxonomy[field]);
    return values.map((value) => {
      if (covered && names(strategy, value)) return entry(field, value, 'omitido', 'Ya está en la estrategia.');
      if (unconfirmed(field, value)) return entry(field, value, 'omitido', 'Valor de fábrica que nadie confirmó.');
      if (profile.id !== SQUAI.id && isFactory(field, value)) return entry(field, value, 'pendiente', 'Coincide con la configuración de ejemplo de Squai.');
      if (covered) return entry(field, value, 'pendiente', 'La estrategia ya trata este tema y no lo incluye.');
      if (!write) return entry(field, value, 'pendiente', 'Se añadió a la lista anterior después de migrar.');
      return entry(field, value, 'migrado', 'Añadido a la estrategia como ejemplo.');
    });
  });
  const found = [
    ...lists,
    // Una persona no vende servicios.
    ...services(workspace.files(profile.id), profile.type === 'persona' ? [] : clean(taxonomy.services), (value) => unconfirmed('services', value)),
    ...frequency(store.getPlanning(profile.id)),
  ];
  return found.filter((one) => !known.some((other) => same(one, other)));
}

/** Lo migrado, añadido al final de la estrategia sin tocar lo que ya decía. */
function changeFor(profile: ProfileIdentity, before: string | null, entries: EditorialEntry[]): Change | null {
  const lines = LISTS.flatMap(([field]) => {
    const values = entries.filter((one) => one.field === field && one.state === 'migrado').map(({ value }) => value);
    if (!values.length) return [];
    return [`- **${EDITORIAL_LABEL[field]}:** ${values.join('; ')}.`];
  });
  if (!lines.length) return null;
  const text = `## Referencias editoriales

Ejemplos opcionales recuperados de la configuración anterior del perfil. Se pueden usar, cambiar u omitir. Si otra lista dice algo distinto, vale este documento.

${lines.join('\n')}
`;
  const lead = before === null ? `# Estrategia de ${profile.name}\n\n` : !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  return { before, after: `${before ?? ''}${lead}${text}`, block: `${lead}${text}` };
}

/**
 * Deja el cambio en la estrategia si está como antes o a medio escribir. Si alguien la editó no la escribe, y devuelve si
 * el texto añadido sigue en ella.
 */
function write(files: Files, { before, after, block }: Change): boolean {
  const current = files.read('bases', STRATEGY);
  if (current !== after && current?.includes(block)) return true;
  if (current === null ? before !== null : !after.startsWith(current)) return false;
  files.write('bases', STRATEGY, after, 'migracion');
  return true;
}

const savedOf = ({ store }: Pick<Parts, 'store'>, profile: string) => store.getSetting<Saved | null>(settingKey(profile), null);

/** Todo lo que dicen dos copias de las listas de un perfil: una que vuelve recortada no borra lo que ya estaba guardado. */
function joined(one: Partial<Taxonomy> | null, other: Partial<Taxonomy>): Partial<Taxonomy> {
  const lists = { ...one, ...other };
  for (const key of Object.keys(lists) as (keyof Taxonomy)[]) {
    const [before, after] = [one?.[key], other[key]];
    if (Array.isArray(before) && Array.isArray(after)) lists[key] = [...new Set([...before, ...after])];
  }
  return lists;
}

/**
 * Retira las listas de un perfil ya migrado, si no queda nada por confirmar: con un pendiente siguen en su sitio. El
 * registro guarda antes todo lo que tenían, así que un corte aquí se termina en el siguiente arranque.
 */
function retire(parts: Parts, profile: string): void {
  const { workspace, store, now } = parts;
  const { stored } = listsOf(parts, profile);
  if (!stored || pending(balance(parts, profile)).length) return;
  // Unas listas sin nada que pasar a la estrategia tampoco dejaron registro.
  const saved: Saved = savedOf(parts, profile) ?? { state: 'hecho', at: now().toISOString(), original: null, entries: [], kept: false, change: null };
  store.setSetting(settingKey(profile), { ...saved, original: joined(saved.original, stored) });
  if (workspace.taxonomySource(profile).stored) workspace.writeTaxonomy(profile, null);
  if (profile === SQUAI.id) store.deleteSetting(LEGACY_KEY);
}

/** Migra un perfil o termina lo que quedó a medias, y retira sus listas. Repetirla solo anota los datos nuevos; tras una reversión empieza de cero. */
export function migrate(parts: Parts, profile: ProfileIdentity): EditorialBalance {
  recover(parts, profile);
  retire(parts, profile.id);
  return balance(parts, profile.id);
}

/** Pasa a la estrategia, y enlaza con sus fichas, lo que el registro del perfil todavía no tiene. */
function recover(parts: Parts, profile: ProfileIdentity): void {
  const { workspace, store, now } = parts;
  const files = workspace.files(profile.id);
  const save = (saved: Saved) => store.setSetting(settingKey(profile.id), saved);
  let saved = savedOf(parts, profile.id);
  if (saved?.state === 'en curso' && saved.change && write(files, saved.change)) {
    saved = { ...saved, state: 'hecho' };
    save(saved);
  }
  const done = saved?.state === 'hecho' ? saved : null;
  const { stored } = listsOf(parts, profile.id);
  const before = files.read('bases', STRATEGY);
  const entries = classify(parts, profile, before ?? '', done?.entries ?? [], !done?.change);
  if (!entries.length) return;

  const change = done?.change ?? changeFor(profile, before, entries);
  const next: Saved = {
    state: 'hecho',
    at: done?.at ?? now().toISOString(),
    original: done?.original ?? stored ?? saved?.original ?? null,
    entries: [...(done?.entries ?? []), ...entries],
    kept: false,
    change,
  };
  if (change && change !== done?.change) {
    // La versión anterior queda en el historial antes de empezar, aunque el archivo nunca lo haya tenido.
    if (before !== null) files.write('bases', STRATEGY, before, 'previa');
    save({ ...next, state: 'en curso' });
    write(files, change);
  }
  save(next);
}

/** Al arrancar: migra cada perfil por separado, salvo los revertidos. Uno que falla queda como estaba para el siguiente arranque. */
export function migrateAll(parts: Parts): void {
  for (const profile of parts.store.listProfiles()) {
    if (savedOf(parts, profile.id)?.state === 'revertido') continue;
    try {
      migrate(parts, profile);
    } catch (error) {
      parts.log.error('editorial.migracion', `No se pudo migrar ${profile.id}: ${String(error)}`);
    }
  }
}

/**
 * Retira de la estrategia solo lo que añadió la migración y devuelve las listas a su archivo, donde las busca la versión
 * anterior de la app. Los cambios posteriores de la estrategia se conservan. Esta versión no vuelve a usar esas listas.
 */
export function revert(parts: Parts, profile: ProfileIdentity): EditorialBalance {
  const interrupted = savedOf(parts, profile.id)?.state === 'en curso';
  if (interrupted) migrate(parts, profile);
  const saved = savedOf(parts, profile.id);
  if (!saved) throw new InputError('Este perfil no tiene una migración que revertir.', 409);
  if (saved.state === 'revertido') throw new InputError('La migración de este perfil ya está revertida.', 409);
  const files = parts.workspace.files(profile.id);
  const current = files.read('bases', STRATEGY);
  let kept = false;
  if (saved.change && current !== null && current !== saved.change.before) {
    const { before, after, block } = saved.change;
    if (current === after && before === null) files.remove('bases', STRATEGY);
    else if (current.includes(block)) files.write('bases', STRATEGY, current.replace(block, () => ''), 'restauracion');
    else kept = true;
  }
  if (saved.original && !parts.workspace.taxonomySource(profile.id).stored) parts.workspace.writeTaxonomy(profile.id, saved.original);
  parts.store.setSetting(settingKey(profile.id), { ...saved, state: 'revertido', kept });
  return balance(parts, profile.id);
}

/** Lo que la persona decide de un dato pendiente: la ficha con que se enlaza un servicio, o null para no usarlo. */
type Decision = Pick<EditorialEntry, 'field' | 'value'> & { sheet: string | null };

/** Resuelve datos pendientes, todos o ninguno, y con el último retira las listas. No escribe en la estrategia ni en las fichas. */
function resolve(parts: Parts, profile: string, decisions: Decision[]): void {
  const saved = savedOf(parts, profile);
  const open = pending(balance(parts, profile));
  if (!saved || !decisions.every((decision) => open.some((one) => same(one, decision)))) throw new InputError('Ese dato no está pendiente en el perfil.', 404);
  const entries = saved.entries.map((one) => {
    const decision = decisions.find((other) => same(one, other));
    if (!decision) return one;
    if (decision.sheet === null) return entry(one.field, one.value, 'omitido', 'Descartado por la persona.');
    return { ...entry(one.field, one.value, 'migrado', 'Se reutiliza su ficha.'), linked: decision.sheet };
  });
  parts.store.setSetting(settingKey(profile), { ...saved, entries });
  retire(parts, profile);
}

/** La persona decide no usar un dato pendiente. */
export function discard(parts: Parts, profile: string, { field, value }: { field?: unknown; value?: unknown }): EditorialBalance {
  resolve(parts, profile, [{ field: field as EditorialField, value: value as string, sheet: null }]);
  return balance(parts, profile);
}

/** El balance de un perfil, con lo pendiente comparado con su estrategia y sus fichas de ahora. */
export function balance({ workspace, store }: Pick<Parts, 'workspace' | 'store'>, profile: string): EditorialBalance {
  const saved = savedOf({ store }, profile);
  if (!saved) return { state: 'sin migrar', at: null, original: null, entries: [], kept: false };
  const { change: _, ...rest } = saved;
  const files = workspace.files(profile);
  const strategy = files.read('bases', STRATEGY) ?? '';
  const sheetNames = saved.entries.filter(({ field }) => field === 'services').map(({ value }) => serviceSheetName(value));
  // Un dato que la app dejó de usar sigue en el registro, y ya no hay nada que resolver con él.
  const entries = saved.entries.filter(({ field }) => field in EDITORIAL_LABEL).map((one): EditorialEntry => {
    if (one.field !== 'services') {
      return one.state === 'pendiente' && names(strategy, one.value) ? { ...one, state: 'omitido', reason: 'Ya está en la estrategia.' } : one;
    }
    const name = one.linked ?? serviceSheetName(one.value);
    const text = name && files.read('servicios', name);
    const shared = sheetNames.filter((other) => other === name).length > 1;
    if (one.state === 'omitido' || (one.state === 'pendiente' && (!text || shared))) return one;
    if (!name || !text) return { ...one, state: 'pendiente', reason: 'Su ficha ya no existe.' };
    const [last] = files.versions('servicios', name);
    return {
      ...one,
      state: 'migrado',
      reason: 'Se reutiliza su ficha.',
      sheet: {
        ref: `servicios/${name}`,
        version: last?.id ?? 0,
        origin: last?.origin ?? 'previa',
        at: last?.at ?? '',
        valid_until: [...new Set([...text.matchAll(/vigente hasta (?:el )?(\d{4}-\d{2}-\d{2})/gi)].map(([, day]) => day))].sort(),
      },
    };
  });
  return { ...rest, entries };
}

/** Lo que el perfil tiene por resolver; nada si la migración se revirtió. */
const pending = ({ state: migration, entries }: EditorialBalance) => (migration === 'revertido' ? [] : entries.filter(({ state }) => state === 'pendiente'));

/** Lo que el perfil tiene por resolver, un dato por línea. */
export const pendingText = (balance: EditorialBalance) =>
  pending(balance).map(({ field, value, reason }) => `- ${EDITORIAL_LABEL[field]}: ${value}. ${reason}`).join('\n');

export const PENDING_ACTIONS = ['enlazar', 'descartar'] as const;

function decisionOf(ctx: Context, profile: string, open: EditorialEntry[], given: unknown): Decision {
  const { campo, valor, accion, ficha } = (given ?? {}) as Record<string, unknown>;
  const found = open.find(({ field, value }) => EDITORIAL_LABEL[field] === campo && value === valor);
  if (!found) throw new InputError(`«${String(campo)}: ${String(valor)}» no está pendiente. Copia el campo y el valor de «Referencias por confirmar».`, 404);
  const { field, value } = found;
  if (accion === 'descartar') return { field, value, sheet: null };
  if (accion !== 'enlazar') throw new InputError('Di si el dato se enlaza con una ficha o se descarta.');
  if (field !== 'services') throw new InputError('Solo un servicio se enlaza con una ficha. Para usar este dato, propón añadirlo a la estrategia con `proponer_cambio`.');
  const sheet = /(?:^|:)servicios\/([^/]+)$/.exec(String(ficha))?.[1];
  if (!sheet || !ctx.workspace.files(profile).list('servicios').includes(sheet)) throw new InputError('El perfil no tiene la ficha que indicas. Usa el id que devuelve `buscar`, o crea la ficha con `proponer_cambio`.', 404);
  return { field, value, sheet };
}

/** Enlazar un servicio con su ficha o descartar lo pendiente. La estrategia y las fichas no cambian. */
export const resolvePending: ActionKind<{ profile: string; decisions: Decision[] }> = {
  prepare(ctx, profile, { datos }) {
    if (!Array.isArray(datos) || !datos.length) throw new InputError('Falta decir qué dato se resuelve.');
    const open = pending(balance(ctx, profile));
    const decisions = datos.map((given) => decisionOf(ctx, profile, open, given));
    if (decisions.some((one, index) => decisions.findIndex((other) => same(one, other)) !== index)) throw new InputError('Cada dato se resuelve una sola vez.');
    const lines = decisions.map(({ field, value, sheet }) => `${EDITORIAL_LABEL[field]}: ${value}. ${sheet ? `Usa la ficha servicios/${sheet}.` : 'Se descarta.'}`);
    return {
      payload: { profile, decisions },
      summary: {
        title: decisions.length === 1 ? `Resolver «${decisions[0].value}»` : `Resolver ${decisions.length} referencias por confirmar`,
        detail: [...lines, 'La estrategia y las fichas quedan como están.'].join('\n'),
        short: lines.join('\n'),
        confirm: 'Aplicar',
      },
    };
  },
  version(ctx, profile, { decisions }) {
    const open = pending(balance(ctx, profile));
    const files = ctx.workspace.files(profile);
    const now = decisions.map((decision) => [open.find((one) => same(one, decision)), decision.sheet && files.read('servicios', decision.sheet)]);
    return now.every(([found]) => found) ? createHash('sha256').update(JSON.stringify(now)).digest('hex').slice(0, 12) : null;
  },
  run(ctx, { profile, decisions }) {
    resolve(ctx, profile, decisions);
    return decisions.length === 1 ? 'La referencia quedó resuelta.' : 'Las referencias quedaron resueltas.';
  },
};
