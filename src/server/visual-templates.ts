import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import {
  applyOperations,
  brandRefs,
  compileDocument,
  compilePage,
  destinationsOf,
  type FieldDef,
  fieldsOf,
  frameWarnings,
  InputError,
  type Item,
  missingFields,
  NETWORK_LABEL,
  pageOf,
  parseDocument,
  pieceDesign,
  safeArea,
  shownFields,
  type SkillStamp,
  type Slide,
  type SlideDesign,
  slug,
  slideLabel,
  slidesOf,
  slideValues,
  SLIDE_FIELDS,
  starterDocument,
  TEMPLATE_FORMATS,
  type TemplateOrigin,
  type TemplateDocument,
  type TemplateFormat,
  type TemplateWarning,
  type VisualTemplateDraft,
  type VisualTemplateState,
  type VisualTemplateSummary,
} from './domain.ts';
import { buildSlideHtml } from './render.ts';
import { importTemplate } from './template-import.ts';

/**
 * Plantillas visuales de un perfil (ADR 0003): un borrador que se edita por operaciones contra su revisión y
 * versiones publicadas. Publicar o restaurar deja activa una versión nueva y escribe su HTML compilado en las
 * plantillas del perfil, `templates/<nombre>.html`: de ahí lo toma el productor, como a cualquier plantilla
 * HTML. El borrador no llega a la producción hasta que se publica.
 */

type Ctx = Pick<Context, 'store' | 'workspace'>;


const NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** El archivo del productor con el HTML de la versión activa. */
export const htmlName = (name: string) => `${name}.html`;

