/**
 * Los aprendizajes en el hilo (#226): la tarjeta que ofrece guardar lo que dejó una corrección, y las que corrigen, retiran
 * o promueven uno ya aprobado. Aquí no se guarda nada aparte: el aprendizaje y sus estados son los de learnings.ts, y
 * confirmar, descartar y no repetir, los de proposals.ts. Los títulos no dicen la regla, porque el coordinador los lee en
 * el resumen del hilo y un borrador no debe llegar a lo que encargue después.
 */
import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import { type ActionProposal, type Annotation, type Assignment, type Choices, InputError, type Item, type Learning } from './domain.ts';
import * as learnings from './learnings.ts';
import type { ActionKind, Standing } from './proposals.ts';
import { requirePiece } from './pieces.ts';
import { fileTitle } from './routes/library.ts';

type Origin = Pick<ActionProposal, 'profile_id' | 'conversation_id' | 'message_id'>;

/** Dónde se guarda si la persona no elige un documento. */
const MEMORY = 'memoria';
/** El motivo cuenta qué se pidió; la corrección entera está en la pieza. */
const REASON_CHARS = 300;

/** Los documentos y skills propios del perfil. Una skill General la leen todos: lo de una marca no va ahí. */
function ownDocuments(ctx: Context, profile: string): Choices['options'] {
  const files = ctx.workspace.files(profile);
  return [
    ...files.list('bases').filter((name) => name !== learnings.LEGACY_LEARNINGS).map((name) => ({ value: `bases/${name}`, label: fileTitle('bases', name) })),
    ...files.list('skills').filter((name) => !name.endsWith('.svg') && files.scope('skills', name) === 'perfil').map((name) => ({ value: `skills/${name}`, label: fileTitle('skills', name) })),
  ];
}

function choicesFor(ctx: Context, profile: string, asked: unknown, options = ownDocuments(ctx, profile)): Choices {
  // El id de `buscar` lleva delante su sección: `marca:bases/voz-y-tono.md`.
  const wanted = String(asked ?? '').trim().replace(/^[^/]*:/, '');
  if (wanted && !options.some(({ value }) => value === wanted)) throw new InputError('Ese destino no es un documento ni una skill de este perfil. Usa el id que devuelve `buscar`.', 404);
  if (!options.length) throw new InputError('El perfil no tiene documentos ni skills propias donde guardarlo.', 409);
  return { label: 'Guardar en', value: wanted || options[0].value, options };
}

function own(ctx: Context, profile: string, id: number, status: Learning['status']): Learning {
  const found = ctx.store.getLearning(id);
  if (found?.profile_id !== profile) throw new InputError('No existe ese aprendizaje en este perfil.', 404);
  if (found.status !== status) throw new InputError(`Ese aprendizaje ya no está ${status}: está ${found.status}.`, 409);
  return found;
}

/** Lo que vio la persona: si el aprendizaje cambió o ya se decidió, la tarjeta no se confirma. */
const versionOf = (ctx: Context, profile: string, { learning: id }: { learning: number }): string | null => {
  const found = ctx.store.getLearning(id);
  if (found?.profile_id !== profile) return null;
  const { status, text, scope } = found;
  const twin = status === 'pendiente' ? learnings.twinOf(ctx, found) : null;
  return createHash('sha256').update(JSON.stringify([status, text, scope, twin && [twin.id, twin.text]])).digest('hex').slice(0, 12);
};

function promoteTo(ctx: Context, learning: Learning, choice: string): string {
  const [kind, ...name] = choice.split('/');
  learnings.promote(ctx, learning.id, { kind, name: name.join('/') });
  return `«${learning.text}»\nGuardado en «${fileTitle(kind as 'bases' | 'skills', name.join('/'))}». Rige desde el siguiente encargo.`;
}

/** Si lo que guardó sigue en Memoria o en el documento al que pasó. Se compara el texto que quedó, no el que la tarjeta mostró de antes. */
function standingOf(ctx: Context, profile: string, { learning: id }: { learning: number }, { outcome }: ActionProposal): Standing {
  const own = ctx.store.listLearnings().filter(({ profile_id }) => profile_id === profile);
  if (own.some(({ status, text }) => (status === 'aprobado' || status === 'promovido') && outcome?.startsWith(`«${text}»\n`))) return 'vigente';
  return own.some((learning) => learning.id === id && learning.status === 'archivado') ? 'retirada' : 'corregida';
}

