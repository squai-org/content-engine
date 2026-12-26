/**
 * Cambiar desde el chat cualquier archivo del workspace que alcanza el perfil del hilo: sus documentos y lo General. Hay
 * una sola acción para todos los tipos: quien propone nombra el archivo y copia lo que cambia, o pide una versión
 * guardada. Qué escribir lo deciden el coordinador y la persona; aquí se cuida que el cambio sea el que se vio, que el
 * archivo siga sirviendo y que nadie gane permisos con él.
 */
import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import { BRAND_SOURCES, diffLines, InputError, isBrandFile, localClock } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import type { ActionKind } from './proposals.ts';
import { resourceRefs, withResourceNames } from './resources.ts';
import { fileTitle } from './routes/library.ts';
import { isKind, type Kind, manifestHeading, parseManifest, permissionLines, READ_ONLY, templateMeta } from './workspace.ts';

type File = { kind: Kind; name: string };
/** Un cambio: volver a la versión `restaurar` o, sin ella, poner `instruccion` donde estaba `anterior` o al final de `seccion`. */
type Edit = File & { seccion: string; anterior: string; instruccion: string; restaurar: number | null };
type Payload = { profile: string; scope: string; edits: Edit[] };

const text = (value: unknown) => (typeof value === 'string' ? value.replaceAll('\r\n', '\n').trim() : '');
const keyOf = ({ kind, name }: File) => `${kind}/${name}`;
const titleOf = ({ kind, name }: File) => fileTitle(kind, name);
const filesOf = (ctx: Pick<Context, 'workspace'>, profile: string) => ctx.workspace.profile(profile);
const distinct = (files: File[]) => [...new Map(files.map((file) => [keyOf(file), file])).values()];
const nameOf = (ctx: Context, profile: string) => ctx.store.getProfile(profile)?.name ?? profile;

/** El archivo que nombra un id de `buscar` («recursos:redes/instagram.md») o su ruta sin la vista («redes/instagram.md»). */
function fileOf(id: unknown): File {
  const [, kind, name] = /^(?:[a-z]+:)?([a-z]+)\/(.+)$/.exec(text(id)) ?? [];
  if (!kind || !isKind(kind)) throw new InputError('Ese id no es de un archivo. Usa el que devuelven `buscar` y `abrir`.', 404);
  return { kind, name };
}

