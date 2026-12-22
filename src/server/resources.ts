import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { InputError, type Insumos, PHOTO_MAX_BYTES, RESOURCE_KINDS, resourceKey, type ResourcePack, type VisualResource } from './domain.ts';
import { BACKDROP_TYPES } from './media.ts';
import { withBrowser } from './render.ts';

type Upload = Omit<VisualResource, 'id' | 'version'> & { bytes: Buffer };
type Entry = VisualResource & { retired?: boolean };
type Read = (key: string) => { resource: Entry; bytes: Buffer<ArrayBuffer> };

export type ResourceLibrary = {
  read: Read;
  list(): VisualResource[];
  save(uploads: Upload[], id?: string): VisualResource[];
  retire(id: string): void;
  embed(html: string): string;
};

/** Se ejecuta en una página vacía y sin red. Nunca montar el documento recibido en la página. */
function staticSvg(source: string): string | null {
  if (/<!DOCTYPE|<\?xml-stylesheet/i.test(source)) return null;
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.tagName !== 'svg' || !root.querySelector('path,rect,circle,ellipse,polygon,polyline,line,text')) return null;
  const tags = new Set('svg g path rect circle ellipse line polyline polygon defs clipPath linearGradient radialGradient stop title desc text tspan'.split(' '));
  const attrs = new Set(('xmlns xmlns:xlink version viewBox preserveAspectRatio width height x y x1 y1 x2 y2 cx cy r rx ry fx fy d points ' +
    'fill fill-rule fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-opacity stroke-miterlimit stroke-dasharray stroke-dashoffset ' +
    'id transform opacity clip-path clip-rule offset stop-color stop-opacity gradientUnits gradientTransform font-size text-anchor').split(' '));
  for (const element of doc.querySelectorAll('*')) {
    if (element.namespaceURI !== 'http://www.w3.org/2000/svg' || !tags.has(element.tagName)) return null;
    for (const { name, value } of element.attributes) {
      if (!attrs.has(name)) return null;
      if (['fill', 'stroke', 'clip-path', 'stop-color'].includes(name) &&
          !/^(?:#[\da-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([\d., %+-]+\)|url\(#[\w-]+\))$/i.test(value.trim())) return null;
    }
  }
  return new XMLSerializer().serializeToString(root);
}

/** Valida todo el lote antes de publicar siquiera el primer archivo. */
export async function validateResources(form: FormData, chromiumPath: string | undefined): Promise<Upload[]> {
  const kind = RESOURCE_KINDS.find(value => value === form.get('kind'));
  if (!kind) throw new InputError('Elige el tipo de recurso.');
  const files = form.getAll('files');
  if (!files.length || files.length > 50) throw new InputError('Selecciona entre 1 y 50 archivos.');
  const field = (key: string) => {
    const value = form.get(key);
    return typeof value === 'string' ? value.trim() : '';
  };
  let pack: ResourcePack | undefined;
  if (files.length > 1 || field('pack') || field('source') || field('terms')) {
    pack = { name: field('pack'), source: field('source'), terms: field('terms') };
    if (!pack.name || !pack.source || !pack.terms) throw new InputError('Indica el nombre, la procedencia y las condiciones de uso del paquete.');
  }
  const uploads: Upload[] = [];
  for (const file of files) {
    if (typeof file === 'string' || !file.name || /[\\/\0]/.test(file.name)) throw new InputError('Archivo inválido.');
    if (!file.size || file.size > PHOTO_MAX_BYTES) throw new InputError('Cada archivo debe tener contenido y pesar como máximo 15 MB.');
    const bytes = Buffer.from(await file.arrayBuffer());
    const ext = extname(file.name).toLowerCase();
    const image = BACKDROP_TYPES[ext];
    let mime: string;
    if (kind === 'fuente') {
      if (ext !== '.woff2' || bytes.toString('latin1', 0, 4) !== 'wOF2') throw new InputError('Se requiere una fuente WOFF2 válida.');
      mime = 'font/woff2';
    } else if (ext === '.svg') {
      mime = 'image/svg+xml';
    } else {
      if (kind === 'svg' || !image?.matches(bytes)) throw new InputError('Se requiere una imagen JPG, PNG, WebP o SVG compatible con el tipo elegido.');
      mime = image.mime;
    }
    if (file.type && file.type !== 'application/octet-stream' && file.type !== mime) throw new InputError(`El tipo de ${file.name} no corresponde a su extensión.`);
    uploads.push({ kind, name: file.name, mime, bytes, ...(pack && { pack }) });
  }
  return withBrowser(chromiumPath, async browser => {
    const page = await browser.newPage({ offline: true });
    for (const upload of uploads) {
      const { mime, bytes, name } = upload;
      if (mime === 'image/svg+xml') {
        const svg = await page.evaluate(staticSvg, bytes.toString('utf8'));
        if (!svg) throw new InputError(`SVG no admitido: ${name}. Usa formas estáticas sin HTML, scripts, estilos ni enlaces externos.`);
        upload.bytes = Buffer.from(svg);
      } else {
        const valid = await page.evaluate(async ({ data, mime }) => {
          const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
          try {
            if (mime === 'font/woff2') await new FontFace('Prueba', bytes).load();
            else (await createImageBitmap(new Blob([bytes], { type: mime }))).close();
            return true;
          } catch {
            return false;
          }
        }, { data: bytes.toString('base64'), mime });
        if (!valid) throw new InputError(`${mime === 'font/woff2' ? 'Fuente' : 'Imagen'} inválida: ${name}.`);
      }
    }
    return uploads;
  });
}

/** El índice publica un lote de una vez. Los archivos inmutables sobreviven a la rotación del historial de edición. */
export function resourceLibrary(folder: string): ResourceLibrary {
  const index = join(folder, 'indice.json');
  const entries = (): Entry[] => existsSync(index) ? JSON.parse(readFileSync(index, 'utf8')) : [];
  function publish(rows: Entry[]) {
    const tmp = join(folder, randomUUID() + '.tmp');
    try {
      writeFileSync(tmp, JSON.stringify(rows));
      renameSync(tmp, index);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  function active(rows: Entry[], id: string) {
    const entry = rows.findLast(row => row.id === id);
    if (!entry || entry.retired) throw new InputError('Recurso no encontrado.', 404);
    return entry;
  }
  function read(key: string) {
    const resource = entries().find(row => resourceKey(row) === key);
    if (!resource) throw new InputError('Versión del recurso no encontrada en este perfil.', 404);
    return { resource, bytes: readFileSync(join(folder, key)) };
  }

  return {
    read,
    list(): VisualResource[] {
      const latest = new Map(entries().map(row => [row.id, row]));
      return [...latest.values()].filter(row => !row.retired);
    },
    save(uploads: Upload[], id?: string): VisualResource[] {
      const rows = entries();
      const previous = id ? active(rows, id) : undefined;
      if (previous && (uploads.length !== 1 || previous.kind !== uploads[0].kind)) {
        throw new InputError('Sustituye por un solo archivo del mismo tipo.');
      }
      mkdirSync(folder, { recursive: true });
      const added: VisualResource[] = [];
      try {
        for (const { bytes, ...file } of uploads) {
          const resource = { ...file, id: previous?.id ?? randomUUID(), version: (previous?.version ?? 0) + 1 };
          writeFileSync(join(folder, resourceKey(resource)), bytes, { flag: 'wx' });
          added.push(resource);
        }
        publish([...rows, ...added]);
        return added;
      } catch (error) {
        for (const row of added) rmSync(join(folder, resourceKey(row)), { force: true });
        throw error;
      }
    },
    retire(id: string) {
      const rows = entries();
      active(rows, id).retired = true;
      publish(rows);
    },
    embed: embedWith(read),
  };
}

/** Las referencias `recurso:<id>-v<n>` de un texto, sin repetir. */
export function resourceRefs(text: string): string[] {
  return [...new Set([...text.matchAll(/recurso:([\da-f-]+-v\d+)/g)].map((match) => match[1]))];
}

/** Si un texto cita alguna versión del recurso `id` con `recurso:<id>-v<n>`. */
export function citesResource(text: string, id: string): boolean {
  return resourceRefs(text).some((ref) => ref.slice(0, ref.lastIndexOf('-v')) === id);
}

function embedWith(read: Read) {
  return (html: string): string =>
    html.replace(/recurso:([\da-f-]+-v\d+)/g, (_, key: string) => {
      const { resource, bytes } = read(key);
      return `data:${resource.mime};base64,${bytes.toString('base64')}`;
    });
}

/**
 * La biblioteca vista desde un perfil: la suya, que es la única que gestiona, y la general, que solo lee. Cada
 * recurso dice su ámbito; una clave que no es del perfil se busca en la general.
 */
export function layeredLibrary(own: ResourceLibrary, general: ResourceLibrary): ResourceLibrary {
  const read: Read = (key) => {
    try {
      return own.read(key);
    } catch (error) {
      if (error instanceof InputError && error.code === 404) return general.read(key);
      throw error;
    }
  };
  return {
    read,
    list: () => [
      ...own.list().map((row) => ({ ...row, scope: 'perfil' as const })),
      ...general.list().map((row) => ({ ...row, scope: 'general' as const })),
    ],
    save: (uploads, id) => own.save(uploads, id),
    retire: (id) => own.retire(id),
    embed: embedWith(read),
  };
}

/**
 * La biblioteca tal como quedó en unos insumos: solo resuelve sus propias versiones, con los bytes del almacén. Una
 * versión que falta no se cambia por otra: se rechaza como en la biblioteca viva.
 */
export function frozenLibrary(entries: Insumos['resources'], blob: (hash: string) => Buffer<ArrayBuffer> | null): ResourceLibrary {
  const read: Read = (key) => {
    const entry = entries[key];
    const bytes = entry && blob(entry.sha256);
    if (!entry || !bytes) throw new InputError(`Falta el recurso recurso:${key} en los insumos aprobados.`, 404);
    return { resource: entry.resource, bytes };
  };
  const frozen = () => {
    throw new InputError('Los insumos aprobados de una pieza no se editan.', 409);
  };
  return {
    read,
    list: () => Object.values(entries).filter((entry) => entry.listed).map((entry) => entry.resource),
    save: frozen,
    retire: frozen,
    embed: embedWith(read),
  };
}
