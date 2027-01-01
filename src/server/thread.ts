/**
 * Lo que un hilo devuelve al coordinador cuando su sesión se pierde: los intercambios recientes que caben, cómo va lo que
 * encargó y, si no cabe entero, el registro de lo decidido. Nada de esto se guarda: sale cada vez de los mensajes, los
 * encargos y las propuestas, así que lo que se corrige o se retira deja de estar. Ver ADR 0041.
 */
import { createHash } from 'node:crypto';
import * as assignments from './assignments.ts';
import { attachmentLabel, deliver, pathLabel, pointerOf, weightOf } from './attachments.ts';
import { DATA_ONLY, OPEN_CHARS } from './catalog.ts';
import { checkReference, citeOf, titleOfReference } from './citas.ts';
import type { Context } from './context.ts';
import { DELIVERED, type ActionProposal, type Assignment, type Attachment, InputError, type Medium, type Message, type ThreadPiece, type ThreadRecord } from './domain.ts';
import type { Media } from './agents.ts';
import { ideas, repeats } from './memory-notes.ts';
import { ownPiece } from './pieces.ts';
import { planView } from './plans.ts';
import * as proposals from './proposals.ts';
import { giveFiles } from './work-folders.ts';

/** Lo que se devuelve al rehacer una sesión, sin contar el pedido actual: mensajes, encargos, registro y adjuntos anteriores. */
const THREAD_CHARS = 40_000;
/** Cuánto de eso ocupan como mucho los encargos con su detalle, y el registro. El resto es de los intercambios. */
const WORK_CHARS = 14_000;
const RECORD_CHARS = 8000;
/** Cuántos encargos y propuestas del hilo se le cuentan, desde los más recientes. */
const MAX_WORK = 20;
const MAX_EXCERPT = 300;

const excerpt = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > MAX_EXCERPT ? `${line.slice(0, MAX_EXCERPT - 1).trimEnd()}…` : line;
};

/**
 * Si un mensaje, o el que le responde, trata de algo que el perfil ya no tiene: una pieza, un recurso, o los adjuntos que
 * se guardaron como recurso o como guía y después se retiraron.
 */
function withdrawn(ctx: Context, profile: string, history: Message[]): (message: Message) => boolean {
  const resources = resourcesOf(ctx, profile);
  const lost = ctx.store.coordination.confirmed(profile).filter((proposal) => proposals.attachmentsOf(proposal).length && proposals.standing(ctx, proposal) === 'retirada');
  const attachments = new Set(lost.flatMap(proposals.attachmentsOf));
  const asked = new Set(lost.map(({ message_id }) => message_id));
  const gone = (message?: Message) =>
    !!message && (asked.has(message.id)
      || message.attachments.some(({ id }) => attachments.has(id))
      || message.refs.some(({ kind, id }) => (kind === 'pieza' ? !ownPiece(ctx, profile, id) : !resources.has(id))));
  return (message) =>
    gone(message) || gone(message.author !== 'coordinador' ? history.find(({ reply_to }) => reply_to === message.id) : history.find(({ id }) => id === message.reply_to));
}

/** Los recursos que el perfil puede usar: los suyos y los de General. */
const resourcesOf = (ctx: Context, profile: string) => new Set(ctx.workspace.profile(profile).resources.list().map(({ id }) => id));

/** Si un texto repite algo que la persona quitó de la memoria. */
export function removed(ctx: Context, profile: string): (text: string) => boolean {
  const forgotten = ctx.store.memory.forgotten(profile);
  return (text) => forgotten.length > 0 && ideas(text).some((idea) => repeats(idea, forgotten));
}

/** Los mensajes que pueden volver al proveedor. Lo que el agente contó de una nota que la persona quitó volvería por aquí. */
function allowed(ctx: Context, profile: string, history: Message[]): Message[] {
  const gone = withdrawn(ctx, profile, history);
  const repeated = removed(ctx, profile);
  return history.filter((message) => !gone(message) && !(message.author !== 'persona' && repeated(message.text)));
}