function readEdit(value: unknown): Edit {
  const { archivo, seccion, anterior, instruccion, restaurar } = (value ?? {}) as Record<string, unknown>;
  const edit = { ...fileOf(archivo), seccion: text(seccion), anterior: text(anterior), instruccion: text(instruccion), restaurar: Number(restaurar) || null };
  const readOnly = READ_ONLY[edit.kind];
  if (readOnly) throw new InputError(readOnly, 403);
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
  if (!name.endsWith('.md') && content.trim() && edit.kind !== 'skills') {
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

/** Lo que cambió en un archivo: su contenido de antes (null si es nuevo) y el que tendría. */
type Change = File & { before: string | null; after: string; restored: boolean };

/** Los archivos como quedarían con los cambios, ya comprobados. Lo que no se nombra queda como estaba. */
function draft(ctx: Context, profile: string, edits: Edit[]): Change[] {
  const files = filesOf(ctx, profile);
  const changes = new Map<string, Change>();
  for (const edit of edits) {
    const { kind, name, restaurar } = edit;
    const key = keyOf(edit);
    const known = changes.get(key);
    const before = known ? known.before : files.read(kind, name);
    if (before === null) creatable(ctx, profile, edit);
    const content = known?.after ?? (before ?? '').replaceAll('\r\n', '\n');
    const after = restaurar ? saved(ctx, profile, edit, restaurar) : edit.anterior ? replace(content, edit) : append(content, edit);
    changes.set(key, { kind, name, before, after, restored: restaurar !== null });
  }
  const all = [...changes.values()];
  for (const { kind, name, after, before } of all) {
    // Una sola vez cada regla de la marca: repetida, un cambio posterior dejaría dos versiones.
    if (isBrandFile(kind, name)) checkRepeated(ctx, profile, name, edits, changes);
    // Lo que rige para todos no cita lo que solo tiene un perfil.
    const library = files.scope(kind, name) === 'general' ? ctx.workspace.generalResources : files.resources;
    const cited = resourceRefs(before ?? '');
    for (const ref of resourceRefs(after)) if (!cited.includes(ref)) library.read(ref);
    files.check(kind, name, after);
    checkChange({ kind, name, before, after }, (entry) => files.read(entry.endsWith('.md') ? 'bases' : 'skills', entry) !== null);
  }
  return all;
}

/** Un archivo que no existe solo se crea entre los documentos del perfil: un agente o una skill nueva no se dan de alta así. */
function creatable(ctx: Context, profile: string, edit: Edit): void {
  const { kind, name, anterior, restaurar } = edit;
  if (anterior || restaurar || filesOf(ctx, profile).scope(kind, name) === 'general') throw new InputError(`No existe «${titleOf(edit)}» en este perfil.`, 404);
  if (kind === 'servicios' && ctx.store.getProfile(profile)?.type === 'persona') throw new InputError('Un perfil de persona no ofrece servicios.');
}

function saved(ctx: Context, profile: string, edit: Edit, id: number): string {
  const found = filesOf(ctx, profile).version(edit.kind, edit.name, id);
  if (!found || found.deleted || found.encoding) throw new InputError(`«${titleOf(edit)}» no tiene guardada la versión ${id}.`, 404);
  return found.content;
}

function checkRepeated(ctx: Context, profile: string, name: string, edits: Edit[], changes: Map<string, Change>): void {
  const now = (source: keyof typeof BRAND_SOURCES) => {
    const { kind } = BRAND_SOURCES[source];
    return changes.get(`${kind}/${source}`)?.after ?? filesOf(ctx, profile).read(kind, source) ?? '';
  };
  for (const edit of edits) {
    if (edit.name !== name || !edit.instruccion || name.endsWith('.css')) continue;
    const repeated = (Object.keys(BRAND_SOURCES) as (keyof typeof BRAND_SOURCES)[]).find((source) => source !== name && now(source).includes(edit.instruccion));
    if (repeated) throw new InputError(`Esa instrucción ya está en «${BRAND_SOURCES[repeated].title}»: no la repitas en otro documento.`);
  }
}

/** Lo que un cambio no puede hacerle a un archivo que servía, además de lo que ya exige guardarlo (`check` del workspace). */
function checkChange({ kind, name, before, after }: Omit<Change, 'restored'>, exists: (entry: string) => boolean): void {
  const title = fileTitle(kind, name);
  if (!after.trim()) throw new InputError(`«${title}» quedaría vacío.`);
  if (before === null) return;
  const problem =
    kind === 'agents' || kind === 'skills' ? permissionProblem(kind, before, after)
    : kind === 'manifiesto' ? manifestProblem(before, after, exists)
    : kind === 'templates' && templateMeta(before) && !templateMeta(after) ? 'perdería su tamaño o sus formatos, y ninguna pieza podría usarla'
    : null;
  if (problem) throw new InputError(`«${title}» ${problem}.`);
}

function permissionProblem(kind: 'agents' | 'skills', before: string, after: string): string | null {
  if (permissionLines(kind, before) !== permissionLines(kind, after)) return 'cambiaría de nombre, herramientas o permisos: eso lo controla el servidor';
  return after.replace(/^---\r?\n[\s\S]*?\r?\n---/, '').trim() ? null : 'quedaría sin instrucciones';
}

/** Lo que un agente dejaría de recibir por un error al escribir el manifiesto: ahí lo que no existe se omite sin avisar. */
function manifestProblem(before: string, after: string, exists: (entry: string) => boolean): string | null {
  const [old, next] = [parseManifest(before), parseManifest(after)];
  const lost = Object.keys(old).find((agent) => !next[agent]);
  if (lost) return `perdería la sección de ${lost}`;
  const names = (manifest: typeof old) => Object.values(manifest).flatMap((section) => Object.values(section).flat());
  const known = names(old);
  const unknown = names(next).find((entry) => !known.includes(entry) && !exists(entry));
  if (unknown) return `nombra «${unknown}», que no existe`;
  const lines = before.split(/\r?\n/);
  let section = false;
  for (const line of after.split('\n')) {
    section ||= manifestHeading(line) !== null;
    if (section && /^\s*[-*]\s/.test(line) && !lines.includes(line) && !/^\s*[-*]\s+[a-z0-9-]+\s*:/i.test(line)) return `tiene una línea que no se entiende: «${line.trim()}»`;
  }
  return null;
}

/** Los fragmentos que cambian entre dos contenidos, como pares de antes y después. */
function fragments(before: string, after: string): [before: string, after: string][] {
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

/** El cambio como lo lee la persona: los recursos citados, por su nombre. */
function changesText(ctx: Context, { profile, scope, edits }: Payload, changes: Change[]): string {
  const { resources, versions } = filesOf(ctx, profile);
  const named = (value: string) => withResourceNames(value, resources);
  const pair = ([before, after]: [string, string]) =>
    before ? [`Antes: ${named(before)}`, after ? `Después: ${named(after)}` : 'Se quita.'] : after ? [`Se añade: ${named(after)}`] : [];
  const lines = changes.flatMap(({ kind, name, before, after, restored }) => {
    const own = edits.filter((edit) => edit.kind === kind && edit.name === name);
    const title = `${fileTitle(kind, name)}${before === null ? ' (nuevo)' : ''}:`;
    // Con una versión guardada por medio, lo que cambia se saca comparando: los fragmentos sueltos no lo dirían todo.
    if (!own.some(({ restaurar }) => restaurar)) return [title, ...own.flatMap(({ anterior, instruccion }) => pair([anterior, instruccion]))];
    const number = own.findLast(({ restaurar }) => restaurar)?.restaurar;
    const at = versions(kind, name).find(({ id }) => id === number)?.at;
    const clock = at && localClock(new Date(at), ctx.config.timezone);
    const when = clock ? `, del ${clock.date} ${clock.time}` : '';
    return [title, `${restored ? 'Vuelve a' : 'Parte de'} la versión ${number}${when}.`, ...fragments((before ?? '').replaceAll('\r\n', '\n'), after).flatMap(pair)];
  });
  return [...lines, ...(scope ? [`Alcance: ${scope}`] : [])].join('\n');
}

/** Los archivos del cambio que comparten todos los perfiles. */
const commonOf = (ctx: Context, profile: string, files: File[]) => files.filter(({ kind, name }) => filesOf(ctx, profile).scope(kind, name) === 'general');

const listed = (files: File[]) => new Intl.ListFormat('es').format(files.map(titleOf));

/** Cambiar o restaurar archivos. Rige desde el siguiente encargo; lo que ya está en marcha conserva lo de antes. */
export const changeFiles: ActionKind<Payload> = {
  prepare(ctx, profile, { alcance, conflicto, cambios }) {
    if (!Array.isArray(cambios) || !cambios.length) throw new InputError('Falta decir qué cambia.');
    const payload = { profile, scope: text(alcance), edits: cambios.map(readEdit) };
    const changes = draft(ctx, profile, payload.edits);
    if (changes.every(({ before, after }) => before?.replaceAll('\r\n', '\n') === after)) throw new InputError('Eso ya está así: no hay nada que cambiar.');
    const files = distinct(payload.edits);
    const common = commonOf(ctx, profile, files);
    const name = nameOf(ctx, profile);
    const conflict = text(conflicto);
    const what = files.length > 2 ? `${files.length} archivos` : listed(files);
    const only = payload.edits.every(({ restaurar }) => restaurar);
    return {
      payload,
      target: files.map(keyOf).sort().join(','),
      summary: {
        title: `${only ? 'Restaurar' : 'Cambiar'} ${what} ${common.length ? 'para todos los perfiles' : `de ${name}`}`,
        detail: [
          common.length
            ? `Afecta a todos los perfiles, no solo a ${name}${common.length < files.length ? `: ${listed(common)}` : ''}. Se aplicará desde el siguiente encargo de cada uno.`
            : `Solo afecta a ${name}. Se aplicará a sus nuevas piezas y encargos.`,
          'Las piezas en curso y las aprobadas conservan lo que tenían.',
          ...(conflict ? [`Choca con la guía: ${conflict}`] : []),
          changesText(ctx, payload, changes),
        ].join('\n'),
        confirm: only ? 'Restaurar' : common.length ? 'Cambiar para todos' : 'Cambiar',
      },
    };
  },
  version: (ctx, profile, { edits }) =>
    createHash('sha256').update(JSON.stringify(distinct(edits).map(({ kind, name }) => filesOf(ctx, profile).read(kind, name)))).digest('hex').slice(0, 12),
  run(ctx, payload) {
    const { profile, edits } = payload;
    const changes = draft(ctx, profile, edits);
    const done = changesText(ctx, payload, changes);
    const common = commonOf(ctx, profile, distinct(edits)).length > 0;
    lifecycle.keepInputs(ctx, common ? null : profile);
    const files = filesOf(ctx, profile);
    for (const { kind, name, after, restored } of changes) files.write(kind, name, after, restored ? 'restauracion' : 'chat');
    return `${done}\nYa rige para ${common ? 'todos los perfiles' : nameOf(ctx, profile)} desde el siguiente encargo.`;
  },
};
