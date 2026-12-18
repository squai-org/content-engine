import { parse, type DefaultTreeAdapterMap } from 'parse5';

export type CarouselLayer = {
  name: string;
  tag: string;
  field?: string;
  text?: { start: number; end: number; value: string };
  style: { start: number; end: number; value: string };
};

const escapeText = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Solo la vista previa lleva índices. Las ediciones se aplican a los intervalos del HTML sin serializar el DOM. */
export function mapCarousel(source: string, samples: Record<string, string> = {}) {
  const layers: CarouselLayer[] = [];
  const changes: { start: number; end: number; value: string }[] = [];
  const visit = (node: DefaultTreeAdapterMap['node'], inside = false) => {
    if (!('childNodes' in node)) return;
    if ('tagName' in node) {
      const tag = node.tagName;
      if (['head', 'script', 'style', 'template', 'noscript', 'link', 'meta'].includes(tag)) return;
      inside ||= tag === 'body';
      const loc = node.sourceCodeLocation;
      if (inside && loc?.startTag) {
        const at = loc.startTag.startOffset + 1 + tag.length;
        const attr = (name: string) => node.attrs.find(a => a.name === name)?.value;
        const child = node.childNodes.length === 1 ? node.childNodes[0] : null;
        const text = child && 'value' in child && child.sourceCodeLocation
          ? { start: child.sourceCodeLocation.startOffset, end: child.sourceCodeLocation.endOffset, value: child.value }
          : undefined;
        const field = text?.value.trim().match(/^\{\{(\w+)\}\}$/)?.[1];
        const style = loc.attrs?.style;
        const name = field ? 'Campo ' + field : text?.value.trim().slice(0, 42) || attr('id') || attr('class') || tag;
        changes.push({ start: at, end: at, value: ' data-ce-layer="' + layers.length + '"' });
        if (text && field && Object.hasOwn(samples, field)) {
          changes.push({ ...text, value: escapeText(samples[field]).replaceAll('{', '&#123;') });
        }
        layers.push({
          name, tag, field, text: text && !text.value.includes('{{') ? text : undefined,
          style: { start: style?.startOffset ?? at, end: style?.endOffset ?? at, value: attr('style') ?? '' },
        });
        if (tag === 'svg') return;
      }
    }
    node.childNodes.forEach(child => visit(child, inside));
  };
  visit(parse(source, { sourceCodeLocationInfo: true }));
  let marked = source;
  for (const { start, end, value } of changes.sort((a, b) => b.start - a.start)) {
    marked = marked.slice(0, start) + value + marked.slice(end);
  }
  return { layers, marked };
}

// fit() vuelve a escribir style.fontSize al cargar las fuentes. Una regla de autor
// con !important prevalece sobre esa asignación sin cambiar el script del diseño.
const fontRule = '<style data-ce-font>[style*="--ce-font-size:"]{font-size:var(--ce-font-size)!important}</style>';
const markerFor = (property: string) => '/*ce:' + property + '*/';
const declaration = (property: string) => markerFor(property) + (property === 'font-size' ? '--ce-font-size' : property) + ': ';

export function layerSetting(layer: CarouselLayer, property: string) {
  const prefix = declaration(property);
  const start = layer.style.value.indexOf(prefix);
  if (start < 0) return '';
  const end = layer.style.value.indexOf(' !important;', start);
  return end < 0 ? '' : layer.style.value.slice(start + prefix.length, end);
}

export function editLayer(source: string, layer: CarouselLayer, css: Record<string, string>, text?: string) {
  if (layer.text && text !== undefined && text !== layer.text.value) {
    source = source.slice(0, layer.text.start) + escapeText(text).replaceAll('{', '&#123;') + source.slice(layer.text.end);
  }
  if (!Object.keys(css).length) return source;
  const { start, end, value } = layer.style;
  // No pasar el estilo original por CSSOM: descartaría propiedades con marcadores del productor.
  let style = value;
  for (const [property, setting] of Object.entries(css)) {
    const marker = markerFor(property);
    const from = style.indexOf(marker);
    const to = style.indexOf(';', from);
    if (from >= 0 && to >= 0) style = style.slice(0, from) + style.slice(to + 1);
    if (setting) {
      if (style && !style.trimEnd().endsWith(';')) style += ';';
      style += declaration(property) + setting + ' !important;';
    }
  }
  const serialized = escapeText(style).replaceAll('"', '&quot;');
  const attribute = style ? (start === end ? ' ' : '') + 'style="' + serialized + '"' : '';
  const removeSpace = !style && start !== end && source[start - 1] === ' ' && value.startsWith('/*ce:');
  source = source.slice(0, removeSpace ? start - 1 : start) + attribute + source.slice(end);
  if (!Object.hasOwn(css, 'font-size')) return source;
  if (!source.includes(declaration('font-size'))) return source.replace(fontRule, '');
  if (source.includes(fontRule)) return source;
  const html = parse(source, { sourceCodeLocationInfo: true }).childNodes.find(node => node.nodeName === 'html');
  const head = html && 'childNodes' in html ? html.childNodes.find(node => node.nodeName === 'head') : undefined;
  const at = (head && 'tagName' in head && head.sourceCodeLocation?.endTag?.startOffset) || source.length;
  return source.slice(0, at) + fontRule + source.slice(at);
}
