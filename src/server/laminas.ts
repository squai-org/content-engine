/**
 * Las láminas de un post, un carrusel o una story de foto, compuestas en la carpeta de su pieza (composicion.ts): el
 * productor escribe un HTML por lámina, las mira como van a salir, corrige y entrega. El servidor deja a mano el material
 * y comprueba solo lo técnico: que estén todas, que no pidan nada de fuera y que su medida se pueda dibujar y publicar.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { CAPTURES, DRAFTS, filesUnder } from './composicion.ts';
import { InputError, plainText, resourceKey, type Slide, slug, type VisualResource } from './domain.ts';
import type { ProfileFiles } from './insumos.ts';
import type { McpContent, McpResult, Tool } from './mcp.ts';
import { imageContent } from './resource-tools.ts';
import { pageSize, VIDEO_ASSETS, type Workspace } from './workspace.ts';

/** La skill genérica que guía la composición de láminas; la instala la actualización 249. */
export const SLIDES_SKILL = 'composicion-de-laminas';
/** El servidor con que el productor mira sus láminas: `mcp__laminas__ver`. */
export const SLIDES_SERVER = 'laminas';
const SLIDE = /^lamina-(\d+)\.html$/;
export const isSlide = (path: string) => SLIDE.test(path);
export const slideFile = (number: number) => `lamina-${number}.html`;
export const slideFiles = (count: number) => Array.from({ length: count }, (_, index) => slideFile(index + 1));

export type Size = { width: number; height: number };
/** Las láminas que se dibujan: `outputs[i]` es la imagen de `entries[i]`. */
export type SlidesRender = Size & { dir: string; entries: string[]; outputs: string[]; signal?: AbortSignal };
/** Lo que impide que una lámina salga como se escribió, en frases para el productor, y el texto que se ve en cada una. */
export type SlidesReport = { problems: string[]; texts: string[] };
/** Dibuja láminas de una carpeta, sin red y sin salir de ella (render.ts). */
export type SlidesRenderer = (job: SlidesRender) => Promise<SlidesReport>;

/** La medida de un post o un carrusel nuevo cuya composición no dice otra. */
export const PORTRAIT: Size = { width: 1080, height: 1350 };

/** La medida de una pieza. Con `fixed` es esa; si no, manda la que diga su primera lámina y `usual` es la de siempre. */
export type Measure = { usual: Size; fixed: boolean; instagram: boolean };
/** Lo que Chromium dibuja sin problemas y una red acepta como imagen. */
const PIXELS = { min: 320, max: 4096 };
/** Instagram, al publicar por su API: de 4:5 a 1.91:1. Con aire para el redondeo de medidas como 1200×628. */
export const INSTAGRAM = { min: 0.8, max: 1.92, text: 'de 4:5 a 1.91:1' };

/** Lo que miden ahora las láminas de la carpeta. */
export function slideSize(dir: string, { usual, fixed }: Omit<Measure, 'instagram'>): Size {
  const first = join(dir, slideFile(1));
  return (!fixed && existsSync(first) && pageSize(readFileSync(first, 'utf8'))) || usual;
}

/** Por qué una medida no se puede dibujar o publicar, o vacío. */
function sizeProblem({ width, height }: Size, instagram: boolean): string {
  const measure = `Las láminas miden ${width}×${height}`;
  if (Math.min(width, height) < PIXELS.min || Math.max(width, height) > PIXELS.max) return `${measure}: cada lado va de ${PIXELS.min} a ${PIXELS.max} px.`;
  if (instagram && (width / height < INSTAGRAM.min || width / height > INSTAGRAM.max)) return `${measure} y la pieza sale en Instagram, que acepta ${INSTAGRAM.text}.`;
  return '';
}

