// Aprendizajes: el revisor los propone al aplicar ajustes y una persona decide si se aprueban,
// con qué alcance, o si se promueven a una base o skill. Solo los aprobados llegan a los prompts.
import type { Context } from './context.ts';
import {
  FORMATS,
  isFormat,
  type Item,
  LEARNING_SCOPES,
  type ProfileIdentity,
  SQUAI,
  type Learning,
  type LearningScope,
  type LearningStatus,
} from './domain.ts';
import type { LearningPatch } from './db.ts';
import { similar } from './closeness.ts';
import { extractFigures } from './learning-figures.ts';
import { banish } from './memory.ts';
import { serviceSheetName } from './workspace.ts';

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

/** Si el aprendizaje aplica: es del perfil de la pieza y su alcance la cubre. */
export function applies(learning: Pick<Learning, 'scope' | 'profile_id'>, target: Target): boolean {
  if (learning.profile_id !== target.profile_id) return false;
  const { scope } = learning;
  if (scope.kind === 'global') return true;
  if (scope.kind === 'formato') return scope.value === target.format;
  return Boolean(target.service) && sameService(scope.value, target.service as string);
}

/** El nombre de un servicio es texto libre: dos que llevan a la misma ficha son el mismo. */
const sameService = (one: string, other: string) => one === other || (serviceSheetName(one) !== null && serviceSheetName(one) === serviceSheetName(other));

/** Los servicios de los que puede aprender un perfil: los que nombran sus piezas, los que tienen ficha y los de su lista anterior. */
export function servicesOf({ store, workspace }: Pick<Context, 'store' | 'workspace'>, profile: ProfileIdentity): string[] {
  const named = [
    ...workspace.taxonomy(profile).services,
    ...store.listItems().flatMap(({ profile_id, service }) => (profile_id === profile.id && service ? [service] : [])),
    ...workspace.files(profile.id).list('servicios').map((name) => name.replace(/\.md$/, '')),
  ];
  return named.filter((name, index) => named.findIndex((other) => sameService(name, other)) === index).sort((a, b) => a.localeCompare(b, 'es'));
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
 * Deja pendiente lo que propone el revisor al aplicar ajustes, en el perfil de la pieza; vacío no
 * propone nada.
 */
export function propose(ctx: Pick<Context, 'store'>, item: Item, text: string, scopeKind: unknown): Learning | null {
  const value = clean(text);
  if (!value) return null;
  return ctx.store.addLearning({
    text: value,
    scope: suggestedScope(scopeKind, item),
    profile_id: item.profile_id,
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

/** Importa una sola vez los aprendizajes de la base de antes, que era de squai, como aprobados globales suyos. */
export function importLegacy(ctx: Pick<Context, 'store' | 'workspace'>): number {
  return ctx.store.importLegacyLearnings(legacyLearnings(ctx.workspace.profile(SQUAI.id).read('bases', LEGACY_LEARNINGS) ?? ''));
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

function scopeOf(ctx: Ctx, profile: ProfileIdentity | null, kind: unknown, value: unknown): LearningScope {
  const text = clean(value);
  if (kind === 'global') return GLOBAL;
  if (kind === 'formato' && isFormat(text)) return { kind, value: text };
  if (kind === 'servicio' && profile && servicesOf(ctx, profile).some((service) => sameService(service, text))) return { kind, value: text };
  throw new LearningError(
    `Alcance inválido: ${LEARNING_SCOPES.join(', ')}; el formato es uno de ${FORMATS.join(', ')} y el servicio, uno de los de su perfil.`,
    400,
  );
}

export type Approval = {
  scope?: unknown;
  value?: unknown;
  /** El texto editado; si falta, el propuesto. Al fusionar, el texto que queda en el aprobado. */
  text?: unknown;
  /** Fusiona con este aprendizaje aprobado en vez de sumar uno. */
  merge?: unknown;
  /** Aprueba aunque se parezca a uno aprobado. */
  ignoreDuplicate?: unknown;
};

/**
 * Aprueba un pendiente con el alcance elegido. Rechaza cifras; si se parece a uno aprobado del perfil, ofrece
 * fusionarlo; si el perfil ya tiene `learningsLimit` activos, pide promover o archivar uno.
 */
export function approve(ctx: Ctx, id: number, input: Approval): Learning {
  const learning = find(ctx, id, ['pendiente']);
  if (input.merge != null) {
    const target = find(ctx, Number(input.merge), ['aprobado']);
    if (target.profile_id !== learning.profile_id) throw new LearningError('Ese aprendizaje es de otro perfil.', 400);
    const text = approvable(input.text ?? target.text);
    ctx.store.updateLearning(target.id, { text });
    return ctx.store.updateLearning(learning.id, { status: 'fusionado', merged_into: target.id });
  }
  const text = approvable(input.text ?? learning.text);
  const scope = scopeOf(ctx, ctx.store.getProfile(learning.profile_id), input.scope, input.value);
  const active = ctx.store.listLearnings('aprobado').filter((other) => other.profile_id === learning.profile_id);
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
  return ctx.store.updateLearning(learning.id, { status: 'aprobado', text, scope });
}

export type Change = { text?: unknown };

/** Cambia el texto de un pendiente o de un aprobado; el de un aprobado tampoco admite cifras. */
export function edit(ctx: Ctx, id: number, change: Change): Learning {
  const learning = find(ctx, id, ['pendiente', 'aprobado']);
  const patch: LearningPatch = {};
  if (change.text !== undefined) {
    const value = learning.status === 'aprobado' ? approvable(change.text) : clean(change.text);
    if (!value) throw new LearningError('Escribe el aprendizaje.', 400);
    patch.text = value;
  }
  return ctx.store.updateLearning(learning.id, patch);
}

/** Lo que la persona no quiere como aprendizaje tampoco queda ni vuelve como nota de la memoria. */
function drop(ctx: Ctx, { id, profile_id, text }: Learning, status: 'descartado' | 'archivado'): Learning {
  banish(ctx, profile_id, text);
  return ctx.store.updateLearning(id, { status });
}

export function discard(ctx: Ctx, id: number): Learning {
  return drop(ctx, find(ctx, id, ['pendiente']), 'descartado');
}

export function archive(ctx: Ctx, id: number): Learning {
  return drop(ctx, find(ctx, id, ['aprobado']), 'archivado');
}

/**
 * Pasa un aprobado a una base o skill de su perfil: agrega su texto al final, con versión de origen
 * `aprendizaje`, y deja de inyectarse.
 */
export function promote(ctx: Ctx, id: number, target: { kind?: unknown; name?: unknown }): Learning {
  const learning = find(ctx, id, ['aprobado']);
  const kind = target.kind;
  const name = String(target.name ?? '');
  if ((kind !== 'bases' && kind !== 'skills') || name === LEGACY_LEARNINGS) {
    throw new LearningError('Se promueve a una base o a una skill.', 400);
  }
  const files = ctx.workspace.files(learning.profile_id);
  const current = files.read(kind, name);
  if (current === null) throw new LearningError(`No existe ${kind}/${name}.`, 404);
  // Una skill de General la leen todos los perfiles: lo aprendido con uno no va ahí.
  if (files.scope(kind, name) === 'general') throw new LearningError(`${name} es una skill de General: promueve a una base o skill del perfil.`, 400);
  files.write(kind, name, `${current.trimEnd()}\n\n- ${learning.text}\n`, 'aprendizaje');
  return ctx.store.updateLearning(learning.id, { status: 'promovido', promoted_to: `${kind}/${name}` });
}