export function found(ctx: Ctx, profile: string, name: string): VisualTemplateDraft {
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

/** El agente que escribe las láminas: sus skills de generación son las que dimensionan los campos del diseño. */
export const PRODUCER = 'productor';

/**
 * Las skills de generación del formato de la plantilla, las mismas que recibe el productor (el manifiesto de
 * contexto y su frontmatter) más la del perfil que se llama como la plantilla, con su versión en el historial y
 * su contenido. Solo lee archivos: no llama a Claude.
 */
export function generationSkills(ctx: Ctx, profile: string, format: TemplateFormat, name: string): SkillStamp[] {
  const files = ctx.workspace.profile(profile);
  const own = files.read('skills', name);
  const skills = [...files.agentContext(PRODUCER, format).skills, ...(own?.trim() ? [{ name, text: own }] : [])];
  return [...new Map(skills.map((skill) => [skill.name, skill])).values()].map(({ name: skill, text }) => ({
    name: skill,
    version: files.versions('skills', skill)[0]?.id ?? null,
    hash: createHash('sha256').update(text).digest('hex').slice(0, 16),
  }));
}

const versionLabel = (stamp: SkillStamp) => (stamp.version === null ? 'sin versión' : `v${stamp.version}`);

/**
 * Lo que cambió en las skills de generación desde que se publicó la versión activa: un aviso de que el
 * productor puede pedir otros campos o largos, no un error comprobado. Sin versión activa, o publicada antes de
 * registrar sus skills, no hay contra qué comparar.
 */
function skillWarnings(ctx: Ctx, profile: string, draft: VisualTemplateDraft): TemplateWarning[] {
  const recorded = draft.active === null ? null : ctx.store.getVisualVersionSkills(profile, draft.name, draft.active);
  if (!recorded) return [];
  const current = generationSkills(ctx, profile, draft.document.formats[0].format, draft.name);
  const notice = 'Revisa la vista previa antes de producir: es un aviso de cambio de versión, no un error comprobado.';
  return [
    ...recorded.flatMap((before): TemplateWarning[] => {
      const now = current.find((skill) => skill.name === before.name);
      if (!now) return [{ kind: 'skill', message: `La skill ${before.name} ya no llega al productor desde la versión activa ${draft.active}. ${notice}` }];
      if (now.hash === before.hash) return [];
      return [{ kind: 'skill', message: `La skill ${before.name} cambió de versión (${versionLabel(before)} → ${versionLabel(now)}) desde la versión activa ${draft.active}. ${notice}` }];
    }),
    ...current
      .filter((skill) => !recorded.some((before) => before.name === skill.name))
      .map((skill): TemplateWarning => ({ kind: 'skill', message: `La skill ${skill.name} llega al productor desde la versión activa ${draft.active}. ${notice}` })),
  ];
}

export function state(ctx: Ctx, profile: string, name: string): VisualTemplateState {
  const draft = found(ctx, profile, name);
  const active = draft.active === null ? null : ctx.store.getVisualVersion(profile, name, draft.active);
  const { format, width, height } = draft.document.formats[0];
  return {
    ...draft,
    published: active !== null && JSON.stringify(active) === JSON.stringify(draft.document),
    html: compileDocument(draft.document),
    versions: ctx.store.listVisualVersions(profile, name),
    origin: ctx.store.getVisualOrigin(profile, name),
    destinations: destinationsOf(format).map((destination) => ({
      network: destination.network,
      label: `${NETWORK_LABEL[destination.network]} · ${format}`,
      area: safeArea(destination, width, height),
    })),
    checks: [...frameWarnings(draft.document), ...skillWarnings(ctx, profile, draft)],
    ai_tests: ctx.store.getAiTests(profile),
  };
}

/**
 * El documento de la versión activa de la plantilla visual cuyo HTML es `templates/<file>` del perfil, si ese HTML
 * deja elegir el diseño de cada lámina; null para una plantilla HTML suelta o compilada antes de poder elegir.
 */
export function activeDocument(
  store: Pick<Context['store'], 'getVisualTemplate' | 'getVisualVersion'>,
  profile: string,
  file: string,
  html: string,
): TemplateDocument | null {
  const name = file.replace(/\.html$/, '');
  const draft = NAME.test(name) ? store.getVisualTemplate(profile, name) : null;
  if (!draft || draft.active === null || !html.includes('data-diseno="{{design}}"')) return null;
  return store.getVisualVersion(profile, name, draft.active);
}

/** Lo que el productor necesita para elegir el diseño de cada lámina de `file` y completar sus campos. */
export function designsBrief(document: TemplateDocument, file: string): string {
  const fields = fieldsOf(document);
  const own = fields.filter((field) => !(SLIDE_FIELDS as readonly string[]).includes(field.id));
  const shown = (design: SlideDesign) =>
    shownFields(document, design).map((field) => `${field.id}${field.required ? '*' : ''} (${field.name}, ${field.kind})`);
  return [
    `Plantilla visual ${file}: en \`design\` de cada lámina va el id del diseño que mejor sirve a su contenido. Sin \`design\`, la primera usa la portada, la última el cierre y las demás el desarrollo.`,
    ...slidesOf(document).map((design) => `- ${design.id} · ${slideLabel(design)}: ${shown(design).join(', ') || 'sin campos'}`),
    own.length
      ? `Los campos propios (${own.map((field) => field.id).join(', ')}) van en \`fields\` por id; los demás en su lugar. Con * es obligatorio en el diseño que lo muestra. Una imagen es su URL.`
      : 'Con * es obligatorio en el diseño que lo muestra.',
  ].join('\n');
}

/** Un nombre libre para una plantilla visual nueva: no puede ser el de otra ni el de una plantilla HTML del perfil. */
function freeName(ctx: Ctx, profile: string, name: unknown): string {
  if (typeof name !== 'string' || !NAME.test(name)) throw new InputError('Nombre inválido: minúsculas, números y guiones.');
  if (ctx.store.getVisualTemplate(profile, name) || ctx.workspace.profile(profile).read('templates', htmlName(name)) !== null) {
    throw new InputError('Ya hay una plantilla con ese nombre.', 409);
  }
  return name;
}

/** Crea la plantilla de `format` (post si no viene) con el documento inicial como borrador. */
export function create(ctx: Ctx, profile: string, name: unknown, format: unknown = 'post'): VisualTemplateState {
  const target = freeName(ctx, profile, name);
  if (!TEMPLATE_FORMATS.includes(format as TemplateFormat)) throw new InputError(`El formato debe ser ${TEMPLATE_FORMATS.join(' o ')}.`);
  ctx.store.createVisualTemplate(profile, target, starterDocument(format as TemplateFormat));
  return state(ctx, profile, target);
}

/**
 * Importa la plantilla HTML `template` del perfil a una plantilla visual nueva, sin publicar, con la lectura
 * del navegador (`scan`). El original no cambia y su HTML queda además junto a la copia, con el informe de lo
 * que pasó como capa nativa, lo que quedó como bloque opaco y lo que requiere intervención.
 */
export function importHtml(ctx: Ctx, profile: string, name: unknown, template: unknown, scan: unknown): VisualTemplateState {
  const html = typeof template === 'string' && /^[\w.-]+\.html$/.test(template) ? ctx.workspace.profile(profile).read('templates', template) : null;
  if (html === null) throw new InputError('No existe esa plantilla HTML.', 404);
  const existing = ctx.store.listVisualTemplates(profile);
  if (existing.some((entry) => htmlName(entry.name) === template)) {
    throw new InputError('Esa plantilla ya es la salida de una plantilla visual: ábrela en su editor.');
  }
  // Al abrir una tarjeta se reutiliza la copia incluso si otra pestaña acaba de crearla.
  if (name === undefined) {
    const copy = existing.find(entry => entry.source === template);
    if (copy) return state(ctx, profile, copy.name);
    const used = new Set([...existing.map(entry => htmlName(entry.name)), ...ctx.workspace.profile(profile).list('templates')]);
    const base = (slug((template as string).replace(/\.html$/, '')) || 'plantilla').slice(0, 45) + '-visual';
    let candidate = base;
    for (let index = 2; used.has(htmlName(candidate)); index++) candidate = base + '-' + index;
    name = candidate;
  }
  const target = freeName(ctx, profile, name);
  const { document, report } = importTemplate(html, scan);
  const origin: TemplateOrigin = { template: template as string, html, imported_at: new Date().toISOString(), report };
  ctx.store.createVisualTemplate(profile, target, document, origin);
  return state(ctx, profile, target);
}

/** Lo que no encontró una plantilla duplicada en el perfil destino: variables de su marca y recursos. */
export type DuplicateWarnings = { brand: string[]; resources: string[] };

/**
 * Duplica el borrador de la plantilla `name` como `target` en el perfil `to`: una copia independiente, sin
 * publicar, con su propio historial. Las propiedades vinculadas quedan vinculadas a la marca del destino (por
 * nombre de variable) y cada recurso se revincula al recurso activo del destino con el mismo tipo y nombre.
 * Advierte las variables y recursos que el destino no tiene. El original y sus piezas generadas no cambian.
 */
export function duplicate(
  ctx: Ctx,
  profile: string,
  name: string,
  to: string,
  target: unknown,
): VisualTemplateState & { warnings: DuplicateWarnings } {
  const source = found(ctx, profile, name);
  if (to === profile) throw new InputError('Elige otro perfil: para una copia en el mismo perfil crea una plantilla nueva.');
  const copyName = freeName(ctx, to, target);
  const from = ctx.workspace.profile(profile).resources.list();
  const destination = ctx.workspace.profile(to).resources.list();
  const resources = new Set<string>();
  const json = JSON.stringify(source.document).replace(/recurso:([\da-f-]+)-v(\d+)/g, (key, id: string) => {
    const original = from.find((row) => row.id === id);
    const match = original && destination.filter((row) => row.kind === original.kind && row.name === original.name).at(-1);
    if (match) return `recurso:${match.id}-v${match.version}`;
    resources.add(original?.name ?? key);
    return key;
  });
  const document = parseDocument(JSON.parse(json));
  const tokens = new Set([...(ctx.workspace.profile(to).read('templates', 'tokens.css') ?? '').matchAll(/--([a-z0-9-]+)\s*:/g)].map((match) => match[1]));
  const warnings = { brand: brandRefs(document).filter((token) => !tokens.has(token)), resources: [...resources].sort() };
  ctx.store.createVisualTemplate(to, copyName, document);
  return { ...state(ctx, to, copyName), warnings };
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
  const skills = generationSkills(ctx, profile, document.formats[0].format, name);
  ctx.store.withWorkspaceTransaction(() => {
    if (draftRevision !== undefined && ctx.store.saveVisualDraft(profile, name, draftRevision, document) === null) {
      throw new InputError('El borrador cambió mientras se restauraba. Recarga para ver los cambios recientes.', 409);
    }
    ctx.store.addVisualVersion(profile, name, document, restoredFrom, skills);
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

// ---- Vista previa con contenido ----

/** Con qué se prueba el diseño: la muestra de cada lámina, textos cortos, textos extensos o ningún dato. */
export const PREVIEW_CONTENTS = ['muestra', 'corto', 'extenso', 'vacio'] as const;
export type PreviewContent = (typeof PREVIEW_CONTENTS)[number] | { item: string };
/** Una página de la vista previa: la lámina del diseño que la dibuja, su HTML ya lleno y los campos obligatorios vacíos. */
export type PreviewPage = { slide: string; label: string; html: string; missing: string[] };

/** La muestra de siempre para los campos del productor; un campo propio muestra su nombre. */
const SAMPLE: Record<string, string> = {
  kicker: 'Guía',
  title: 'Un título con la [[frase clave]] resaltada',
  body: 'Línea de apoyo que explica la idea.',
  note: '(anotación breve y humana)',
  source: 'Fuente del dato, 2026',
};
const LONG_TEXT =
  'Un texto mucho más largo de lo que conviene para medir si el diseño aguanta el caso extremo: sigue con una ' +
  'segunda idea, agrega un ejemplo concreto con cifras, repite la [[frase clave]] y termina con una conclusión ' +
  'que también se extiende más de la cuenta para que cualquier caja chica se desborde y se vea el aviso.';
const LONG_CTA = 'Escribe AGENTE por mensaje directo y te mando la guía completa con todos los pasos, ejemplos y plantillas';

function sampleValue(field: FieldDef, own: string | undefined, content: (typeof PREVIEW_CONTENTS)[number]): string {
  const sample = own ?? SAMPLE[field.id] ?? (field.kind === 'cta' ? 'Escribe AGENTE por mensaje' : field.kind === 'imagen' ? '' : field.name);
  if (content === 'vacio') return '';
  if (content === 'muestra' || field.kind === 'imagen') return sample;
  if (content === 'corto') return field.kind === 'cta' ? 'Ver' : 'Breve';
  return field.kind === 'cta' ? LONG_CTA : LONG_TEXT;
}

/** La lámina de la pieza con los valores de los campos: los del productor en su lugar y los propios en `fields`. */
function asSlide(values: Record<string, string>): Slide {
  const fields = Object.fromEntries(Object.entries(values).filter(([id]) => !(SLIDE_FIELDS as readonly string[]).includes(id)));
  return { kicker: values.kicker ?? '', title: values.title ?? '', body: values.body ?? '', note: values.note ?? '', source: values.source ?? '', fields };
}

/**
 * Llena el diseño `document` (el borrador que se ve en el editor, aunque no se haya guardado) con `content`:
 * con una pieza del perfil, cada lámina ya producida en el diseño que eligió el productor o el de su lugar, igual que al producir; si no,
 * cada lámina del diseño (o solo `page`, que puede ser un maestro) con la muestra, textos cortos, extensos o
 * vacíos, con `service` como el servicio de la muestra. Solo lee: no guarda el documento ni toca la pieza. Cada página dice qué campos obligatorios faltan.
 */
export function preview(
  ctx: Ctx,
  profile: string,
  name: string,
  { document: input, content, page, service = '' }: { document?: unknown; content?: unknown; page?: unknown; service?: unknown },
): { pages: PreviewPage[] } {
  found(ctx, profile, name);
  const document = parseDocument(input);
  const files = ctx.workspace.profile(profile);
  const tokens = files.tokens();
  const fill = (html: string, slide: Slide, index: number, total: number, service: string) =>
    buildSlideHtml(files.resources.embed(html), tokens, slide, index, total, { service });
  const missing = (design: SlideDesign, values: Record<string, string>) => missingFields(document, design, values).map((field) => field.name);
  if (typeof content === 'object' && content !== null && 'item' in content) {
    const item = ctx.store.getItem(String((content as { item: unknown }).item)) as Item | null;
    if (!item || item.profile_id !== profile) throw new InputError('No existe esa pieza en el perfil.', 404);
    const slides = item.spec?.slides ?? [];
    if (!slides.length) throw new InputError('La pieza todavía no tiene láminas producidas.');
    const html = compileDocument(document);
    return {
      pages: slides.map((slide, index) => {
        const design = pieceDesign(document, slide, index, slides.length);
        return {
          slide: design.id,
          label: `Lámina ${index + 1} · ${slideLabel(design)}`,
          html: fill(html, slide, index, slides.length, item.service),
          missing: missing(design, slideValues(slide)),
        };
      }),
    };
  }
  if (!PREVIEW_CONTENTS.includes(content as (typeof PREVIEW_CONTENTS)[number])) {
    throw new InputError(`El contenido debe ser ${PREVIEW_CONTENTS.join(', ')} o una pieza.`);
  }
  const mode = content as (typeof PREVIEW_CONTENTS)[number];
  const slides = slidesOf(document);
  const ids = page === undefined ? slides.map((slide) => slide.id) : [String(page)];
  return {
    pages: ids.map((id) => {
      const target = pageOf(document, id) ?? (() => { throw new InputError(`No existe la lámina ${id}.`); })();
      const design = slides.find((slide) => slide.id === id);
      const own = design ? document.samples?.[id] : undefined;
      const values = Object.fromEntries(fieldsOf(document).map((field) => [field.id, sampleValue(field, own?.[field.id], mode)]));
      const index = Math.max(0, slides.indexOf(design as SlideDesign));
      return {
        slide: id,
        label: design ? `Lámina ${index + 1} · ${slideLabel(design)}` : `Componente · ${document.components?.find((each) => each.id === id)?.name ?? id}`,
        html: fill(compilePage(document, target.id), asSlide(values), index, slides.length, String(service)),
        missing: design ? missing(design, values) : [],
      };
    }),
  };
}
