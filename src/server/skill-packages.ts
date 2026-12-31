/**
 * Qué se admite al instalar una skill: un `SKILL.md` suelto o un .zip con una sola, hecha de documentos de texto. Aquí se
 * lee y se comprueba sin escribir ni ejecutar nada. Lo que sale de su carpeta, el código y lo que pide permisos se rechaza
 * con su motivo (ADR-0035).
 */
import { inflateRawSync } from 'node:zlib';
import { InputError, PLAIN_VALUE, type SkillPackage } from './domain.ts';

const SKILL_FILE = 'SKILL.md';
const MAX_FILES = 100;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024;
const MAX_DESCRIPTION = 1024;
/** Lo que un sistema o un repositorio agrega solo: no se instala y no es motivo para rechazar. */
const IGNORED = /(?:^|\/)(?:__MACOSX\/|\.git\/|\.github\/|\.DS_Store$|\.gitignore$|\.gitattributes$|Thumbs\.db$)/;
const DOCUMENT = /(?:\.(?:md|txt|csv|json|ya?ml)|(?:^|\/)(?:LICENSE|NOTICE|README|COPYING))$/i;
/** Con uno de estos el paquete se haría pasar por una skill oficial, o por una instalada con otra procedencia. */
const RESERVED = /(?:^|\/)(?:PROCEDENCIA|INSTALADA)\.json$/i;
/** Lo que puede decir el encabezado. Cualquier otro campo da herramientas, hooks o un modelo: eso lo controla el servidor. */
const HEADER_FIELDS = ['name', 'description', 'license', 'version', 'metadata', 'compatibility'];
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Así se llaman en el catálogo los dibujos de video: una skill con ese nombre taparía uno. */
const DRAWING = /^(?:icono|personaje)-/;

type Entry = { path: string; flags: number; method: number; packed: number; size: number; offset: number; link: boolean };

/** Lo que un motivo repite del paquete: es texto ajeno y lo lee también el agente, así que va corto y sin controles. */
const shown = (text: string) => {
  const clean = text.replace(/[\p{Cc}\p{Cf}]/gu, '');
  return clean.length > 80 ? `${clean.slice(0, 80)}…` : clean;
};
/** Cuántas carpetas se nombran cuando un paquete trae varias skills. */
const NAMED_ROOTS = 5;

const broken = () => new InputError('El paquete está dañado o no es un .zip que se pueda leer.');

/** El índice de un .zip, sin abrir su contenido. */
function directory(bytes: Buffer): Entry[] {
  const end = bytes.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0 || end + 22 > bytes.length) throw broken();
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const entries: Entry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== 0x02014b50) throw broken();
    const [nameLength, extra, comment] = [bytes.readUInt16LE(at + 28), bytes.readUInt16LE(at + 30), bytes.readUInt16LE(at + 32)];
    entries.push({
      path: bytes.toString('utf8', at + 46, at + 46 + nameLength),
      flags: bytes.readUInt16LE(at + 8),
      method: bytes.readUInt16LE(at + 10),
      packed: bytes.readUInt32LE(at + 20),
      size: bytes.readUInt32LE(at + 24),
      offset: bytes.readUInt32LE(at + 42),
      link: ((bytes.readUInt32LE(at + 38) >>> 16) & 0o170000) === 0o120000,
    });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

const outside = (path: string) => /^(?:\/|[a-z]:)|\\|\0/i.test(path) || path.split('/').includes('..');

function content({ path, method, packed, offset }: Entry, bytes: Buffer): Buffer {
  if (offset + 30 > bytes.length || bytes.readUInt32LE(offset) !== 0x04034b50) throw broken();
  const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
  if (start + packed > bytes.length) throw broken();
  const data = bytes.subarray(start, start + packed);
  if (method === 0) return data;
  if (method !== 8) throw new InputError(`«${shown(path)}» está comprimido de una forma que no se puede leer.`);
  try {
    // El tamaño del índice puede mentir: el tope vale para lo que de verdad sale.
    return inflateRawSync(data, { maxOutputLength: MAX_FILE_BYTES });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw new InputError(`«${shown(path)}» pesa demasiado para una skill.`);
    throw broken();
  }
}

function textOf(path: string, bytes: Buffer): string {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!text.includes('\0')) return text;
  } catch {
    // Se dice igual que un binario.
  }
  throw new InputError(`«${shown(path)}» no es un texto en UTF-8.`);
}

/** Una carpeta de un repositorio descargado; vacía, todo él. */
export type Repository = { folder: string };

/**
 * Los archivos de la única skill del paquete, con rutas relativas a la suya. Un repositorio llega dentro de una carpeta
 * que pone quien lo comprime: se quita, y solo se mira la carpeta que se pidió.
 */
