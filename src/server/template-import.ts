import {
  BLOCK_ATTRIBUTES,
  BLOCK_TAGS,
  type BlockNode,
  type BlockTag,
  TEMPLATE_FORMATS,
  type TemplateFormat,
  FONT_FAMILY,
  freshId,
  type ImportedLayer,
  type ImportReport,
  InputError,
  isSafeCss,
  type Layer,
  parseDocument,
  RESOURCE_REF,
  SCAN_STYLES,
  type ScanElement,
  type ScanStyle,
  SLIDE_FIELDS,
  type SlideField,
  SVG_ATTRIBUTES,
  SVG_TAGS,
  type SvgNode,
  type SvgTag,
  TEMPLATE_SCHEMA,
  type TemplateDocument,
  type TemplateScan,
  type TextStyle,
  type Value,
} from './domain.ts';
import { templateMeta } from './workspace.ts';

/**
 * Importa una plantilla HTML de post o carrusel a una plantilla visual nueva (ADR 0003): reutiliza sus medidas
 * y su formato, convierte en capas nativas lo que el documento sabe representar y deja como bloque opaco, con
 * su aspecto en línea, lo que no. Lo que no pasa queda en el informe como contenido que requiere intervención.
 * El original no cambia. La lectura del original (`TemplateScan`) la hace el navegador, que es quien sabe dónde
 * cae cada elemento; esta función es pura.
 */

const LIMITS = { nodes: 5000, depth: 64, text: 100_000 };

function invalidScan(reason: string): never {
  throw new InputError(`La lectura del original es inválida: ${reason}`);
}

/** La lectura del navegador, comprobada: llega de afuera. */
function scanIn(value: unknown): TemplateScan {
  let nodes = 0;
  const record = (entry: unknown, where: string) =>
    typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? (entry as Record<string, unknown>) : invalidScan(`${where} debe ser un objeto.`);
  const strings = (entry: unknown, where: string): Record<string, string> => {
    const source = record(entry ?? {}, where);
    for (const text of Object.values(source)) if (typeof text !== 'string' || text.length > LIMITS.text) invalidScan(`${where} deben ser textos.`);
    return source as Record<string, string>;
  };
  const element = (entry: unknown, depth: number): ScanElement => {
    if (++nodes > LIMITS.nodes) invalidScan(`admite hasta ${LIMITS.nodes} nodos.`);
    if (depth > LIMITS.depth) invalidScan(`admite hasta ${LIMITS.depth} niveles.`);
    const source = record(entry, 'Un elemento');
    if (typeof source.tag !== 'string' || !/^[a-zA-Z][\w-]{0,40}$/.test(source.tag)) invalidScan('cada elemento tiene su etiqueta.');
    const box = source.box === null ? null : record(source.box, 'La caja');
    if (box && !['x', 'y', 'width', 'height'].every((key) => typeof box[key] === 'number' && Number.isFinite(box[key]))) invalidScan('la caja lleva x, y, ancho y alto.');
    const style = strings(source.style, 'Los estilos');
    if (!Array.isArray(source.children)) invalidScan('los hijos deben ser una lista.');
    return {
      tag: source.tag,
      attributes: strings(source.attributes, 'Los atributos'),
      box: box as ScanElement['box'],
      style: Object.fromEntries(SCAN_STYLES.filter((key) => key in style).map((key) => [key, style[key]])),
      ...(typeof source.field === 'string' && { field: source.field }),
      children: source.children.map((child) => {
        if (typeof child !== 'string') return element(child, depth + 1);
        if (child.length > LIMITS.text) invalidScan('un texto es demasiado largo.');
        return child;
      }),
    };
  };
  const source = record(value, 'La lectura');
  const tokens = Array.isArray(source.tokens) ? source.tokens.slice(0, 200).map((entry) => strings(entry, 'Una variable')) : [];
  return { body: element(source.body, 0), tokens: tokens.map(({ name, color, font }) => ({ name, color, font })) };
}

// ---- Valores calculados ----

type Rgba = { hex: string; alpha: number };

function rgba(value: string | undefined): Rgba | null {
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value?.trim() ?? '');
  if (!match) return null;
  const hex = `#${match.slice(1, 4).map((channel) => Math.round(Number(channel)).toString(16).padStart(2, '0')).join('')}`;
  const alpha = match[4] === undefined ? 1 : match[4].endsWith('%') ? Number(match[4].slice(0, -1)) / 100 : Number(match[4]);
  return { hex, alpha };
}

