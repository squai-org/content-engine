import { withContract } from './agents.ts';
import type { Context } from './context.ts';
import {
  applyOperations,
  findLayer,
  InputError,
  mainSlide,
  outsideSelection,
  SLIDE_FIELDS,
  type Operation,
  type TemplateChat,
  type TemplateConversation,
  type TemplateDocument,
  type TemplateTurn,
  type VisualTemplateState,
} from './domain.ts';
import { edit, found } from './visual-templates.ts';

/**
 * El chat de una plantilla visual (ADR 0003): el puerto de conversación entre el editor y la conexión Claude
 * Code del servidor. Cada turno manda a Claude un contexto acotado (perfil, documento en una revisión,
 * selección y los últimos turnos de esa conversación) y guarda su propuesta como operaciones del mismo puerto de
 * edición que usa el lienzo, validadas contra esa revisión. Claude nunca escribe el borrador: el editor aplica
 * la propuesta como una intervención, o la persona la revisa si el borrador cambió mientras Claude respondía.
 * Las conversaciones son de una plantilla de un perfil; empezar otra no arrastra el historial de la anterior.
 */

type Ctx = Pick<Context, 'store' | 'workspace' | 'executor' | 'log'>;

export const DESIGNER = 'disenador';
/** Turnos anteriores que recibe Claude, y cuánto de cada uno. */
const HISTORY_TURNS = 8;
const HISTORY_CHARS = 1000;
const MAX_REQUEST = 4000;

const TURN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['message', 'operations'],
  properties: {
    message: { type: 'string' },
    operations: {
      type: 'array',
      items: {
        type: 'object',
        required: ['op'],
        properties: { op: { type: 'string', enum: ['update', 'create', 'delete', 'move', 'group', 'ungroup', 'replace'] } },
      },
    },
  },
};

/** Los turnos en curso de cada servidor, por conversación: uno a la vez, cancelable. */
const inFlight = new WeakMap<Ctx['store'], Map<string, { turn: number; controller: AbortController }>>();
function running(ctx: Ctx) {
  let map = inFlight.get(ctx.store);
  if (!map) inFlight.set(ctx.store, (map = new Map()));
  return map;
}

function chatOf(ctx: Ctx, profile: string, name: string, id: string): TemplateChat {
  found(ctx, profile, name);
  const chat = ctx.store.getTemplateChat(profile, name, id);
  if (!chat) throw new InputError('No existe esa conversación.', 404);
  return chat;
}

function turnOf(ctx: Ctx, profile: string, name: string, id: string): TemplateTurn {
  found(ctx, profile, name);
  const turn = /^\d+$/.test(id) ? ctx.store.getTemplateTurn(profile, name, Number(id)) : null;
  if (!turn) throw new InputError('No existe ese turno.', 404);
  return turn;
}

/** Las conversaciones de la plantilla, la más reciente primero: la que se reanuda al abrirla. */
export function chats(ctx: Ctx, profile: string, name: string): TemplateChat[] {
  found(ctx, profile, name);
  return ctx.store.listTemplateChats(profile, name);
}

export function startChat(ctx: Ctx, profile: string, name: string): TemplateChat {
  found(ctx, profile, name);
  return ctx.store.createTemplateChat(profile, name);
}

/** La conversación con sus turnos. Un turno en curso que este servidor ya no atiende quedó cortado por un reinicio. */
export function conversation(ctx: Ctx, profile: string, name: string, id: string): TemplateConversation {
  const chat = chatOf(ctx, profile, name, id);
  for (const turn of ctx.store.listTemplateTurns(chat.id)) {
    if (turn.status === 'running' && running(ctx).get(chat.id)?.turn !== turn.id) {
      ctx.store.updateTemplateTurn(turn.id, 'running', {
        status: 'failed',
        error: 'Se interrumpió: el servidor se reinició mientras Claude respondía. Vuelve a pedirlo.',
      });
    }
  }
  return { chat, turns: ctx.store.listTemplateTurns(chat.id) };
}

const clip = (text: string) => (text.length > HISTORY_CHARS ? `${text.slice(0, HISTORY_CHARS)}…` : text);

const OUTCOME: Record<TemplateTurn['status'], string> = {
  running: 'en curso',
  proposed: 'propuesta sin aplicar',
  answered: 'sin cambios',
  applied: 'aplicada',
  discarded: 'descartada',
  failed: 'falló',
  cancelled: 'cancelada',
};