/** Los mensajes de un hilo sin los que tratan de algo retirado. */
export const messagesIn = (ctx: Context, profile: string, id: string): Message[] => allowed(ctx, profile, ctx.store.conversations.messages(id));

/** Cada pregunta, de la persona o de una rutina, con su respuesta: se conservan o se omiten juntas. */
function exchangesOf(messages: Message[]): Message[][] {
  const all: Message[][] = [];
  for (const message of messages) {
    if (message.author !== 'coordinador' || !all.length) all.push([message]);
    else all[all.length - 1].push(message);
  }
  return all;
}

/** Un plan como lo ve la persona en su tarjeta, con el número con que nombra cada idea. */
function plannedText(ctx: Context, assignment: Assignment): object {
  if (!assignment.plan) return {};
  const { period, free, produces, hypotheses, ideas } = planView(ctx, assignment, assignment.plan);
  if (!ideas.length) return { hipotesis: hypotheses };
  return {
    hipotesis: hypotheses,
    periodo: period,
    horarios_preferidos_libres: free,
    se_producen_solas_al_crearlas: produces,
    ideas: ideas.map(({ number, title, message, format, when, reason, clashes, piece }) => ({
      numero: number, titulo: title, de_que_trata: message, formato: format, fecha: when, por_que: reason, choques: clashes, pieza: piece?.id ?? null,
    })),
  };
}

/** Lo que se le cuenta al agente de una propuesta. Su detalle no va: puede citar lo que ella misma reemplazó. */
const toldOf = ({ summary, outcome }: ActionProposal) => [summary.title, outcome ?? ''].join('\n');

/** Qué fue de cada propuesta que la persona confirmó en el perfil: sigue rigiendo, se corrigió después en cualquier hilo, o se retiró. */
function standing(ctx: Context, profile: string): Map<string, proposals.Standing> {
  const repeated = removed(ctx, profile);
  const all = ctx.store.coordination.confirmed(profile);
  return new Map(all.map((proposal, index) => {
    const own = proposal.item_id !== null && !ownPiece(ctx, profile, proposal.item_id) ? 'retirada' : proposals.standing(ctx, proposal) ?? (repeated(toldOf(proposal)) ? 'retirada' : proposal.undone_at ? 'corregida' : 'vigente');
    return [proposal.id, own === 'vigente' && all.slice(index + 1).some((later) => !later.undone_at && proposals.corrects(later, proposal)) ? 'corregida' : own];
  }));
}

/** El id de un recurso visual entre las referencias de un encargo. */
const RESOURCE_REF = /^recursos?:([\da-f]{8}-[\da-f-]{27})/;

type Work = { id: string; message: number; created_at: string; pending: boolean; line: Record<string, unknown> };

