// Los gráficos del reel grabado: el productor escribe un plan y la biblioteca de componentes (una plantilla del
// workspace) lo dibuja. La plantilla declara sus tipos y campos; aquí se lee esa declaración, se valida el plan
// contra ella y contra los valores de la skill de gráficos elegida (acentos, factor del sticker, personajes, cuántos
// gráficos, CTA y cierre), se pasan las
// palabras a segundos y se arma lo que la plantilla recibe: los elementos, los stickers por acento generados
// desde el ícono de línea, los personajes y las fuentes, todo en línea. Ningún tipo, estilo ni número vive aquí.

import {
  CANVAS,
  type Box,
  motionBox,
  normalizeCtaWord,
  type EditPlan,
  type Graphic,
  graphicTexts,
  isResourceKey,
  type Range,
  type SafeZone,
  slug,
  type Transcript,
  type Values,
  type VideoZone,
  withoutAccents,
  wordClock,
} from './domain.ts';

const TYPES = ['texto', 'numero', 'si-no', 'palabra', 'palabras', 'icono', 'personaje', 'opcion'] as const;
type FieldType = (typeof TYPES)[number] | 'lista';
/** Un campo declarado: su tipo, si puede faltar y con qué valor, sus opciones o, en una lista, los campos de cada ítem. */
export type Field = { type: FieldType; optional: boolean; fallback?: unknown; options?: string[]; items?: Record<string, Field> };
/** Un tipo de gráfico: sus campos, el rectángulo mínimo con que se ubica, el campo del ancho del sticker, su acento fijo y los íconos propios. */
export type ComponentKind = { fields: Record<string, Field>; box?: { w: number; h: number }; sticker?: string; accent?: string; icons: string[] };
export type ComponentFont = { family: string; file: string; weight: number };
/** La biblioteca de componentes: los campos de todo gráfico, cada tipo y las fuentes que usa la plantilla. */
export type ComponentLibrary = { common: Record<string, Field>; kinds: Record<string, ComponentKind>; fonts: ComponentFont[]; sample: Graphic[] };

const DECLARATION = /<script\b[^>]*\bid="componentes"[^>]*>([\s\S]*?)<\/script>/i;
const FIELD = /^(texto|numero|si-no|palabra|palabras|icono|personaje|opcion:([a-z0-9-]+(?:\|[a-z0-9-]+)*))(\?|=(.*))?$/;
const NAME = /^[a-z0-9][a-z0-9-]*$/;

/** Si la plantilla declara una biblioteca de componentes. */
export const declaresComponents = (html: string): boolean => DECLARATION.test(html);

function parseField(name: string, spec: unknown): Field {
  if (Array.isArray(spec)) {
    if (spec.length !== 1 || typeof spec[0] !== 'object' || spec[0] === null) throw new Error(`El campo ${name} es una lista con un solo objeto modelo.`);
    return { type: 'lista', optional: false, items: parseFields(spec[0] as Record<string, unknown>, `${name}.`) };
  }
  const match = typeof spec === 'string' ? FIELD.exec(spec.trim()) : null;
  if (!match) throw new Error(`El campo ${name} tiene un tipo desconocido: ${JSON.stringify(spec)}.`);
  const [, raw, options, mark, fallback] = match;
  const type = (raw.startsWith('opcion') ? 'opcion' : raw) as FieldType;
  const field: Field = { type, optional: Boolean(mark), ...(options ? { options: options.split('|') } : {}) };
  if (fallback === undefined) return field;
  const value = type === 'numero' ? Number(fallback.replace(',', '.')) : type === 'si-no' ? /^s[ií]$/i.test(fallback) : fallback;
  if (type === 'numero' && !Number.isFinite(value)) throw new Error(`El valor por defecto de ${name} no es un número.`);
  if (type === 'opcion' && !field.options?.includes(value as string)) throw new Error(`El valor por defecto de ${name} no es una de sus opciones.`);
  return { ...field, fallback: value };
}

function parseFields(specs: Record<string, unknown>, prefix = ''): Record<string, Field> {
  return Object.fromEntries(Object.entries(specs).map(([name, spec]) => [name, parseField(`${prefix}${name}`, spec)]));
}

