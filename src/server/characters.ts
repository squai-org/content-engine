/**
 * Los personajes de Open Peeps de los reels animados: el catálogo de partes, los personajes de marca y las
 * reglas que los validan en el guion y en la composición. Solo datos y funciones puras: los SVG los lee y
 * los ensambla `peeps.ts`. Los átomos vienen de `assets/open-peeps` (CC0, ver su LICENSE.md).
 */

import type { Guion } from './domain.ts';

/** El tipo de cuerpo de una pose: cada uno tiene su lienzo y su lugar para la cabeza. */
export type BodyType = 'pie' | 'sentado' | 'busto';

/** Una parte del catálogo: su nombre, su archivo en `assets/open-peeps` y para qué sirve. */
export type Part = { id: string; file: string; description: string };
export type Pose = Part & { type: BodyType };
/** Un personaje de marca: cabeza y pelo fijos, barba y accesorio opcionales, y cómo es. */
export type BrandCharacter = { id: string; name: string; head: string; beard?: string; accessory?: string; description: string };

const part = (dir: string) => (id: string, source: string, description: string): Part => ({ id, file: `${dir}/${source}.svg`, description });
const pose = (type: BodyType, dir: string) => (id: string, source: string, description: string): Pose => ({
  id: `${type}-${id}`,
  file: `${dir}/${source}.svg`,
  type,
  description,
});

const face = part('face');
/** Las caras: una por expresión. */
export const FACES: Part[] = [
  face('alegria', 'Smile Big', 'sonrisa enorme con dientes: logro, remate feliz'),
  face('sonrisa', 'Smile', 'sonrisa tranquila: definición, ejemplo'),
  face('risa', 'Smile LOL', 'llorando de risa: algo absurdo o gracioso'),
  face('sonrisa-dientes', 'Smile Teeth Gap', 'sonrisa con dientes, desenfadada'),
  face('carino', 'Loving Grin 1', 'ojos de corazón: le encanta'),
  face('carino-2', 'Loving Grin 2', 'ojos de corazón con dientes, variante'),
  face('ternura', 'Cute', 'guiño tierno: complicidad'),
  face('gusto', 'Eating Happy', 'saboreando, ojos cerrados: algo que funcionó'),
  face('calma', 'Calm', 'tranquila, sonrisa leve: estado de reposo'),
  face('neutra', 'Blank', 'sin expresión: escucha, espera'),
  face('explicando', 'Explaining', 'boca abierta hablando: explica el mecanismo'),
  face('sorpresa', 'Awe', 'ojos muy abiertos, asombro: el gancho o la definición que sorprende'),
  face('determinacion', 'Driven', 'decidida, concentrada: manos a la obra'),
  face('seriedad', 'Serious', 'seria: un dato o una advertencia'),
  face('solemne', 'Solemn', 'solemne, ojos bajos'),
  face('sospecha', 'Suspicious', 'desconfiada, de reojo: el mito, la duda'),
  face('picardia', 'Cheeky', 'mirada de lado, silbando: disimula'),
  face('preocupacion', 'Concerned', 'preocupada, mueca: confundida, la tensión'),
  face('inquietud', 'Concerned Fear', 'preocupada, boca abierta: no entiende'),
  face('miedo', 'Fear', 'asustada, ojos desorbitados'),
  face('agobio', 'Hectic', 'ojos abiertos y dientes apretados: agobiada, el antes'),
  face('cansancio', 'Tired', 'cansada, ojeras'),
  face('ojos-cerrados', 'Eyes Closed', 'ojos cerrados: pensar, respirar'),
  face('desden', 'Contempt', 'desdén, media sonrisa torcida'),
  face('enojo', 'Angry with Fang', 'enojada, mostrando un colmillo'),
  face('enojo-fuerte', 'Very Angry', 'muy enojada'),
  face('furia', 'Rage', 'furiosa, gritando'),
  face('mayor', 'Old', 'rostro con arrugas, persona mayor'),
  face('ciclope', 'Cyclops', 'un solo ojo, fantasía: evitar salvo humor'),
  face('monstruo', 'Monster', 'monstruo con dientes, fantasía: evitar salvo humor'),
];

