/**
 * Cambiar desde el chat cualquier archivo del workspace que alcanza el perfil del hilo: sus documentos y lo General. Hay
 * una sola acción para todos los tipos: quien propone nombra el archivo y copia lo que cambia, o pide una versión
 * guardada. Qué escribir lo deciden el coordinador y la persona; aquí se cuida que el cambio sea el que se vio, que el
 * archivo siga sirviendo y que nadie gane permisos con él.
 */
import { createHash } from 'node:crypto';
import { brandSubject, type Changed, changeCard } from './change-card.ts';
import type { Context } from './context.ts';
import { BRAND_SOURCES, type BrandSource, diffLines, type FilesChange, FORMATS, InputError, isBrandFile, localClock } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { saveByPerson } from './memory.ts';
import { contentProblem, isNoteName, MAX_NOTES } from './memory-notes.ts';
import { designProblem, formatsOf, sampleLinks, sheetOf, templateId } from './plantillas.ts';
import type { ActionKind } from './proposals.ts';
import { resourceRefs, withResourceNames } from './resources.ts';
import { aboutComponent, fileTitle, isOwnBase } from './routes/library.ts';
import { agentSettings, definitionProblem, type File, fileKey, isKind, MANIFEST, manifestProblem, READ_ONLY, RESEARCH_INDEX, RETIRABLE, savedText, templateMeta } from './workspace.ts';

/** Un cambio: volver a la versión `restaurar`, quitar el archivo (`borrar`) o poner `instruccion` donde estaba `anterior` o al final de `seccion`. */
type Edit = File & { seccion: string; anterior: string; instruccion: string; restaurar: number | null; borrar?: boolean };
type Payload = { profile: string; scope: string; edits: Edit[] };
/** Lo que guardó un cambio confirmado: por archivo, la versión que dejó y la que había (null si no existía). */
type Undo = { profile: string; files: (File & { saved: number; before: number | null })[] };

const unix = (content: string) => content.replaceAll('\r\n', '\n');
const text = (value: unknown) => (typeof value === 'string' ? unix(value).trim() : '');
const titleOf = ({ kind, name }: File) => fileTitle(kind, name);
/** Lo que ve el perfil; con `file`, desde donde ese archivo se lee y se escribe: lo retirado, en su carpeta. */
const filesOf = (ctx: Pick<Context, 'workspace'>, profile: string, file?: File) =>
  ({ ...ctx.workspace.profile(profile), ...(file && ctx.workspace.filesFor(profile, file)) });
const distinct = (files: File[]) => [...new Map(files.map((file) => [fileKey(file), file])).values()];
const nameOf = (ctx: Context, profile: string) => ctx.store.getProfile(profile)?.name ?? profile;

/** El archivo que nombra un id de `buscar` («recursos:redes/instagram.md») o su ruta sin la vista («redes/instagram.md»). */
function fileOf(id: unknown): File {
  const [, view, kind, name] = /^(?:([a-z]+):)?([a-z]+)\/(.+)$/.exec(text(id)) ?? [];
  // Los dibujos del catálogo de video acompañan a la lista de skills, pero no son texto.
  if (!kind || !isKind(kind) || name.endsWith('.svg')) throw new InputError('Ese id no es de un archivo. Usa el que devuelven `buscar` y `abrir`.', 404);
  return { kind, name, ...(view === 'retirado' && { own: true }) };
}

/** Lo que se puede quitar de un perfil. El índice del research lo arma el servidor. */
const retirable = ({ kind, name }: File) => RETIRABLE.includes(kind) && !isOwnBase(kind, name) && !isBrandFile(kind, name) && !(kind === 'research' && name === RESEARCH_INDEX);

