import { readFileSync } from 'node:fs';
import {
  type BodyType,
  findToolLogo,
  logoTags,
  PEEP_ATTRIBUTES,
  peepTags,
  type Part,
  type Peep,
  resolvePeep,
} from './characters.ts';

/**
 * El ensamblaje de los personajes: cada `<peep>` de la composición se reemplaza por un SVG en línea armado
 * con los átomos de Open Peeps y su tabla de offsets, y cada `<tool-logo>` por el SVG del logo.
 */

const ASSETS = new URL('../../assets/', import.meta.url);

/** Dónde va cada átomo: el lienzo y la cabeza según el tipo de cuerpo, y la cara, la barba y el accesorio sobre la cabeza. */
const BODIES: Record<BodyType, { width: number; height: number; body: [number, number]; head: [number, number] }> = {
  pie: { width: 1179, height: 3134, body: [-121, 634], head: [404, 180] },
  sentado: { width: 1647, height: 2493, body: [-81, 637], head: [345, 180] },
  busto: { width: 1136, height: 1372, body: [147, 639], head: [372, 180] },
};
const FACE_AT = [159, 186];
const BEARD_AT = [123, 338];
const ACCESSORY_AT = [47, 241];
/** El cuello en la cabeza (473×567): el pivote al inclinarla. */
const NECK = [236, 520];

const cache = new Map<string, string>();
function read(path: string): string {
  let text = cache.get(path);
  if (text === undefined) {
    text = readFileSync(new URL(path, ASSETS), 'utf8');
    cache.set(path, text);
  }
  return text;
}

/**
 * El dibujo de un átomo sin su `<svg>`: sin comentarios, título ni descripción, el negro de la línea en
 * `currentColor` (el SVG lo pone en `--mid`) y sin ids, salvo los que el dibujo usa, que llevan `prefix`
 * para no chocar con otro personaje.
 */