const pair = (value: unknown): { w: number; h: number } | undefined =>
  Array.isArray(value) && value.length === 2 && value.every((number) => Number.isFinite(number)) ? { w: value[0], h: value[1] } : undefined;

/**
 * La biblioteca de componentes que declara la plantilla en `<script type="application/json" id="componentes">`.
 * Lanza un error con el motivo si la plantilla no la declara o la declaración está mal formada.
 */
export function componentLibrary(html: string): ComponentLibrary {
  const block = DECLARATION.exec(html)?.[1];
  if (!block) throw new Error('La plantilla del reel grabado no declara su biblioteca de componentes (#componentes).');
  let raw: { muestra?: Graphic[]; comunes?: Record<string, unknown>; tipos?: Record<string, Record<string, unknown>>; fuentes?: Record<string, unknown>[] };
  try {
    raw = JSON.parse(block);
  } catch (error) {
    throw new Error(`La declaración de la biblioteca de componentes no es JSON válido: ${(error as Error).message}`);
  }
  const common = parseFields(raw.comunes ?? {});
  for (const name of ['from', 'to']) if (common[name]?.type !== 'palabra') throw new Error(`Los campos comunes declaran ${name} como palabra.`);
  const kinds: Record<string, ComponentKind> = {};
  for (const [name, spec] of Object.entries(raw.tipos ?? {})) {
    if (!NAME.test(name)) throw new Error(`El tipo ${name} no es un nombre válido.`);
    const fields = parseFields((spec.campos ?? {}) as Record<string, unknown>, `${name}.`);
    const sticker = typeof spec.sticker === 'string' ? spec.sticker : undefined;
    if (sticker && fields[sticker]?.type !== 'numero') throw new Error(`El sticker del tipo ${name} es un campo numérico suyo.`);
    kinds[name] = {
      fields,
      ...(pair(spec.caja) ? { box: pair(spec.caja) } : {}),
      ...(sticker ? { sticker } : {}),
      ...(typeof spec.acento === 'string' ? { accent: spec.acento } : {}),
      icons: Array.isArray(spec.iconos) ? spec.iconos.filter((icon): icon is string => typeof icon === 'string') : [],
    };
  }
  if (!Object.keys(kinds).length) throw new Error('La biblioteca de componentes no declara ningún tipo.');
  const fonts = (raw.fuentes ?? []).flatMap((font) =>
    typeof font.familia === 'string' && typeof font.archivo === 'string' && /^[\w.-]+\.woff2$/.test(font.archivo)
      ? [{ family: font.familia, file: font.archivo, weight: Number(font.peso) || 400 }]
      : [],
  );
  return { common, kinds, fonts, sample: raw.muestra ?? [] };
}

/**
 * Las reglas de los gráficos de una pieza: los valores de la skill de gráficos elegida sobre el sistema de video del
 * perfil. Lo que la skill no exige (CTA, mínimo de gráficos, logo al cierre, exclusiones) queda sin exigir.
 */
export type GraphicsRules = {
  accents: { principal: string; secundario: string };
  secondaryShare: number;
  pace: Range;
  paper: string;
  ink: string;
  sticker: { factor: number; margin: number; offset: number };
  excluded: string[];
  /** Los personajes que no son humanos, por la palabra que el guion tiene que decir para usarlos. */
  creatures: Record<string, string[]>;
  /** La zona segura donde va todo gráfico y, si la pieza lleva subtítulos, la franja que ninguno toca. */
  zone: VideoZone;
  /** Los segundos que el CTA muestra completa la palabra de CTA; null si la skill no exige CTA. */
  ctaSeconds: number | null;
  /** Cuántos gráficos lleva al menos el plan. */
  minimum: number;
  /** Si el cierre del motion lleva el logo (`lockup`). */
  closingLogo: boolean;
};

