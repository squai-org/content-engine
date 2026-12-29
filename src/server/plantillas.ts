/**
 * Las plantillas de un perfil: diseños de post o carrusel que se vuelven a usar. Una plantilla es un archivo
 * `templates/<id>.html`; su identidad es `plantilla:<id>-v<n>`, con el número de su historial, y el nombre es solo una
 * etiqueta. El archivo lleva su nombre, para qué sirve y de dónde salió, así que todo cambia y vuelve atrás junto.
 *
 * Hay dos formas. Una escrita a mano es una página con `{{campos}}`. Un diseño guardado desde una pieza lleva todas sus
 * láminas y lo que usan, cada archivo después de una línea `<!-- archivo: ruta -->`; lo que no es texto apunta a su
 * recurso. Aquí no se juzga cuál conviene: eso lo decide quien compone.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { extname, join, posix } from 'node:path';
import type { Context } from './context.ts';
import { InputError, slug } from './domain.ts';
import type { ProfileFiles } from './insumos.ts';
import { drawFolder, isSlide, PORTRAIT, type Size, slideFiles, stageFonts, write, writePages } from './laminas.ts';
import { preview, SAMPLE_PHOTO } from './rendering.ts';
import { pageSize, templateMeta, VIDEO_ASSETS } from './workspace.ts';

export type Part = { path: string } & ({ text: string } | { resource: string } | { bytes: Buffer });
type History = Pick<ProfileFiles, 'read' | 'versions' | 'version' | 'write'>;

// ---- Identidad ----

export type TemplateCite = { cite: string; id: string; version: number };
const CITE = /plantilla:([a-z0-9][a-z0-9-]*?)-v(\d+)(?![\w-])/g;
export const replaceTemplateCites = (text: string, render: (ref: TemplateCite) => string): string =>
  text.replace(CITE, (cite, id, version) => render({ cite, id, version: Number(version) }));

export const templateCite = (id: string, version: number): string => `plantilla:${id}-v${version}`;
export const templateFile = (id: string): string => `${id}.html`;
export const templateId = (file: string): string => file.replace(/\.html$/, '');

/** Las plantillas que cita un texto, cada una en su versión. */
export function templateCites(text: string): TemplateCite[] {
  const found = [...text.matchAll(CITE)].map(([, id, version]) => ({ cite: templateCite(id, Number(version)), id, version: Number(version) }));
  return [...new Map(found.map((each) => [each.cite, each])).values()];
}

/** El contenido de una versión, también si la plantilla ya se retiró. Null si el historial no la conserva. */
export function savedTemplate(files: History, { id, version }: Pick<TemplateCite, 'id' | 'version'>): string | null {
  const found = files.version('templates', templateFile(id), version);
  return found && !found.deleted ? found.content : null;
}

/** Qué versión del historial dice exactamente eso, o null. */
export function versionOf(files: History, id: string, html: string): number | null {
  const name = templateFile(id);
  return files.versions('templates', name).find((entry) => files.version('templates', name, entry.id)?.content === html)?.id ?? null;
}

/** La vigente con su número. Si llegó al disco sin pasar por la app, se registra como está: sin versión no se puede citar. */
export function currentTemplate(files: History, id: string): { html: string; version: number } | null {
  const html = files.read('templates', templateFile(id));
  if (html === null) return null;
  const known = versionOf(files, id, html);
  if (known !== null) return { html, version: known };
  files.write('templates', templateFile(id), html, 'previa');
  return { html, version: versionOf(files, id, html) as number };
}

// ---- Nombre, contexto y procedencia ----

export type Sheet = { name: string; context: string; origin: string };
const escaped = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const plain = (value: string) => value.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const tag = (name: string, value: string) => `<meta name="${name}" content="${escaped(value)}">`;
const metaOf = (html: string, name: string) => plain(new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(html)?.[1] ?? '').trim();

export const sheetOf = (id: string, html: string): Sheet => ({ name: metaOf(html, 'nombre') || id, context: metaOf(html, 'contexto'), origin: metaOf(html, 'origen') });

/** El mismo diseño con otro nombre o contexto. */
export function withSheet(html: string, sheet: Pick<Sheet, 'name' | 'context'>): string {
  return [['contexto', sheet.context], ['nombre', sheet.name]].reduce((text, [name, value]) => {
    const own = new RegExp(`<meta name="${name}" content="[^"]*"\\s*/?>`);
    return own.test(text) ? text.replace(own, () => tag(name, value)) : text.replace(/<meta name="formats"[^>]*>/, (formats) => `${formats}\n${tag(name, value)}`);
  }, html);
}

const normal = (name: string) => slug(name);

/** La plantilla del perfil que ya se llama así, sin contar mayúsculas, tildes ni espacios. */
export function sameName(files: Pick<ProfileFiles, 'list' | 'read'>, name: string, except?: string): string | null {
  const ids = files.list('templates').filter((file) => file.endsWith('.html')).map(templateId);
  return ids.find((id) => id !== except && [id, normal(sheetOf(id, files.read('templates', templateFile(id)) ?? '').name)].includes(normal(name))) ?? null;
}