function readEdit(value: unknown): Edit {
  const { archivo, seccion, anterior, instruccion, restaurar, borrar } = (value ?? {}) as Record<string, unknown>;
  const edit = { ...fileOf(archivo), seccion: text(seccion), anterior: text(anterior), instruccion: text(instruccion), restaurar: Number(restaurar) || null, ...(borrar === true && { borrar }) };
  if (edit.own && !edit.restaurar) throw new InputError('Lo retirado solo se restaura: manda `restaurar` con un número de su historial.');
  const readOnly = READ_ONLY[edit.kind];
  if (readOnly) throw new InputError(readOnly, 403);
  if (edit.kind === 'memoria' && !isNoteName(edit.name)) throw new InputError('Ese id no es de una nota: una nota es `memoria/<tema>.md`, en minúsculas y con guiones.');
  if (edit.borrar) {
    if (edit.kind !== 'memoria' && !retirable(edit)) throw new InputError('Se borran las notas de la memoria, y se retiran los documentos que se agregaron al perfil, sus fichas, research, plantillas y componentes. Lo demás se cambia o se restaura.');
    if (edit.anterior || edit.instruccion || edit.restaurar) throw new InputError('Borra el archivo o cambia su texto: son dos cambios distintos.');
    return edit;
  }
  if (edit.restaurar) {
    if (edit.anterior || edit.instruccion) throw new InputError('Restaura una versión o cambia el texto: son dos cambios distintos.');
    return edit;
  }
  if (!edit.anterior && !edit.instruccion) throw new InputError('Falta la instrucción nueva.');
  if (edit.anterior === edit.instruccion) throw new InputError('La instrucción nueva es igual a la vigente: no hay nada que cambiar.');
  return edit;
}

