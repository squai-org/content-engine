import {
  BLOCK_ATTRIBUTES, BLOCK_TAGS, FIELD_ID, FIELD_KINDS, FORMAT_SIZE, IMAGE_FITS, MAX_COORDINATE, RESOURCE_REF,
  SHAPES, SVG_ATTRIBUTES, SVG_TAGS, SVG_TEXT_TAGS, TEMPLATE_FORMATS, TEMPLATE_SCHEMA, TEXT_ALIGNS, TOKEN_ID,
  type LayerType, type Operation,
} from './domain.ts';

// El esquema orienta al diseñador. El dominio valida también las referencias y el resultado de cada operación.
const string = { type: 'string' };
const boolean = { type: 'boolean' };
const id = { ...string, pattern: TOKEN_ID.source };
const field = { ...string, pattern: FIELD_ID.source };
const index = { type: 'integer', minimum: 0 };
const number = (minimum: number, maximum = MAX_COORDINATE) => ({ type: 'number', minimum, maximum });
const ref = (name: string) => ({ $ref: '#/$defs/' + name });
const list = (items: object) => ({ type: 'array', items });
const map = (additionalProperties: object) => ({ type: 'object', additionalProperties });
const nullable = (schema: object) => ({ anyOf: [schema, { type: 'null' }] });
function object(properties: Record<string, object>, required = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false };
}
const branded = (local: object) => ({ anyOf: [local, object({ brand: id, local }, ['brand'])] });
const attributes = (names: readonly string[]) => object(Object.fromEntries(names.map(name => [name, string])), []);
const svgNode = (tags: readonly string[], text = false) => object({
  tag: { enum: tags }, attributes: ref('svgAttributes'),
  children: list(text ? { anyOf: [string, ref('svgNode')] } : ref('svgNode')),
}, ['tag', 'attributes']);

const geometry = { x: number(-MAX_COORDINATE), y: number(-MAX_COORDINATE), width: number(1), height: number(1), rotation: number(-360, 360) };
const color = ref('color');
const style = {
  color, font: ref('font'), size: number(1, 1000),
  weight: { enum: [100, 200, 300, 400, 500, 600, 700, 800, 900] }, align: { enum: TEXT_ALIGNS },
};
const content = { anyOf: [object({ field }), object({ text: string })] };
const resource = { ...string, pattern: RESOURCE_REF.source };
const fit = { enum: IMAGE_FITS };
const shape = { enum: SHAPES };
const radius = number(0);
const html = list(ref('blockContent'));
const layers = list(ref('layer'));
const name = string;
const layer = (type: LayerType, props: Record<string, object>, required = Object.keys(props)) =>
  object({ type: { const: type }, id, name, geometry: ref('geometry'), locked: boolean, hidden: boolean, ...props },
    ['type', 'id', 'name', 'geometry', ...required]);

const fields = list(object({ id: field, name, kind: { enum: FIELD_KINDS }, required: boolean }));
const sample = map(string);
const slide = ref('slide');
const dimension = { type: 'integer', minimum: FORMAT_SIZE.min, maximum: FORMAT_SIZE.max };
const format = object({
  format: { enum: TEMPLATE_FORMATS }, width: dimension, height: dimension,
  variants: { ...list(object({ id: { const: 'base' }, slides: { ...list(slide), minItems: 1 } })), minItems: 1, maxItems: 1 },
});
const component = object({ id, name, width: number(1), height: number(1), layers });
const operation = (op: Operation['op'], props: Record<string, object>, required = Object.keys(props)) =>
  object({ op: { const: op }, ...props }, ['op', ...required]);

export const TURN_SCHEMA = {
  ...object({
    message: string,
    operations: list({ anyOf: [
      operation('create', { parent: id, index, layer: ref('layer') }, ['parent', 'layer']),
      operation('update', { layer: id, changes: object({
        name, geometry: object(geometry, []), locked: boolean, hidden: boolean,
        content, style: object(style, []), shape, fill: nullable(color), radius,
        resource: nullable(resource), field: nullable(field), fit, svg: ref('svg'), html, css: string,
      }, []) }),
      operation('delete', { layer: id }),
      operation('move', { layer: id, parent: id, index }),
      operation('group', { layers: list(id), id, name }),
      operation('ungroup', { layer: id }),
      operation('replace', { document: object({
        schema: { const: TEMPLATE_SCHEMA }, formats: { ...list(format), minItems: 1, maxItems: 1 },
        fields, components: list(component), samples: map(sample),
      }, ['schema', 'formats']) }),
      operation('slide-create', { slide, index, sample }, ['slide']),
      operation('slide-delete', { slide: id }),
      operation('slide-move', { slide: id, index }),
      operation('slide-update', { slide: id, changes: object({ kind: id, name, background: color }, []) }),
      operation('fields', { fields }),
      operation('sample', { slide: id, values: sample }),
      operation('component-create', { component }),
      operation('component-update', { component: id, changes: object({ name, width: number(1), height: number(1) }, []) }),
      operation('component-delete', { component: id }),
      operation('override', { layer: id, target: id, changes: nullable(ref('override')) }),
    ] }),
  }),
  $defs: {
    color: branded({ ...string, pattern: '^#[0-9a-fA-F]{6}$' }),
    font: branded({ ...string, description: 'Familia tipográfica de hasta 120 caracteres: letras, números, espacios, comas, comillas simples y guiones.' }),
    geometry: object(geometry),
    slide: object({ id, kind: id, name, background: color, layers }, ['id', 'background', 'layers']),
    override: object({ content, style: object(style, []), fill: nullable(color), resource, hidden: boolean }, []),
    layer: { anyOf: [
      layer('text', { content, style: object(style) }),
      layer('image', { resource, fit }, ['fit']),
      layer('image', { field, fit }),
      layer('shape', { shape, fill: color, radius }),
      layer('svg', { svg: ref('svg') }),
      layer('html', { html, css: string }),
      layer('group', { children: { ...layers, minItems: 1 } }),
      layer('container', { fill: nullable(color), radius, children: layers }),
      layer('instance', { component: id, overrides: map(ref('override')) }, ['component']),
    ] },
    svgAttributes: attributes(SVG_ATTRIBUTES),
    svg: svgNode(['svg']),
    svgNode: { anyOf: [svgNode(SVG_TAGS.filter(tag => !SVG_TEXT_TAGS.includes(tag))), svgNode(SVG_TEXT_TAGS, true)] },
    blockContent: { anyOf: [string, ref('svg'), object({
      tag: { enum: BLOCK_TAGS }, attributes: attributes(BLOCK_ATTRIBUTES), children: list(ref('blockContent')),
    }, ['tag', 'attributes'])] },
  },
};