/** Un identificador que nadie usó: el de una retirada conserva su historial y no se recicla. */
export function newTemplateId(files: Pick<ProfileFiles, 'read' | 'versions'>, name: string): string {
  const base = slug(name).slice(0, 60).replace(/-+$/, '') || 'plantilla';
  const used = (id: string) => files.read('templates', templateFile(id)) !== null || files.versions('templates', templateFile(id)).length > 0;
  let id = base;
  for (let copy = 2; used(id); copy += 1) id = `${base}-${copy}`;
  return id;
}

// ---- Los archivos de un diseño guardado ----

const MARK = /^<!-- archivo: (.+?)(?: = recurso:([\da-f-]+-v\d+))? -->\r?$/gm;
const FIRST = /^<!-- archivo: lamina-1\.html -->\r?$/m;
export const isDesign = (html: string): boolean => FIRST.test(html);
const safe = (path: string) => !/[\\:*?"<>|\0]/.test(path) && path.split('/').every((segment) => segment && segment !== '.' && segment !== '..');

/** Los archivos de un diseño guardado, en orden. */
export function partsOf(html: string): Part[] {
  const marks = [...html.matchAll(MARK)];
  return marks.map((mark, index): Part => {
    const [line, path, resource] = mark;
    if (!safe(path)) throw new InputError(`La plantilla nombra un archivo que no puede tener: ${path}.`);
    return resource ? { path, resource } : { path, text: html.slice(mark.index + line.length, marks[index + 1]?.index).replace(/^\n|\n$/g, '') };
  });
}

/** Por qué un diseño guardado dejaría de servir, o null. */
export function designProblem(before: string | null, after: string): string | null {
  if (before !== null && isDesign(before) && !isDesign(after)) return 'perdería sus láminas';
  if (!isDesign(after)) return null;
  const parts = partsOf(after);
  return new Set(parts.map(({ path }) => path)).size < parts.length ? 'tendría dos veces el mismo archivo' : null;
}

export type Design = Sheet & { formats: string[]; size: Size; parts: Part[] };

/** El archivo de una plantilla con el diseño de una pieza. */
export function designFile({ name, context, origin, formats, size, parts }: Design): string {
  const head = [
    '<!doctype html>', '<html lang="es">', '<head>', '<meta charset="utf-8">',
    tag('size', `${size.width}x${size.height}`), tag('formats', formats.join(',')), tag('nombre', name), tag('contexto', context), tag('origen', origin),
    '</head>', '</html>',
  ];
  const body = parts.map((part) => {
    if ('resource' in part) return `<!-- archivo: ${part.path} = recurso:${part.resource} -->`;
    if ('bytes' in part) throw new Error(`Falta guardar ${part.path} como recurso.`);
    return `<!-- archivo: ${part.path} -->\n${part.text.replaceAll('<!-- archivo:', '<!-- archivo :')}`;
  });
  return `${[...head, ...body].join('\n')}\n`;
}

/** Lo que una página o una hoja de estilos pide: `url(…)`, `src`, `href` e `@import`. */
const LINK = /(\burl\(\s*(?:["']|&quot;|&#0?39;)?|\b(?:href|src|poster)\s*=\s*["']|@import\s+["'])([^"')\s&]+)/gi;

/** La ruta desde la raíz de la carpeta de lo que pide `from`, o null si no es un archivo suyo. */
function targetOf(from: string, link: string): string | null {
  if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(link)) return null;
  const [path] = link.split(/[?#]/);
  const decoded = /%[\da-f]{2}/i.test(path) ? decodeURI(path) : path;
  const target = posix.normalize(posix.join(posix.dirname(from), decoded));
  return !path || target.startsWith('..') ? null : target;
}

export const linksOf = (from: string, text: string): string[] => [...new Set([...text.matchAll(LINK)].flatMap(([, , link]) => targetOf(from, link) ?? []))];

/**
 * Deja en `dir` los archivos de un diseño. Con `base` van en esa subcarpeta, y sus rutas se ajustan para que una lámina
 * copiada a la raíz se vea igual.
 */
export function unpack(dir: string, parts: Part[], { resources }: Pick<ProfileFiles, 'resources'>, base = ''): void {
  const own = new Set(parts.map(({ path }) => path).filter((path) => !isSlide(path)));
  for (const part of parts) {
    const { path } = part;
    const target = join(dir, base, path);
    if ('bytes' in part) write(target, part.bytes);
    else if ('resource' in part) write(target, resources.read(part.resource).bytes);
    else {
      const from = isSlide(path) ? path : posix.join(base, path);
      write(target, !base ? part.text : part.text.replace(LINK, (whole, before: string, link: string) => {
        const wanted = targetOf(path, link);
        if (!wanted) return whole;
        const moved = own.has(wanted) ? posix.join(base, wanted) : wanted;
        return `${before}${encodeURI(posix.relative(posix.dirname(from), moved))}${/[?#].*$/.exec(link)?.[0] ?? ''}`;
      }));
    }
  }
}

// ---- Su muestra ----

export type Sample = { images: string[]; problems: string[] };
type Engines = Pick<Context, 'workspace' | 'renderSlides' | 'settlePages'> & { config: { dataDir: string } };
/** Una foto neutra: la muestra se dibuja sin red. */
const NEUTRAL = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1600"><rect width="1600" height="1600" fill="#8a8f98"/></svg>').toString('base64')}`;

const drawn = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((name) => /^\d+\.jpg$/.test(name)).sort((a, b) => parseInt(a) - parseInt(b)).map((name) => join(dir, name)) : [];

/** Cuántas láminas tiene la muestra, sin dibujarla. */
const sampleCount = (profile: ProfileFiles, html: string): number =>
  isDesign(html) ? partsOf(html).filter(({ path }) => isSlide(path)).length : (preview(profile, html, '')?.slides.length ?? 0);

/** Dónde sirve la app cada lámina de la muestra de una versión (routes/templates.ts). */
export const sampleLinks = (profile: ProfileFiles, owner: string, { id, version }: Pick<TemplateCite, 'id' | 'version'>, html: string): string[] =>
  Array.from({ length: sampleCount(profile, html) }, (_, index) => `api/profiles/${owner}/templates/${id}/versions/${version}/sample/${index + 1}`);

/** Dibuja láminas ya descritas en una carpeta temporal y las deja en `target`. */
async function draw(ctx: Engines, profile: ProfileFiles, target: string, size: Size, prepare: (dir: string) => Promise<number> | number, signal?: AbortSignal): Promise<Sample> {
  const dir = `${target}.${randomUUID()}`;
  mkdirSync(dir, { recursive: true });
  try {
    stageFonts(dir, ctx.workspace, profile.commonResources());
    const count = await prepare(dir);
    const outputs = Array.from({ length: count }, (_, index) => join(dir, 'muestra', `${index + 1}.jpg`));
    const { problems } = await drawFolder({ dir, measure: { usual: size, fixed: true, instagram: false }, render: ctx.renderSlides, signal }, slideFiles(count), outputs);
    if (problems.length || !count) return { images: [], problems };
    // Si otro la dibujó mientras tanto, sirve la suya.
    if (!existsSync(target)) renameSync(join(dir, 'muestra'), target);
    return { images: drawn(target), problems: [] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Un diseño guardado, o por guardar, como se ve con la marca del perfil. */
export function drawParts(ctx: Engines, target: string, profile: ProfileFiles, size: Size, parts: Part[], signal?: AbortSignal): Promise<Sample> {
  return draw(ctx, profile, target, size, (dir) => {
    write(join(dir, 'marca/tokens.css'), profile.tokens());
    const own = new Set(parts.map(({ path }) => path));
    for (const path of parts.flatMap((part) => ('text' in part ? linksOf(part.path, part.text) : []))) {
      const common = join(ctx.workspace.root, VIDEO_ASSETS, path.slice('recursos/'.length));
      if (path.startsWith('recursos/') && !own.has(path) && !existsSync(join(dir, path)) && existsSync(common)) write(join(dir, path), readFileSync(common));
    }
    unpack(dir, parts, profile);
    return parts.filter(({ path }) => isSlide(path)).length;
  }, signal);
}

export const sampleFolder = (config: { dataDir: string }, print: unknown): string =>
  join(config.dataDir, 'cache', 'plantillas', createHash('sha256').update(JSON.stringify(print)).digest('hex'));

/** Cómo se ve una plantilla con la marca del perfil. Se dibuja una vez por contenido. */
export async function drawSample(ctx: Engines, profile: ProfileFiles, html: string, signal?: AbortSignal): Promise<Sample> {
  const target = sampleFolder(ctx.config, [html, profile.tokens()]);
  const kept = drawn(target);
  if (kept.length) return { images: kept, problems: [] };
  const size = pageSize(html) ?? PORTRAIT;
  if (isDesign(html)) return drawParts(ctx, target, profile, size, partsOf(html), signal);
  return draw(ctx, profile, target, size, async (dir) => {
    const pages = (preview(profile, html, '')?.slides ?? []).map((page) => page.replaceAll(SAMPLE_PHOTO, NEUTRAL));
    writePages(dir, pages.some((page) => /<script/i.test(page)) ? await ctx.settlePages(pages, size) : pages);
    return pages.length;
  }, signal);
}

/** La primera lámina de un diseño dice su medida, para que la pieza que parta de él mida lo mismo. */
export function withSize(html: string, { width, height }: Size): string {
  if (pageSize(html) || (width === PORTRAIT.width && height === PORTRAIT.height)) return html;
  const meta = `<meta name="size" content="${width}x${height}">`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (head) => `${head}${meta}`) : `${meta}${html}`;
}

export const isText = (path: string): boolean => ['.html', '.css', '.svg'].includes(extname(path).toLowerCase());
export const formatsOf = (html: string): string[] => templateMeta(html)?.formats.filter((format) => format === 'post' || format === 'carrusel') ?? [];