const standing = pose('pie', 'pose/standing');
const sitting = pose('sentado', 'pose/sitting');
const bust = pose('busto', 'body');
/** Las poses de cuerpo entero (de pie o sentado) y los bustos. Las extremidades vienen dibujadas: no se animan. */
export const POSES: Pose[] = [
  standing('blazer-1', 'blazer-1', 'de pie con blazer, mano en la cintura, pierna prostética'),
  standing('blazer-2', 'blazer-2', 'de pie con blazer, mano en la cintura, pierna prostética, variante'),
  standing('blazer-3', 'blazer-3', 'de pie con blazer, mano en la cintura: segura'),
  standing('blazer-4', 'blazer-4', 'de pie con blazer, mano en la cintura, variante'),
  standing('brazos-cruzados-1', 'crossed_arms-1', 'de pie, brazos cruzados: duda, desafío'),
  standing('brazos-cruzados-2', 'crossed_arms-2', 'de pie, brazos cruzados, variante'),
  standing('relajada-1', 'easing-1', 'de pie relajada, chaqueta abierta, manos en los bolsillos'),
  standing('relajada-2', 'easing-2', 'de pie relajada, variante'),
  standing('senala-1', 'pointing_finger-1', 'de pie, dedo índice arriba al costado: señala algo, idea'),
  standing('senala-2', 'pointing_finger-2', 'de pie señalando, variante'),
  standing('lunares', 'polka_dots', 'de pie con blusa de lunares, brazos al costado'),
  standing('descanso-1', 'resting-1', 'de pie en reposo, mano en el bolsillo'),
  standing('descanso-2', 'resting-2', 'de pie en reposo, variante'),
  standing('presenta-1', 'robot_dance-1', 'dando un paso, mano abierta al costado: presenta algo'),
  standing('presenta-2', 'robot_dance-2', 'dando un paso, mano abierta, variante'),
  standing('presenta-3', 'robot_dance-3', 'dando un paso, mano abierta, variante'),
  standing('camisa-1', 'shirt-1', 'de pie con camisa y shorts, pierna prostética'),
  standing('camisa-2', 'shirt-2', 'de pie con camisa y shorts, pierna prostética, variante'),
  standing('camisa-3', 'shirt-3', 'de pie con camisa, brazos al costado'),
  standing('camisa-4', 'shirt-4', 'de pie con camisa, variante'),
  standing('camina-1', 'walking-1', 'caminando de lado: entra o avanza'),
  standing('camina-2', 'walking-2', 'caminando, variante'),
  standing('camina-3', 'walking-3', 'caminando, variante'),
  sitting('bici', 'bike', 'en bicicleta: ocupa mucho más ancho'),
  sitting('rodillas-1', 'closed_legs-1', 'sentada en el suelo abrazando las rodillas: espera, duda'),
  sitting('rodillas-2', 'closed_legs-2', 'sentada abrazando las rodillas, variante'),
  sitting('piernas-cruzadas', 'crossed_legs', 'sentada con una pierna cruzada: relajada'),
  sitting('rodillas-suelo-1', 'hands_back-1', 'de rodillas, manos en el suelo'),
  sitting('rodillas-suelo-2', 'hands_back-2', 'de rodillas, manos en el suelo, variante'),
  sitting('cuclillas-1', 'mid-1', 'en cuclillas, brazos sobre las rodillas: mira algo de cerca'),
  sitting('cuclillas-2', 'mid-2', 'en cuclillas, variante'),
  sitting('suelo-1', 'one_leg_up-1', 'sentada en el suelo, brazo sobre la rodilla'),
  sitting('suelo-2', 'one_leg_up-2', 'sentada en el suelo, variante'),
  sitting('silla-de-ruedas', 'wheelchair', 'en silla de ruedas, saludando con la mano'),
  bust('blazer', 'Blazer Black Tee', 'busto con blazer y polera'),
  bust('camisa-1', 'Button Shirt 1', 'busto con camisa'),
  bust('camisa-2', 'Button Shirt 2', 'busto con camisa, variante'),
  bust('cafe', 'Coffee', 'busto con una taza de café: pausa, rutina'),
  bust('celular', 'Device', 'busto con el celular en la mano'),
  bust('vestido', 'Dress', 'busto con vestido'),
  bust('explica', 'Explaining', 'busto explicando con las manos: el mecanismo'),
  bust('abrigo-piel', 'Fur Jacket', 'busto con abrigo de piel'),
  bust('juega', 'Gaming', 'busto con un control de videojuego'),
  bust('musculosa', 'Gym Shirt', 'busto con musculosa'),
  bust('poleron', 'Hoodie', 'busto con polerón'),
  bust('laptop', 'Macbook', 'busto con laptop: trabajo con la computadora'),
  bust('tarjeta', 'Paper', 'busto sosteniendo una tarjeta o papel'),
  bust('idea', 'Pointing Up', 'busto con el índice arriba: idea, dato'),
  bust('senala', 'Polka Dot Jacket', 'busto con chaqueta de lunares señalando al costado'),
  bust('polo-sueter', 'Polo and Sweater', 'busto con polo y suéter'),
  bust('camisa-abrigo', 'Shirt and Coat', 'busto con camisa y abrigo'),
  bust('polera-deportiva', 'Sporty Tee', 'busto con polera'),
  bust('manos-cintura', 'Striped Pocket Tee', 'busto con manos en la cintura: segura'),
  bust('polera-rayas', 'Striped Tee', 'busto con polera de rayas'),
  bust('sueter-puntos', 'Sweater Dots', 'busto con suéter de puntos'),
  bust('brazos-cruzados-2', 'Sweater', 'busto con suéter y brazos cruzados'),
  bust('polera-1', 'Tee 1', 'busto con polera'),
  bust('polera-2', 'Tee 2', 'busto con polera, variante'),
  bust('brazos-cruzados', 'Tee Arms Crossed', 'busto con brazos cruzados: duda, mito'),
  bust('polera-3', 'Tee Selena', 'busto con polera, variante'),
  bust('polera-rayo', 'Thunder T-Shirt', 'busto con polera con rayo'),
  bust('cuello-alto', 'Turtleneck', 'busto con cuello alto'),
  bust('hombros', 'Whatever', 'busto encogiéndose de hombros, manos abiertas: no sabe, da igual'),
];