/** El acento principal es el del servicio de la pieza; sin uno propio, el `defecto`. */
export function graphicsRules(values: Values, service: string, zone: VideoZone): GraphicsRules {
  const own = slug(service);
  const restrict = !values.has('graficos.personajes.restringir') || values.flag('graficos.personajes.restringir');
  const principal = values.has(`graficos.acento.principal.${own}`) ? `graficos.acento.principal.${own}` : 'graficos.acento.principal.defecto';
  const color = (key: string) => values.list(key)[0];
  return {
    accents: { principal: color(principal), secundario: color('graficos.acento.secundario') },
    secondaryShare: values.number('graficos.proporcion_secundario'),
    pace: values.range('graficos.ritmo_segundos'),
    paper: color('graficos.color.papel'),
    ink: color('graficos.color.tinta'),
    sticker: {
      factor: values.number('graficos.sticker.factor'),
      margin: values.number('graficos.sticker.margen'),
      offset: values.number('graficos.sticker.desplazamiento'),
    },
    excluded: restrict && values.has('graficos.personajes.excluidos') ? values.list('graficos.personajes.excluidos') : [],
    creatures: !restrict ? {} : Object.fromEntries(values.names('graficos.personajes.criatura.').map((name) => [name, values.list(`graficos.personajes.criatura.${name}`)])),
    zone,
    ctaSeconds: (!values.has('graficos.cta.obligatorio') || values.flag('graficos.cta.obligatorio')) && values.has('ubicacion.cta_segundos') ? values.number('ubicacion.cta_segundos') : null,
    minimum: values.has('graficos.minimos') ? values.number('graficos.minimos') : 0,
    closingLogo: values.has('graficos.cierre.logo') && values.flag('graficos.cierre.logo'),
  };
}

/** Los íconos y personajes del catálogo del workspace, por nombre. */
export type Catalog = { icons: string[]; characters: string[] };
/** Con qué se valida un plan: el catálogo, cuántas palabras tiene la transcripción y lo que dice el guion. */
export type PlanContext = { catalog: Catalog; words: number; said: string; seconds?: number };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const normalized = (text: string) => withoutAccents(text).toLowerCase();

/** Lo que se le dice al productor que trae gráficos en una pieza que no los lleva. */
export const GRAPHICS_OFF = 'Esta pieza va sin gráficos: devuelve la lista de gráficos vacía.';

/** Por qué no sirve cada gráfico del plan; vacío si todos sirven. Sin reglas, la pieza no lleva gráficos. */
export function graphicsViolations(graphics: unknown[], library: ComponentLibrary, rules: GraphicsRules | null, context: PlanContext): string[] {
  if (!rules) return graphics.length ? [GRAPHICS_OFF] : [];
  const problems: string[] = [];
  if (graphics.length < rules.minimum) return [`El plan debe incluir al menos ${rules.minimum === 1 ? 'un gráfico' : `${rules.minimum} gráficos`}.`];
  const { safe } = rules.zone;
  const icons = new Set(context.catalog.icons);
  const characters = new Set(context.catalog.characters);
  const said = ` ${normalized(context.said).replace(/[^a-z0-9ñ]+/g, ' ')} `;
  const kindNames = Object.keys(library.kinds);
  graphics.forEach((graphic, index) => {
    const number = index + 1;
    if (!isRecord(graphic)) return problems.push(`El gráfico ${number} no es un objeto.`);
    const kind = library.kinds[String(graphic.kind)];
    if (!Object.hasOwn(library.kinds, String(graphic.kind)) || !kind) {
      return problems.push(`El gráfico ${number} es de tipo «${String(graphic.kind)}», que la biblioteca de componentes no declara: usa uno de ${kindNames.join(', ')}.`);
    }
    const label = `El gráfico ${number} (${graphic.kind})`;
    const check = (fields: Record<string, Field>, value: Record<string, unknown>, prefix: string) => {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(fields, key) && !(prefix === '' && key === 'kind')) problems.push(`${label} lleva el campo «${prefix}${key}», que su tipo no declara.`);
      }
      for (const [name, field] of Object.entries(fields)) {
        const path = `${prefix}${name}`;
        const entry = value[name];
        if (entry === undefined || entry === null) {
          if (!field.optional) problems.push(`${label} no trae el campo «${path}».`);
          continue;
        }
        const problem = fieldProblem(field, entry, context.words, context.seconds);
        if (problem) problems.push(`${label}: «${path}» ${problem}.`);
        if (field.type === 'lista' && Array.isArray(entry)) {
          entry.forEach((item, position) => {
            if (isRecord(item)) check(field.items ?? {}, item, `${path}[${position}].`);
          });
        }
        if (field.type === 'icono' && typeof entry === 'string' && !icons.has(entry)) {
          problems.push(`${label}: el ícono «${entry}» no está en el catálogo del workspace.`);
        }
        if (field.type === 'personaje' && typeof entry === 'string') problems.push(...characterProblems(label, entry, rules, characters, said));
      }
    };
    check({ ...library.common, ...kind.fields }, graphic, '');
    if (Number(graphic.from) > Number(graphic.to)) problems.push(`${label}: «from» va antes de «to».`);
    if (kind.accent && (graphic.accent ?? kind.accent) !== kind.accent) problems.push(`${label} va siempre con el acento ${kind.accent}.`);
    if (kind.sticker) {
      const size = Number(graphic[kind.sticker] ?? kind.fields[kind.sticker].fallback);
      const [x, y] = [Number(graphic.x), Number(graphic.y)];
      const width = size * rules.sticker.factor;
      if (width <= 0) problems.push(`${label} necesita un ancho positivo para el sticker.`);
      if ([size, x, y].every(Number.isFinite) && (x - width / 2 < safe.left || x + width / 2 > safe.right || y - width / 2 < safe.top || y + width / 2 > safe.bottom)) {
        problems.push(`${label} mide ${width} px de ancho como sticker y sale de la zona segura (x de ${safe.left} a ${safe.right}, y de ${safe.top} a ${safe.bottom}).`);
      }
    }
  });
  return problems;
}

