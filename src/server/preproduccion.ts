/**
 * Preproducción de video con una sola confirmación: guion, tomas y propuesta de composición, en texto editable.
 *
 * El servidor solo pide que la propuesta esté completa (`proposalGaps`) y la lleva, tal como la aprobó la persona, a
 * quien compone (`approvedProposalBrief`). Cómo se escribe cada parte lo dice la skill `propuesta-de-composicion`,
 * que instala la actualización 148; sin ella la pieza sigue la preproducción anterior.
 */
import { NATIVE_SKILL } from './composicion.ts';
import { durationKey, type Item, type Propuesta, PROPUESTA_LABEL, type Spec } from './domain.ts';

export const PROPOSAL_SKILL = 'propuesta-de-composicion';

type Skills = { read(kind: 'skills', name: string): string | null };

/**
 * Si la preproducción de la pieza lleva propuesta de composición: es de video y su perfil tiene la skill que la guía y
 * la de composición nativa. En esas piezas la persona aprueba una sola vez: no elige música ni skills, ni acepta una
 * animación o un boceto.
 */
export function proposesComposition(item: Pick<Item, 'format' | 'story_material' | 'footage' | 'voiceover'>, profile: Skills): boolean {
  return durationKey(item) !== null && [PROPOSAL_SKILL, NATIVE_SKILL].every((name) => profile.read('skills', name) !== null);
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