function unpack(bytes: Buffer, repository?: Repository): { path: string; data: Buffer }[] {
  const all = directory(bytes).filter(({ path }) => !path.endsWith('/') && !IGNORED.test(path));
  if (all.some(({ path }) => outside(path))) throw new InputError('El paquete tiene una ruta que sale del paquete.');
  const top = repository && all.every(({ path }) => path.includes('/')) ? `${all[0]?.path.split('/')[0]}/` : '';
  const folder = repository?.folder.replace(/\/+$/, '');
  const within = `${top}${folder ? `${folder}/` : ''}`;
  const entries = all.filter(({ path }) => path.startsWith(within));
  const roots = entries.filter(({ path }) => path === SKILL_FILE || path.endsWith(`/${SKILL_FILE}`)).map(({ path }) => path.slice(0, -SKILL_FILE.length));
  if (!roots.length) throw new InputError('El paquete no trae un SKILL.md.');
  const folderName = (root: string) => shown(root.slice(top.length).replace(/\/$/, '') || 'la raíz');
  if (roots.length > 1) {
    const named = roots.map(folderName).sort().slice(0, NAMED_ROOTS).join(', ');
    const more = roots.length > NAMED_ROOTS ? ` y ${roots.length - NAMED_ROOTS} más` : '';
    throw new InputError(`El paquete trae varias skills: ${named}${more}. Envía una sola.`);
  }
  const [root] = roots;
  if (repository && !folder && root !== top && entries.some(({ path }) => !path.startsWith(root))) {
    throw new InputError(`La skill está dentro del repositorio: envía el enlace de la carpeta «${folderName(root)}».`);
  }
  if (entries.length > MAX_FILES) throw new InputError(`El paquete trae demasiados archivos: el tope es ${MAX_FILES}.`);
  let total = 0;
  return entries.map((entry) => {
    if (!entry.path.startsWith(root)) throw new InputError(`«${shown(entry.path)}» queda fuera de la carpeta de la skill.`);
    const path = entry.path.slice(root.length);
    if (entry.link) throw new InputError(`«${shown(path)}» es un enlace simbólico y no se admite.`);
    if (entry.flags & 1) throw new InputError('El paquete está protegido con contraseña.');
    const data = content(entry, bytes);
    total += data.length;
    if (data.length > MAX_FILE_BYTES || total > MAX_TOTAL_BYTES) throw new InputError(`«${shown(path)}» pesa demasiado para una skill.`);
    return { path, data };
  });
}