/** Por qué `value` no es del tipo del campo; null si lo es. */
function fieldProblem(field: Field, value: unknown, words: number, seconds?: number): string | null {
  const word = (entry: unknown) => seconds !== undefined ? typeof entry === "number" && entry >= 0 && entry <= seconds : Number.isInteger(entry) && (entry as number) >= 0 && (entry as number) < words;
  switch (field.type) {
    case 'texto':
      return typeof value === 'string' && value.trim() ? null : 'es un texto';
    case 'icono':
    case 'personaje':
      return typeof value === 'string' && value.trim() ? null : 'es un nombre del catálogo';
    case 'numero':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'es un número';
    case 'si-no':
      return typeof value === 'boolean' ? null : 'es true o false';
    case 'opcion':
      return field.options?.includes(value as string) ? null : `es uno de ${field.options?.join(', ')}`;
    case 'palabra':
      return word(value) ? null : seconds !== undefined ? `debe ser un segundo entre 0 y ${seconds}` : `es el índice de una palabra de la transcripción, de 0 a ${words - 1}`;
    case 'palabras':
      return Array.isArray(value) && value.length && value.every(word) ? null : `es una lista de índices de palabras de la transcripción, de 0 a ${words - 1}`;
    case 'lista':
      return Array.isArray(value) && value.length && value.every(isRecord) ? null : 'es una lista de objetos';
  }
}

function characterProblems(label: string, name: string, rules: GraphicsRules, characters: Set<string>, said: string): string[] {
  if (rules.excluded.includes(name)) return [`${label}: el personaje «${name}» está excluido en el sistema de video; usa otra persona.`];
  if (!characters.has(name)) return [`${label}: el personaje «${name}» no está en el catálogo del workspace.`];
  const creature = Object.entries(rules.creatures).find(([, names]) => names.includes(name))?.[0];
  if (creature && !said.includes(` ${normalized(creature)} `)) {
    return [`${label}: «${name}» es una criatura (${creature}): úsala solo si el guion la menciona; si no, una persona.`];
  }
  return [];
}

/** El gráfico con los campos que no trae llenos con el valor por defecto de su tipo. */
export function withDefaults(graphic: Graphic, kind: ComponentKind, common: Record<string, Field>): Graphic {
  const filled: Record<string, unknown> = { ...graphic };
  for (const [name, field] of Object.entries({ ...common, ...kind.fields })) {
    if (filled[name] === undefined && field.fallback !== undefined) filled[name] = field.fallback;
  }
  if (kind.accent) filled.accent = kind.accent;
  return filled as Graphic;
}