const accessory = part('accessories');
/** Los accesorios, sobre la cara. */
export const ACCESSORIES: Part[] = [
  accessory('lentes', 'Glasses', 'lentes redondos'),
  accessory('lentes-2', 'Glasses 2', 'lentes, variante'),
  accessory('lentes-3', 'Glasses 3', 'lentes, variante'),
  accessory('lentes-4', 'Glasses 4', 'lentes, variante'),
  accessory('lentes-5', 'Glasses 5', 'lentes, variante'),
  accessory('lentes-de-sol', 'Sunglasses', 'lentes de sol'),
  accessory('lentes-de-sol-2', 'Sunglasses 2', 'lentes de sol, variante'),
  accessory('parche', 'Eyepatch', 'parche en el ojo'),
];

const slug = (source: string) => source.toLowerCase().replace(/[\s_]+/g, '-');
const head = (source: string): Part => ({ id: slug(source), file: `head/${source}.svg`, description: '' });
/** Las cabezas, con su pelo: se nombran como en Open Peeps. */
export const HEADS: Part[] = [
  'Afro', 'Bangs', 'Bangs 2', 'Bantu Knots', 'Bear', 'Bun', 'Bun 2', 'Buns', 'Cornrows', 'Cornrows 2', 'Flat Top',
  'Flat Top Long', 'Gray Bun', 'Gray Medium', 'Gray Short', 'Hijab', 'Long', 'Long Afro', 'Long Bangs', 'Long Curly',
  'Medium 1', 'Medium 2', 'Medium 3', 'Medium Bangs', 'Medium Bangs 2', 'Medium Bangs 3', 'Medium Straight', 'Mohawk',
  'Mohawk 2', 'No Hair 1', 'No Hair 2', 'No Hair 3', 'Pomp', 'Shaved 1', 'Shaved 2', 'Shaved 3', 'Short 1', 'Short 2',
  'Short 3', 'Short 4', 'Short 5', 'Turban', 'Twists', 'Twists 2', 'hat-beanie', 'hat-hip',
].map(head);

const beard = (source: string): Part => ({ id: slug(source), file: `facial-hair/${source}.svg`, description: '' });
/** Las barbas y bigotes, debajo de la cara. */
export const BEARDS: Part[] = [
  'Chin', 'Full', 'Full 2', 'Full 3', 'Full 4', 'Goatee 1', 'Goatee 2', 'Moustache 1', 'Moustache 2', 'Moustache 3',
  'Moustache 4', 'Moustache 5', 'Moustache 6', 'Moustache 7', 'Moustache 8', 'Moustache 9',
].map(beard);

/** Los personajes de marca: se repiten entre reels para que la audiencia los reconozca. */
export const BRAND_CHARACTERS: BrandCharacter[] = [
  { id: 'sofi', name: 'Sofi', head: 'long-curly', description: 'pelo largo y rizado; la que aprende a usar la IA con criterio' },
  { id: 'tomas', name: 'Tomás', head: 'short-3', description: 'pelo corto ondulado; el que dirige un equipo o un colegio' },
  { id: 'nico', name: 'Nico', head: 'afro', accessory: 'lentes', description: 'afro y lentes; el que arma agentes y automatizaciones' },
];

