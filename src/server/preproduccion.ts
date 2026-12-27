/**
 * Preproducción de video con una sola confirmación: guion, tomas y propuesta de composición, en texto editable.
 *
 * El servidor solo pide que la propuesta esté completa (`proposalGaps`) y la lleva, tal como la aprobó la persona, a
 * quien compone (`approvedProposalBrief`). Qué partes tiene y cómo se escriben lo dice la skill del paso, y cuál es esa
 * skill, el manifiesto. Sin una que él nombre, la pieza no se produce (`missingSkillsMessage`).
 */
import { type Item, type Propuesta, recordsVideo, type Spec } from './domain.ts';
import type { ProfileFiles } from './insumos.ts';
import type { Step } from './workspace.ts';

type Steps = Pick<ProfileFiles, 'stepSkills'>;
type Missing = { step: Step; name: string };

/**
 * Las skills que el manifiesto nombra para producir la pieza de video y el perfil no tiene: las de componer (la composición
 * en carpeta, el audio y, en una pieza que se graba, la grabación) y, mientras se preproduce, la de la propuesta.
 */
export function missingSkills(item: Pick<Item, 'format' | 'story_material' | 'footage' | 'voiceover'>, profile: Steps, approved = false): Missing[] {
  const steps: Step[] = [...(approved ? [] : ['preproduccion' as const]), 'composicion', 'sonido', ...(recordsVideo(item) ? ['grabacion' as const] : [])];
  return steps.flatMap((step) => profile.stepSkills(step).filter(({ markdown }) => !markdown).map(({ name }) => ({ step, name })));
}

/** Cómo recuperar la producción de video sin esas skills: nunca se produce de otra forma. */
export function missingSkillsMessage(missing: Missing[]): string {
  const list = missing.map(({ step, name }) => `«${name}» (paso ${step})`).join(', ');
  return `No se puede producir el video: ${missing.length > 1 ? 'faltan las skills' : 'falta la skill'} ${list}. ` +
    'Si se borró, en Biblioteca → General → Skills créala con ese mismo nombre, abre su historial y restaura la versión anterior. ' +
    'Si ahora tiene otro nombre, escríbelo en ese paso del Manifiesto de contexto. Después vuelve a intentarlo.';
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

/** Cómo escribir la propuesta: la skill de ese paso y el límite de la etapa. */
export function proposalInstructions(profile: Steps): string {
  return [
    ...profile.stepSkills('preproduccion').map(({ name, markdown }) => `<skill nombre="${name}">\n${markdown}\n</skill>`),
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