function drawing(path: string, prefix: string, load = read): string {
  const svg = load(path);
  const inner = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>'));
  const used = new Set([...inner.matchAll(/(?:url\(#|href="#)([^)"]+)/g)].map((match) => match[1]));
  return inner
    .replace(/<!--[\s\S]*?-->|<title>[\s\S]*?<\/title>|<desc>[\s\S]*?<\/desc>/g, '')
    .replace(/\sid="([^"]*)"/g, (_match, id: string) => (used.has(id) ? ` id="${prefix}-${id}"` : ''))
    .replace(/(url\(#|href="#)([^)"]+)/g, (_match, start: string, id: string) => `${start}${prefix}-${id}`)
    .replace(/fill="#(?:000000|231F20|221E1F)"/gi, 'fill="currentColor"')
    .replace(/\n\s*/g, '');
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const translate = ([x, y]: number[]) => `translate(${x} ${y})`;
const hidden = (visible: boolean) => (visible ? '' : ' style="visibility:hidden;opacity:0"');

/** Los atributos que el animador puso en el `<peep>` y no son del personaje: van al SVG. */
function passthrough(attributes: Record<string, string>, extraClass: string): string {
  const own = Object.entries(attributes).filter(([name]) => !PEEP_ATTRIBUTES.includes(name) && !['class', 'name', 'style'].includes(name));
  const classes = [extraClass, attributes.class].filter(Boolean).join(' ');
  return [`class="${escape(classes)}"`, ...own.map(([name, value]) => `${name}="${escape(value)}"`)].join(' ');
}

function peepSvg(peep: Peep, attributes: Record<string, string>, key: string, load = read): string {
  const body = BODIES[peep.type];
  const head = [body.head[0], body.head[1]];
  const neck = [head[0] + NECK[0], head[1] + NECK[1]];
  const group = (className: string, data: string, part: Part, at: number[], visible = true) =>
    `<g class="${className}"${data} transform="${translate(at)}"${hidden(visible)}>${drawing(`open-peeps/${part.file}`, key, load)}</g>`;
  const poses = peep.poses.map((pose, index) => group('peep-pose', ` data-pose="${pose.id}"`, pose, body.body, index === 0));
  const faces = peep.faces.map((face, index) => group('peep-face', ` data-face="${face.id}"`, face, FACE_AT, index === 0));
  const shapeSize = 900;
  const shape = `<rect class="peep-shape" x="${neck[0] - shapeSize / 2}" y="${body.head[1] + 120}" width="${shapeSize}" height="${shapeSize}" rx="${shapeSize * 0.31}" style="fill:var(--main)"/>`;
  return [
    `<svg ${passthrough(attributes, 'peep')} data-peep="${escape(attributes.character || attributes.head || '')}" data-type="${peep.type}"`,
    ` viewBox="0 0 ${body.width} ${body.height}" overflow="visible" style="color:var(--mid);overflow:visible${attributes.style ? `;${escape(attributes.style)}` : ''}"`,
    ` xmlns="http://www.w3.org/2000/svg">`,
    load === read ? shape : '',
    `<g class="peep-body">${poses.join('')}</g>`,
    `<g class="peep-head" data-neck="${neck.join(' ')}"><g transform="${translate(head)}">`,
    `<g class="peep-hair">${drawing(`open-peeps/${peep.head.file}`, key, load)}</g>`,
    faces.join(''),
    peep.beard ? group('peep-beard', '', peep.beard, BEARD_AT) : '',
    peep.accessory ? group('peep-accessory', ` data-accessory="${peep.accessory.id}"`, peep.accessory, ACCESSORY_AT) : '',
    '</g></g></svg>',
  ].join('');
}

function logoSvg(logo: Part, attributes: Record<string, string>): string {
  const svg = read(`logos/${logo.file}`);
  const style = attributes.style ? ` style="${escape(attributes.style)}"` : '';
  return svg.replace('<svg', `<svg ${passthrough(attributes, 'tool-logo')}${style} data-logo="${logo.id}" role="img" aria-label="${escape(logo.description)}"`);
}

/**
 * La composición con sus personajes y logos ensamblados como SVG en línea. Un nombre que no existe es un
 * error: la composición ya pasó por `compositionViolations` antes de llegar aquí.
 */
export function assembleCharacters(composition: string): string {
  let index = 0;
  let html = composition;
  for (const tag of peepTags(composition)) {
    const peep = resolvePeep(tag);
    if (Array.isArray(peep)) throw new Error(peep.join(' '));
    index += 1;
    const svg = peepSvg(peep, tag.attributes, `peep${index}`);
    html = html.replace(tag.source, () => svg);
  }
  for (const tag of logoTags(composition)) {
    const logo = findToolLogo(tag.attributes.name ?? '');
    if (!logo) throw new Error(`No existe el logo "${tag.attributes.name ?? ''}".`);
    html = html.replace(tag.source, () => logoSvg(logo, tag.attributes));
  }
  return html;
}

/** Un personaje de marca del perfil, de `personajes.md`: las partes de Open Peeps con que se arma. */
export type BrandDrawing = { id: string; head: string; pose: string; face: string; beard?: string; accessory?: string };

function brandPeep({ head, pose, face, beard, accessory }: BrandDrawing): Peep | string[] {
  return resolvePeep({ source: '', attributes: { head, poses: pose, faces: face, beard: beard ?? '', accessory: accessory ?? '' } });
}

/** Por qué `personajes.md` no se puede usar; vacío si es una lista JSON de personajes cuyas partes existen. */
export function brandDrawingProblems(text: string): string[] {
  let rows: unknown;
  try {
    rows = JSON.parse(text);
  } catch {
    rows = null;
  }
  const valid = (row: unknown): row is BrandDrawing => {
    const entry = row as Record<string, unknown> | null;
    return !!entry && typeof entry.id === 'string' && /^[a-z0-9-]+$/.test(entry.id) &&
      [entry.head, entry.pose, entry.face].every((value) => typeof value === 'string' && value);
  };
  if (!Array.isArray(rows) || !rows.every(valid)) return ['personajes.md debe contener una lista JSON con id, head, pose y face.'];
  return rows.flatMap((row) => {
    const peep = brandPeep(row);
    return Array.isArray(peep) ? peep.map((problem) => `${row.id}: ${problem}`) : [];
  });
}

/** Los personajes de marca de `personajes.md` sin los que usan partes excluidas. Lanza si el documento no se puede usar. */
export function brandDrawings(text: string | null, excluded: string[]): BrandDrawing[] {
  if (!text) return [];
  const problems = brandDrawingProblems(text);
  if (problems.length) throw new Error(problems.join(' '));
  return (JSON.parse(text) as BrandDrawing[]).filter((row) => ![row.head, row.face, row.accessory, row.pose].some((part) => part && excluded.includes(part)));
}

/** Una figura del perfil armada con las partes que instaló la biblioteca en el workspace. */
export function brandSvg(person: BrandDrawing, load: (path: string) => string): string {
  const peep = brandPeep(person);
  if (Array.isArray(peep)) throw new Error(`personajes.md: ${person.id}: ${peep.join(' ')}`);
  return peepSvg(peep, { head: person.head }, 'brand', load).replace('color:var(--mid)', 'color:#000000').replaceAll('currentColor', '#000000');
}