/** Los logos de herramientas, solo como referencia nominal: se muestran tal cual, nunca como protagonistas. */
export const TOOL_LOGOS: Part[] = [
  { id: 'claude', file: 'claude-color.svg', description: 'símbolo de Claude' },
  { id: 'claude-texto', file: 'claude-text.svg', description: 'la palabra Claude' },
  { id: 'gemini', file: 'gemini-color.svg', description: 'símbolo de Gemini' },
  { id: 'gemini-texto', file: 'gemini-text.svg', description: 'la palabra Gemini' },
  { id: 'openai', file: 'openai.svg', description: 'símbolo de OpenAI' },
];

const byId = <T extends { id: string }>(list: T[], id: string): T | undefined => list.find((entry) => entry.id === id);
/** El nombre de un personaje de marca sin mayúsculas ni tildes: "Tomás" y "tomas" son el mismo. */
const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
export const brandCharacter = (name: string): BrandCharacter | undefined => byId(BRAND_CHARACTERS, plain(name));
export const findFace = (id: string) => byId(FACES, id);
export const findPose = (id: string) => byId(POSES, id);
export const findAccessory = (id: string) => byId(ACCESSORIES, id);
export const findHead = (id: string) => byId(HEADS, id);
export const findBeard = (id: string) => byId(BEARDS, id);
export const findToolLogo = (id: string) => byId(TOOL_LOGOS, id);

const characterNames = () => BRAND_CHARACTERS.map((entry) => entry.id).join(', ');

/**
 * Lo que un beat del guion dice de sus personajes: `sofi`, o `sofi: sorpresa` con una cara o una pose del
 * catálogo. Vacío si existe todo.
 */
export function guionCharacterProblems(entry: string): string[] {
  const [name, ...rest] = entry.split(':');
  const wanted = rest.join(':').trim();
  if (!brandCharacter(name)) return [`No existe el personaje "${name.trim()}". Personajes de marca: ${characterNames()}.`];
  if (wanted && !findFace(wanted) && !findPose(wanted)) {
    return [`"${wanted}" no es una cara ni una pose del catálogo de personajes. Escribe "${name.trim()}: <cara o pose>".`];
  }
  return [];
}

/** Los personajes que declaran los beats del guion; vacío si existen todos. */
export function guionCharacterViolations(guion: Guion): string[] {
  return guion.beats.flatMap((beat, index) =>
    beat.characters.flatMap((entry) => guionCharacterProblems(entry).map((problem) => `El beat ${index + 1} (${beat.role}): ${problem}`)),
  );
}

/** Un `<peep>` que el animador declaró en la composición, con sus atributos tal como llegaron. */
export type PeepTag = { source: string; attributes: Record<string, string> };
/** Un `<tool-logo>` que el animador declaró en la composición. */
export type LogoTag = { source: string; attributes: Record<string, string> };

const PEEP_TAG = /<peep\b([^>]*?)(?:\/>|>\s*<\/peep\s*>)/gi;
const LOGO_TAG = /<tool-logo\b([^>]*?)(?:\/>|>\s*<\/tool-logo\s*>)/gi;
const ATTRIBUTE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

function attributesOf(text: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const match of text.matchAll(ATTRIBUTE)) attributes[match[1].toLowerCase()] = (match[2] ?? match[3] ?? match[4] ?? '').trim();
  return attributes;
}

const tags = (composition: string, pattern: RegExp) =>
  [...composition.matchAll(pattern)].map((match) => ({ source: match[0], attributes: attributesOf(match[1]) }));
export const peepTags = (composition: string): PeepTag[] => tags(composition, PEEP_TAG);
export const logoTags = (composition: string): LogoTag[] => tags(composition, LOGO_TAG);

/** Una lista de nombres separados por espacios o comas. */
export const names = (value = '') => value.split(/[\s,]+/).filter(Boolean);
/** Los atributos que no son del personaje: pasan tal cual al SVG (id, class, style, data-*). */
export const PEEP_ATTRIBUTES = ['character', 'head', 'beard', 'poses', 'faces', 'accessory'];

/** Un personaje declarado, ya resuelto contra el catálogo. */
export type Peep = { head: Part; beard?: Part; accessory?: Part; poses: Pose[]; faces: Part[]; type: BodyType };