/** La palabra completa debe leerse de corrido, contando solo el tramo que llega al render; sin `seconds`, no se exige CTA. */
export function ctaViolations(elements: TimedGraphic[], word: string, seconds: number | null): string[] {
  if (!word || seconds === null) return [];
  const target = normalizeCtaWord(word);
  const visible = elements.some(({ kind, text, from, to }) =>
    kind === 'cta' && normalizeCtaWord(String(text ?? '')).split(/[^\p{L}\p{N}_]+/u).includes(target) &&
    Math.round((to - from) * 1000) / 1000 >= seconds);
  return visible ? [] : [`El CTA debe mostrar la palabra «${target}» al menos ${seconds} s dentro del corte.`];
}

/** Un gráfico listo para la plantilla: con sus valores por defecto y cada palabra pasada a segundos del video editado. */
export type TimedGraphic = Record<string, unknown> & { kind: string; from: number; to: number; box?: Box; area?: Box };

/**
 * Los gráficos del plan en el tiempo del video editado: `from` desde que empieza su palabra, `to` hasta que
 * termina la suya y los demás campos de palabra en el segundo en que empieza cada una. Lo que queda fuera del
 * corte no se dibuja.
 */
export function timedGraphics(transcript: Transcript, plan: EditPlan, library: ComponentLibrary): TimedGraphic[] {
  const clock = wordClock(transcript, plan);
  const duration = plan.trim.end - plan.trim.start;
  const at = (value: unknown) => Math.min(duration, Math.max(0, clock(Number(value))));
  const timed = (fields: Record<string, Field>, value: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(value).map(([name, entry]) => {
        const field = fields[name];
        if (field?.type === 'palabra') return [name, at(entry)];
        if (field?.type === 'palabras' && Array.isArray(entry)) return [name, entry.map(at)];
        if (field?.type === 'lista' && Array.isArray(entry)) return [name, entry.map((item) => (isRecord(item) ? timed(field.items ?? {}, item) : item))];
        return [name, entry];
      }),
    );
  return plan.graphics.flatMap((graphic) => {
    const kind = library.kinds[graphic.kind];
    if (!kind) return [];
    const fields = { ...library.common, ...kind.fields };
    const element = timed(fields, withDefaults(graphic, kind, library.common)) as TimedGraphic;
    element.to = Math.min(duration, Math.max(0, clock(Number(graphic.to), 'end')));
    return element.to > element.from ? [element] : [];
  });
}

/**
 * Lo que recibe la plantilla de componentes: los gráficos en segundos, los acentos y colores, y los archivos en
 * línea. Sin gráficos no hay acentos ni colores: la plantilla usa los suyos para los subtítulos.
 */
export type GraphicsData = {
  safe: SafeZone;
  /** La franja de subtítulos: la base de los subtítulos es su borde de abajo; null si la pieza no los lleva. */
  captions: VideoZone['captions'];
  buttons?: VideoZone['buttons'];
  bounce?: number;
  float?: number;
  accents: Partial<{ principal: string; secundario: string }>;
  paper?: string;
  ink?: string;
  sticker: { factor: number };
  elements: TimedGraphic[];
  /** `sticker/<acento>/<ícono>`, `icono/<ícono>` y `personaje/<nombre>` → data URI del SVG. */
  assets: Record<string, string>;
  /** Las reglas @font-face de la plantilla con cada fuente en línea; va en su lugar de la plantilla, no en los datos. */
  fonts: string;
};

/** La carpeta del workspace con el catálogo de íconos, personajes y fuentes de los videos. */
export const VIDEO_ASSETS = 'assets/video';
/** Lee un archivo del catálogo (`icons/<nombre>.svg`, `peeps/<nombre>.svg`, `fonts/<archivo>`); null si no existe. */
export type AssetReader = (path: string) => Buffer | null;