function checkPath(path: string): void {
  const parts = path.split('/');
  if (parts.some((part) => part === '' || part === '.')) throw new InputError(`«${shown(path)}» tiene una ruta que no se admite.`);
  if (parts.some((part) => part.startsWith('.'))) throw new InputError(`«${shown(path)}»: no se admiten archivos ocultos en una skill.`);
  if (RESERVED.test(path)) throw new InputError(`«${shown(path)}» usa un nombre reservado de la app.`);
  if (!DOCUMENT.test(path)) throw new InputError(`«${shown(path)}» no es un documento de texto. Una skill se instala sin código ni archivos binarios.`);
  if (/[\p{Cc}\p{Cf}<>:"|?*]/u.test(path) || path.length > 200) throw new InputError(`«${shown(path)}» tiene un nombre que no se admite.`);
}

/** Dos rutas iguales sin contar mayúsculas, o un archivo que también es la carpeta de otro, se pisarían al escribirse. */
function checkCollisions(paths: string[]): void {
  const seen = new Map<string, string>();
  for (const path of paths) {
    const other = seen.get(path.toLowerCase());
    if (other) throw new InputError(`«${shown(other)}» y «${shown(path)}» chocan: serían el mismo archivo.`);
    seen.set(path.toLowerCase(), path);
  }
  for (const path of paths) {
    const parts = path.toLowerCase().split('/');
    for (let depth = 1; depth < parts.length; depth += 1) {
      const file = seen.get(parts.slice(0, depth).join('/'));
      if (file) throw new InputError(`«${shown(file)}» y «${shown(path)}» chocan: un archivo no puede ser también una carpeta.`);
    }
  }
}

const unreadable = (line: string) => new InputError(`El SKILL.md tiene un encabezado que Claude no entiende: «${line.trim().slice(0, 120)}».`);

/** El nombre y la descripción del encabezado, comprobando que no diga nada que dé permisos. */
function header(markdown: string): Pick<SkillPackage, 'name' | 'description'> {
  const found = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown);
  if (!found) throw new InputError('El SKILL.md no empieza con su encabezado: `name` y `description` entre líneas `---`.');
  const fields = new Map<string, { value: string; more: string[] }>();
  let open: { value: string; more: string[] } | null = null;
  // Los saltos que admite YAML, para que ninguno esconda un campo en la línea de otro.
  for (const line of found[1].split(/\r\n|[\n\r\u0085\u2028\u2029]/)) {
    if (!line.trim() || /^\s/.test(line)) {
      if (line.trim()) {
        if (!open) throw unreadable(line);
        open.more.push(line.trim());
      }
      continue;
    }
    const field = /^([A-Za-z][\w-]*):(?:[ \t]+(.*))?$/.exec(line);
    if (!field) throw unreadable(line);
    const [, key, value = ''] = field;
    if (!HEADER_FIELDS.includes(key)) throw new InputError(`La skill pide «${shown(key)}» en su encabezado. Una skill instalada solo trae instrucciones: los permisos los controla la app.`);
    if (fields.has(key)) throw unreadable(line);
    open = { value: value.trim(), more: [] };
    fields.set(key, open);
    if (open.value && !/^[>|][+-]?$/.test(open.value) && !PLAIN_VALUE.test(open.value)) throw unreadable(line);
  }
  const read = (key: string) => {
    const field = fields.get(key);
    if (!field) return '';
    const first = /^[>|][+-]?$/.test(field.value) ? '' : field.value.replace(/^(["'])([\s\S]*)\1$/, '$2');
    return [first, ...field.more].join(' ').trim();
  };
  const name = read('name');
  const description = read('description');
  if (!NAME.test(name) || DRAWING.test(name)) throw new InputError('El nombre de la skill va en minúsculas, con números y guiones, y no empieza por «icono-» ni «personaje-».');
  if (!/[\p{L}\p{N}]/u.test(description) || description.length > MAX_DESCRIPTION) throw new InputError(`La skill necesita una descripción de hasta ${MAX_DESCRIPTION} caracteres: con ella se decide cuándo usarla.`);
  if (!markdown.slice(found[0].length).trim()) throw new InputError('El SKILL.md viene sin instrucciones.');
  return { name, description };
}

/** La carpeta que termina en el SKILL.md, o toda la ruta si es una carpeta. */
const folderOf = (path: string) => path.replace(/(?:^|\/)SKILL\.md$/, '');

/** La carpeta como se llama en el repositorio, sin los `%` de la dirección. */
function decoded(folder: string): string {
  try {
    return decodeURIComponent(folder);
  } catch {
    throw new InputError('Ese enlace de GitHub no se puede leer. Cópialo desde la carpeta de la skill.');
  }
}

/**
 * Qué se baja para el enlace que envió la persona. De GitHub se baja el repositorio comprimido y se toma la carpeta del
 * enlace, así la skill llega con sus referencias. El primer tramo tras `tree` o `blob` es la rama o la etiqueta.
 */
export function skillLink(address: string): { url: string; repository?: Repository } {
  const { hostname, pathname } = new URL(address);
  if (hostname !== 'github.com' && hostname !== 'www.github.com') return { url: address };
  const [owner, name, view, ref, ...path] = pathname.split('/').filter(Boolean);
  if (!owner || !name) throw new InputError('Envía el enlace del repositorio o de la carpeta de la skill.');
  const folder = view === 'tree' ? path.join('/') : view === 'blob' && path.at(-1) === SKILL_FILE ? folderOf(path.join('/')) : null;
  // Un archivo suelto, una publicación o una descarga: se baja lo que diga el enlace.
  if (view && folder === null) return { url: view === 'blob' ? `https://raw.githubusercontent.com/${owner}/${name}/${[ref, ...path].join('/')}` : address };
  return { url: `https://codeload.github.com/${owner}/${name.replace(/\.git$/, '')}/zip/${ref || 'HEAD'}`, repository: { folder: decoded(folder ?? '') } };
}

export const isZip = (bytes: Buffer): boolean => bytes.subarray(0, 4).toString('latin1') === 'PK\x03\x04';

/** El SKILL.md va primero; lo demás, por su ruta. */
export const inOrder = (files: SkillPackage['files']): SkillPackage['files'] =>
  [...files].sort((a, b) => Number(b.path === SKILL_FILE) - Number(a.path === SKILL_FILE) || a.path.localeCompare(b.path));

/** Lee y comprueba una skill de un `SKILL.md` o de un .zip. Lanza `InputError` con el motivo si no se puede instalar. */
export function readSkillPackage(bytes: Buffer, repository?: Repository): SkillPackage {
  const entries = isZip(bytes) ? unpack(bytes, repository) : [{ path: SKILL_FILE, data: bytes }];
  if (!isZip(bytes) && bytes.length > MAX_FILE_BYTES) throw new InputError('El SKILL.md pesa demasiado para una skill.');
  const files = inOrder(entries.map(({ path, data }) => {
    checkPath(path);
    return { path, text: textOf(path, data) };
  }));
  checkCollisions(files.map(({ path }) => path));
  return { ...header(files[0].text), files };
}