export const EXTENSION: Record<string, string> = { 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'font/woff2': '.woff2' };
/** `atkinson-hyperlegible-next-latin-700-normal.woff2`: la familia, el peso y el estilo. */
const FONT_FILE = /^(.+?)(?:-latin(?:-ext)?)?-(\d{3})-(normal|italic)\.woff2$/;
/** Las plantillas piden sus fuentes a Google. Aquí no hay red: las que existen en local están en `FONTS`. */
const GOOGLE_FONTS = /<link\b[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>|@import\s+(?:url\(\s*["']?https:\/\/fonts\.googleapis\.com[^)]*\)|(["'])https:\/\/fonts\.googleapis\.com.*?\1)[^;]*;/gi;
export const FONTS = 'recursos/fuentes.css';
export const TEMPLATES = 'plantillas';

const title = (name: string) => name.split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
/** Sin lo que pide a Google. En una página, `fonts` es el enlace a las fuentes locales que ocupa su lugar. */
export function offline(html: string, fonts = ''): string {
  const local = html.replace(GOOGLE_FONTS, '');
  if (local === html || !fonts) return local;
  const link = `<link rel="stylesheet" href="${fonts}">`;
  return /<\/head>/i.test(local) ? local.replace(/<\/head>/i, `${link}</head>`) : `${link}${local}`;
}

export function write(path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** Un material que el productor pudo adaptar en una versión anterior: el suyo se respeta. */
export const offer = (path: string, content: () => string | Uint8Array) => void (existsSync(path) || write(path, content()));

type Material = {
  workspace: Pick<Workspace, 'root'>;
  profile: ProfileFiles;
  /** Los recursos que la persona nombra al pedir la pieza o su corrección, como `<id>-v<n>`. */
  cited: string[];
};

/** Deja aparte los recursos que nombró la persona, en la versión que citó, y los devuelve en una línea cada uno. */
export function stageCited(dir: string, { resources }: ProfileFiles, cited: string[]): string[] {
  return cited.flatMap((key) => {
    try {
      const { resource, bytes } = resources.read(key);
      const extension = EXTENSION[resource.mime];
      if (!extension) return [];
      // Con su versión en el nombre: otra corrección puede pedir otra.
      const path = `marca/pedidos/${key}${extension}`;
      offer(join(dir, path), () => bytes);
      return [`\`${path}\`: ${resource.kind} «${resource.name}», versión ${resource.version}. Es \`recurso:${key}\`, que nombra la persona.`];
    } catch (error) {
      if (error instanceof InputError) return []; // Ya no existe: la pieza lo avisó al fijar sus insumos.
      throw error;
    }
  });
}

/** Deja las fuentes que hay sin red y su hoja, y las cuenta en una línea. */
export function stageFonts(dir: string, workspace: Pick<Workspace, 'root'>, common: string[]): string[] {
  const faces = common.flatMap((path) => {
    const font = path.startsWith('fonts/') && FONT_FILE.exec(path.slice('fonts/'.length));
    if (!font) return [];
    offer(join(dir, 'recursos', path), () => readFileSync(join(workspace.root, VIDEO_ASSETS, path)));
    return [{ family: title(font[1]), weight: font[2], style: font[3], path }];
  });
  if (!faces.length) return [];
  write(join(dir, FONTS), faces.map(({ family, weight, style, path }) => `@font-face{font-family:"${family}";font-weight:${weight};font-style:${style};src:url("${path}") format("woff2")}`).join('\n'));
  return [`\`${FONTS}\`: las fuentes que hay sin red (${faces.map(({ family, weight }) => `${family} ${weight}`).join(', ')}).`];
}

/** Una plantilla de `{{campos}}` como la abre el productor: con la marca puesta y sin pedir nada a la red. */
export function readableTemplate(dir: string, profile: ProfileFiles, html: string): string {
  return offline(profile.resources.embed(html).replaceAll('{{tokens}}', offline(profile.tokens())), existsSync(join(dir, FONTS)) ? `../${FONTS}` : '');
}

/** Deja en `dir` lo que puede usar el productor, menos las plantillas, y devuelve cada cosa en una línea, para contárselo. */
export function stageSlides(dir: string, { workspace, profile, cited }: Material): string[] {
  const lines = ['`marca/tokens.css`: los colores, fuentes y medidas de la marca.'];
  const tokens = offline(profile.tokens());
  offer(join(dir, 'marca/tokens.css'), () => tokens);

  const { resources } = profile;
  const isCited = (resource: VisualResource) => (cited.includes(resourceKey(resource)) ? ` Es \`recurso:${resourceKey(resource)}\`, que nombra la persona.` : '');
  const names = new Set<string>();
  for (const resource of resources.list()) {
    const extension = EXTENSION[resource.mime];
    if (!extension) continue;
    let name = slug(resource.name) || resource.kind;
    for (let copy = 2; names.has(name); copy += 1) name = `${slug(resource.name) || resource.kind}-${copy}`;
    names.add(name);
    offer(join(dir, 'marca', `${name}${extension}`), () => profile.resources.read(resourceKey(resource)).bytes);
    lines.push(`\`marca/${name}${extension}\`: ${resource.kind} «${resource.name}».${isCited(resource)}`);
  }
  // Los que no están entre los vigentes: una versión anterior, o un recurso retirado.
  const listed = new Set(resources.list().map(resourceKey));
  lines.push(...stageCited(dir, profile, cited.filter((key) => !listed.has(key))));

  const common = profile.commonResources();
  for (const path of common) offer(join(dir, 'recursos', path), () => readFileSync(join(workspace.root, VIDEO_ASSETS, path)));
  for (const [folder, label] of [['icons', 'íconos SVG'], ['peeps', 'personajes SVG']] as const) {
    const count = common.filter((path) => path.startsWith(`${folder}/`)).length;
    if (count) lines.push(`\`recursos/${folder}/\`: ${count} ${label}.`);
  }
  lines.push(...stageFonts(dir, workspace, common));
  return lines;
}

/** Guarda en `foto/` una foto que llegó como data URI o como archivo. Siempre la vigente: la persona pudo cambiarla. */
export function stagePhoto(dir: string, name: string, source: { data: string } | { file: string }): string {
  const keep = (extension: string, bytes: Buffer) => {
    const path = `foto/${name}${extension}`;
    // La anterior puede tener otra extensión: si queda, la composición de antes la sigue mostrando sin que nada falle.
    const before = stagedPhoto(dir, name);
    if (before && before !== path) rmSync(join(dir, before));
    write(join(dir, path), bytes);
    return path;
  };
  if ('file' in source) {
    return keep(extname(source.file).toLowerCase(), readFileSync(source.file));
  }
  const [, mime = '', data = ''] = /^data:([^;,]+)[^,]*,(.*)$/s.exec(source.data) ?? [];
  return keep(EXTENSION[mime.toLowerCase()] ?? '.jpg', Buffer.from(data, 'base64'));
}

/** La foto `name` que ya está en la carpeta, con su ruta. */
export function stagedPhoto(dir: string, name: string): string | null {
  const folder = join(dir, 'foto');
  const found = existsSync(folder) && readdirSync(folder).find((file) => basename(file, extname(file)) === name);
  return found ? `foto/${found}` : null;
}

/** Las láminas que ya hay en la carpeta, por número. */
export const writtenSlides = (dir: string): number[] =>
  (existsSync(dir) ? readdirSync(dir) : []).flatMap((name) => Number(SLIDE.exec(name)?.[1] ?? 0) || []).sort((a, b) => a - b);

/** La huella de la marca con que se prepara la carpeta: sus tokens, sus recursos y sus plantillas. */
export const brandPrint = (profile: ProfileFiles, templates: string[]): string =>
  createHash('sha256').update(JSON.stringify([profile.tokens(), profile.resources.list().map(resourceKey), templates.map((name) => profile.read('templates', name))])).digest('hex');
/** Lo que sale de la marca y se vuelve a dejar si cambia. */
export const BRANDED = ['marca', TEMPLATES];

/** Los íconos y personajes que ninguna lámina ni estilo nombra. */
export function unusedDrawings(dir: string): string[] {
  const files = filesUnder(dir);
  const drawings = files.filter((path) => /^recursos\/(?:icons|peeps)\//.test(path));
  const written = files.filter((path) => /\.(?:html|css)$/.test(path)).map((path) => readFileSync(join(dir, path), 'utf8')).join('\n');
  return drawings.filter((path) => !written.includes(basename(path)));
}

/** Lo que una plantilla incrustaba en la página, en sus archivos: así el productor puede leer el HTML. */
const EMBEDDED = /data:([\w.+/-]+);base64,([A-Za-z0-9+/=]{2000,})/g;

/**
 * Deja en la carpeta las láminas de una pieza de antes, hecha con plantilla, como se dibujaron: de ellas parte su
 * corrección. `except`: las que no se tocan.
 */
export function writePages(dir: string, pages: string[], except: number[] = []): void {
  const fonts = existsSync(join(dir, FONTS)) ? FONTS : '';
  pages.forEach((html, index) => {
    if (except.includes(index + 1)) return;
    write(join(dir, slideFile(index + 1)), offline(html, fonts).replace(EMBEDDED, (whole, mime: string, data: string) => {
      const extension = EXTENSION[mime.toLowerCase()];
      if (!extension) return whole;
      const bytes = Buffer.from(data, 'base64');
      const path = `recursos/antes/${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}${extension}`;
      write(join(dir, path), bytes);
      return path;
    }));
  });
}

const OWN_DESIGN = 'El diseño es tuyo: nace de lo que dice esta pieza y de la marca del perfil.';
const START = 'Las plantillas muestran cómo se ha resuelto antes; puedes partir de una, tomar una parte o no usar ninguna. Lo que cambies se queda en esta pieza.';

/** Qué se le pide al componer. El diseño es suyo: aquí van solo la entrega, las medidas y los límites del render. */
export function slidesBrief(dir: string, { usual: { width, height }, fixed, instagram }: Measure, material: string[]): string {
  const other = fixed ? '' : ` Esa es la medida de siempre: si la pieza pide otra, dila en \`${slideFile(1)}\` con \`<meta name="size" content="ANCHOxALTO">\` y vale para todas.${instagram ? ` Instagram acepta ${INSTAGRAM.text}.` : ''}`;
  return [
    [
      `Compón las láminas en la carpeta \`${dir}\`, una por archivo: \`${slideFile(1)}\`, \`${slideFile(2)}\` y así, en orden. Cada una es una página HTML de ${width}×${height} px.${other}`,
      `Es la única carpeta donde puedes escribir. Si ya tiene trabajo tuyo, parte de él; si quieres probar direcciones distintas antes de decidir, hazlo en \`${DRAFTS}/\`, que no se entrega.`,
    ].join(' '),
    material.some((line) => line.startsWith(`\`${TEMPLATES}/`)) ? `${OWN_DESIGN} ${START}` : OWN_DESIGN,
    `Mira cada lámina con la herramienta \`ver\` de \`${SLIDES_SERVER}\`: te la muestra como va a salir. Corrige lo que no funcione y entrega cuando estés conforme.`,
    'Al dibujarlas no hay red: usa rutas relativas a archivos de la carpeta.',
    `Material en la carpeta:\n${material.map((line) => `- ${line}`).join('\n')}`,
  ].join('\n\n');
}

const text = (value: string, isError = false): McpResult => ({ content: [{ type: 'text', text: value }], isError });
/** Cuántas fotos puede pedir en un encargo: cada una es otra búsqueda en la web. */
const MAX_PHOTOS = 3;
/** Dónde queda de qué página salió cada foto. */
const PHOTO_SOURCES = 'foto/fuentes.txt';

/**
 * `buscar_foto`: quien compone no tiene red. Otro encargo busca en la web (`find`) y aquí solo llega la foto, a la
 * carpeta de la pieza.
 */
export function photoTool(dir: string, find: (what: string) => Promise<{ url: string; data: string } | null>): Tool {
  let asked = 0;
  return {
    name: 'buscar_foto',
    description: 'Busca una foto de archivo en Pexels y la deja en `foto/`. Describe qué debe verse, el encuadre y dónde necesitas aire para el texto.',
    inputSchema: { type: 'object', properties: { que: { type: 'string', minLength: 1 } }, required: ['que'], additionalProperties: false },
    async run({ que }): Promise<McpResult> {
      if (++asked > MAX_PHOTOS) return text(`Ya pediste ${MAX_PHOTOS} fotos en este encargo: usa una de las que tienes o compón sin foto.`, true);
      const photo = await find(String(que ?? ''));
      if (!photo) return text('No apareció una foto que sirva. Prueba con otra descripción o compón sin foto.', true);
      const count = existsSync(join(dir, 'foto')) ? readdirSync(join(dir, 'foto')).length : 0;
      const path = stagePhoto(dir, `busqueda-${count + 1}`, { data: photo.data });
      appendFileSync(join(dir, PHOTO_SOURCES), `${path}: ${photo.url}\n`);
      const mime = Object.keys(EXTENSION).find((type) => EXTENSION[type] === extname(path)) ?? 'image/jpeg';
      const image = imageContent(readFileSync(join(dir, path)), mime);
      return { content: [{ type: 'text', text: `Foto en \`${path}\`.` }, ...(image ? [image] : [])], isError: false };
    },
  };
}

type Look = { dir: string; measure: Measure; render: SlidesRenderer; signal?: AbortSignal };

/** Dibuja láminas de la carpeta a la medida que digan. Una medida que no sirve no se dibuja. */
export async function drawFolder({ dir, measure, render, signal }: Look, entries: string[], outputs: string[]): Promise<SlidesReport> {
  const size = slideSize(dir, measure);
  const problem = measure.fixed ? '' : sizeProblem(size, measure.instagram);
  return problem ? { problems: [problem], texts: [] } : render({ ...size, dir, entries, outputs, signal });
}

/** `ver`: dibuja lo que hay en la carpeta en este momento y lo muestra. Lo que devuelve no se entrega. */
export function slideTools(look: Look): Tool[] {
  const { dir } = look;
  return [{
    name: 'ver',
    description: 'Dibuja tus láminas como van a salir y te las muestra, con lo que impida dibujarlas bien. Sin `laminas`, todas.',
    inputSchema: {
      type: 'object',
      properties: { laminas: { type: 'array', items: { type: 'integer', minimum: 1 }, description: 'Los números de las que quieres ver.' } },
      additionalProperties: false,
    },
    async run({ laminas }): Promise<McpResult> {
      const asked = Array.isArray(laminas) ? laminas.map(Number) : [];
      const numbers = writtenSlides(dir).filter((number) => !asked.length || asked.includes(number));
      if (!numbers.length) return text(`Todavía no hay láminas que mostrar: escribe \`${slideFile(1)}\`.`, true);
      const outputs = numbers.map((number) => join(dir, CAPTURES, `lamina-${number}.jpg`));
      for (const output of outputs) rmSync(output, { force: true });
      const { problems } = await drawFolder(look, numbers.map(slideFile), outputs);
      const images = numbers.flatMap((number, index): McpContent[] => {
        const image = existsSync(outputs[index]) ? imageContent(readFileSync(outputs[index]), 'image/jpeg') : null;
        return image ? [{ type: 'text', text: `Lámina ${number}` }, image] : [];
      });
      return { content: [{ type: 'text', text: problems.length ? `Problemas al dibujar:\n${problems.map((problem) => `- ${problem}`).join('\n')}` : 'Sin problemas al dibujar.' }, ...images], isError: false };
    },
  }];
}

const letters = (text: string) => text.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

/** Los textos de la pieza que no se leen en su lámina. El dibujo puede llevar más; lo que lee y aprueba la persona no puede faltar. */
export function missingTexts(slides: Slide[], texts: string[]): string[] {
  return slides.flatMap(({ kicker, title: heading, body, note }, index) => {
    const seen = letters(texts[index] ?? '');
    return [kicker, heading, body, note]
      .map(plainText)
      .filter((text) => text && !seen.includes(letters(text)))
      .map((text) => `La lámina ${index + 1} no muestra el texto «${text}».`);
  });
}