/** Cada encargo y cada propuesta del hilo, con lo que se usó y por qué. */
function workOf(ctx: Context, profile: string, id: string): Work[] {
  const { coordination } = ctx.store;
  const repeated = removed(ctx, profile);
  const thread = coordination.proposals(id);
  const stands = standing(ctx, profile);
  const history = ctx.store.conversations.messages(id);
  const gone = withdrawn(ctx, profile, history);
  const hidden = new Set(history.filter(gone).map((message) => message.id));
  const resources = resourcesOf(ctx, profile);
  return [
    ...coordination.assignments(id).map((assignment): Work => {
      const { id, message_id, kind, specialist, brief, status, question, item_id, note, used, refs, error, created_at } = assignment;
      const piece = assignments.pieceOf(ctx, profile, item_id);
      // Lo que salió de algo que el perfil ya no tiene, o que se quitó de la memoria, no vuelve al proveedor.
      const lost = hidden.has(message_id) || [...refs, ...used.map(({ id }) => id)].some((ref) => { const [, own] = RESOURCE_REF.exec(ref) ?? []; return !!own && !resources.has(own); });
      const known = lost || (item_id && !piece) || repeated(note ?? '') ? {} : { pedido: brief, motivo: note, usado: used.map(({ title, reason, saved, url }) => ({ titulo: title, relacion: reason, version: saved, enlace: url })), ...plannedText(ctx, assignment) };
      return {
        id, message: message_id, created_at, pending: !lost && (status === 'pendiente' || status === 'aclaracion'),
        line: { encargo: id, tipo: kind, especialista: specialist ?? undefined, estado: status, pregunta: lost ? undefined : question, error, pieza: piece?.id ?? null, ...known },
      };
    }),
    ...thread.flatMap((proposal): Work[] => {
      const { id, message_id, kind, summary, status, error, item_id, created_at, undone_at } = proposal;
      const item = item_id === null ? null : ownPiece(ctx, profile, item_id);
      if (item_id && !item) return [];
      const stand = stands.get(id);
      // Lo que se retiró se dice sin repetir qué era.
      const unsaid = stand ? stand === 'retirada' : repeated(toldOf(proposal));
      const avisos = item ? proposals.workOf(ctx, proposal, item)?.notices : undefined;
      return [{
        id, message: message_id, created_at, pending: status === 'propuesta' && !unsaid && !proposals.stale(ctx, proposal),
        line: { [stand === 'vigente' ? 'decision' : 'propuesta']: id, tipo: kind, titulo: unsaid ? undefined : summary.title, estado: undone_at ? 'deshecha' : status, vigente: stand && stand !== 'vigente' ? false : undefined, error, pieza: item_id, avisos: avisos?.length ? avisos : undefined },
      }];
    }),
  ].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

const print = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);
/** La clave de lo sugerido sin encargar entre las huellas de una sesión. */
const SUGGESTED = 'sugerido';

/**
 * Cómo va lo que el hilo encargó y propuso: el coordinador responde desde aquí. De lo que su sesión ya conoce (`known`) va
 * solo lo que cambió y, sin su detalle, lo que sigue pendiente. `prints`: lo que la sesión conoce desde ahora.
 */
export function workText(ctx: Context, profile: string, id: string, known: Record<string, string> = {}): { text: string; prints: Record<string, string> } {
  const work = workOf(ctx, profile, id).slice(-MAX_WORK);
  const suggested = suggestedIn(ctx, id);
  const prints = Object.fromEntries([...work.map(({ id, line }) => [id, print(JSON.stringify(line))]), ...(suggested ? [[SUGGESTED, print(suggested)]] : [])]) as Record<string, string>;
  const same = (key: string) => prints[key] === known[key];
  const text = render(work.filter(({ id, pending }) => pending || !same(id)), same(SUGGESTED) ? '' : suggested, same);
  if (!Object.keys(prints).some((key) => known[key])) return { text, prints };
  return { text: text ? `Solo va lo que cambió desde tu última respuesta y lo pendiente. Cada línea reemplaza lo que sabías de eso.\n${text}` : 'Sin cambios desde tu última respuesta.', prints };
}

/** Para que «hazlo» tenga a qué referirse aunque se pierda la sesión. */
const suggestedIn = (ctx: Context, id: string): string =>
  ctx.store.coordination.results(id).flatMap(({ suggestion }) => (suggestion ? [JSON.stringify({ sugerido_sin_encargar: suggestion })] : [])).at(-1) ?? '';

/** Una línea por encargo o propuesta. Un detalle que no cabe, o que ya se conoce, queda por su mensaje. */
function render(work: Work[], suggested: string, same: (id: string) => boolean = () => false): string {
  const lines: string[] = [];
  let size = 0;
  for (const { id, message, line } of work.slice(-MAX_WORK).reverse()) {
    const whole = JSON.stringify(line);
    const { encargo, propuesta, decision, tipo, especialista, titulo, estado, vigente, pregunta, pieza } = line;
    const text = !same(id) && size + whole.length <= WORK_CHARS ? whole : JSON.stringify({ encargo, propuesta, decision, tipo, especialista, titulo, estado, vigente, pregunta, pieza, mensaje: message, aviso: 'Su detalle se lee con `leer_mensajes`.' });
    size += text.length;
    lines.unshift(text);
  }
  return [...lines, ...(suggested ? [suggested] : [])].join('\n');
}