const BLACK = /\b(fill|stroke)(="|:\s*)(?:black|#000000|#000)\b/gi;
/** El dibujo con su negro en la tinta del perfil. */
const inked = (svg: string, ink: string) => svg.replace(BLACK, (_, attribute: string, separator: string) => `${attribute}${separator}${ink}`);
const svgUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

/**
 * Un ícono de línea convertido en sticker: cada subtrazado relleno con un trazo grueso de puntas redondas en
 * papel (así la silueta cubre también los huecos), la misma silueta en el color de acento desplazada debajo como
 * sombra, y el dibujo en tinta encima. Sin borde. `margin` y `offset`, fracciones del lado mayor del ícono.
 */
export function stickerSvg(svg: string, accent: string, { paper, ink, margin, offset }: { paper: string; ink: string; margin: number; offset: number }): string {
  const box = /viewBox="([^"]+)"/.exec(svg)?.[1].trim().split(/[\s,]+/).map(Number) ?? [0, 0, 24, 24];
  const [, , width, height] = box;
  const body = svg.replace(/<defs>[\s\S]*?<\/defs>/g, '');
  const paths = body.match(/<path\b[^>]*\/>/g) ?? [];
  const side = Math.max(width, height);
  const pad = side * margin;
  const shift = side * offset;
  const edge = pad + shift + 2;
  const silhouette = (color: string) =>
    paths
      .flatMap((path) => (/\bd="([^"]+)"/.exec(path)?.[1].match(/[Mm][^Mm]*/g) ?? []))
      .map((sub) => `<path d="${sub.trim()}" fill="${color}" stroke="${color}" stroke-width="${(pad * 2).toFixed(2)}" stroke-linejoin="round" stroke-linecap="round"/>`)
      .join('');
  const view = `${(-edge).toFixed(2)} ${(-edge).toFixed(2)} ${(width + 2 * edge).toFixed(2)} ${(height + 2 * edge).toFixed(2)}`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}" fill="none">` +
    `<g transform="translate(${shift.toFixed(2)} ${shift.toFixed(2)})">${silhouette(accent)}</g>` +
    `${silhouette(paper)}${inked(paths.join(''), ink)}</svg>`
  );
}

/**
 * Lo que la plantilla necesita para dibujar `elements`: cada ícono que usan (los de sus campos y los propios de su
 * tipo) como sticker en cada acento y como línea, cada personaje y las fuentes de la plantilla, en línea. Lo que
 * el catálogo no tiene queda fuera: la validación del plan ya lo rechazó.
 */
