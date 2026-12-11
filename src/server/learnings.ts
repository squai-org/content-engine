// Aprendizajes: el revisor los propone al aplicar ajustes y una persona decide si se aprueban,
// con qué alcance, o si se promueven a una base o skill. Solo los aprobados llegan a los prompts.
import type { Context } from './context.ts';
import {
  FORMATS,
  isFormat,
  type Item,
  LEARNING_SCOPES,
  type Learning,
  type LearningScope,
  type LearningStatus,
  withoutAccents,
} from './domain.ts';
import type { LearningPatch } from './db.ts';
import { extractFigures } from './figures.ts';

/** La base de antes, donde el revisor escribía los aprendizajes sin aprobación. */
export const LEGACY_LEARNINGS = 'aprendizajes.md';

type Ctx = Pick<Context, 'store' | 'workspace' | 'config'>;

/** Un error de una acción sobre un aprendizaje, con lo que la vista necesita para ofrecer salida. */
export class LearningError extends Error {
  readonly code: 400 | 404 | 409;
  readonly details: { reason?: 'duplicado' | 'tope'; duplicate?: Learning };

  constructor(message: string, code: 400 | 404 | 409, details: LearningError['details'] = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

const GLOBAL: LearningScope = { kind: 'global', value: '' };

function clean(text: unknown): string {
  return String(text ?? '').trim().replace(/\s+/g, ' ');
}

/**
 * A qué llega un aprendizaje: una pieza, o el perfil para el que planea el planner (sin formato ni
 * servicio, así que solo le llegan los globales).
 */
export type Target = Pick<Item, 'profile_id'> & Partial<Pick<Item, 'format' | 'service'>>;

/** Si el aprendizaje llega al perfil: no tiene perfiles (llega a todos) o el perfil es uno de ellos. */
export function reaches(learning: Pick<Learning, 'profiles'>, profile: string): boolean {
  return !learning.profiles.length || learning.profiles.includes(profile);
}

/** Si el aprendizaje aplica: llega al perfil de la pieza y su alcance la cubre. */
export function applies(learning: Pick<Learning, 'scope' | 'profiles'>, target: Target): boolean {
  if (!reaches(learning, target.profile_id)) return false;
  const { scope } = learning;
  if (scope.kind === 'global') return true;
  return scope.kind === 'formato' ? scope.value === target.format : scope.value === target.service;
}

/** Las palabras con contenido de un texto, sin tildes ni mayúsculas. */
function words(text: string): Set<string> {
  const plain = withoutAccents(text).toLowerCase();
  return new Set(plain.match(/\p{L}{4,}/gu) ?? []);
}

/** Dos aprendizajes dicen lo mismo si comparten la mayoría de sus palabras con contenido. */
export function similar(a: string, b: string): boolean {
  const left = words(a);
  const right = words(b);
  if (!left.size || !right.size) return clean(a).toLowerCase() === clean(b).toLowerCase();
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared / (left.size + right.size - shared) >= 0.6;
}

/** Los aprendizajes de la base de antes: una regla por línea de lista. */
export function legacyLearnings(markdown: string): string[] {
  const lines = markdown.split('\n').flatMap((line) => {
    const match = /^\s*[-*]\s+(.+)$/.exec(line);
    return match ? [clean(match[1])] : [];
  });
  return [...new Set(lines.filter(Boolean))];
}

/** El alcance que sugiere el revisor, completado con el formato o el servicio de la pieza. */
export function suggestedScope(kind: unknown, item: Pick<Item, 'format' | 'service'>): LearningScope {
  if (kind === 'formato') return { kind, value: item.format };
  if (kind === 'servicio' && item.service) return { kind, value: item.service };
  return GLOBAL;
}

/**
 * Deja pendiente lo que propone el revisor al aplicar ajustes, sugerido para el perfil de la pieza;
 * vacío no propone nada.
 */
export function propose(ctx: Pick<Context, 'store'>, item: Item, text: string, scopeKind: unknown): Learning | null {
  const value = clean(text);
  if (!value) return null;
  return ctx.store.addLearning({
    text: value,
    scope: suggestedScope(scopeKind, item),
    profiles: [item.profile_id],
    status: 'pendiente',
    item_id: item.id,
  });
}

/** Los textos de los aprendizajes aprobados que aplican a la pieza o al perfil, del más viejo al más nuevo. */
export function forTarget(store: Pick<Context['store'], 'listLearnings'>, target: Target): string[] {
  return store
    .listLearnings('aprobado')
    .filter((learning) => applies(learning, target))
    .map((learning) => learning.text)
    .reverse();
}

/** Importa una sola vez los aprendizajes de la base de antes como aprobados globales. */
export function importLegacy(ctx: Pick<Context, 'store' | 'workspace'>): number {
  return ctx.store.importLegacyLearnings(legacyLearnings(ctx.workspace.read('bases', LEGACY_LEARNINGS) ?? ''));
}

function find(ctx: Ctx, id: number, statuses: LearningStatus[]): Learning {
  const learning = ctx.store.getLearning(id);
  if (!learning) throw new LearningError('No existe ese aprendizaje.', 404);
  if (!statuses.includes(learning.status)) {
    throw new LearningError(`El aprendizaje está ${learning.status}: solo se puede si está ${statuses.join(' o ')}.`, 409);
  }
  return learning;
}

/** El texto de un aprendizaje que se aprueba: no vacío y sin cifras, que van en las bases o en la ficha. */
function approvable(text: unknown): string {
  const value = clean(text);
  if (!value) throw new LearningError('Escribe el aprendizaje.', 400);
  const figures = extractFigures(value);
  if (figures.length) {
    throw new LearningError(
      `El aprendizaje tiene cifras (${figures.map((figure) => `"${figure.text}"`).join(', ')}): las cifras van en las bases o en la ficha del servicio, no en un aprendizaje.`,
      400,
    );
  }
  return value;
}

function scopeOf(ctx: Ctx, kind: unknown, value: unknown): LearningScope {
  const text = clean(value);
  if (kind === 'global') return GLOBAL;
  if (kind === 'formato' && isFormat(text)) return { kind, value: text };
  if (kind === 'servicio' && ctx.workspace.taxonomy().services.includes(text)) return { kind, value: text };
  throw new LearningError(
    `Alcance inválido: ${LEARNING_SCOPES.join(', ')}; el formato es uno de ${FORMATS.join(', ')} y el servicio, uno de la taxonomía.`,
    400,
  );
}

/** Los perfiles a los que se restringe un aprendizaje: una lista de perfiles que existen, sin repetir. */
function profilesOf(ctx: Pick<Context, 'store'>, value: unknown): string[] {
  if (!Array.isArray(value)) throw new LearningError('Los perfiles van en una lista; vacía, el aprendizaje llega a todos.', 400);
  const ids = [...new Set(value.map((id) => String(id)))];
  const missing = ids.filter((id) => !ctx.store.getProfile(id));
  if (missing.length) throw new LearningError(`No existe el perfil ${missing.join(', ')}.`, 400);
  return ids;
}

export type Approval = {
  scope?: unknown;
  value?: unknown;
  /** Los perfiles a los que se restringe; si falta, los sugeridos. Vacío, llega a todos. */
  profiles?: unknown;
  /** El texto editado; si falta, el propuesto. Al fusionar, el texto que queda en el aprobado. */
  text?: unknown;
  /** Fusiona con este aprendizaje aprobado en vez de sumar uno. */
  merge?: unknown;
  /** Aprueba aunque se parezca a uno aprobado. */
  ignoreDuplicate?: unknown;
};

/**
 * Aprueba un pendiente con el alcance elegido. Rechaza cifras; si se parece a uno aprobado, ofrece
 * fusionarlo; si ya hay `learningsLimit` activos, pide promover o archivar uno.
 */
export function approve(ctx: Ctx, id: number, input: Approval): Learning {
  const learning = find(ctx, id, ['pendiente']);
  if (input.merge != null) {
    const target = find(ctx, Number(input.merge), ['aprobado']);
    const text = approvable(input.text ?? target.text);
    ctx.store.updateLearning(target.id, { text });
    return ctx.store.updateLearning(learning.id, { status: 'fusionado', merged_into: target.id });
  }
  const text = approvable(input.text ?? learning.text);
  const scope = scopeOf(ctx, input.scope, input.value);
  const profiles = input.profiles === undefined ? learning.profiles : profilesOf(ctx, input.profiles);
  const active = ctx.store.listLearnings('aprobado');
  const duplicate = input.ignoreDuplicate ? undefined : active.find((other) => similar(other.text, text));
  if (duplicate) {
    throw new LearningError('Se parece a un aprendizaje aprobado: fusiónalos o apruébalo aparte.', 409, {
      reason: 'duplicado',
      duplicate,
    });
  }
  if (active.length >= ctx.config.learningsLimit) {
    throw new LearningError(
      `Ya hay ${active.length} aprendizajes activos, el tope: promueve o archiva uno antes de aprobar otro.`,
      409,
      { reason: 'tope' },
    );
  }
  return ctx.store.updateLearning(learning.id, { status: 'aprobado', text, scope, profiles });
}

export type Change = { text?: unknown; profiles?: unknown };

/**
 * Cambia el texto o los perfiles de un pendiente o de un aprobado; el texto de un aprobado tampoco
 * admite cifras.
 */
export function edit(ctx: Ctx, id: number, change: Change): Learning {
  const learning = find(ctx, id, ['pendiente', 'aprobado']);
  const patch: LearningPatch = {};
  if (change.text !== undefined) {
    const value = learning.status === 'aprobado' ? approvable(change.text) : clean(change.text);
    if (!value) throw new LearningError('Escribe el aprendizaje.', 400);
    patch.text = value;
  }
  if (change.profiles !== undefined) patch.profiles = profilesOf(ctx, change.profiles);
  return ctx.store.updateLearning(learning.id, patch);
}

export function discard(ctx: Ctx, id: number): Learning {
  return ctx.store.updateLearning(find(ctx, id, ['pendiente']).id, { status: 'descartado' });
}

export function archive(ctx: Ctx, id: number): Learning {
  return ctx.store.updateLearning(find(ctx, id, ['aprobado']).id, { status: 'archivado' });
}

/**
 * Pasa un aprobado a una base o skill existente: agrega su texto al final, con versión de origen
 * `aprendizaje`, y deja de inyectarse.
 */
export function promote(ctx: Ctx, id: number, target: { kind?: unknown; name?: unknown }): Learning {
  const learning = find(ctx, id, ['aprobado']);
  const kind = target.kind;
  const name = String(target.name ?? '');
  if ((kind !== 'bases' && kind !== 'skills') || name === LEGACY_LEARNINGS) {
    throw new LearningError('Se promueve a una base o a una skill.', 400);
  }
  const current = ctx.workspace.read(kind, name);
  if (current === null) throw new LearningError(`No existe ${kind}/${name}.`, 404);
  ctx.workspace.write(kind, name, `${current.trimEnd()}\n\n- ${learning.text}\n`, 'aprendizaje');
  return ctx.store.updateLearning(learning.id, { status: 'promovido', promoted_to: `${kind}/${name}` });
}
