/**
 * Preproducción de video con una sola confirmación: guion, tomas y propuesta de composición, en texto editable.
 *
 * El servidor solo pide que la propuesta esté completa (`proposalGaps`) y la lleva, tal como la aprobó la persona, a
 * quien compone (`approvedProposalBrief`). Cómo se escribe cada parte lo dice la skill `propuesta-de-composicion`,
 * que instala la actualización 148; sin las skills de video la pieza no se produce (`missingSkillsMessage`).
 */
import { AUDIO_SKILL, NATIVE_SKILL, RECORDED_SKILL } from './composicion.ts';
import { type Item, type Propuesta, recordsVideo, type Spec } from './domain.ts';

export const PROPOSAL_SKILL = 'propuesta-de-composicion';

type Skills = { read(kind: 'skills', name: string): string | null };

/**
 * Las skills que le faltan al perfil para la pieza de video: las de componer (la composición en carpeta, el audio y,
 * en una pieza que se graba, la edición sobre la grabación) y, mientras se preproduce, la de la propuesta.
 */
export function missingSkills(item: Pick<Item, 'format' | 'story_material' | 'footage' | 'voiceover'>, profile: Skills, approved = false): string[] {
  const needed = [...(approved ? [] : [PROPOSAL_SKILL]), NATIVE_SKILL, AUDIO_SKILL, ...(recordsVideo(item) ? [RECORDED_SKILL] : [])];
  return needed.filter((name) => !profile.read('skills', name)?.trim());
}

/** Cómo recuperar la producción de video sin esas skills: nunca se produce de otra forma. */
export function missingSkillsMessage(names: string[]): string {
  const list = names.map((name) => `«${name}»`).join(', ');
  return `No se puede producir el video: ${names.length > 1 ? 'faltan las skills' : 'falta la skill'} ${list}. ` +
    'En Biblioteca → General → Skills crea la skill con ese mismo nombre, abre su historial y restaura la versión anterior; después vuelve a intentarlo.';
}

/** El esquema de la propuesta en la respuesta del agente: las partes que pida la skill. */
export const PROPUESTA_SCHEMA = {
  type: 'array',
  minItems: 1,
  items: {
    type: 'object',
    properties: { titulo: { type: 'string', description: 'Cómo se llama la parte, para la persona.' }, texto: { type: 'string' } },
    required: ['titulo', 'texto'],
    additionalProperties: false,
  },
};

/** Una propuesta con su forma: al menos una parte, cada una con título y texto. No dice si están escritos. */
export const isProposal = (value: unknown): value is Propuesta =>
  Array.isArray(value) && value.length > 0 && value.every((part) => typeof part?.titulo === 'string' && typeof part.texto === 'string');

/** Lo que le falta a la propuesta; vacío si está completa. */
export function proposalGaps(value: unknown): string[] {
  if (!isProposal(value)) return ['Falta la propuesta: al menos una parte, con su titulo y su texto.'];
  return value.flatMap(({ titulo, texto }, index) => {
    if (!titulo.trim()) return [`Falta el titulo de la parte ${index + 1} de propuesta.`];
    return texto.trim() ? [] : [`Falta el texto de «${titulo.trim()}» en propuesta.`];
  });
}

export const normalizeProposal = (value: Propuesta): Propuesta => value.map(({ titulo, texto }) => ({ titulo: titulo.trim(), texto: texto.trim() }));

/** Las cuatro partes que tenía toda propuesta hasta #223, cuando las fijaba el código. */
const FORMER_PARTS = { visual: 'Dirección visual', animaciones: 'Animaciones', recursos: 'Recursos', sonido: 'Intención sonora' };

/** Un `Spec` guardado. El de una pieza de antes trae su propuesta en aquellas cuatro partes: se leen con su nombre. */
export function readSpec(json: string): Spec {
  const spec = JSON.parse(json) as Spec;
  if (!spec.propuesta || Array.isArray(spec.propuesta)) return spec;
  const former = spec.propuesta as Record<string, string>;
  const parts = Object.entries(FORMER_PARTS).map(([key, titulo]) => ({ titulo, texto: former[key] ?? '' }));
  return { ...spec, propuesta: parts.filter(({ texto }) => texto.trim()) };
}

/** Cómo escribir la propuesta: la skill del perfil y el límite de la etapa. */
export function proposalInstructions(profile: Skills): string {
  return [
    `<skill nombre="${PROPOSAL_SKILL}">\n${profile.read('skills', PROPOSAL_SKILL) ?? ''}\n</skill>`,
    'En esta etapa solo escribes texto: no crees composición HTML, capturas ni video.',
  ].join('\n\n');
}

/** Las tomas y la propuesta en texto, como las recibe quien compone; vacío si la pieza no las tiene. */
export function proposalText(spec: Pick<Spec, 'tomas' | 'propuesta'> | null): string {
  const { tomas, propuesta } = spec ?? {};
  return [
    tomas?.trim() ? `Tomas: ${tomas.trim()}` : '',
    ...(propuesta ?? []).filter(({ texto }) => texto.trim()).map(({ titulo, texto }) => `${titulo}: ${texto}`),
  ].filter(Boolean).join('\n');
}

export function approvedProposalBrief(item: Pick<Item, 'spec'>): string {
  const text = proposalText(item.spec);
  return text ? `Propuesta de composición aprobada por la persona:\n${text}` : '';
}