/** Guardar un aprendizaje pendiente: en Memoria, con su alcance, o escrito en un documento o una skill del perfil. */
export const saveLearning: ActionKind<{ learning: number }> = {
  prepare(ctx, profile, { aprendizaje, destino }) {
    const learning = own(ctx, profile, Number(aprendizaje), 'pendiente');
    const twin = learnings.twinOf(ctx, learning);
    return {
      payload: { learning: learning.id },
      target: learnings.learningTarget(learning.id),
      summary: {
        title: 'Guardar aprendizaje',
        detail: [`«${learning.text}»`, ...learnings.provenance(ctx, learning), ...(twin ? [`Reemplaza este aprendizaje de Memoria: «${twin.text}»`] : [])].join('\n'),
        short: [`«${learning.text}»`, `Alcance: ${learnings.reach(ctx, learning)}`, ...(twin ? ['Reemplaza a otro aprendizaje de Memoria.'] : [])].join('\n'),
        confirm: 'Guardar',
        choices: choicesFor(ctx, profile, destino || MEMORY, [{ value: MEMORY, label: 'Memoria' }, ...ownDocuments(ctx, profile)]),
      },
    };
  },
  version: versionOf,
  standing: standingOf,
  run(ctx, { learning: id }, _proposal, choice) {
    const learning = ctx.store.getLearning(id) as Learning;
    const twin = learnings.twinOf(ctx, learning);
    if (choice !== MEMORY) {
      const result = promoteTo(ctx, learning, choice);
      if (twin) learnings.archive(ctx, twin.id);
      return result;
    }
    const { kind: scope, value } = learning.scope;
    // Uno parecido con otro alcance se queda: juntarlos cambiaría a qué piezas llega.
    learnings.approve(ctx, id, twin ? { merge: twin.id, text: learning.text } : { scope, value, ignoreDuplicate: true });
    return `«${learning.text}»\nGuardado en Memoria. Desde el siguiente encargo llega a ${learnings.reach(ctx, learning)}.`;
  },
  discard: (ctx, { learning }) => void learnings.discard(ctx, learning),
};

export const LEARNING_CHANGES = ['corregir', 'retirar', 'promover'] as const;
type Change = { learning: number; action: (typeof LEARNING_CHANGES)[number]; text: string };

/** Corregir, retirar o promover un aprendizaje que ya está en Memoria. */
export const changeLearning: ActionKind<Change> = {
  prepare(ctx, profile, { aprendizaje, accion, texto, destino }) {
    const learning = own(ctx, profile, Number(/(?:^|\/)(\d+)$/.exec(String(aprendizaje))?.[1]), 'aprobado');
    const action = LEARNING_CHANGES.find((each) => each === accion);
    if (!action) throw new InputError(`La acción es una de: ${LEARNING_CHANGES.join(', ')}.`);
    const text = String(texto ?? '').trim();
    if (action === 'corregir' && (!text || text === learning.text)) throw new InputError('Falta cómo queda el aprendizaje.');
    if (action === 'corregir') learnings.approvable(text);
    const label = { corregir: 'Corregir', retirar: 'Retirar', promover: 'Promover' }[action];
    const effect = {
      corregir: `Queda así: «${text}»`,
      retirar: 'Sale de Memoria y ningún encargo posterior lo recibe.',
      promover: 'Pasa a formar parte del documento o la skill que elijas y sale de Memoria como aprendizaje aparte.',
    }[action];
    return {
      payload: { learning: learning.id, action, text },
      target: learnings.learningTarget(learning.id),
      summary: {
        title: `${label} aprendizaje`,
        detail: [`«${learning.text}»`, ...learnings.provenance(ctx, learning), effect].join('\n'),
        short: action === 'corregir' ? effect : `«${learning.text}»\n${effect}`,
        confirm: label,
        ...(action === 'promover' && { choices: choicesFor(ctx, profile, destino) }),
      },
    };
  },
  version: versionOf,
  standing: (ctx, profile, payload, proposal) =>
    payload.action === 'retirar' ? (ctx.store.getLearning(payload.learning)?.status === 'archivado' ? 'vigente' : 'corregida') : standingOf(ctx, profile, payload, proposal),
  run(ctx, { learning: id, action, text }, _proposal, choice) {
    const learning = ctx.store.getLearning(id) as Learning;
    if (action === 'promover') return promoteTo(ctx, learning, choice);
    if (action === 'retirar') {
      learnings.archive(ctx, id);
      return 'El aprendizaje se retiró. Ningún encargo posterior lo recibe.';
    }
    learnings.edit(ctx, id, { text });
    return `«${text}»\nAsí queda en Memoria, desde el siguiente encargo.`;
  },
};