export function graphicsData(library: ComponentLibrary, rules: GraphicsRules | null, zone: VideoZone, elements: TimedGraphic[], read: AssetReader): GraphicsData {
  const icons = new Set<string>();
  const characters = new Set<string>();
  const collect = (fields: Record<string, Field>, value: Record<string, unknown>) => {
    for (const [name, field] of Object.entries(fields)) {
      const entry = value[name];
      if (field.type === 'icono' && typeof entry === 'string') icons.add(entry);
      if (field.type === 'personaje' && typeof entry === 'string') characters.add(entry);
      if (field.type === 'lista' && Array.isArray(entry)) entry.filter(isRecord).forEach((item) => collect(field.items ?? {}, item));
    }
  };
  for (const element of elements) {
    const kind = library.kinds[element.kind];
    if (!kind) continue;
    collect(kind.fields, element);
    kind.icons.forEach((icon) => icons.add(icon));
  }
  const assets: Record<string, string> = {};
  const safeName = (name: string) => NAME.test(name);
  const fonts = library.fonts
    .flatMap(({ family, file, weight }) => {
      const data = read(`fonts/${file}`);
      return data
        ? [`@font-face { font-family: '${family.replace(/'/g, '')}'; font-weight: ${weight}; font-style: normal; src: url(data:font/woff2;base64,${data.toString('base64')}) format('woff2'); }`]
        : [];
    })
    .join('\n');
  if (!rules) return { safe: zone.safe, buttons: zone.buttons, captions: zone.captions, accents: {}, sticker: { factor: 1 }, elements: [], assets, fonts };
  for (const icon of [...icons].filter(safeName)) {
    const line = read(`icons/${icon}.svg`)?.toString('utf8');
    if (!line) continue;
    // Los dibujos propios conservan sus colores y formas. El sticker común extrae solo los trazados de línea.
    if (isResourceKey(icon)) {
      const original = svgUri(line);
      assets[`icono/${icon}`] = original;
      for (const accent of Object.keys(rules.accents)) assets[`sticker/${accent}/${icon}`] = original;
      continue;
    }
    assets[`icono/${icon}`] = svgUri(inked(line, rules.ink));
    for (const [accent, color] of Object.entries(rules.accents)) {
      assets[`sticker/${accent}/${icon}`] = svgUri(stickerSvg(line, color, { paper: rules.paper, ink: rules.ink, margin: rules.sticker.margin, offset: rules.sticker.offset }));
    }
  }
  for (const character of [...characters].filter(safeName)) {
    const svg = read(`peeps/${character}.svg`)?.toString('utf8');
    if (svg) assets[`personaje/${character}`] = svgUri(isResourceKey(character) ? svg : inked(svg, rules.ink).replace(/#FFFFFF\b/gi, rules.paper));
  }
  return {
    safe: zone.safe,
    captions: zone.captions,
    buttons: zone.buttons,
    bounce: zone.bounce,
    float: zone.float,
    accents: rules.accents,
    paper: rules.paper,
    ink: rules.ink,
    sticker: { factor: rules.sticker.factor },
    elements: elements.map(element => element.box ? { ...element, area: motionBox(element.box, zone) } : element),
    assets,
    fonts,
  };
}

/** El esquema JSON de un campo para la respuesta estructurada del productor. */
function fieldSchema(field: Field): object {
  switch (field.type) {
    case 'numero':
      return { type: 'number' };
    case 'si-no':
      return { type: 'boolean' };
    case 'palabra':
      return { type: 'integer', minimum: 0 };
    case 'palabras':
      return { type: 'array', items: { type: 'integer', minimum: 0 } };
    case 'opcion':
      return { type: 'string', enum: field.options };
    case 'lista':
      return { type: 'array', items: objectSchema(field.items ?? {}) };
    default:
      return { type: 'string' };
  }
}

function objectSchema(fields: Record<string, Field>, extra: Record<string, object> = {}): object {
  return {
    type: 'object',
    properties: { ...extra, ...Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, fieldSchema(field)])) },
    required: [...Object.keys(extra), ...Object.entries(fields).filter(([, field]) => !field.optional).map(([name]) => name)],
    additionalProperties: false,
  };
}

/** Los gráficos del plan como esquema JSON: un objeto por tipo de la biblioteca, con sus campos; sin reglas, ninguno. */
export function graphicsSchema(library: ComponentLibrary, rules: GraphicsRules | null): object {
  if (!rules) return { type: 'array', maxItems: 0, items: { type: 'object' } };
  return {
    type: 'array',
    ...(rules.minimum ? { minItems: rules.minimum } : {}),
    items: {
      anyOf: Object.entries(library.kinds).map(([name, kind]) => objectSchema({ ...library.common, ...kind.fields }, { kind: { type: 'string', const: name } })),
    },
  };
}

function fieldLine(name: string, field: Field): string {
  if (field.type === 'lista') {
    return `${name} (lista de {${Object.entries(field.items ?? {}).map(([item, spec]) => fieldLine(item, spec)).join(', ')}})`;
  }
  const type = field.type === 'opcion' ? field.options?.join('|') : field.type;
  const optional = field.fallback !== undefined ? `, por defecto ${JSON.stringify(field.fallback)}` : field.optional ? ', opcional' : '';
  return `${name} (${type}${optional})`;
}

const hex = (color: string) => color.toUpperCase();
const decimal = (value: number) => String(Math.round(value * 100) / 100).replace('.', ',');

/**
 * Lo que el productor necesita saber para escribir el plan de gráficos: los tipos y campos de la biblioteca de
 * componentes, los acentos, el sticker, el ritmo y el catálogo de íconos y personajes, con las exclusiones, y lo que
 * la skill de gráficos exige (cuántos, el CTA). Lo que la skill no exige no se pide. Sin reglas, la pieza va sin gráficos.
 */
