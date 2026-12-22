/**
 * Preproducción de video con una sola confirmación: guion, tomas y propuesta de composición, en texto editable.
 *
 * El servidor solo pide que la propuesta esté completa (`proposalGaps`) y la lleva, tal como la aprobó la persona, a
 * quien compone (`approvedProposalBrief`). Cómo se escribe cada parte lo dice la skill `propuesta-de-composicion`,
 * que instala la actualización 148; sin las skills de video la pieza no se produce (`missingSkillsMessage`).
 */
import { AUDIO_SKILL, NATIVE_SKILL, RECORDED_SKILL } from './composicion.ts';
import { type Item, type Propuesta, PROPUESTA_LABEL, recordsVideo, type Spec } from './domain.ts';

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

const PARTS = Object.keys(PROPUESTA_LABEL) as (keyof Propuesta)[];

/** El esquema de la propuesta en la respuesta del agente. */
export const PROPUESTA_SCHEMA = {
  type: 'object',
  properties: Object.fromEntries(PARTS.map((part) => [part, { type: 'string' }])),
  required: PARTS,
  additionalProperties: false,
};

/** Las partes que llegaron sin texto; vacío si la propuesta está completa. */
export const proposalGaps = (value: unknown): string[] =>
  PARTS.filter((part) => !String((value as Partial<Propuesta> | null)?.[part] ?? '').trim()).map((part) => `Falta propuesta.${part}.`);

export const normalizeProposal = (value: Propuesta): Propuesta =>
  Object.fromEntries(PARTS.map((part) => [part, String(value[part] ?? '').trim()])) as Propuesta;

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
    ...(propuesta ? PARTS.map((part) => `${PROPUESTA_LABEL[part]}: ${propuesta[part]}`) : []),
  ].filter(Boolean).join('\n');
}

export function approvedProposalBrief(item: Pick<Item, 'spec'>): string {
  const text = proposalText(item.spec);
  return text ? `Propuesta de composición aprobada por la persona:\n${text}` : '';
}