/** Resuelve un `<peep>` contra el catálogo: el personaje o la lista de motivos por los que no existe. */
export function resolvePeep({ attributes }: PeepTag): Peep | string[] {
  const problems: string[] = [];
  const brand = attributes.character ? brandCharacter(attributes.character) : undefined;
  const label = `El personaje <peep${attributes.character ? ` character="${attributes.character}"` : ''}>`;
  if (attributes.character && !brand) problems.push(`No existe el personaje "${attributes.character}". Personajes de marca: ${characterNames()}.`);
  const headId = attributes.head || brand?.head || '';
  const head = findHead(headId);
  if (!attributes.character && !attributes.head) problems.push(`${label} necesita character (un personaje de marca) o head.`);
  else if (attributes.head && !head) problems.push(`${label}: no existe la cabeza "${attributes.head}".`);
  const beardId = attributes.beard ?? brand?.beard ?? '';
  const beard = beardId && beardId !== 'ninguna' ? findBeard(beardId) : undefined;
  if (beardId && beardId !== 'ninguna' && !beard) problems.push(`${label}: no existe la barba "${beardId}".`);
  const accessoryId = attributes.accessory ?? brand?.accessory ?? '';
  const accessory = accessoryId && accessoryId !== 'ninguno' ? findAccessory(accessoryId) : undefined;
  if (accessoryId && accessoryId !== 'ninguno' && !accessory) {
    problems.push(`${label}: no existe el accesorio "${accessoryId}". Accesorios: ${ACCESSORIES.map((entry) => entry.id).join(', ')}, o "ninguno".`);
  }
  const poses = names(attributes.poses).map((id) => findPose(id) ?? id);
  if (!poses.length) problems.push(`${label} necesita poses: al menos una pose del catálogo.`);
  for (const entry of poses) if (typeof entry === 'string') problems.push(`${label}: no existe la pose "${entry}".`);
  const known = poses.filter((entry): entry is Pose => typeof entry !== 'string');
  const types = new Set(known.map((entry) => entry.type));
  if (types.size > 1) problems.push(`${label}: sus poses son todas del mismo tipo (pie, sentado o busto); para cambiar de tipo usa otro <peep>.`);
  const faces = names(attributes.faces).map((id) => findFace(id) ?? id);
  if (!faces.length) problems.push(`${label} necesita faces: al menos una cara del catálogo.`);
  for (const entry of faces) if (typeof entry === 'string') problems.push(`${label}: no existe la cara "${entry}".`);
  if (problems.length || !head) return problems;
  return { head, beard, accessory, poses: known, faces: faces as Part[], type: known[0].type };
}

/** Las reglas de los personajes y logos que declara una composición; vacío si existen todos. */
export function compositionCharacterProblems(composition: string): string[] {
  const peeps = peepTags(composition).flatMap((tag) => {
    const resolved = resolvePeep(tag);
    return Array.isArray(resolved) ? resolved : [];
  });
  const logos = logoTags(composition)
    .filter((tag) => !findToolLogo(tag.attributes.name ?? ''))
    .map((tag) => `No existe el logo "${tag.attributes.name ?? ''}". Logos: ${TOOL_LOGOS.map((entry) => entry.id).join(', ')}.`);
  return [...peeps, ...logos];
}

const listing = (parts: Part[]) => parts.map((entry) => `- \`${entry.id}\`: ${entry.description}`).join('\n');

/** El catálogo de personajes que reciben el productor y el animador de un reel. */
export function characterCatalog(): string {
  const brand = BRAND_CHARACTERS.map((entry) => {
    const extras = [entry.beard && `barba \`${entry.beard}\``, entry.accessory && `accesorio \`${entry.accessory}\``].filter(Boolean);
    return `- \`${entry.id}\` (${entry.name}): ${entry.description}. Cabeza \`${entry.head}\`${extras.length ? `, ${extras.join(', ')}` : ''}.`;
  });
  return [
    'Catálogo de personajes (Open Peeps, CC0). Línea oscura y relleno blanco sobre una forma redondeada con el color del servicio.',
    `Personajes de marca (cabeza y pelo fijos):\n${brand.join('\n')}`,
    `Caras (una por expresión):\n${listing(FACES)}`,
    `Poses (pie y sentado: cuerpo entero; busto: medio cuerpo; las extremidades no se animan):\n${listing(POSES)}`,
    `Accesorios:\n${listing(ACCESSORIES)}`,
    `Para una persona que no es de marca, en el <peep> de la composición: head (cabeza con pelo) en lugar de character y, si quieres, beard. Cabezas: ${HEADS.map((entry) => entry.id).join(', ')}. Barbas: ${BEARDS.map((entry) => entry.id).join(', ')}.`,
    `Logos de herramientas (solo referencia nominal, máximo uno por beat, sin alterarlos):\n${listing(TOOL_LOGOS)}`,
  ].join('\n\n');
}