export function graphicsBrief(library: ComponentLibrary, rules: GraphicsRules | null, catalog: Catalog, motion = false): string {
  if (!rules) return motion ? 'Esta pieza va sin gráficos: escribe en composition una lista JSON vacía, []' : `${GRAPHICS_OFF.replace('la lista de gráficos', '`graphics`')}`;
  const { zone } = rules;
  const kinds = Object.entries(library.kinds).map(([name, kind]) => {
    const notes = [
      kind.accent ? `siempre acento ${kind.accent}` : '',
      kind.sticker ? `el sticker mide ${decimal(rules.sticker.factor)} × ${kind.sticker} de ancho y con ese ancho queda dentro de la zona segura` : '',
    ].filter(Boolean);
    return `- \`${name}\`: ${Object.entries(kind.fields).map(([field, spec]) => fieldLine(field, spec)).join(', ')}${notes.length ? `. ${notes.join('; ')}` : ''}.`;
  });
  const creatures = Object.entries(rules.creatures).map(([word, names]) => `${names.join(', ')} (solo si el guion dice «${word}»)`);
  const people = catalog.characters.filter((name) => !rules.excluded.includes(name) && !Object.values(rules.creatures).some((names) => names.includes(name)));
  return [
    motion ? 'Escribe en composition una lista JSON serializada de gráficos con kind y campos de la biblioteca. from, to y todo campo palabra o palabras son segundos absolutos desde el inicio del motion. Posiciones en px, lienzo 1080×1920.' : 'Plan de gráficos (`graphics`): una lista de elementos, cada uno con `kind` y los campos de su tipo según la biblioteca de componentes de la plantilla. Posiciones en px del lienzo 1080×1920. `from`, `to` y los campos de tipo palabra son índices de la transcripción: el gráfico aparece en la palabra que lo motiva y se va cuando la idea termina. El servidor rechaza tipos y campos que la biblioteca no declara.',
    rules.minimum ? `Al menos ${rules.minimum === 1 ? 'un gráfico' : `${rules.minimum} gráficos`}.` : 'Los gráficos son opcionales: ninguno si la idea no lo necesita.',
    `Zona segura: x de ${zone.safe.left} a ${zone.safe.right}, y de ${zone.safe.top} a ${zone.safe.bottom} px.${zone.captions ? ` Franja de subtítulos: y de ${zone.captions.top} a ${zone.captions.bottom} px; ningún gráfico la toca.` : ''} Todo gráfico, con su rebote ×${decimal(zone.bounce)} y su flote ±${decimal(zone.float)} px, queda dentro.`,
    [
      `Evita los botones desde x=${zone.buttons.left}, y=${zone.buttons.top}.`,
      zone.ctaY !== null ? `Centra el CTA en (${CANVAS.width / 2}, ${zone.ctaY}).` : '',
      rules.ctaSeconds !== null ? `Si hay palabra de CTA, muéstrala completa en el texto de cta durante al menos ${decimal(rules.ctaSeconds)} s dentro del corte.` : '',
      rules.closingLogo ? 'El cierre lleva el logo (lockup).' : '',
    ].filter(Boolean).join(' '),
    `Campos de todo gráfico: ${Object.entries(library.common).map(([name, field]) => fieldLine(name, field)).join(', ')}.`,
    `Tipos:\n${kinds.join('\n')}`,
    `Acentos: el principal (${hex(rules.accents.principal)}, el del servicio) y el secundario (${hex(rules.accents.secundario)}): cerca de ${Math.round(rules.secondaryShare * 100)} % de los gráficos van con \`accent: "secundario"\`; el resto, el principal.`,
    `Ritmo: algo nuevo cada ${decimal(rules.pace.min)} a ${decimal(rules.pace.max)} s; nunca dos ideas a la vez.`,
    `Íconos del catálogo: ${catalog.icons.join(', ')}.`,
    `Personajes (personas): ${people.join(', ')}.${creatures.length ? ` Criaturas: ${creatures.join('; ')}.` : ''}${rules.excluded.length ? ` Nunca: ${rules.excluded.join(', ')}.` : ''}`,
  ].join('\n\n');
}

/** Los textos de los gráficos del plan, para las cifras y los emojis. */
export const planTexts = (plan: Pick<EditPlan, 'graphics'>): string[] => plan.graphics.flatMap(graphicTexts);