/** El encargo del turno: lo justo para editar esta plantilla, sin otras conversaciones ni otros perfiles. */
function brief(ctx: Ctx, profile: string, name: string, document: TemplateDocument, turn: TemplateTurn, history: TemplateTurn[]): string {
  const tokens = [...(ctx.workspace.profile(profile).read('templates', 'tokens.css') ?? '').matchAll(/--([a-z0-9-]+)\s*:/g)].map((match) => match[1]);
  const selected = turn.selection.map((id) => `${id} (${findLayer(document, id)?.layer.name ?? id})`);
  return [
    `Editas la plantilla visual «${name}» del perfil ${ctx.store.getProfile(profile)?.name ?? profile} (${profile}).`,
    `Documento en la revisión ${turn.revision}:\n${JSON.stringify(document)}`,
    selected.length
      ? `Selección: ${selected.join(', ')}. Cambia solo estas capas y lo que contienen; puedes crear capas nuevas. Si el pedido exige cambiar otras capas, el fondo o el formato, no lo hagas: dilo en el mensaje y pide que quiten la selección.`
      : 'Selección: ninguna. Puedes cambiar todo el documento: estructura, estilos, variables de marca y composición, o crear la plantilla completa con `replace`.',
    `Variables de la marca del perfil: ${tokens.join(', ') || 'ninguna'}. Una propiedad hereda de la marca con {"brand":"<variable>"}; con {"brand":"<variable>","local":<valor>} queda vinculada pero con una excepción local, y quitar "local" restaura la herencia.`,
    `Campos dinámicos de la lámina "${mainSlide(document).id}", que escribe el productor: ${SLIDE_FIELDS.join(', ')}. Una capa de texto muestra uno con "content": {"field":"title"} o un texto fijo con {"text":"..."}.`,
    [
      'Operaciones de edición, aplicadas en orden sobre esa revisión como una sola intervención (se deshace de una vez):',
      '- {"op":"update","layer":"<id>","changes":{...}}: name, geometry (x, y, width, height, rotation, parciales), locked, hidden, content, style (color, font, size, weight, align), shape, fill, radius, resource, fit, svg.',
      '- {"op":"create","parent":"<id de la lámina, un grupo o un contenedor>","index":<n opcional>,"layer":<capa completa con id nuevo>}',
      '- {"op":"delete","layer":"<id>"} · {"op":"move","layer":"<id>","parent":"<id>","index":<n>}',
      '- {"op":"group","layers":["<ids hermanas>"],"id":"<id nuevo>","name":"..."} · {"op":"ungroup","layer":"<id>"}',
      '- {"op":"replace","document":<documento completo con el mismo esquema>}',
      'La geometría va en px, relativa al padre; el índice 0 queda al fondo. Tipos de capa: text (content, style), image (resource, fit), shape (shape rect|ellipse, fill, radius), svg (svg), group (children), container (fill o null, radius, children).',
    ].join('\n'),
    history.length
      ? `Conversación anterior:\n${history.map((past) => `Persona: ${clip(past.request)}\nClaude (${OUTCOME[past.status]}): ${clip(past.reply || past.error || '')}`).join('\n')}`
      : '',
    `Pedido: ${turn.request}`,
    'Responde con `message` (qué cambiaste, en una o dos frases, en español) y `operations` (vacía si solo respondes una pregunta).',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** La propuesta de Claude si sirve sobre `document`: operaciones válidas que no salen de la selección. */
function proposal(output: unknown, document: TemplateDocument, selection: string[]): { message: string; operations: Operation[] } {
  const answer = output as { message?: unknown; operations?: unknown } | null;
  if (typeof answer?.message !== 'string' || !Array.isArray(answer.operations)) {
    throw new Error('Claude devolvió una respuesta inválida: falta el mensaje o la lista de operaciones.');
  }
  const operations = answer.operations as Operation[];
  if (!operations.length) return { message: answer.message, operations };
  let after: TemplateDocument;
  try {
    after = applyOperations(document, operations);
  } catch (error) {
    throw new Error(`Claude propuso operaciones inválidas: ${(error as Error).message}`);
  }
  const outside = outsideSelection(document, after, selection);
  if (outside.length) {
    throw new Error(`Claude cambió lo que no estaba seleccionado (${outside.join(', ')}). Quita la selección para cambiar todo el diseño.`);
  }
  return { message: answer.message, operations };
}

async function respond(ctx: Ctx, profile: string, name: string, document: TemplateDocument, turn: TemplateTurn, history: TemplateTurn[], signal: AbortSignal) {
  const settle = (changes: Parameters<Ctx['store']['updateTemplateTurn']>[2]) => ctx.store.updateTemplateTurn(turn.id, 'running', changes);
  try {
    const output = await ctx.executor({
      agent: DESIGNER,
      prompt: withContract(brief(ctx, profile, name, document, turn, history), TURN_SCHEMA),
      schema: TURN_SCHEMA,
      ...ctx.workspace.agentSettings(DESIGNER),
      cwd: ctx.workspace.root,
      signal,
      onEvent: (event) => {
        const progress = event.kind === 'tool' ? `Usa ${event.name}` : event.kind === 'thinking' ? 'Piensa' : event.kind === 'text' ? 'Escribe la propuesta' : '';
        if (progress) settle({ progress });
      },
      onUsage: (usage) => ctx.store.addTemplateTurnCost(turn.id, usage.cost_usd),
    });
    if (signal.aborted) return;
    const { message, operations } = proposal(output, document, turn.selection);
    settle({ status: operations.length ? 'proposed' : 'answered', reply: message, operations, progress: '' });
  } catch (error) {
    if (signal.aborted) return;
    const reason = (error as Error).message;
    ctx.log.error('plantilla.chat', `El turno ${turn.id} de la plantilla ${name} falló: ${reason}`, { details: { profile, template: name, turn: turn.id } });
    settle({ status: 'failed', error: reason, progress: '' });
  }
}

/**
 * Empieza un turno: Claude responde en segundo plano sobre el borrador en `revision` (la que ve quien pide) y
 * `selection`. Devuelve el turno en curso; su resultado se lee con la conversación.
 */
export function ask(
  ctx: Ctx,
  profile: string,
  name: string,
  chatId: string,
  body: { request?: unknown; revision?: unknown; selection?: unknown },
): TemplateTurn {
  const chat = chatOf(ctx, profile, name, chatId);
  const request = typeof body.request === 'string' ? body.request.trim() : '';
  if (!request || request.length > MAX_REQUEST) throw new InputError(`Escribe el pedido (hasta ${MAX_REQUEST} caracteres).`);
  const draft = found(ctx, profile, name);
  if (body.revision !== draft.revision) {
    throw new InputError(`El borrador cambió: está en la revisión ${draft.revision}. Recarga para pedírselo a Claude sobre los cambios recientes.`, 409);
  }
  const selection = body.selection ?? [];
  if (!Array.isArray(selection) || !selection.every((id) => typeof id === 'string' && findLayer(draft.document, id))) {
    throw new InputError('La selección tiene capas que no están en el borrador.');
  }
  if (running(ctx).has(chat.id)) throw new InputError('Claude todavía responde el turno anterior.', 409);
  const history = ctx.store.listTemplateTurns(chat.id).slice(-HISTORY_TURNS);
  const turn = ctx.store.addTemplateTurn(chat.id, request, draft.revision, selection as string[]);
  const controller = new AbortController();
  running(ctx).set(chat.id, { turn: turn.id, controller });
  void respond(ctx, profile, name, draft.document, turn, history, controller.signal).finally(() => running(ctx).delete(chat.id));
  return turn;
}

/** Corta el turno en curso: el borrador no cambia. */
export function cancel(ctx: Ctx, profile: string, name: string, id: string): TemplateTurn {
  const turn = turnOf(ctx, profile, name, id);
  if (!ctx.store.updateTemplateTurn(turn.id, 'running', { status: 'cancelled', progress: '' })) {
    throw new InputError('Ese turno ya terminó.', 409);
  }
  const current = running(ctx).get(turn.chat_id);
  if (current?.turn === turn.id) current.controller.abort();
  return turnOf(ctx, profile, name, id);
}

/**
 * Aplica la propuesta del turno al borrador en `revision` como una intervención. Si el borrador cambió desde
 * que Claude respondió, la persona decide aplicarla sobre su revisión actual; si ya no cabe, se rechaza.
 */
export function apply(ctx: Ctx, profile: string, name: string, id: string, revision: unknown): VisualTemplateState {
  const turn = turnOf(ctx, profile, name, id);
  if (turn.status !== 'proposed') throw new InputError('Ese turno no tiene una propuesta por aplicar.', 409);
  const state = edit(ctx, profile, name, revision, turn.operations);
  ctx.store.updateTemplateTurn(turn.id, 'proposed', { status: 'applied', applied_revision: state.revision });
  return state;
}

/** Deja la propuesta sin aplicar. */
export function discard(ctx: Ctx, profile: string, name: string, id: string): TemplateTurn {
  const turn = turnOf(ctx, profile, name, id);
  if (!ctx.store.updateTemplateTurn(turn.id, 'proposed', { status: 'discarded' })) throw new InputError('Ese turno no tiene una propuesta por descartar.', 409);
  return turnOf(ctx, profile, name, id);
}