/** Las citas de la persona que el perfil todavía puede abrir en la versión citada, desde la más reciente y una por pieza o recurso. */
function citedIn(ctx: Context, profile: string, messages: Message[]): ThreadRecord['cited'] {
  const found = new Map<string, ThreadRecord['cited'][number]>();
  for (const message of [...messages].reverse()) {
    if (message.author !== 'persona') continue;
    for (const ref of message.refs) {
      const key = `${ref.kind}:${ref.id}`;
      if (found.has(key)) continue;
      try {
        checkReference(ctx, profile, ref);
      } catch (error) {
        if (error instanceof InputError) continue;
        throw error;
      }
      const title = titleOfReference(ctx, profile, ref);
      if (title !== null) found.set(key, { message: message.id, title, ref });
    }
  }
  return [...found.values()];
}

/** Lo que el hilo decidió y lo que espera, con el mensaje, la pieza y la versión de cada cosa. */
function recordOf(ctx: Context, profile: string, id: string, messages: Message[], work: Work[]): ThreadRecord {
  const { coordination } = ctx.store;
  const thread = coordination.proposals(id);
  const byId = new Map(messages.map((message) => [message.id, message]));
  const pieceAt = (item_id: string | null, message: number): ThreadPiece | null => {
    const item = item_id === null ? null : ownPiece(ctx, profile, item_id);
    const seen = byId.get(message)?.refs.find((ref) => ref.kind === 'pieza' && ref.id === item_id)?.version;
    return item && { id: item.id, title: item.title, version: seen ?? item.iteration, current: item.iteration };
  };
  const stands = standing(ctx, profile);
  const decisions = thread.filter(({ id }) => stands.get(id) === 'vigente').map(({ id, message_id, kind, summary, outcome, item_id }) => ({ id, message: message_id, kind, title: summary.title, outcome, piece: pieceAt(item_id, message_id) }));
  const waiting = new Set(work.filter(({ pending }) => pending).map((each) => each.id));
  const pending = [
    ...coordination.assignments(id).map(({ id, message_id, kind, brief, question, item_id }) => ({ id, message: message_id, kind, title: excerpt(question ?? brief), piece: pieceAt(item_id, message_id) })),
    ...thread.map(({ id, message_id, kind, summary, item_id }) => ({ id, message: message_id, kind, title: summary.title, piece: pieceAt(item_id, message_id) })),
  ].filter((each) => waiting.has(each.id)).sort((a, b) => a.message - b.message);
  // El objetivo es el último pedido que abrió trabajo. Si ninguno lo hizo, es solo lo último que se habló.
  const repeated = removed(ctx, profile);
  const opened = new Set(work.map(({ message }) => message));
  const asked = messages.filter(({ author, status, text }) => author === 'persona' && status === 'respondido' && !repeated(text));
  const goal = asked.findLast((message) => opened.has(message.id)) ?? asked.at(-1);
  return {
    goal: goal ? { message: goal.id, text: excerpt(goal.text), confirmed: decisions.some(({ message }) => message === goal.id) } : null,
    decisions, pending, cited: citedIn(ctx, profile, messages),
  };
}

