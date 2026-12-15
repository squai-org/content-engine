import { InputError } from './domain.ts';

/**
 * El documento de una plantilla visual (ADR 0003): el original que se edita, del que sale el HTML/CSS que usan
 * la vista previa y la producción. Formato → variantes → láminas → capas; el orden de las capas es el de
 * pintado (la última queda encima) y cada capa y lámina tiene un id estable que lienzo y chat usan para
 * referirse a ella. Este módulo es puro: lee documentos y operaciones de fuera, los aplica y compila.
 */

/** Versión del esquema del documento. Un cambio incompatible sube el número y migra los guardados. */
export const TEMPLATE_SCHEMA = 1;

/** Una referencia a la marca del perfil: el nombre de una variable de `tokens.css` (`fondo` → `var(--fondo)`). */
export type BrandRef = { brand: string };
/** El valor de una propiedad: propio de la plantilla o heredado de la marca del perfil. */
export type Value<T> = T | BrandRef;

/** Los campos de la lámina que escribe el productor y que una capa de texto puede mostrar. */
export const SLIDE_FIELDS = ['kicker', 'title', 'body', 'note', 'source'] as const;
export type SlideField = (typeof SLIDE_FIELDS)[number];

/** Posición y tamaño de una capa en px del lienzo; `rotation` en grados alrededor de su centro. */
export type Geometry = { x: number; y: number; width: number; height: number; rotation: number };
export const TEXT_ALIGNS = ['left', 'center', 'right'] as const;
export type TextStyle = {
  color: Value<string>;
  font: Value<string>;
  /** Tamaño de letra en px. */
  size: number;
  weight: number;
  align: (typeof TEXT_ALIGNS)[number];
};
/** Lo que muestra una capa de texto: un campo dinámico de la lámina o un texto fijo. */
export type TextContent = { field: SlideField } | { text: string };
export type TextLayer = { id: string; type: 'text'; name: string; geometry: Geometry; content: TextContent; style: TextStyle };
export type Layer = TextLayer;
export type SlideDesign = { id: string; background: Value<string>; layers: Layer[] };
export type Variant = { id: string; slides: SlideDesign[] };
export type FormatDesign = { format: 'post'; width: number; height: number; variants: Variant[] };
export type TemplateDocument = { schema: typeof TEMPLATE_SCHEMA; formats: FormatDesign[] };

/** Cambios a las propiedades de una capa: geometría y estilo se mezclan con los actuales, propiedad por propiedad. */
export type LayerChanges = { name?: string; geometry?: Partial<Geometry>; content?: TextContent; style?: Partial<TextStyle> };
/**
 * Una operación del puerto de edición. Lienzo y Claude las emiten contra una revisión del borrador; las de
 * una misma intervención se aplican juntas y dejan una sola revisión nueva. `replace` recompone el documento.
 */
export type Operation = { op: 'update'; layer: string; changes: LayerChanges } | { op: 'replace'; document: TemplateDocument };