/** El documento con el texto añadido al final de una sección o, sin ella, al final. */
function append(content: string, edit: Edit): string {
  const { name, seccion, instruccion } = edit;
  // Solo en un documento da igual que el texto quede al final; el nombre de una skill no lleva extensión.
  if (!name.endsWith('.md') && edit.kind !== 'skills' && content.trim()) {
    throw new InputError(`En «${titleOf(edit)}» copia en \`anterior\` la línea que cambia o la que queda al lado.`);
  }
  const lines = content.trimEnd().split('\n');
  let end = lines.length;
  if (seccion) {
    const level = (line: string) => /^#+(?=\s)/.exec(line)?.[0].length ?? 0;
    const heading = (line: string) => line.replace(/^#+\s*/, '').trim().toLowerCase();
    const start = lines.findIndex((line) => level(line) && heading(line) === heading(seccion));
    if (start < 0) throw new InputError(`«${titleOf(edit)}» no tiene la sección «${seccion}».`);
    const next = lines.findIndex((line, index) => index > start && level(line) > 0 && level(line) <= level(lines[start]));
    if (next > 0) end = next;
  }
  return `${[lines.slice(0, end).join('\n').trimEnd(), instruccion, lines.slice(end).join('\n')].filter(Boolean).join('\n\n')}\n`;
}

function replace(content: string, edit: Edit): string {
  const { anterior, instruccion } = edit;
  const at = content.indexOf(anterior);
  if (at < 0) throw new InputError(`«${titleOf(edit)}» no dice eso ahora. Ábrelo y copia en \`anterior\` el fragmento exacto.`);
  if (content.includes(anterior, at + 1)) throw new InputError(`Ese fragmento aparece varias veces en «${titleOf(edit)}»: copia uno más largo.`);
  return content.slice(0, at) + instruccion + content.slice(at + anterior.length);
}

/** Un archivo con su contenido de antes (null si es nuevo) y el que tendría. `edits`: lo que se le pidió. Una nota que se borra queda vacía. */
type Change = File & { before: string | null; after: string; edits: Edit[] };
/** Las notas de Claude: rigen de otra forma que los archivos que usa una pieza, y van en su propia propuesta. */
const ofMemory = (files: File[]) => files.some(({ kind }) => kind === 'memoria');

/** Los archivos como quedarían con los cambios, ya comprobados. Lo que no se nombra queda como estaba. */
function draft(ctx: Context, profile: string, edits: Edit[]): Change[] {
  const files = filesOf(ctx, profile);
  const changes = distinct(edits).map((file): Change => {
    const own = edits.filter((edit) => fileKey(edit) === fileKey(file));
    if (own.length > 1 && own.some(({ restaurar }) => restaurar)) throw new InputError(`Restaura «${titleOf(file)}» y cambia su texto por separado: son dos propuestas.`);
    if (own.length > 1 && own.some(({ borrar }) => borrar)) throw new InputError(`Borra «${titleOf(file)}» o cambia su texto: son dos cambios distintos.`);
    const at = filesOf(ctx, profile, file);
    const before = at.read(file.kind, file.name);
    if (before === null) creatable(ctx, profile, own[0]);
    if (file.kind === 'componentes' && own[0].borrar && at.scope(file.kind, file.name) === 'general') {
      throw new InputError(`«${titleOf(file)}» es General: desde un perfil solo se retiran sus propios componentes.`);
    }
    const after = own.reduce((content, edit) => {
      if (edit.restaurar) at.requireWhole(edit.kind, edit.name);
      if (edit.restaurar) return savedText(at, edit, edit.restaurar);
      if (edit.borrar) return '';
      return edit.anterior ? replace(content, edit) : append(content, edit);
    }, unix(before ?? ''));
    return { ...file, before: before && unix(before), after, edits: own };
  });
  /** Lo que diría un archivo del perfil con todos los cambios hechos. */
  const next = (kind: File['kind'], name: string) => changes.find((change) => change.kind === kind && change.name === name)?.after ?? files.read(kind, name);
  for (const change of changes) {
    const { kind, name, before, after, edits: own } = change;
    if (own[0].borrar) continue;
    if (isBrandFile(kind, name)) checkRepeated(name, own, (source) => next(BRAND_SOURCES[source].kind, source) ?? '');
    // Lo General no cita lo que solo tiene un perfil.
    const library = filesOf(ctx, profile, change).scope(kind, name) === 'general' ? ctx.workspace.generalResources : files.resources;
    const cited = resourceRefs(before ?? '');
    for (const ref of resourceRefs(after)) if (!cited.includes(ref)) library.read(ref);
    files.check(kind, name, after);
    const problem = problemOf({ kind, name, before, after }, (entry) => next(entry.endsWith('.md') ? 'bases' : 'skills', entry) !== null);
    if (problem) throw new InputError(`«${fileTitle(kind, name)}» ${problem}.`);
  }
  return changes;
}

/** Un archivo que no existe se recupera de su historial o se crea entre los documentos del perfil: un agente o una skill no se dan de alta así. */
function creatable(ctx: Context, profile: string, edit: Edit): void {
  if (edit.restaurar && filesOf(ctx, profile, edit).versions(edit.kind, edit.name).length) return;
  if (edit.kind === 'especialistas') throw new InputError('Ese especialista no existe en este perfil. Uno nuevo se da de alta con `proponer_especialista`.', 404);
  if (edit.anterior || edit.borrar || filesOf(ctx, profile, edit).scope(edit.kind, edit.name) === 'general') throw new InputError(`No existe «${titleOf(edit)}» en este perfil.`, 404);
  if (edit.kind === 'memoria' && filesOf(ctx, profile).list('memoria').length >= MAX_NOTES) throw new InputError(`La memoria ya tiene ${MAX_NOTES} notas: suma esto a una de ellas o borra otra.`);
  if (edit.kind === 'servicios' && ctx.store.getProfile(profile)?.type === 'persona') throw new InputError('Un perfil de persona no ofrece servicios.');
}

/** Una regla de la marca vive en un solo documento: repetida, un cambio posterior dejaría dos versiones. */
function checkRepeated(name: string, edits: Edit[], textOf: (source: BrandSource) => string): void {
  if (name.endsWith('.css')) return;
  for (const { instruccion } of edits) {
    // Unas pocas palabras no son una regla: pueden estar en cualquier documento.
    if (instruccion.split(/\s+/).length < 4) continue;
    const repeated = (Object.keys(BRAND_SOURCES) as BrandSource[]).find((source) => source !== name && textOf(source).includes(instruccion));
    if (repeated) throw new InputError(`Esa instrucción ya está en «${BRAND_SOURCES[repeated].title}»: no la repitas en otro documento.`);
  }
}

/** Si alguna pieza puede usar esa plantilla: dice su tamaño y al menos un formato que existe. */
const usable = (html: string) => templateMeta(html)?.formats.some((format) => (FORMATS as readonly string[]).includes(format)) ?? false;

/** Por qué el archivo dejaría de servir, además de lo que ya exige guardarlo (`check` del workspace). */
function problemOf({ kind, name, before, after }: Omit<Change, 'edits'>, exists: (name: string) => boolean): string | null {
  if (!after.trim()) return 'quedaría vacío';
  if (kind === 'memoria') return contentProblem(after);
  if (kind === 'templates' && name.endsWith('.html') && !usable(after) && (before === null || usable(before))) return 'no diría su tamaño o sus formatos, y ninguna pieza podría usarla';
  const design = kind === 'templates' && name.endsWith('.html') ? designProblem(before, after) : null;
  if (design) return design;
  if (before === null) return null;
  if (kind === 'agents' || kind === 'skills' || kind === 'especialistas') return definitionProblem(kind === 'skills' ? 'skills' : 'agents', before, after);
  return kind === 'manifiesto' && name === MANIFEST ? manifestProblem(before, after, exists) : null;
}

/** Los fragmentos que cambian entre dos contenidos, como pares de antes y después. */
export function fragments(before: string, after: string): [before: string, after: string][] {
  const found: [string[], string[]][] = [];
  let open = false;
  for (const { op, text: line } of diffLines(before, after)) {
    if (op === 'same') {
      open = false;
      continue;
    }
    if (!open) found.push([[], []]);
    open = true;
    found[found.length - 1][op === 'remove' ? 0 : 1].push(line);
  }
  return found.map(([removed, added]) => [removed.join('\n').trim(), added.join('\n').trim()]);
}

const isTemplate = ({ kind, name, after }: Change) => kind === 'templates' && name.endsWith('.html') && formatsOf(after).length > 0;

const isComponent = ({ kind }: File) => kind === 'componentes';

/** De un componente, de dónde viene y qué número de versión quedará. Su código no se muestra: se ve en la vista previa. */
function componentText(ctx: Context, profile: string, change: Change): string[] {
  const { kind, name, before, after, edits: [{ restaurar, borrar }] } = change;
  const files = filesOf(ctx, profile, change);
  const current = files.versions(kind, name)[0]?.id ?? (before === null ? 0 : 1);
  const origin = before === null
    ? current ? `componente retirado de ${nameOf(ctx, profile)}` : 'nuevo, escrito en este chat'
    : files.scope(kind, name) === 'general' ? 'componente General' : `componente de ${nameOf(ctx, profile)}`;
  const version = borrar
    ? `se retira la ${current}; se conserva en el historial`
    : restaurar ? `la ${current + 1}, igual a la ${restaurar}` : current ? `${current} → ${current + 1}` : `${current + 1}`;
  const about = aboutComponent(borrar ? before ?? '' : after);
  const general = borrar && ctx.workspace.files(null).read(kind, name) !== null ? ['Volverá a regir el General del mismo nombre.'] : [];
  return [`Origen: ${origin}.`, `Versión: ${version}.`, ...general, ...(about ? [`Descripción: ${about}`] : [])];
}

/** A qué versión vuelve un archivo y de cuándo es. */
function backText(ctx: Context, profile: string, { kind, name, own }: File, id: number): string {
  const at = filesOf(ctx, profile, own ? { kind, name, own } : undefined).versions(kind, name).find((version) => version.id === id)?.at;
  const clock = at && localClock(new Date(at), ctx.config.timezone);
  return `Vuelve a la versión ${id}${clock ? `, del ${clock.date} ${clock.time}` : ''}`;
}

/** El cambio completo, como queda anotado en la propuesta: los recursos citados, por su nombre. */
function changesText(ctx: Context, { profile, scope }: Payload, changes: Change[]): string {
  const { resources } = filesOf(ctx, profile);
  const named = (value: string) => withResourceNames(value, resources);
  const pair = (before: string, after: string, section = '') =>
    before ? [`Antes: ${named(before)}`, after ? `Después: ${named(after)}` : 'Se quita.'] : after ? [`Se añade${section && ` en «${section}»`}: ${named(after)}`] : [];
  const lines = changes.flatMap((change) => {
    const { kind, name, before, after, edits } = change;
    const title = `${titleOf(change)}${before === null ? ' (nuevo)' : ''}:`;
    const { restaurar, borrar } = edits[0];
    if (isComponent(change)) {
      const back = restaurar ? [`Vuelve a la versión ${restaurar}.`] : [];
      return [title, ...back, ...componentText(ctx, profile, change)];
    }
    if (borrar && kind !== 'memoria') return [title, 'Deja de usarse. Se conserva en el historial y se puede recuperar.'];
    if (borrar) return [title, ...pair(before ?? '', '')];
    if (!restaurar) return [title, ...edits.flatMap(({ anterior, instruccion, seccion }) => pair(anterior, instruccion, seccion))];
    const back = `${backText(ctx, profile, change, restaurar)}.`;
    // De una plantilla se ve cómo queda, no su código.
    if (isTemplate(change)) return [back, `Contexto: ${sheetOf(templateId(name), after).context || 'sin escribir'}`];
    const differences = fragments(before ?? '', after).flatMap(([removed, added]) => pair(removed, added));
    return [title, back, ...(differences.length ? differences : ['Solo cambian espacios o líneas en blanco.'])];
  });
  return [...lines, ...(scope ? [`Alcance: ${scope}`] : [])].join('\n');
}

/** El modelo y los topes de un agente no son de una pieza: valen también para las que están en marcha (`pieceInstructions`). */
function liveSettings(changes: Change[]): boolean {
  const settings = (content: string) => JSON.stringify(agentSettings(content).settings);
  return changes.some(({ kind, before, after }) => kind === 'agents' && settings(before ?? '') !== settings(after));
}

function keptText(changes: Change[]): string {
  const kept = 'Las piezas en curso y las aprobadas conservan lo que tenían';
  return liveSettings(changes) ? `${kept}, salvo el agente: su modelo, su esfuerzo y sus topes rigen también para ellas.` : `${kept}.`;
}

const generalOf = (ctx: Context, profile: string, files: File[]) => files.filter((file) => filesOf(ctx, profile, file).scope(file.kind, file.name) === 'general');

const listed = (files: File[]) => new Intl.ListFormat('es').format(files.map(titleOf));

/** A quién alcanza el cambio y desde cuándo rige. */
function reach(name: string, changes: Change[], general: File[]): string[] {
  if (ofMemory(changes)) return [`Solo cambia lo que Claude recuerda de ${name}. Rige desde el siguiente encargo, también en las piezas en curso, y lo que se quita no se vuelve a anotar.`];
  if (!general.length) return [`Solo afecta a ${name}. Se aplicará a sus nuevas piezas y encargos.`, keptText(changes)];
  const which = general.length < changes.length ? `: ${listed(general)}` : '';
  return [`Afecta a todos los perfiles, no solo a ${name}${which}. Se aplicará desde el siguiente encargo de cada uno.`, keptText(changes)];
}

/** Los archivos que cambian, como los cuenta la tarjeta. */
function changedFiles(ctx: Context, profile: string, changes: Change[]): Changed[] {
  const { resources } = filesOf(ctx, profile);
  const named = (value: string) => withResourceNames(value, resources);
  return changes.map((change) => {
    const { kind, name, before, after, edits: [{ restaurar, borrar }] } = change;
    const file = { kind, name, title: titleOf(change), ...(restaurar && { back: backText(ctx, profile, change, restaurar) }) };
    const fate = borrar ? (kind === 'memoria' ? 'borrado' : 'retirado') : before === null ? 'nuevo' : 'cambia';
    if (isComponent(change)) return { ...file, fate, about: aboutComponent(after), facts: componentText(ctx, profile, change), fragments: [] };
    if (fate === 'retirado') return { ...file, fate, fragments: [] };
    // De una plantilla que se restaura se ve cómo queda, no su código.
    if (restaurar && isTemplate(change)) return { ...file, fate, about: sheetOf(templateId(name), after).context, fragments: [] };
    return { ...file, fate, fragments: fragments(before ?? '', after).map(([old, next]): [string, string] => [named(old), named(next)]) };
  });
}

/** A quién alcanza el cambio, en corto. El título ya dice de qué perfil es. */
function reachNote(ctx: Context, changes: Change[], general: File[]): string {
  if (ofMemory(changes)) return 'Rige desde el siguiente encargo, también en las piezas en curso.';
  const which = general.length && general.length < changes.length ? `${listed(general)}: afecta a todos los perfiles.` : general.length ? 'Afecta a todos los perfiles.' : '';
  const uncovered = changes.filter((change) => isComponent(change) && change.edits[0].borrar && ctx.workspace.files(null).read(change.kind, change.name) !== null);
  return [
    ...(which ? [which] : []),
    ...(uncovered.length ? ['Volverá a regir el General del mismo nombre.'] : []),
    liveSettings(changes) ? 'Los ajustes del agente rigen también en las piezas en curso.' : 'Las piezas en curso no cambian.',
  ].join(' ');
}

/** Lo que cambió una propuesta ya decidida que se guardó sin `change`: se arma con lo que se le pidió. */
export function settledChange(ctx: Context, profile: string, payload: unknown): FilesChange | undefined {
  const { scope, edits } = payload as Partial<Payload>;
  if (!Array.isArray(edits) || !edits.length) return undefined;
  const { resources } = filesOf(ctx, profile);
  const files = distinct(edits).map((file): Changed => {
    const { kind, name } = file;
    const own = edits.filter((edit) => fileKey(edit) === fileKey(file));
    const [{ restaurar, borrar }] = own;
    const pairs = own.flatMap(({ anterior, instruccion }) => (anterior || instruccion ? fragments(anterior, instruccion) : []));
    return {
      kind, name, title: titleOf(file), ...(restaurar && { back: backText(ctx, profile, file, restaurar) }),
      ...(isComponent(file) && { about: '' }),
      fate: borrar ? (kind === 'memoria' ? 'borrado' : 'retirado') : 'cambia',
      fragments: isComponent(file) ? [] : pairs.map(([old, next]) => [withResourceNames(old, resources), withResourceNames(next, resources)]),
    };
  });
  return changeCard(files, [], scope ? [`Alcance: ${scope}`] : []);
}

/** El índice del research nombra los que hay: se rehace si cambió alguno. */
function indexResearch(ctx: Context, profile: string, files: File[]): void {
  if (files.some(({ kind }) => kind === 'research')) ctx.workspace.profile(profile).writeResearchIndex('chat');
}

/** Con qué se vuelve a lo que había antes de un cambio ya guardado; null si el historial no conserva esas versiones. */
function undoOf(ctx: Context, profile: string, changes: (Change & { own: boolean })[]): Undo | null {
  const files = changes.flatMap(({ kind, name, own, before }) => {
    const [saved, previous] = filesOf(ctx, profile, { kind, name, own }).versions(kind, name);
    return saved && (before === null || previous) ? [{ kind, name, own, saved: saved.id, before: before === null ? null : previous.id }] : [];
  });
  return files.length === changes.length ? { profile, files } : null;
}

/** Cambiar o restaurar archivos. Rige desde el siguiente encargo; lo que ya está en marcha conserva sus insumos. */
export const changeFiles: ActionKind<Payload> = {
  prepare(ctx, profile, { alcance, conflicto, cambios }) {
    if (!Array.isArray(cambios) || !cambios.length) throw new InputError('Falta decir qué cambia.');
    const payload = { profile, scope: text(alcance), edits: cambios.map(readEdit) };
    const changes = draft(ctx, profile, payload.edits);
    if (changes.every(({ before, after }) => before === after)) throw new InputError('Eso ya está así: no hay nada que cambiar.');
    const files = distinct(payload.edits);
    if (ofMemory(files) && files.some(({ kind }) => kind !== 'memoria')) throw new InputError('Las notas de la memoria se cambian en una propuesta aparte.');
    const general = generalOf(ctx, profile, files);
    const name = nameOf(ctx, profile);
    const conflict = text(conflicto);
    const only = payload.edits.every(({ restaurar }) => restaurar);
    const [first] = changes;
    const template = changes.length === 1 && isTemplate(first) ? templateId(first.name) : null;
    const what = template ? `la plantilla «${sheetOf(template, first.before ?? first.after).name}»` : files.length > 2 ? `${files.length} archivos` : listed(files);
    const erased = payload.edits.every(({ borrar }) => borrar);
    const retired = erased && !ofMemory(changes);
    const components = changes.filter(isComponent).map((change) => {
      const { kind, name, before, after, edits: [{ borrar }] } = change;
      return {
        name: name.replace(/\.html$/, ''),
        profile: filesOf(ctx, profile, change).scope(kind, name) === 'general' ? 'general' : profile,
        content: borrar ? before ?? '' : after,
      };
    });
    const clash = conflict ? [`Choca con la guía: ${conflict}`] : [];
    const whole = reach(name, changes, general);
    const change = changeCard(changedFiles(ctx, profile, changes), [...clash, reachNote(ctx, changes, general)], [...clash, ...whole, ...(payload.scope ? [`Alcance: ${payload.scope}`] : [])]);
    return {
      payload,
      target: files.map(fileKey).sort().join(','),
      summary: {
        title: `${retired ? 'Retirar' : erased ? 'Borrar' : only ? 'Restaurar' : 'Cambiar'} ${brandSubject(change) ?? what} ${general.length ? 'para todos los perfiles' : `de ${name}`}`,
        detail: [...whole, ...clash, changesText(ctx, payload, changes)].join('\n'),
        confirm: retired ? 'Retirar' : erased ? 'Borrar' : only ? 'Restaurar' : general.length ? 'Cambiar para todos' : 'Cambiar',
        change,
        ...(components.length && { components }),
        ...(template && only && { sample: sampleLinks(filesOf(ctx, profile), profile, { id: template, version: payload.edits[0].restaurar as number }, first.after) }),
      },
    };
  },
  version: (ctx, profile, { edits }) =>
    createHash('sha256').update(JSON.stringify(distinct(edits).map((file) => filesOf(ctx, profile, file).read(file.kind, file.name)))).digest('hex').slice(0, 12),
  run(ctx, payload) {
    const { profile, edits } = payload;
    const changes = draft(ctx, profile, edits);
    const done = changesText(ctx, payload, changes);
    if (ofMemory(changes)) {
      const notes = changes.map(({ name, before, after, edits: [{ borrar }] }) => ({ name, before, after: borrar ? null : after }));
      saveByPerson(ctx, profile, notes, edits.every(({ restaurar }) => restaurar) ? 'restauracion' : 'chat');
      return `${done}\nClaude ya trabaja con la memoria así.`;
    }
    const general = generalOf(ctx, profile, changes).length > 0;
    lifecycle.keepInputs(ctx, general ? null : profile);
    // Un componente propio que se retira deja a la vista el General de su nombre: su historial se busca en su carpeta.
    const saved = changes.map((change) => ({ ...change, own: change.kind === 'componentes' && filesOf(ctx, profile, change).scope(change.kind, change.name) === 'perfil' }));
    for (const change of changes) {
      const { kind, name, after, edits: [{ restaurar, borrar }] } = change;
      const files = filesOf(ctx, profile, change);
      if (borrar) files.retire(kind, name, 'chat');
      else files.write(kind, name, after, restaurar ? 'restauracion' : 'chat');
    }
    indexResearch(ctx, profile, changes);
    return {
      outcome: `${done}\nYa rige para ${general ? 'todos los perfiles' : nameOf(ctx, profile)} desde el siguiente encargo.`,
      undo: undoOf(ctx, profile, saved.filter(({ before, after }) => before !== after)),
    };
  },
  undo(ctx, undo) {
    const { profile, files } = undo as Undo;
    const all = files.map((file) => ({ ...file, at: filesOf(ctx, profile, file) }));
    // Se comprueban todos antes de tocar ninguno.
    const back = all.map(({ at, saved, before, ...file }) => {
      const { kind, name } = file;
      const [last] = at.versions(kind, name);
      const kept = at.version(kind, name, saved);
      const now = last?.deleted && file.own ? null : at.read(kind, name);
      // Se compara el texto, no el número: al deshacer lo último, lo de antes vuelve a ser lo que este cambio dejó.
      if (!kept || now !== (kept.deleted ? null : kept.content)) throw new InputError(`${titleOf(file)} cambió después. Deshaz primero lo último que cambió, o pide en el chat la versión que quieres.`, 409);
      const content = before === null ? null : savedText(at, file, before);
      if (content !== null) at.check(kind, name, content);
      return { at, kind, name, content };
    });
    lifecycle.keepInputs(ctx, generalOf(ctx, profile, files).length ? null : profile);
    for (const { at, kind, name, content } of back) {
      if (content === null) at.retire(kind, name, 'restauracion');
      else at.write(kind, name, content, 'restauracion');
    }
    indexResearch(ctx, profile, back);
    return `Se deshizo el cambio en ${listed(files)}. Rige desde el siguiente encargo.`;
  },
};