/** El registro como lo lee el agente. Lo que ya va entre los encargos no se repite, y lo que no cabe se cuenta. */
function recordText({ goal, decisions, pending, cited }: ThreadRecord, told: Set<string>): string {
  const at = (piece: ThreadPiece | null) => (piece ? { pieza: piece.id, version: piece.version, version_vigente: piece.current } : {});
  const groups: [string, string[]][] = [
    ['pendientes', pending.filter(({ id }) => !told.has(id)).map(({ id, message, kind, title, piece }) => JSON.stringify({ pendiente: id, tipo: kind, titulo: title, mensaje: message, ...at(piece) })).reverse()],
    ['decisiones', decisions.filter(({ id }) => !told.has(id)).map(({ id, message, kind, title, outcome, piece }) => JSON.stringify({ decision: id, tipo: kind, titulo: title, resultado: outcome === null ? undefined : excerpt(outcome), mensaje: message, ...at(piece) })).reverse()],
    ['citas', cited.map(({ message, title, ref }) => JSON.stringify({ cita: citeOf(ref), titulo: title, mensaje: message }))],
  ];
  const lines = goal ? [JSON.stringify({ objetivo: goal.text, mensaje: goal.message, confirmado: goal.confirmed })] : [];
  let room = RECORD_CHARS;
  for (const [name, all] of groups) {
    const kept: string[] = [];
    for (const line of all) {
      if (line.length > room) break;
      room -= line.length;
      kept.push(line);
    }
    lines.push(...kept, ...(kept.length < all.length ? [`Faltan ${all.length - kept.length} ${name} de los más antiguos.`] : []));
  }
  return lines.join('\n');
}

const answered = ({ status }: Message) => status === 'respondido';

/** Un mensaje como lo lee el agente. De un adjunto va su nombre; con qué se abre si su contenido no llega. */
function lineOf({ id, author, text, refs, attachments, status }: Message, delivered: (attachment: Attachment) => boolean, given?: string): string {
  const adjuntos = attachments.map((attachment) => ({
    ...attachmentLabel(attachment),
    ...(status === 'fallido' ? {} : pathLabel(attachment, given)),
    ...(status === 'fallido' ? { aviso: 'Este mensaje no tuvo respuesta: el agente no recibe el contenido.' }
      : delivered(attachment) ? {} : { contenido: pointerOf(attachment, !!given) }),
  }));
  return JSON.stringify({ mensaje: id, autor: author, texto: text, piezas: refs, ...(adjuntos.length ? { adjuntos } : {}) });
}

/** Los intercambios más recientes que caben enteros en `room`, y los adjuntos suyos que también caben. */
function recent(messages: Message[], room: number, given?: string): { lines: string[]; first: number; attachments: Attachment[]; size: number } {
  const exchanges = exchangesOf(messages);
  const lines: string[] = [];
  const attachments: Attachment[] = [];
  let first = exchanges.length;
  let size = 0;
  while (first > 0) {
    const exchange = exchanges[first - 1];
    const bare = exchange.map((message) => lineOf(message, () => false, given)).join('\n').length;
    if (size + bare > room) break;
    size += bare;
    const fits = new Set<Attachment>();
    for (const attachment of exchange.filter(answered).flatMap((message) => message.attachments)) {
      const weight = weightOf(attachment);
      if (size + weight > room) continue;
      size += weight;
      fits.add(attachment);
    }
    lines.unshift(...exchange.map((message) => lineOf(message, (attachment) => fits.has(attachment), given)));
    attachments.push(...fits);
    first -= 1;
  }
  return { lines, first: exchanges.slice(0, first).flat().length, attachments, size };
}

type Recovered = {
  /** null si el hilo cabe entero. */
  record: string | null;
  history: string;
  attachments: { lines: string[]; media: Media[] };
  /** Cuántos caracteres volvieron: es lo único que se anota en el seguimiento. */
  size: number;
};

/** Reparte lo que cabe entre los encargos, el registro y los intercambios, en ese orden. */
function plan(ctx: Context, profile: string, id: string, past: Message[], given?: string) {
  const messages = allowed(ctx, profile, past);
  const work = workOf(ctx, profile, id);
  const told = render(work, suggestedIn(ctx, id)).length;
  const whole = recent(messages, THREAD_CHARS - told, given);
  if (!whole.first && work.length <= MAX_WORK) return { messages, told, record: null, text: '', kept: whole };
  const record = recordOf(ctx, profile, id, messages, work);
  const text = recordText(record, new Set(work.slice(-MAX_WORK).map((each) => each.id)));
  return { messages, told, record, text, kept: recent(messages, THREAD_CHARS - told - text.length, given) };
}