const px = (value: string | undefined) => Number.parseFloat(value ?? '') || 0;
const round = (value: number) => Math.round(value * 100) / 100;
/** Una familia calculada (`"Inter", sans-serif`) con comillas simples, como la guarda el documento. */
const family = (value: string | undefined) => (value ?? '').replace(/"/g, "'").trim();

/** Lo que pierde una capa de texto nativa respecto del original. */
function lostText(style: ScanElement['style']): string[] {
  const size = px(style['font-size']);
  const lost: string[] = [];
  if (style['letter-spacing'] && !['normal', '0px'].includes(style['letter-spacing'])) lost.push('interletrado');
  if (style['text-transform'] && style['text-transform'] !== 'none') lost.push('mayúsculas o minúsculas forzadas');
  if (style['font-style'] && style['font-style'] !== 'normal') lost.push('cursiva');
  if (style['text-shadow'] && style['text-shadow'] !== 'none') lost.push('sombra del texto');
  if (style['text-decoration-line'] && style['text-decoration-line'] !== 'none') lost.push('subrayado o tachado');
  if (style['text-align'] === 'justify') lost.push('justificado');
  const height = style['line-height'];
  if (height && height !== 'normal' && size && Math.abs(px(height) / size - 1.1) > 0.05) lost.push('interlineado');
  if (style.transform && style.transform !== 'none') lost.push('giro o escala');
  if (style.opacity && Number(style.opacity) < 1) lost.push('transparencia');
  return lost;
}

/** Las propiedades que un elemento pinta en su caja, sin contar su texto. */
function paints(style: ScanElement['style']) {
  const background = rgba(style['background-color']);
  const sides = ['top', 'right', 'bottom', 'left'] as const;
  const border = sides.some((side) => px(style[`border-${side}-width`]) > 0 && style[`border-${side}-style`] !== 'none');
  const radii = (['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const).map((corner) => style[`border-${corner}-radius`] ?? '0px');
  const complex =
    border ||
    (!!style['background-image'] && style['background-image'] !== 'none') ||
    (!!style['box-shadow'] && style['box-shadow'] !== 'none') ||
    new Set(radii).size > 1 ||
    radii.some((radius) => radius.includes('%') || radius.includes(' ')) ||
    (!!background && background.alpha > 0 && background.alpha < 1);
  return { solid: background && background.alpha > 0 ? background : null, complex, radius: px(radii[0]) };
}

// ---- Bloques opacos ----

/** Los valores que no hace falta escribir en línea: los de un elemento sin estilo. */
const QUIET: Partial<Record<ScanStyle, string[]>> = {
  position: ['static'],
  'z-index': ['auto'],
  visibility: ['visible'],
  opacity: ['1'],
  transform: ['none'],
  'font-style': ['normal'],
  'line-height': ['normal'],
  'letter-spacing': ['normal', '0px'],
  'text-transform': ['none'],
  'text-decoration-line': ['none'],
  'text-shadow': ['none'],
  'white-space': ['normal'],
  'background-color': ['rgba(0, 0, 0, 0)', 'transparent'],
  'background-image': ['none'],
  'background-size': ['auto'],
  'background-position': ['0% 0%'],
  'background-repeat': ['repeat'],
  'box-shadow': ['none'],
  'flex-direction': ['row'],
  'flex-wrap': ['nowrap'],
  'align-items': ['normal'],
  'justify-content': ['normal'],
  gap: ['normal'],
  'vertical-align': ['baseline'],
};
/** Las que se heredan: solo se escriben si cambian respecto del padre. */
const INHERITED: ScanStyle[] = [
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align',
  'text-transform', 'white-space', 'list-style-type', 'visibility',
];
/** Las de ubicación: dentro del bloque las resuelve su propio flujo. */
const PLACEMENT: ScanStyle[] = ['position', 'z-index'];

const SIDES = ['top', 'right', 'bottom', 'left'];

/** Los estilos de un elemento en línea, sin lo que no cambia ni lo que no pasa como CSS de un bloque. */
function inline(element: ScanElement, parent: ScanElement['style'] | null, dropped: Set<string>): string {
  const declarations: string[] = [];
  for (const key of SCAN_STYLES) {
    const value = element.style[key];
    if (value === undefined || PLACEMENT.includes(key) || QUIET[key]?.includes(value)) continue;
    if (key.startsWith('border-') && key.endsWith('-width') && px(value) === 0) continue;
    if (key.startsWith('border-') && (key.endsWith('-style') || key.endsWith('-color'))) {
      const side = SIDES.find((candidate) => key.startsWith(`border-${candidate}-`));
      if (px(element.style[`border-${side}-width` as ScanStyle]) === 0) continue;
    }
    if (key.endsWith('-radius') && px(value) === 0) continue;
    if (key.startsWith('padding-') && px(value) === 0) continue;
    if (parent && INHERITED.includes(key) && parent[key] === value) continue;
    const declaration = `${key}: ${value}`;
    if (isSafeCss(declaration)) declarations.push(declaration);
    else dropped.add(key);
  }
  return declarations.join('; ');
}

/** Una etiqueta que el bloque admite para `tag`: la misma, o una caja que conserva su contenido. */
function blockTag(element: ScanElement): BlockTag {
  if ((BLOCK_TAGS as readonly string[]).includes(element.tag)) return element.tag as BlockTag;
  return element.style.display?.startsWith('inline') ? 'span' : 'div';
}

/** Etiquetas cuyo contenido no se copia: medios, formularios y documentos incrustados. */
const MEDIA = new Set(['video', 'audio', 'iframe', 'object', 'embed', 'canvas', 'input', 'select', 'textarea', 'button', 'form', 'script', 'style', 'link', 'meta', 'template', 'noscript']);

// ---- SVG ----

/** El SVG del original como SVG estático: atributos permitidos, con lo de su `style` como atributos. Null si no pasa. */
function svgOf(element: ScanElement, notes: Set<string>): SvgNode | null {
  const node = (source: ScanElement): SvgNode | null => {
    if (!(SVG_TAGS as readonly string[]).includes(source.tag)) return null;
    const attributes: Record<string, string> = {};
    for (const [name, value] of Object.entries(source.attributes)) {
      if ((SVG_ATTRIBUTES as readonly string[]).includes(name)) attributes[name] = value;
      else if (name === 'class') notes.add('las clases de un SVG no se copian');
    }
    for (const declaration of (source.attributes.style ?? '').split(';')) {
      const [name, ...rest] = declaration.split(':');
      const key = name?.trim();
      if (key && (SVG_ATTRIBUTES as readonly string[]).includes(key) && !(key in attributes)) attributes[key] = rest.join(':').trim();
    }
    const children: (SvgNode | string)[] = [];
    for (const child of source.children) {
      if (typeof child === 'string') {
        if (['text', 'tspan', 'title', 'desc'].includes(source.tag)) children.push(child);
        continue;
      }
      const converted = node(child);
      if (!converted) return null;
      children.push(converted);
    }
    return { tag: source.tag as SvgTag, attributes, ...(children.length > 0 && { children }) };
  };
  const svg = node(element);
  if (!svg) return null;
  try {
    parseDocument(stub([{ id: 'svg', type: 'svg', name: 'svg', geometry: { x: 0, y: 0, width: 1, height: 1, rotation: 0 }, svg }]));
    return svg;
  } catch {
    return null;
  }
}

function stub(layers: Layer[], format: TemplateFormat = 'post', width = 1080, height = 1350, background: Value<string> = '#ffffff'): TemplateDocument {
  return { schema: TEMPLATE_SCHEMA, formats: [{ format, width, height, variants: [{ id: 'base', slides: [{ id: 'lamina-1', background, layers }] }] }] };
}

// ---- Conversión ----

/** Los campos y referencias que aparecen en el original, sin `{{tokens}}`. */
function placeholders(html: string): Set<string> {
  return new Set([...html.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).filter((name) => name !== 'tokens'));
}

const hasPlaceholder = (text: string) => /\{\{\w+\}\}/.test(text);
/** El texto de un elemento y de lo que contiene. */
const textOf = (element: ScanElement): string => element.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

/** Si dentro del elemento hay algo que la importación convierte en capa propia. */
function holdsLayers(element: ScanElement): boolean {
  return element.children.some((child) => typeof child !== 'string' && (child.field !== undefined || child.tag === 'svg' || child.tag === 'img' || holdsLayers(child)));
}

const RICH = new Set(['ul', 'ol', 'table', 'dl', 'blockquote', 'pre']);

/**
 * La plantilla visual de `original` (el HTML del archivo) según la lectura del navegador, y su informe. Lanza
 * `InputError` si el original no es un post o un carrusel con sus medidas.
 */
export function importTemplate(original: string, scanned: unknown): { document: TemplateDocument; report: ImportReport } {
  const meta = templateMeta(original);
  if (!meta) throw new InputError('Al original le faltan las etiquetas meta "size" y "formats".');
  const format = TEMPLATE_FORMATS.find((candidate) => meta.formats.includes(candidate));
  if (!format || meta.engine !== 'nativo') {
    throw new InputError(`Solo se importan plantillas de post o carrusel; esta es de ${meta.formats.join(', ')}.`);
  }
  const scan = scanIn(scanned);
  const report: ImportReport = { native: [], opaque: [], attention: [] };
  const taken = new Set(['lamina-1']);
  const placed: { layer: Layer; z: number; order: number }[] = [];
  const converted = new Set<SlideField>();
  const notes = new Set<string>();
  let emptySvg = 0;

  const brandColor = (value: Rgba): Value<string> => {
    const token = scan.tokens.find((entry) => entry.color && rgba(entry.color)?.hex === value.hex && rgba(entry.color)?.alpha === value.alpha);
    return token ? { brand: token.name } : value.hex;
  };
  const brandFont = (value: string | undefined): Value<string> | null => {
    const name = family(value);
    const token = scan.tokens.find((entry) => entry.font && family(entry.font) === name);
    if (token) return { brand: token.name };
    return FONT_FAMILY.test(name) ? name : null;
  };

  const add = (layer: Layer, z: number, kind: 'native' | 'opaque', detail?: string) => {
    placed.push({ layer, z, order: placed.length });
    report[kind].push({ layer: layer.id, name: layer.name, type: layer.type, ...(detail && { detail }) } satisfies ImportedLayer);
  };
  const geometry = (box: NonNullable<ScanElement['box']>) => ({
    x: round(box.x),
    y: round(box.y),
    width: round(Math.max(box.width, 1)),
    height: round(Math.max(box.height, 1)),
    rotation: 0,
  });
  const label = (element: ScanElement) => element.attributes.id || element.attributes.class?.split(/\s+/)[0] || element.tag;

  /** Un bloque opaco con el elemento y lo suyo, con sus estilos en línea; `paintOnly` copia solo su caja pintada. */
  const opaque = (element: ScanElement, z: number, reason: string, paintOnly = false) => {
    if (!element.box) return;
    const dropped = new Set<string>();
    const nodes = (source: ScanElement, parent: ScanElement['style'] | null, root: boolean): BlockNode | SvgNode | null => {
      if (source.tag === 'svg') {
        const svg = svgOf(source, notes);
        if (!svg) notes.add('un SVG dentro de un bloque no pasó como SVG estático y se omitió');
        return svg;
      }
      if (MEDIA.has(source.tag)) {
        notes.add(`<${source.tag}> no se copia dentro de un bloque`);
        return null;
      }
      const attributes: Record<string, string> = {};
      // Las clases y los ids no sirven sin la hoja del original: el aspecto va en línea.
      for (const name of BLOCK_ATTRIBUTES) {
        if (!['class', 'id', 'style', 'src'].includes(name) && source.attributes[name] !== undefined) attributes[name] = source.attributes[name];
      }
      if (source.tag === 'img') {
        const src = source.attributes.src ?? '';
        if (!RESOURCE_REF.test(src) && !/^data:image\//.test(src)) {
          notes.add('una imagen externa de un bloque no se copia: súbela como recurso del perfil');
          return null;
        }
        attributes.src = src;
      }
      const own = inline(source, parent, dropped);
      const style = root ? [own, 'width: 100%', 'height: 100%', 'box-sizing: border-box', 'margin: 0'].filter(Boolean).join('; ') : own;
      if (style) attributes.style = style;
      const children = paintOnly
        ? []
        : source.children.flatMap((child): (BlockNode | SvgNode | string)[] => {
            if (typeof child === 'string') return [child];
            if (child.box === null && child.tag !== 'br') return [];
            const node = nodes(child, source.style, false);
            return node ? [node] : [];
          });
      const tag = blockTag(source);
      return { tag, attributes, ...(children.length > 0 && !['br', 'hr', 'img'].includes(tag) && { children }) };
    };
    const root = nodes(element, null, true);
    if (!root) return;
    if (dropped.size) notes.add(`estilos que cargan algo de afuera no se copian (${[...dropped].join(', ')})`);
    const id = freshId(taken, `bloque-${label(element)}`);
    add({ id, type: 'html', name: `Bloque ${label(element)}`, geometry: geometry(element.box), html: [root], css: '' }, z, 'opaque', reason);
  };

  /** La caja pintada del elemento: una forma si es un color liso, un bloque si lleva degradado, borde o sombra. */
  const paint = (element: ScanElement, z: number) => {
    if (!element.box) return;
    const { solid, complex, radius } = paints(element.style);
    if (complex) return opaque(element, z, 'borde, degradado, sombra o imagen de fondo', true);
    if (!solid) return;
    const id = freshId(taken, `fondo-${label(element)}`);
    add({ id, type: 'shape', name: `Fondo ${label(element)}`, geometry: geometry(element.box), shape: 'rect', fill: brandColor(solid), radius: round(radius) }, z, 'native');
  };

  const text = (element: ScanElement, z: number, content: { field: SlideField } | { text: string }) => {
    if (!element.box) return;
    const { style } = element;
    const color = rgba(style.color);
    const font = brandFont(style['font-family']);
    const textStyle: TextStyle = {
      color: color ? brandColor(color) : { brand: 'texto' },
      font: font ?? { brand: 'fuente' },
      size: Math.min(Math.max(round(px(style['font-size'])), 1), 1000),
      weight: Math.min(Math.max(Math.round(Number(style['font-weight'] ?? 400) / 100) * 100 || 400, 100), 900),
      align: style['text-align'] === 'center' ? 'center' : ['right', 'end'].includes(style['text-align'] ?? '') ? 'right' : 'left',
    };
    const lost = lostText(style);
    if (!font) lost.push('su tipografía (usa la de la marca)');
    const base = 'field' in content ? content.field : label(element);
    const id = freshId(taken, base);
    const name = 'field' in content ? `Campo ${content.field}` : content.text.trim().slice(0, 40);
    add(
      { id, type: 'text', name, geometry: geometry(element.box), content, style: textStyle },
      z,
      'native',
      lost.length ? `No conserva: ${lost.join(', ')}.` : undefined,
    );
  };

  const walk = (element: ScanElement, z: number) => {
    const ownZ = element.style['z-index'] && element.style['z-index'] !== 'auto' ? Number(element.style['z-index']) || 0 : z;
    if (MEDIA.has(element.tag)) {
      if (!['script', 'style', 'link', 'meta', 'template', 'noscript'].includes(element.tag)) notes.add(`<${element.tag}> no se copia`);
      return;
    }
    if (!element.box || element.style.display === 'none' || element.style.visibility === 'hidden') {
      const content = element.field ? `{{${element.field}}}` : textOf(element).trim().slice(0, 40);
      if (content) report.attention.push(`«${label(element)}» (${content}) no se ve en la lámina de muestra y no se copió: en el original aparece según la lámina o el contenido.`);
      return;
    }
    if (element.field) {
      if ((SLIDE_FIELDS as readonly string[]).includes(element.field)) {
        paint(element, ownZ);
        text(element, ownZ, { field: element.field as SlideField });
        converted.add(element.field as SlideField);
      }
      return;
    }
    if (element.tag === 'svg') {
      if (!element.children.some((child) => typeof child !== 'string')) {
        emptySvg++;
        return;
      }
      const svg = svgOf(element, notes);
      if (!svg) return opaque(element, ownZ, 'SVG con etiquetas o colores que el SVG estático no admite');
      const id = freshId(taken, label(element));
      return add({ id, type: 'svg', name: `SVG ${label(element)}`, geometry: geometry(element.box), svg }, ownZ, 'native');
    }
    if (element.tag === 'img') {
      const src = element.attributes.src ?? '';
      if (RESOURCE_REF.test(src)) {
        const id = freshId(taken, label(element));
        return add({ id, type: 'image', name: `Imagen ${label(element)}`, geometry: geometry(element.box), resource: src, fit: 'cover' }, ownZ, 'native');
      }
      if (src.startsWith('data:image/')) return opaque(element, ownZ, 'imagen en línea');
      report.attention.push(`La imagen «${src.slice(0, 80) || label(element)}» no es un recurso del perfil: súbela a Recursos y elígela en una capa de imagen.`);
      return;
    }
    const placeholdersInside = hasPlaceholder(Object.values(element.attributes).join(' '));
    if (placeholdersInside) {
      report.attention.push(`«${label(element)}» cambia con ${[...placeholders(Object.values(element.attributes).join(' '))].map((name) => `{{${name}}}`).join(', ')}: la copia usa su aspecto de muestra.`);
    }
    const texts = element.children.filter((child): child is string => typeof child === 'string');
    const elements = element.children.filter((child): child is ScanElement => typeof child !== 'string');
    const written = texts.join('').trim();
    if (written && hasPlaceholder(written)) {
      report.attention.push(`«${label(element)}» mezcla texto con campos (${written.slice(0, 60)}): escríbelo como capa de texto o campo.`);
      return;
    }
    if (written && elements.length) {
      if (holdsLayers(element)) report.attention.push(`«${label(element)}» mezcla texto con campos o imágenes: se copió como bloque sin ellos.`);
      return opaque(element, ownZ, 'texto con formato mixto');
    }
    if (RICH.has(element.tag)) return opaque(element, ownZ, 'lista o tabla');
    paint(element, ownZ);
    if (written) return text(element, ownZ, { text: written });
    for (const child of elements) walk(child, ownZ);
  };

  const { body } = scan;
  const page = paints(body.style);
  const background: Value<string> = page.solid ? brandColor(page.solid) : '#ffffff';
  if (page.complex) opaque({ ...body, box: { x: 0, y: 0, width: meta.width, height: meta.height } }, -Infinity, 'fondo con degradado, borde o imagen', true);
  if (hasPlaceholder(Object.values(body.attributes).join(' '))) {
    report.attention.push(
      `La lámina cambia con ${[...placeholders(Object.values(body.attributes).join(' '))].map((name) => `{{${name}}}`).join(', ')} (por servicio o posición en el carrusel): la copia usa un solo diseño para todas.`,
    );
  }
  for (const child of body.children) if (typeof child !== 'string') walk(child, 0);

  const scripts = (original.match(/<script\b/gi) ?? []).length;
  if (scripts) {
    report.attention.push(
      scripts === 1
        ? 'El script del original no se copia: lo que dibujaba o ajustaba al contenido no está en la copia.'
        : `Los ${scripts} scripts del original no se copian: lo que dibujaban o ajustaban al contenido no está en la copia.`,
    );
  }
  if (emptySvg) report.attention.push(`${emptySvg === 1 ? 'Un SVG vacío' : `${emptySvg} SVG vacíos`} del original los dibujaba un script: no están en la copia.`);
  for (const [, href] of original.matchAll(/<link\b[^>]*href="([^"]+)"[^>]*>/gi)) {
    report.attention.push(`La hoja externa ${href.replace(/^https?:\/\//, '').split('/')[0]} no se copia: carga sus fuentes como recursos del perfil o usa las de la marca.`);
  }
  if (/(^|[\s,}])mark\b[^{]*\{/m.test(original.replace(/\{\{\w+\}\}/g, ''))) {
    report.attention.push('El resaltado de [[frases]] usa el estilo de la copia (color de acento), no el del original.');
  }
  const missing = [...placeholders(original)].filter((name) => !converted.has(name as SlideField));
  const fields = missing.filter((name) => (SLIDE_FIELDS as readonly string[]).includes(name));
  const others = missing.filter((name) => !(SLIDE_FIELDS as readonly string[]).includes(name));
  if (fields.length) report.attention.push(`${fields.map((name) => `{{${name}}}`).join(', ')} no quedó como capa: agrégalo como campo de una capa de texto.`);
  if (others.length) report.attention.push(`${others.map((name) => `{{${name}}}`).join(', ')} no tiene equivalente en la plantilla visual.`);
  const otherFormats = meta.formats.filter((candidate) => candidate !== format);
  if (otherFormats.length) report.attention.push(`El original también sirve para ${otherFormats.join(', ')}; la copia es solo de ${format}.`);
  for (const note of notes) report.attention.push(`${note[0].toUpperCase()}${note.slice(1)}.`);

  const layers = placed.sort((a, b) => a.z - b.z || a.order - b.order).map((entry) => entry.layer);
  const document = parseDocument(stub(layers, format, meta.width, meta.height, background));
  return { document, report };
}