/** La plantilla con la que nace una plantilla visual: un post con el título del productor sobre el fondo de marca. */
export function starterDocument(): TemplateDocument {
  return {
    schema: TEMPLATE_SCHEMA,
    formats: [
      {
        format: 'post',
        width: 1080,
        height: 1350,
        variants: [
          {
            id: 'base',
            slides: [
              {
                id: 'lamina-1',
                background: { brand: 'fondo' },
                layers: [
                  {
                    id: 'titulo',
                    type: 'text',
                    name: 'Título',
                    geometry: { x: 96, y: 480, width: 888, height: 390, rotation: 0 },
                    content: { field: 'title' },
                    style: { color: { brand: 'texto' }, font: { brand: 'fuente' }, size: 88, weight: 700, align: 'left' },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

/** La única lámina que compila el esquema 1: la de la variante base del post. */
export function mainSlide(document: TemplateDocument): SlideDesign {
  return document.formats[0].variants[0].slides[0];
}

// ---- Lectura de lo que llega de fuera ----

function invalid(reason: string): never {
  throw new InputError(`Documento inválido: ${reason}`);
}

function record(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid(`${where} debe ser un objeto.`);
  return value as Record<string, unknown>;
}

function list(value: unknown, where: string, count?: { min: number; max: number }): unknown[] {
  if (!Array.isArray(value)) invalid(`${where} debe ser una lista.`);
  if (count && (value.length < count.min || value.length > count.max)) {
    invalid(count.min === count.max ? `${where} debe tener ${count.min}.` : `${where} debe tener entre ${count.min} y ${count.max}.`);
  }
  return value;
}

function number(value: unknown, where: string, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    invalid(`${where} debe ser un número${integer ? ' entero' : ''} entre ${min} y ${max}.`);
  }
  return value;
}

function text(value: unknown, where: string, max: number, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) {
    invalid(`${where} debe ser un texto${empty ? '' : ' no vacío'} de hasta ${max} caracteres.`);
  }
  return value;
}

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** Una familia tipográfica sin nada que pueda cerrar la regla CSS: letras, números, espacios, comas, comillas simples y guiones. */
const FONT = /^[\p{L}\p{N} ,'-]{1,120}$/u;

function identifier(value: unknown, where: string, seen: Set<string>): string {
  if (typeof value !== 'string' || !ID.test(value)) invalid(`${where}: el id debe ser minúsculas, números y guiones.`);
  if (seen.has(value)) invalid(`${where}: el id «${value}» está repetido.`);
  seen.add(value);
  return value;
}

/** Un valor local que pasa `local` o una referencia a la marca del perfil. */
function valueOf<T>(value: unknown, where: string, local: (value: unknown) => T): Value<T> {
  if (typeof value === 'object' && value !== null && 'brand' in value) {
    const brand = (value as BrandRef).brand;
    if (typeof brand !== 'string' || !ID.test(brand)) invalid(`${where}: la referencia de marca debe nombrar una variable de tokens.css.`);
    return { brand };
  }
  return local(value);
}

function color(value: unknown, where: string): Value<string> {
  return valueOf(value, where, (local) => {
    if (typeof local !== 'string' || !HEX.test(local)) invalid(`${where} debe ser un color #rrggbb o de la marca.`);
    return local;
  });
}

function font(value: unknown, where: string): Value<string> {
  return valueOf(value, where, (local) => {
    if (typeof local !== 'string' || !FONT.test(local)) invalid(`${where} debe ser una familia tipográfica o de la marca.`);
    return local;
  });
}

const COORDINATE = 20000;
const SIZE = { min: 100, max: 4000 };

function geometry(value: unknown, where: string): Geometry {
  const box = record(value, where);
  return {
    x: number(box.x, `${where}: x`, -COORDINATE, COORDINATE),
    y: number(box.y, `${where}: y`, -COORDINATE, COORDINATE),
    width: number(box.width, `${where}: el ancho`, 1, COORDINATE),
    height: number(box.height, `${where}: el alto`, 1, COORDINATE),
    rotation: number(box.rotation, `${where}: la rotación`, -360, 360),
  };
}

function content(value: unknown, where: string): TextContent {
  const source = record(value, where);
  if ('field' in source) {
    if (!SLIDE_FIELDS.includes(source.field as SlideField)) invalid(`${where}: el campo debe ser uno de ${SLIDE_FIELDS.join(', ')}.`);
    return { field: source.field as SlideField };
  }
  return { text: text(source.text, `${where}: el texto`, 2000) };
}

function style(value: unknown, where: string): TextStyle {
  const source = record(value, where);
  if (!TEXT_ALIGNS.includes(source.align as TextStyle['align'])) invalid(`${where}: la alineación debe ser ${TEXT_ALIGNS.join(', ')}.`);
  const weight = number(source.weight, `${where}: el peso`, 100, 900, true);
  if (weight % 100) invalid(`${where}: el peso debe ser múltiplo de 100.`);
  return {
    color: color(source.color, `${where}: el color`),
    font: font(source.font, `${where}: la fuente`),
    size: number(source.size, `${where}: el tamaño`, 1, 1000),
    weight,
    align: source.align as TextStyle['align'],
  };
}

function layer(value: unknown, where: string, ids: Set<string>): Layer {
  const source = record(value, where);
  const id = identifier(source.id, where, ids);
  const at = `la capa ${id}`;
  if (source.type !== 'text') invalid(`${at}: el tipo debe ser text.`);
  return {
    id,
    type: 'text',
    name: text(source.name, `${at}: el nombre`, 80),
    geometry: geometry(source.geometry, `${at}`),
    content: content(source.content, `${at}: el contenido`),
    style: style(source.style, `${at}: el estilo`),
  };
}

/**
 * El documento de `value` si es válido, con solo lo que el esquema conoce; si no, `InputError` con el primer
 * motivo. El esquema 1 tiene un formato (post) con una variante base y una lámina.
 */
export function parseDocument(value: unknown): TemplateDocument {
  const source = record(value, 'El documento');
  if (source.schema !== TEMPLATE_SCHEMA) invalid(`la versión de esquema debe ser ${TEMPLATE_SCHEMA}.`);
  const ids = new Set<string>();
  const formats = list(source.formats, 'formats', { min: 1, max: 1 }).map((entry): FormatDesign => {
    const format = record(entry, 'El formato');
    if (format.format !== 'post') invalid('el formato debe ser post.');
    const variants = list(format.variants, 'Las variantes', { min: 1, max: 1 }).map((entry): Variant => {
      const variant = record(entry, 'La variante');
      if (variant.id !== 'base') invalid('la única variante es base.');
      const slides = list(variant.slides, 'Las láminas del post', { min: 1, max: 1 }).map((entry): SlideDesign => {
        const slide = record(entry, 'La lámina');
        const id = identifier(slide.id, 'La lámina', ids);
        return {
          id,
          background: color(slide.background, `la lámina ${id}: el fondo`),
          layers: list(slide.layers, `Las capas de la lámina ${id}`, { min: 0, max: 200 }).map((entry) => layer(entry, 'Una capa', ids)),
        };
      });
      return { id: 'base', slides };
    });
    return {
      format: 'post',
      width: number(format.width, 'el ancho del formato', SIZE.min, SIZE.max, true),
      height: number(format.height, 'el alto del formato', SIZE.min, SIZE.max, true),
      variants,
    };
  });
  return { schema: TEMPLATE_SCHEMA, formats };
}

/**
 * Aplica las operaciones de una intervención, en orden, y devuelve el documento resultante ya validado. No
 * modifica `document`. Una operación mal formada o un resultado inválido lanzan `InputError` con el motivo.
 */
export function applyOperations(document: TemplateDocument, operations: unknown): TemplateDocument {
  const steps = Array.isArray(operations) ? operations : invalid('las operaciones deben ser una lista.');
  if (!steps.length) invalid('la intervención no trae operaciones.');
  let next: unknown = structuredClone(document);
  for (const entry of steps) {
    const operation = record(entry, 'La operación');
    if (operation.op === 'replace') {
      next = structuredClone(operation.document);
    } else if (operation.op === 'update') {
      const current = parseDocument(next);
      const target = current.formats.flatMap((format) => format.variants.flatMap((variant) => variant.slides.flatMap((slide) => slide.layers)))
        .find((candidate) => candidate.id === operation.layer);
      if (!target) invalid(`no existe la capa ${String(operation.layer)}.`);
      const changes = record(operation.changes, 'Los cambios');
      if ('name' in changes) target.name = changes.name as string;
      if ('content' in changes) target.content = changes.content as TextContent;
      if ('geometry' in changes) Object.assign(target.geometry, record(changes.geometry, 'La geometría'));
      if ('style' in changes) Object.assign(target.style, record(changes.style, 'El estilo'));
      next = current;
    } else {
      invalid('la operación debe ser update o replace.');
    }
  }
  return parseDocument(next);
}

// ---- Compilación a HTML/CSS ----

function css(value: Value<string>): string {
  return typeof value === 'string' ? value : `var(--${value.brand})`;
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '{': '&#123;', '}': '&#125;' };

/** Texto fijo de una capa como HTML: escapado, con saltos de línea, y sin llaves que se lean como un campo. */
function literal(value: string): string {
  return value.replace(/[&<>"'{}]/g, (char) => ENTITIES[char]).replace(/\n/g, '<br>');
}

const round = (value: number) => Math.round(value * 100) / 100;

function layerRule(layer: Layer): string {
  const { x, y, width, height, rotation } = layer.geometry;
  const { color, font, size, weight, align } = layer.style;
  return [
    `[data-capa="${layer.id}"] {`,
    `left: ${round(x)}px; top: ${round(y)}px; width: ${round(width)}px; height: ${round(height)}px;`,
    rotation ? ` transform: rotate(${round(rotation)}deg);` : '',
    ` color: ${css(color)}; font-family: ${css(font)}; font-size: ${round(size)}px; font-weight: ${weight}; text-align: ${align};`,
    ' }',
  ].join('');
}

/**
 * El HTML/CSS de la plantilla: el mismo para la vista previa y la producción. Las propiedades de marca quedan
 * como variables CSS que resuelve `{{tokens}}` del perfil al renderizar, y cada campo dinámico como su
 * marcador `{{campo}}`, que llena el productor. Cada capa lleva su id en `data-capa`.
 */
export function compileDocument(document: TemplateDocument): string {
  const { width, height, format } = document.formats[0];
  const slide = mainSlide(document);
  const body = slide.layers.map((layer) => {
    const inner = 'field' in layer.content ? `{{${layer.content.field}}}` : literal(layer.content.text);
    return `<div class="capa" data-capa="${layer.id}">${inner}</div>`;
  });
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="size" content="${width}x${height}">
<meta name="formats" content="${format}">
<meta name="generator" content="plantilla-visual/${document.schema}">
<style>
{{tokens}}
* { box-sizing: border-box; margin: 0; }
body { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: ${css(slide.background)}; }
.capa { position: absolute; line-height: 1.1; overflow-wrap: break-word; }
mark { background: none; color: var(--acento, inherit); }
${slide.layers.map(layerRule).join('\n')}
</style>
</head>
<body>
${body.join('\n')}
</body>
</html>
`;
}