/** El hilo guardado para una sesión que empieza. Los de un turno fallido no traen sus adjuntos: alguno pudo ser la causa. */
export function recover(ctx: Context, profile: string, id: string, past: Message[], admits?: Medium[], given?: string): Recovered {
  const { messages, told, record, text, kept } = plan(ctx, profile, id, past, given);
  const missing = past.length - messages.length + kept.first;
  const where = kept.first ? ` Se leen con \`leer_mensajes\`: del ${messages[0].id} al ${messages[kept.first - 1].id}.` : '';
  const history = [...(missing ? [`Faltan ${missing} mensajes anteriores.${where}`] : []), ...kept.lines].join('\n');
  return { record: record && text, history, attachments: deliver(ctx, kept.attachments, admits, given), size: told + text.length + kept.size };
}

/** El registro que ve la persona; null si el hilo cabe entero. */
export const recordFor = (ctx: Context, profile: string, id: string, messages: Message[]): ThreadRecord | null => plan(ctx, profile, id, messages).record;

/** Mensajes anteriores del hilo por intercambios enteros, con lo que cada uno encargó o propuso. Lo retirado no se lee. */
export function readMessages(ctx: Context, profile: string, { conversation_id, id }: Message, { desde, texto }: Record<string, unknown>, given?: string): object {
  const past = ctx.store.conversations.messages(conversation_id).filter((message) => message.id < id);
  const from = Number(desde) || 0;
  const wanted = typeof texto === 'string' ? texto.trim().toLowerCase() : '';
  const found = exchangesOf(allowed(ctx, profile, past))
    .filter((exchange) => exchange.some((message) => message.id >= from) && (!wanted || exchange.some(({ text }) => text.toLowerCase().includes(wanted))));
  const work = workOf(ctx, profile, conversation_id);
  const mensajes: unknown[] = [];
  let size = 0;
  for (const [index, exchange] of found.entries()) {
    const lines = exchange.map((message) => {
      const trabajo = work.filter((each) => each.message === message.id).map(({ line }) => line);
      return { ...(JSON.parse(lineOf(message, () => false, given)) as object), ...(trabajo.length ? { trabajo } : {}) };
    });
    size += JSON.stringify(lines).length;
    if (index && size > OPEN_CHARS) return { aviso: DATA_ONLY, mensajes, siguiente: exchange[0].id };
    mensajes.push(...lines);
  }
  return { aviso: DATA_ONLY, mensajes, siguiente: null };
}

/** Los adjuntos del hilo que no se retiraron: lo que una sesión suya pudo leer de ellos. */
export const attachmentsIn = (ctx: Context, profile: string, id: string): string[] =>
  messagesIn(ctx, profile, id).flatMap(({ attachments }) => attachments.map((sent) => sent.id));

/** Deja a la vista de Claude los adjuntos del hilo que no se retiraron, y dice dónde. */
export const threadFiles = (ctx: Context, profile: string, id: string): string =>
  giveFiles(ctx, id, messagesIn(ctx, profile, id).flatMap(({ attachments }) => attachments));

/** Un adjunto que el agente puede volver a leer: de este hilo, ya respondido o del mensaje actual, y sin nada retirado. */
export function sentInThread(ctx: Context, profile: string, { conversation_id, id }: Message, attachment: string): boolean {
  const own = ctx.store.attachments.get(attachment);
  // Lo que acaba de entregar todavía no está en ningún mensaje a la vista.
  if (own?.use === DELIVERED && own.message_id === id) return true;
  return messagesIn(ctx, profile, conversation_id)
    .some((message) => (message.id === id || answered(message)) && message.attachments.some((sent) => sent.id === attachment));
}
