import type { Context } from './context.ts';
import type { VisualTemplateDraft, VisualTemplateSummary, VisualTemplateVersion } from './db.ts';
import { InputError } from './domain.ts';
import { applyOperations, compileDocument, starterDocument, type TemplateDocument } from './template-document.ts';

/**
 * Plantillas visuales de un perfil (ADR 0003): un borrador que se edita por operaciones contra su revisión y
 * versiones publicadas. Publicar o restaurar deja activa una versión nueva y escribe su HTML compilado en las
 * plantillas del perfil, `templates/<nombre>.html`: de ahí lo toma el productor, como a cualquier plantilla
 * HTML. El borrador no llega a la producción hasta que se publica.
 */

type Ctx = Pick<Context, 'store' | 'workspace'>;

/** Lo que ve el editor: el borrador, su HTML compilado, si difiere de la versión activa y el historial. */
export type VisualTemplateState = VisualTemplateDraft & {
  /** Si el borrador es igual a la versión activa: no hay nada que publicar. */
  published: boolean;
  html: string;
  versions: VisualTemplateVersion[];
};

const NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** El archivo del productor con el HTML de la versión activa. */
export const htmlName = (name: string) => `${name}.html`;

function found(ctx: Ctx, profile: string, name: string): VisualTemplateDraft {
  const draft = NAME.test(name) ? ctx.store.getVisualTemplate(profile, name) : null;
  if (!draft) throw new InputError('No existe esa plantilla visual.', 404);
  return draft;
}

/** La revisión que leyó quien escribe tiene que ser la del borrador: si no, otra escritura llegó antes. */
function current(draft: VisualTemplateDraft, revision: unknown): void {
  if (revision !== draft.revision) {
    throw new InputError(
      `El borrador cambió: está en la revisión ${draft.revision} y el cambio se hizo sobre la ${String(revision)}. Recarga para ver los cambios recientes.`,
      409,
    );
  }
}

export function list(ctx: Ctx, profile: string): VisualTemplateSummary[] {
  return ctx.store.listVisualTemplates(profile);
}

export function state(ctx: Ctx, profile: string, name: string): VisualTemplateState {
  const draft = found(ctx, profile, name);
  const active = draft.active === null ? null : ctx.store.getVisualVersion(profile, name, draft.active);
  return {
    ...draft,
    published: active !== null && JSON.stringify(active) === JSON.stringify(draft.document),
    html: compileDocument(draft.document),
    versions: ctx.store.listVisualVersions(profile, name),
  };
}

/** Crea la plantilla con el documento inicial como borrador; el nombre no puede ser el de una plantilla HTML del perfil. */
export function create(ctx: Ctx, profile: string, name: unknown): VisualTemplateState {
  if (typeof name !== 'string' || !NAME.test(name)) throw new InputError('Nombre inválido: minúsculas, números y guiones.');
  const files = ctx.workspace.profile(profile);
  if (ctx.store.getVisualTemplate(profile, name) || files.read('templates', htmlName(name)) !== null) {
    throw new InputError('Ya hay una plantilla con ese nombre.', 409);
  }
  ctx.store.createVisualTemplate(profile, name, starterDocument());
  return state(ctx, profile, name);
}

/** Aplica una intervención (sus operaciones juntas) al borrador en `revision`: deja una sola revisión nueva. */
export function edit(ctx: Ctx, profile: string, name: string, revision: unknown, operations: unknown): VisualTemplateState {
  const draft = found(ctx, profile, name);
  current(draft, revision);
  const document = applyOperations(draft.document, operations);
  if (ctx.store.saveVisualDraft(profile, name, draft.revision, document) === null) current(found(ctx, profile, name), revision);
  return state(ctx, profile, name);
}

/** Deja `document` como versión activa nueva y su HTML para el productor, todo o nada. */
function activate(ctx: Ctx, profile: string, name: string, document: TemplateDocument, restoredFrom: number | null, draftRevision?: number): void {
  ctx.store.withWorkspaceTransaction(() => {
    if (draftRevision !== undefined && ctx.store.saveVisualDraft(profile, name, draftRevision, document) === null) {
      throw new InputError('El borrador cambió mientras se restauraba. Recarga para ver los cambios recientes.', 409);
    }
    ctx.store.addVisualVersion(profile, name, document, restoredFrom);
    ctx.workspace.profile(profile).write('templates', htmlName(name), compileDocument(document), 'plantilla');
  });
}

/** «Publicar versión»: el borrador en `revision` pasa a ser la versión activa para las producciones siguientes. */
export function publish(ctx: Ctx, profile: string, name: string, revision: unknown): VisualTemplateState {
  const draft = found(ctx, profile, name);
  current(draft, revision);
  if (state(ctx, profile, name).published) throw new InputError('El borrador ya es la versión activa: no hay cambios para publicar.');
  activate(ctx, profile, name, draft.document, null);
  return state(ctx, profile, name);
}

/**
 * Restaura la versión `version`: crea otra con su documento, la deja activa y la pone en el borrador. Las
 * versiones anteriores y las piezas ya producidas no cambian.
 */
export function restore(ctx: Ctx, profile: string, name: string, revision: unknown, version: unknown): VisualTemplateState {
  const draft = found(ctx, profile, name);
  current(draft, revision);
  const document = typeof version === 'number' ? ctx.store.getVisualVersion(profile, name, version) : null;
  if (!document) throw new InputError('No existe esa versión.', 404);
  activate(ctx, profile, name, document, version as number, draft.revision);
  return state(ctx, profile, name);
}