/** El hilo de la corrección: aquel donde se confirmó o, si se pidió desde la pieza, el hilo que la creó. Uno de otro perfil no cuenta. */
function threadOf(ctx: Context, { id, profile_id, conversation_id, message_id }: Item): Origin | null {
  const asked = ctx.store.coordination.askedFrom(profile_id, id);
  if (asked) return { profile_id, conversation_id: asked.conversation_id, message_id: asked.message_id };
  return conversation_id && message_id && ctx.store.conversations.get(profile_id, conversation_id) ? { profile_id, conversation_id, message_id } : null;
}

function offer(ctx: Context, origin: Origin, learning: Learning): void {
  const { payload, summary, target = null } = saveLearning.prepare(ctx, origin.profile_id, { aprendizaje: learning.id });
  ctx.store.coordination.propose({ ...origin, kind: 'aprendizaje', payload, summary, target, item_id: null, expected_version: versionOf(ctx, origin.profile_id, payload) });
}

/** Lo que pidió la persona para las cuentas de ese perfil: lo que anotó para la de otro no es motivo de lo suyo. */
function askedFor({ store }: Context, { id, profile_id }: Item, annotations: Annotation[]): string {
  const owner = store.getItem(id)?.profile_id === profile_id;
  return annotations
    .filter(({ target }) => (typeof target === 'string' && target.includes('/') ? target.startsWith(`${profile_id}/`) : owner))
    .map(({ text }) => text).join(' · ');
}

const requested = (words: string) => {
  const text = words.replace(/\s+/g, ' ').trim();
  return text && `la corrección pedía «${text.length > REASON_CHARS ? `${text.slice(0, REASON_CHARS).trimEnd()}…` : text}»`;
};

type Proposed = { learning?: string; learning_scope?: string };

/** La pieza vista desde la cuenta que se corrigió: el servicio es de su dueño y no da alcance en otro perfil. */
const seenFrom = ({ store }: Context, item: Item, profile_id: string): Item => ({ ...item, profile_id, service: store.getItem(item.id)?.profile_id === profile_id ? item.service : '' });

/** El aprendizaje que propuso quien corrigió la pieza: queda pendiente y se ofrece en el hilo de la corrección. */
export function fromCorrection(ctx: Context, item: Item, { learning: text = '', learning_scope }: Proposed): Learning | null {
  const learning = learnings.propose(ctx, seenFrom(ctx, item, item.profile_id), text, learning_scope, requested(askedFor(ctx, item, item.annotations)));
  const thread = learning && threadOf(ctx, item);
  if (thread) offer(ctx, thread, learning);
  return learning;
}

/** Lo mismo para el texto de un canal que se corrigió por encargo. En la cuenta de otro perfil no se cuenta en este hilo. */
export function fromTextCorrection(ctx: Context, item: Item, { target, profile_id, conversation_id, message_id, brief }: Assignment, { learning: text = '', learning_scope }: Proposed): void {
  if (!target) return;
  const learning = learnings.propose(ctx, seenFrom(ctx, item, target.profile_id), text, learning_scope, requested(brief));
  if (learning && target.profile_id === profile_id) offer(ctx, { profile_id, conversation_id, message_id }, learning);
}

/** Lo que la persona dictó como regla en el chat, o la propuesta abierta que quiere cambiar. Deja el pendiente que ofrecerá la tarjeta. */
export function draftFromChat(ctx: Context, profile: string, { propuesta, texto, alcance, valor, pieza, motivo, destino }: Record<string, unknown>): number {
  const identity = ctx.store.getProfile(profile);
  if (!identity) throw new InputError('El perfil ya no existe.', 404);
  let id: number | null = null;
  if (propuesta) {
    const found = ctx.store.coordination.proposal(profile, String(propuesta));
    if (found?.kind !== 'aprendizaje') throw new InputError('No existe esa propuesta de aprendizaje.', 404);
    id = own(ctx, profile, (found.payload as { learning: number }).learning, 'pendiente').id;
  }
  // Las cifras solo caben en un documento: se dice antes de mostrar una tarjeta que no se podría guardar.
  if (texto && !destino) learnings.approvable(texto);
  if (destino) choicesFor(ctx, profile, destino);
  const item = pieza ? requirePiece(ctx, profile, String(pieza)).id : null;
  return learnings.draft(ctx, identity, id, { text: texto, scope: alcance, value: valor, reason: motivo, item }).id;
}
