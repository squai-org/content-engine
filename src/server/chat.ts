/**
 * El chat de cada perfil: guarda la pregunta, la responde con el agente `coordinador` y conserva el hilo. El servidor
 * decide qué datos recibe el agente (solo los del perfil del hilo); cómo responde lo dice `.claude/agents/coordinador.md`.
 */
import { createHash } from 'node:crypto';
import * as activity from './activity.ts';
import { ask, type Execution, type Media, type Run } from './agents.ts';
import * as assignments from './assignments.ts';
import { attachmentView, deliver, mediaIn, requested } from './attachments.ts';
import * as brand from './brand.ts';
import { partialText } from './claude-writing.ts';
import * as connections from './connections.ts';
import { editorialReferences } from './catalog.ts';
import { checkReference, citeOf, resourceForAgent, titleOfReference, unknownCites, writtenReferences } from './citas.ts';
import type { Context } from './context.ts';
import { resultsCards } from './coordinator-results.ts';
import { coordinatorTools, type Turn } from './coordinator-tools.ts';
import { youtubeTurn } from './youtube-material.ts';
import { assetText } from './workspace-updates/assets.ts';
import type { Question } from './conversations.ts';
import {
  type Activity,
  type Adapter,
  type Card,
  type Conversation,
  channelId,
  contextTokens,
  type ConversationSummary,
  type ConversationView,
  FinalError,
  InputError,
  instant,
  isInstant,
  isVideo,
  type Item,
  type ItemView,
  type Job,
  LimitReachedError,
  localClock,
  materialNeed,
  type Message,
  missingMaterial,
  ModelError,
  type ModelOptions,
  type Pending,
  PlainAnswerError,
  principalOf,
  ProviderAuthError,
  type Reference,
  type Routine,
  type ThreadSession,
  type TurnModel,
  isUnresolved,
} from './domain.ts';
import * as editorial from './editorial.ts';
import * as finalFiles from './final-files.ts';
import { installedPrint } from './installed-skills.ts';
import * as lifecycle from './lifecycle.ts';
import { checkChoice, isSubstitute, modelsFor, type Needs } from './models.ts';
import { type HttpServer, serveTools } from './mcp.ts';
import * as routines from './routines.ts';
import { ownPiece, requirePiece } from './pieces.ts';
import { specialistsOf } from './specialists.ts';
import * as preproduction from './preproduction-card.ts';
import * as proposals from './proposals.ts';
import { copiesForAgent, readCopyRef } from './texts.ts';
import { attachmentsIn, recordFor, recover, threadFiles, workText } from './thread.ts';
import { workFolder } from './work-folders.ts';

export const COORDINATOR = 'coordinador';

/** Lo que dura un turno si el coordinador no declara `maxMinutes`: acota también cuánto retiene un despliegue (`/api/health`). */
const TURN_MINUTES = 20;
const MAX_TEXT = 8000;
const MAX_REFS = 10;
const MAX_TITLE = 60;
const PRINCIPAL = 'Estudio';
const MAX_PUBLISHED = 20;
const MAX_PIECES = 100;
/** Hasta cuánto puede ocupar una sesión para seguir en ella cuando cambian las piezas: más grande, releerla cuesta más que rehacerla. */
const SESSION_TOKENS = 60_000;
/** Cuánto se da por conservada una sesión en caché si el proveedor no lo dice. */
const DEFAULT_CACHE_MINUTES = 5;

/** Lo que el modelo tiene que admitir para coordinar, además de los adjuntos del mensaje. */
const NEEDS: Needs = { tools: true, structured: true, session: true };
/** Sin saber qué hay instalado no se puede elegir. */
const UNKNOWN_ADAPTER: Adapter = { name: '', version: '', models: [] };

/** Qué se puede elegir para el siguiente mensaje, y con qué responde el coordinador si no se elige. */
export function modelOptions(ctx: Context, adapter: Adapter): ModelOptions {
  const { model = '', effort = '' } = ctx.workspace.agentSettings(COORDINATOR);
  return { default: { model, effort }, models: modelsFor(adapter, NEEDS) };
}

const REPLY_SCHEMA = {
  type: 'object',
  properties: {
    respuesta: { type: 'string', description: 'La respuesta para la persona, en Markdown sencillo.' },
    piezas: { type: 'array', items: { type: 'string' }, description: 'Los id de las piezas de las que habla la respuesta.' },
  },
  required: ['respuesta', 'piezas'],
  additionalProperties: false,
};
type Reply = { respuesta?: unknown; piezas?: unknown };

/** Se está haciendo algo con ella, o le toca. */
const underway = (ctx: Context, { id }: ItemView): boolean => ['queued', 'running'].includes(ctx.store.latestJob(id)?.status ?? '');

function pendingReason(ctx: Context, item: ItemView): string | null {
  if (item.status === 'error') return 'Resolver el error';
  if (item.status === 'revision') return item.final_file && finalFiles.missing(ctx, item).length ? 'Completar los datos para publicarla' : 'Revisar la versión';
  if (item.status === 'preproduccion') return item.allowed.approve ? 'Aprobar la preproducción' : underway(ctx, item) ? null : 'Escribir el guion';
  if (item.status === 'esperando-material') return 'Subir el material';
  if (item.active_channels.some((channel) => isUnresolved(channel) || channel.status === 'esperando-reconexion')) return 'Revisar la publicación';
  if (item.status !== 'idea') return null;
  return underway(ctx, item) ? null : 'Producir la idea';
}

const owned = (ctx: Context, profile: string): Item[] => ctx.store.listItems().filter((item) => item.profile_id === profile);

export function pending(ctx: Context, profile: string): Pending[] {
  return owned(ctx, profile).flatMap((piece) => {
    const item = lifecycle.view(ctx, piece);
    const reason = pendingReason(ctx, item);
    return reason ? [{ reason, item }] : [];
  });
}

/** El MP4 que tenía la pieza en esa versión. */
const videoSeen = (ctx: Context, id: string, version: number): string | undefined =>
  ctx.store.listItemVersions(id).find(({ iteration }) => iteration === version)?.assets.find(isVideo);

/** Los hilos donde la propuesta de una rutina espera a la persona. */
export const waitingThreads = (ctx: Context, profile: string): ConversationSummary[] => summaries(ctx, profile).filter(({ proposal }) => proposal);

/** Cuántas piezas y propuestas de una rutina esperan a la persona en cada perfil. Una idea no espera: se sugiere. */
export function waiting(ctx: Context): Record<string, number> {
  const count: Record<string, number> = {};
  for (const piece of ctx.store.listItems()) {
    if (piece.status !== 'idea' && pendingReason(ctx, lifecycle.view(ctx, piece))) count[piece.profile_id] = (count[piece.profile_id] ?? 0) + 1;
  }
  for (const { id } of ctx.store.listProfiles()) {
    const threads = waitingThreads(ctx, id).length;
    if (threads) count[id] = (count[id] ?? 0) + threads;
  }
  return count;
}

const reference = (item: Item): Reference => ({ kind: 'pieza', id: item.id, version: item.iteration });

/** Lo que la persona eligió y lo que nombró en el texto, sin repetir. De una misma pieza manda lo que eligió, con el nombre que lleva en el texto. */
function joinReferences(chosen: Reference[], written: Reference[]): Reference[] {
  const named = chosen.map((ref) => ({ ...ref, ...(!ref.name && { name: written.find(({ id }) => id === ref.id)?.name }) }));
  const same = (a: Reference) => (b: Reference) => a.id === b.id && a.version === b.version && a.link === b.link;
  const rest = written.filter((ref, index) => !chosen.some(same(ref)) && written.findIndex(same(ref)) === index);
  const all = [...named, ...rest];
  if (all.length > MAX_REFS) throw new InputError(`Un mensaje admite hasta ${MAX_REFS} citas, contando las que van en el texto.`);
  return all;
}

function question(ctx: Context, profile: string, body: unknown, adapter: Adapter): Question {
  const { text, key, refs = [], attachments = [], choice } = (body ?? {}) as Record<string, unknown>;
  if (typeof text !== 'string' || !text.trim()) throw new InputError('Escribe un mensaje.');
  if (text.length > MAX_TEXT) throw new InputError(`El mensaje supera los ${MAX_TEXT} caracteres.`);
  if (typeof key !== 'string' || !/^[a-z0-9-]{8,64}$/i.test(key)) throw new InputError('Falta la clave del mensaje.');
  if (!Array.isArray(refs) || refs.length > MAX_REFS || refs.some((ref) => !['pieza', 'recurso'].includes(ref?.kind) || typeof ref.id !== 'string')) {
    throw new InputError('Referencias inválidas.');
  }
  // Un envío repetido devuelve el mensaje que ya se guardó, aunque algo de lo que cita ya no esté.
  if (ctx.store.conversations.withKey(key)) return { key, text: text.trim(), refs: [], attachments: [] };
  const sent = requested(ctx, profile, attachments);
  // Antes de guardar nada: a un modelo que no puede leer un adjunto no se le envía.
  const chosen = checkChoice(adapter, choice, { ...NEEDS, media: mediaIn(sent) });
  const links = Array.isArray(attachments) ? attachments.map((attachment) => String(attachment?.url ?? '')) : [];
  return {
    key,
    text: text.trim(),
    refs: joinReferences(refs.map(({ copy: cited, slide, second, ...ref }: { kind: unknown; id: string; version?: unknown; name?: unknown; link?: unknown; copy?: unknown; slide?: unknown; second?: unknown }) => {
      const reference = checkReference(ctx, profile, ref);
      if (reference.kind === 'recurso') return reference;
      const { id } = reference;
      const item = requirePiece(ctx, profile, id);
      const copy = readCopyRef(cited);
      if (copy && !ctx.store.copies.find({ item_id: id, ...copy }, copy.number)) throw new InputError('Esa versión del texto ya no está.', 404);
      if (slide !== undefined && !item.spec?.slides[Number(slide) - 1]) throw new InputError('La pieza no tiene esa lámina.');
      if (second !== undefined && !(isInstant(second) && videoSeen(ctx, id, reference.version))) throw new InputError('Ese instante no es de un video de la pieza.');
      return { ...reference, ...(copy && { copy }), ...(slide !== undefined && { slide: Number(slide) }), ...(isInstant(second) && { second }) };
    }), writtenReferences(ctx, profile, [text, ...links].join('\n'))),
    attachments: sent,
    choice: chosen?.choice ?? null,
  };
}

function conversation(ctx: Context, profile: string, id: string): Conversation {
  const found = ctx.store.conversations.get(profile, id);
  if (!found) throw new InputError('No existe esa conversación.', 404);
  return found;
}

/** Lo que encargó o propuso cada mensaje del hilo, desde `from`. */
function cardsOf(ctx: Context, id: string, from: number): Map<number, Card[]> {
  const { coordination } = ctx.store;
  const cards = new Map<number, Card[]>();
  const add = (message: number, card: Card) => cards.set(message, [...(cards.get(message) ?? []), card]);
  for (const assignment of coordination.assignments(id)) if (assignment.message_id >= from) add(assignment.message_id, assignments.card(ctx, assignment));
  for (const proposal of coordination.proposals(id)) if (proposal.message_id >= from) add(proposal.message_id, proposals.card(ctx, proposal));
  for (const { message_id, card } of resultsCards(ctx, id)) add(message_id, card);
  for (const { message_id, card } of connections.cards(ctx, id)) add(message_id, card);
  for (const { message_id, card } of preproduction.cards(ctx, id)) add(message_id, card);
  return cards;
}

/** Qué parte del hilo se pide: los últimos mensajes, y además desde `message` si queda antes. Sin nada, el hilo entero. */
export type Window = { last?: number; message?: number };

/** Dónde empieza lo que se pide. Una respuesta no se separa de su pregunta. */
function startOf(messages: Message[], { last, message }: Window): number {
  if (!last) return 0;
  const sought = messages.findIndex(({ id }) => id === message);
  let start = Math.max(0, messages.length - last);
  if (sought >= 0) start = Math.min(start, sought);
  while (start > 0 && messages[start].author === 'coordinador') start -= 1;
  return start;
}

export function view(ctx: Context, profile: string, id: string, window: Window = {}): ConversationView {
  // Principal está desde el primer día: se puede abrir antes de escribir en ella.
  if (id === principalOf(profile) && !ctx.store.conversations.get(profile, id)) return { id, profile_id: profile, title: PRINCIPAL, earlier: 0, record: null, messages: [] };
  // Se guardó con el nombre que tenía al abrirla: manda el de ahora.
  const title = id === principalOf(profile) ? PRINCIPAL : conversation(ctx, profile, id).title;
  const all = ctx.store.conversations.messages(id);
  const earlier = startOf(all, window);
  const saved = all.slice(earlier);
  const cards = cardsOf(ctx, id, saved[0]?.id ?? 0);
  const messages = saved.map(({ conversation_id: _conversation, reply_to, ...message }) => ({
    ...message,
    // Las tarjetas van con la respuesta; mientras no la hay, con la pregunta.
    cards: saved.some((other) => other.reply_to === message.id) ? [] : (cards.get(reply_to ?? message.id) ?? []),
    refs: message.refs.map((ref) => ({ ...ref, title: titleOfReference(ctx, profile, ref) })),
    attachments: message.attachments.map(attachmentView),
    activity: message.status === 'pendiente' ? activity.current(ctx, message.id) : message.activity,
  }));
  return { id, profile_id: profile, title, earlier, record: recordFor(ctx, profile, id, all), messages };
}

const enqueue = (ctx: Context) => () => ctx.store.enqueue('chat', COORDINATOR, null) as Job;

const titleOf = (text: string) => {
  const line = text.replace(/\s+/g, ' ');
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line;
};

/** Abre un hilo con el mensaje. Un envío repetido (misma clave) devuelve el hilo que ya abrió. */
export function start(ctx: Context, profile: string, body: unknown, adapter = UNKNOWN_ADAPTER): ConversationView {
  const asked = question(ctx, profile, body, adapter);
  const sent = ctx.store.conversations.withKey(asked.key);
  if (sent && sent.profile_id !== profile) throw new InputError('Ese mensaje ya se envió.', 409);
  return view(ctx, profile, sent?.id ?? ctx.store.conversations.open(profile, titleOf(asked.text), asked, enqueue(ctx)));
}

export function send(ctx: Context, profile: string, id: string, body: unknown, window?: Window, adapter = UNKNOWN_ADAPTER): ConversationView {
  const fresh = id === principalOf(profile) && !ctx.store.conversations.get(profile, id);
  if (!fresh) conversation(ctx, profile, id);
  const asked = question(ctx, profile, body, adapter);
  const sent = ctx.store.conversations.withKey(asked.key);
  if (sent && sent.id !== id) throw new InputError('Ese mensaje ya se envió.', 409);
  if (fresh) ctx.store.conversations.open(profile, PRINCIPAL, asked, enqueue(ctx), id);
  else if (!sent) {
    if (ctx.store.conversations.messages(id).at(-1)?.status === 'pendiente') throw new InputError('Espera la respuesta anterior.', 409);
    ctx.store.conversations.add(id, asked, enqueue(ctx));
  }
  return view(ctx, profile, id, window);
}

/** Vuelve a pedir la respuesta del último mensaje, si falló, con el modelo que se eligió para él. */
export function retry(ctx: Context, profile: string, id: string, messageId: number, window?: Window): ConversationView {
  conversation(ctx, profile, id);
  const last = ctx.store.conversations.messages(id).at(-1);
  if (last?.id !== messageId || last.status !== 'fallido') throw new InputError('Ese mensaje no espera un reintento.', 409);
  ctx.store.conversations.retry(messageId, enqueue(ctx));
  return view(ctx, profile, id, window);
}

/** La respuesta de un mensaje mientras ocurre, cambio a cambio. Si ya no la espera, no trae nada. */
export function follow(ctx: Context, profile: string, id: string, messageId: number, signal: AbortSignal): AsyncGenerator<Activity> {
  conversation(ctx, profile, id);
  if (!ctx.store.conversations.messages(id).some((message) => message.id === messageId)) throw new InputError('No existe ese mensaje.', 404);
  return activity.follow(ctx, messageId, signal);
}

/** Corta la respuesta en curso de un mensaje. Si ya terminó, no cambia nada. */
export async function stop(ctx: Context, profile: string, id: string, messageId: number, window?: Window): Promise<ConversationView> {
  conversation(ctx, profile, id);
  const job = ctx.store.conversations.messages(id).some((message) => message.id === messageId) && ctx.store.conversations.jobOf(messageId);
  if (job) await ctx.queue.cancel(job);
  return view(ctx, profile, id, window);
}

/**
 * Una rutina le pide al coordinador su intervención, siempre en el mismo hilo: así ve lo que ya propuso y la persona tiene
 * una sola conversación por rutina. `at`, la hora prevista, la identifica: repetirla devuelve el hilo sin pedir otra. null
 * si el hilo todavía espera una respuesta.
 */
export function intervene(ctx: Context, { id, profile_id, name, goal, conversation_id }: Routine, at: string): string | null {
  const { conversations } = ctx.store;
  const key = `rutina-${id}-${at}`;
  const sent = conversations.withKey(key);
  if (sent) return sent.id;
  const asked: Question = { key, text: goal, refs: [], attachments: [], author: 'rutina' };
  if (!conversation_id) return conversations.open(profile_id, titleOf(name), asked, enqueue(ctx));
  if (conversations.messages(conversation_id).at(-1)?.status === 'pendiente') return null;
  conversations.add(conversation_id, asked, enqueue(ctx));
  return conversation_id;
}

/** Los hilos del perfil, y en cuáles hay una propuesta de una rutina que la persona todavía no atiende. */
export function summaries(ctx: Context, profile: string): ConversationSummary[] {
  return ctx.store.conversations.list(profile).map(({ asked_by, ...thread }) => ({
    ...thread, proposal: asked_by === 'rutina' && thread.status === 'respondido' && awaitsPerson(ctx, thread.id),
  }));
}

/** Si lo que preparó la última intervención de una rutina sigue sin decidir. Una respuesta sin tarjeta no pide nada. */
function awaitsPerson(ctx: Context, id: string): boolean {
  const { conversations, coordination } = ctx.store;
  const asked = conversations.messages(id).findLast(({ author }) => author === 'rutina');
  return coordination.proposals(id).some(({ message_id, status }) => message_id === asked?.id && status === 'propuesta')
    || coordination.assignments(id).some(({ message_id, status, plan }) =>
      message_id === asked?.id && status !== 'pendiente' && status !== 'cancelado' && !plan?.ideas.some(({ item_id }) => item_id));
}

const localTime = (ctx: Context, date: Date) => {
  const clock = localClock(date, ctx.config.timezone);
  return `${clock.date} ${clock.time}`;
};

/** Las piezas del perfil, resumidas: una línea por pieza, y la huella de cada una para saber después cuáles cambiaron. */
type Pieces = { lines: Map<string, string>; missing: number; prints: Record<string, string> };

function piecesOf(ctx: Context, profile: string): Pieces {
  const all = owned(ctx, profile);
  const published = all.filter((item) => item.status === 'publicada').sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const pieces = [...all.filter((item) => item.status !== 'publicada'), ...published.slice(0, MAX_PUBLISHED)].slice(0, MAX_PIECES);
  const lines = new Map(pieces.map((piece) => {
    const item = lifecycle.view(ctx, piece);
    const need = item.status === 'publicada' || item.final_file ? null : materialNeed(item);
    return [item.id, JSON.stringify({
      id: item.id,
      titulo: item.title,
      formato: item.format,
      estado: item.status,
      espera_de_la_persona: pendingReason(ctx, item),
      // Un archivo ya hecho: qué se pidió con él y qué falta para confirmarlo.
      archivo_terminado: item.final_file ? { nombre: item.final_file.name, adjunto: item.final_file.attachment, pedida_para: item.final_file.when, destinos: item.active_channels.map(channelId), falta: finalFiles.missing(ctx, item) } : undefined,
      // Lo que aporta la persona, para no pedirle otra vez lo que ya entregó.
      material: need ? { tipo: need, entregado: !missingMaterial(item) } : undefined,
      fecha: item.scheduled_at && localTime(ctx, new Date(item.scheduled_at)),
      version: item.iteration,
      // El copy de un canal cambia sin tocar la fecha de la pieza.
      actualizada: [item.updated_at, ...ctx.store.listPublications(item.id).map(({ updated_at }) => updated_at)].sort().at(-1),
    })] as const;
  }));
  // También las que no caben en la lista: si una deja de existir, la sesión no puede seguir contándola.
  const prints = Object.fromEntries(all.map(({ id }) => [id, print(lines.get(id) ?? '')]));
  return { lines, missing: all.length - pieces.length, prints };
}

const print = (text: string) => (text ? createHash('sha256').update(text).digest('hex').slice(0, 12) : '');

const piecesText = ({ lines, missing }: Pieces): string =>
  [[...lines.values()].join('\n') || 'El perfil no tiene piezas.', ...(missing ? [`Faltan ${missing} piezas en esta lista.`] : [])].join('\n');

/** Las piezas que no son como la sesión las conoce, con su línea de ahora. */
function changedText({ lines, prints }: Pieces, known: Record<string, string>): string {
  const changed = [...lines].flatMap(([id, line]) => (prints[id] === known[id] ? [] : [line]));
  // Las que ya no caben en la lista no se siguen avisando: que no se dé por vigente lo que se sabía de ellas.
  const out = Object.keys(prints).filter((id) => known[id] && !prints[id]);
  return [
    ...(changed.length ? ['Cada línea reemplaza lo que sabías de esa pieza. Lo que hayas abierto de ella puede haber cambiado.', ...changed] : []),
    ...(out.length ? [`Ya no caben en la lista: ${out.join(', ')}. Siguen en el perfil; de ellas no llega su estado de ahora.`] : []),
  ].join('\n');
}

/** Lo que cita el mensaje. `mencion`: cómo lo nombra su texto; `cita`: cómo se pasa a quien trabaja con ello. */
function referencesText(ctx: Context, profile: string, { text, refs }: Message): string {
  const missing = (mencion?: string) => JSON.stringify({ mencion, disponible: false });
  return refs
    .map((ref) => {
      const { id, version, copy, slide, second, name: mencion } = ref;
      if (ref.kind === 'recurso') {
        const resource = resourceForAgent(ctx, profile, ref);
        return resource ? JSON.stringify({ mencion, cita: citeOf(ref), ...resource }) : missing(mencion);
      }
      const item = ownPiece(ctx, profile, id);
      if (!item) return missing(mencion);
      const { title, message, status, error, annotations, spec, iteration } = item;
      const cited = copy && ctx.store.copies.find({ item_id: id, ...copy }, copy.number);
      const texto_citado = cited ? { canal: `${cited.profile_id}/${cited.network}`, version: cited.number, copy: cited.copy } : undefined;
      const copies = copiesForAgent(ctx, id);
      const enlaces = ctx.store.listPublications(id).flatMap(({ status: sent, permalink }) => (sent === 'publicada' && permalink ? [permalink] : []));
      return JSON.stringify({ mencion, cita: citeOf(ref), id, version, enlaces: enlaces.length ? enlaces : undefined, lamina_citada: slide, instante_citado: second === undefined ? undefined : { segundo: second, marca: instant(second), video: videoSeen(ctx, id, version) }, texto_citado, version_vigente: iteration, titulo: title, mensaje: message, estado: status, error, anotaciones: annotations, laminas: spec?.slides, guion: spec?.script, propuesta: spec?.propuesta, copies });
    })
    .concat(unknownCites(ctx, profile, text).map(missing))
    .join('\n');
}

/** Cuándo trabaja el coordinador por su cuenta en este perfil. */
const routinesText = (ctx: Context, profile: string) =>
  routines.list(ctx, profile).map(({ id, name, goal, days, time, enabled, next_at }) => JSON.stringify({
    rutina: id, nombre: name, objetivo: goal, dias: days.map((day) => routines.DAY_NAMES[day]), hora: time, estado: enabled ? 'activa' : 'en pausa', proxima: next_at && localTime(ctx, new Date(next_at)),
  })).join('\n');

const section = (title: string, text: string) => (text ? [`## ${title}\n\n${text}`] : []);

/** Dónde están la estrategia y las fichas, que el coordinador abre cuando las necesita, y lo que quedó por confirmar de la configuración anterior. */
const editorialSections = (ctx: Context, profile: string): string[] => [
  ...section('Estrategia y fichas del perfil', editorialReferences(ctx, profile)),
  ...section('Referencias por confirmar', editorial.pendingText(editorial.balance(ctx, profile))),
];

/** El texto de la estrategia y de las fichas: una sesión pudo abrirlas, y no se retoma si cambiaron. */
function editorialTexts(ctx: Context, profile: string): string {
  const files = ctx.workspace.files(profile);
  return JSON.stringify([files.read('bases', 'estrategia.md'), ...files.list('servicios').map((name) => [name, files.read('servicios', name)])]);
}

/** Las piezas, los recursos y los adjuntos del hilo que una sesión puede leer. Si uno se retira, la que pudo leerlo no se retoma. */
const sourcesOf = (ctx: Context, profile: string, conversation: string): string[] =>
  [...[...owned(ctx, profile), ...ctx.workspace.profile(profile).resources.list()].map(({ id }) => id), ...attachmentsIn(ctx, profile, conversation)];

/** Lo que rige una sesión, por partes: si una cambia, la sesión se rehace y queda dicho por cuál. */
const RULES = {
  instrucciones: 'Cambiaron las instrucciones del coordinador.',
  memoria: 'Algo salió de la memoria del perfil.',
  documentos: 'Cambiaron la estrategia, las fichas o la marca del perfil, o una de sus skills instaladas.',
  tarea: 'El hilo cambió de tarea, y con ella sus herramientas.',
  modelo: 'Cambió el modelo, el esfuerzo, la versión de Claude Code o lo que puede usar el coordinador.',
} as const;
type Rule = keyof typeof RULES;
const contextOf = (parts: Record<Rule, string>) => Object.values(parts).map((part) => print(part)).join('.');

/**
 * Por qué no se puede seguir en la sesión del hilo; null si se puede. Que cambie una pieza no la rehace: se le avisa. Pero
 * con la caché vencida, o ya muy grande, releerla costaría más que empezar otra.
 */
function staleReason(session: ThreadSession, context: string, parts: Record<Rule, string>, { prints }: Pieces, sources: string[], now: Date): string | null {
  const before = session.context.split('.');
  const rule = (Object.keys(parts) as Rule[]).find((_, index) => context.split('.')[index] !== before[index]);
  if (rule) return before.length === Object.keys(parts).length ? RULES[rule] : 'La sesión es de una versión anterior de la app.';
  const ids = Object.keys(session.pieces);
  if (ids.some((id) => !(id in prints))) return 'Una pieza ya no está en el perfil.';
  // Una de antes de anotarlo pudo leer algo ya retirado: se rehace una vez.
  if (!session.sources) return 'La sesión es de una versión anterior de la app.';
  if (session.sources.some((id) => !sources.includes(id))) return 'Una pieza, un recurso o un adjunto que la sesión pudo leer ya no está en el perfil.';
  if (Object.entries(prints).every(([id, own]) => own === session.pieces[id])) return null;
  if (session.tokens > SESSION_TOKENS) return 'Cambiaron piezas y la sesión ya era muy larga.';
  return now.toISOString() > session.warm_until ? 'Cambiaron piezas y la sesión llevaba un rato sin usarse.' : null;
}

/** Con qué se responde un turno: lo que se eligió para él, si todavía se puede, o lo que dice el archivo del coordinador. */
function modelOf(ctx: Context, adapter: Adapter, { choice: saved, attachments }: Message) {
  const { model = '', effort = '' } = ctx.workspace.agentSettings(COORDINATOR);
  if (!saved) return { requested: model, effort };
  try {
    const { choice, offered } = checkChoice(adapter, { model: saved.model, effort: saved.effort }, { ...NEEDS, media: mediaIn(attachments) })!;
    return { requested: choice.model, effort: choice.effort, choice: { model: choice.model, effort: choice.effort }, offered };
  } catch (error) {
    // La instalación cambió desde que se envió: no se pide a otro en su lugar.
    throw new ModelError(`${saved.name}: ${(error as Error).message}`);
  }
}

/** Pide la respuesta: sigue en la sesión del hilo si su contexto está vigente; si no, o si ya no existe, parte de lo guardado. */
async function consult(work: Turn, server: HttpServer, tracker: activity.Tracker, { session, id }: Conversation, onModel: (ran: TurnModel, resumed: boolean) => void): Promise<{ reply: Reply; session: Omit<ThreadSession, 'id'> | null }> {
  const { run, profile, message } = work;
  const { ctx } = run;
  const adapter = await ctx.adapter();
  const { requested: model, effort, choice, offered } = modelOf(ctx, adapter, message);
  work.admits = offered?.can.media;
  const given = adapter.console ? threadFiles(ctx, profile, id) : undefined;
  const name = ctx.store.getProfile(profile)?.name ?? profile;
  const documents = [...section('Perfil', name), ...editorialSections(ctx, profile), ...section('Marca del perfil', brand.sourcesText(ctx, profile))];
  const pieces = piecesOf(ctx, profile);
  const sources = sourcesOf(ctx, profile, id);
  // Cambiar de tarea cambia también el contexto de la sesión y las herramientas disponibles.
  const task = work.youtube ? assetText('268-coordinador-youtube.md') : '';
  const routine = message.author === 'rutina';
  const rules = {
    instrucciones: ctx.workspace.files(null).read('agents', `${COORDINATOR}.md`) ?? '',
    // La sesión recibió la memoria de cuando empezó: si algo salió de ella, no se retoma.
    memoria: String(ctx.store.memory.epoch(profile)),
    documentos: [...documents, editorialTexts(ctx, profile), installedPrint(ctx, profile)].filter(Boolean).join('\n'),
    tarea: routine ? 'rutina' : task,
    modelo: JSON.stringify([adapter.name, adapter.version, model, effort, !!adapter.console, coordinatorTools(work).map((tool) => tool.name)]),
  };
  const context = contextOf(rules);
  const base = [...documents, ...section('Piezas del perfil', piecesText(pieces)), ...(task ? [task] : [])];
  const past = ctx.store.conversations.messages(id).filter((entry) => entry.id < message.id);
  const connection = connections.latestForAgent(ctx, id);
  // Se toma al empezar: lo que encargue en este turno lo cuenta el siguiente.
  const told = workText(ctx, profile, id);
  const turn = (lines: string[], news = '', own = told.text) => [
    ...section('Ahora', localTime(ctx, ctx.now())),
    ...section('Piezas que cambiaron desde tu última respuesta', news),
    ...section('Encargos y propuestas del hilo', own),
    ...section('Especialistas de este perfil', specialistsOf(ctx, profile).map(({ name, purpose }) => `- ${name}: ${purpose}`).join('\n')),
    ...section('Rutinas del perfil', routinesText(ctx, profile)),
    ...section('Videos en el hilo', preproduction.forConversation(ctx, message)),
    ...section('Conexión en el hilo', connection ? JSON.stringify(connection) : ''),
    ...section('Piezas y recursos citados en el mensaje', referencesText(ctx, profile, message)),
    ...section('Adjuntos del mensaje', lines.join('\n')),
    ...section(routine ? 'Rutina que toca ahora: nadie te escribió' : 'Mensaje de la persona', message.text),
  ];
  const request = async (parts: string[], media: Media[], resume: ThreadSession | null, back: { rebuilt?: string; recovered?: number } = {}) => {
    // Cada intento empieza sabiendo qué encargaron los anteriores, también uno de este mismo turno que no pudo retomar la sesión.
    work.earlier = ctx.store.coordination.assignments(id).filter(({ message_id }) => message_id === message.id);
    tracker.restart();
    // Lo que entregó un intento que no llegó a responder no va con esta respuesta.
    ctx.store.attachments.hand(message.id, null);
    let spent_usd = resume?.spent_usd ?? 0;
    let tokens = resume?.tokens ?? 0;
    let cacheMinutes = DEFAULT_CACHE_MINUTES;
    let substituted = false;
    onModel({ requested: model, effort, effective: null, substituted }, !!resume);
    const reply = await ask<Reply>(run, parts.join('\n\n'), REPLY_SCHEMA, {
      noTools: true,
      ...(adapter.console ? { console: true, drafts: workFolder(ctx, id), dirs: [given!], onEvent: tracker.follow } : {}),
      media,
      servers: [server],
      session: { resume: resume?.id ?? null, spentUsd: spent_usd },
      ...(offered ? { choice, admits: offered.resolves } : {}),
      ...back,
      onWriting: tracker.write,
      onTrace: ({ calls, cache_minutes, model: effective }) => {
        substituted = !!effective && isSubstitute(adapter, model, effective);
        onModel({ requested: model, effort, effective: effective || null, substituted }, !!resume);
        tokens = contextTokens(calls) || tokens;
        cacheMinutes = cache_minutes;
      },
      onUsage: ({ cost_usd }) => {
        spent_usd += cost_usd;
        if (resume) ctx.store.conversations.spent(id, spent_usd);
      },
    }).catch((error): Reply => {
      // Lo que dijo sirve aunque venga sin el JSON; un JSON a medias, no.
      if (!(error instanceof PlainAnswerError) || /^(```|\{)|"respuesta"\s*:/.test(error.text)) throw error;
      return { respuesta: error.text, piezas: [] };
    });
    // Lo que apareció mientras respondía también lo pudo leer.
    const seen = [...new Set([...sources, ...sourcesOf(ctx, profile, id)])];
    // La sesión que dejó otro modelo no se retoma.
    if (substituted) return { reply, session: null };
    return { reply, session: { context, spent_usd, pieces: pieces.prints, work: told.prints, sources: seen, tokens, warm_until: new Date(ctx.now().getTime() + cacheMinutes * 60_000).toISOString() } };
  };
  let rebuilt = session ? staleReason(session, context, rules, pieces, sources, ctx.now()) : past.some(({ status }) => status === 'respondido') ? 'El hilo no tenía una sesión guardada.' : null;
  if (session && !rebuilt) {
    try {
      const { lines, media } = deliver(ctx, message.attachments, work.admits, given);
      return await request(turn(lines, changedText(pieces, session.pieces), workText(ctx, profile, id, session.work).text), media, session);
    } catch (error) {
      if (run.signal?.aborted || error instanceof FinalError || error instanceof ProviderAuthError || error instanceof LimitReachedError) throw error;
      rebuilt = 'La sesión ya no estaba disponible.';
    }
  }
  // El pedido actual va entero: lo anterior se reparte lo que queda aparte.
  const { lines, media } = deliver(ctx, message.attachments, work.admits, given);
  const { record, history, attachments, size } = recover(ctx, profile, id, past, work.admits, given);
  const parts = [
    ...base,
    ...section('Registro del hilo', record ?? ''),
    ...section('Conversación hasta ahora', history),
    ...section('Adjuntos anteriores del hilo', attachments.lines.join('\n')),
    ...turn(lines),
  ];
  return request(parts, [...media, ...attachments.media], null, { recovered: size, ...(rebuilt ? { rebuilt: `${rebuilt} Se parte del hilo guardado.` } : {}) });
}

/** Lo que la persona lee de un fallo: qué hacer, sin el detalle interno, que queda en la ejecución. */
function explain(error: unknown, late: boolean, { attachments, choice }: Message): string {
  if (error instanceof ModelError) return error.message;
  if (late) return 'La respuesta tardó demasiado. Reinténtalo.';
  if (error instanceof ProviderAuthError) return 'Claude no tiene la sesión iniciada en el servidor. Iníciala allí y reinténtalo.';
  if (error instanceof LimitReachedError) return 'La respuesta superó el límite de la ejecución. Prueba con una pregunta más concreta.';
  const attached = attachments.length > 0;
  if (choice) return `No se pudo obtener la respuesta con ${choice.name}. Reinténtalo o escribe otro mensaje con otro modelo${attached ? ' o sin los adjuntos: puede que uno no se pueda leer' : ''}.`;
  return `No se pudo obtener la respuesta. Reinténtalo${attached ? ' o envía el mensaje sin los adjuntos: puede que uno no se pueda leer' : ''}.`;
}

/** Corre el turno de una ejecución de la cola. Si ya se respondió (un reinicio justo después de guardar), no repite nada. */
export async function answerTurn({ ctx, job, signal }: Execution): Promise<void> {
  const { conversations } = ctx.store;
  const turn = conversations.turn(job.id);
  if (!turn) return;
  const { conversation: thread, message } = turn;
  const limit = AbortSignal.timeout((ctx.workspace.agentSettings(COORDINATOR).maxMinutes ?? TURN_MINUTES) * 60_000);
  const run: Run = { ctx, job, profile: thread.profile_id, signal: signal ? AbortSignal.any([signal, limit]) : limit };
  const work: Turn = { run, profile: thread.profile_id, message, youtube: message.author === 'persona' && youtubeTurn(ctx, message), opened: new Map(), pages: new Map(), earlier: [], console: (await ctx.adapter()).console };
  let ran = null as TurnModel | null;
  /** Si el último intento siguió en la sesión del hilo: entonces el mensaje quedó en ella. */
  let resumed = false;
  const saveModel = () => { if (ran) conversations.saveModel(message.id, ran); };
  const tracker = activity.track(ctx, thread.profile_id, message.id, (json) => partialText(json, 'respuesta'));
  const { server, close } = await serveTools(assignments.TOOLS_SERVER, tracker.watch(coordinatorTools(work)), assignments.toolError(ctx));
  try {
    const { reply, session: state } = await consult(work, server, tracker, thread, (now, inSession) => { ran = now; resumed = inSession; });
    signal?.throwIfAborted();
    const text = typeof reply?.respuesta === 'string' ? reply.respuesta.trim() : '';
    if (!text) throw new Error('El coordinador respondió sin texto.');
    const cited = Array.isArray(reply.piezas) ? [...new Set(reply.piezas)].flatMap((id) => ownPiece(ctx, thread.profile_id, String(id)) ?? []) : [];
    const session = ctx.store.getJob(job.id)?.session_id;
    conversations.saveActivity(message.id, tracker.end(true));
    saveModel();
    conversations.answer(message, text, cited.map(reference), session && state ? { id: session, ...state } : null);
  } catch (error) {
    conversations.saveActivity(message.id, tracker.end(false));
    saveModel();
    // La sesión guardada no conoce este mensaje, o tiene lo que escribió otro modelo: el siguiente turno parte del hilo.
    if (!resumed || ran?.substituted) conversations.dropSession(thread.id);
    if (signal?.aborted) throw error;
    conversations.fail(message.id, explain(error, limit.aborted, message));
    // La persona decide si reintenta: la espera de la cola entre intentos no sirve en una conversación.
    throw new FinalError(error instanceof Error ? error.message : String(error));
  } finally {
    close();
    tracker.close();
  }
}

export function turnCancelled(ctx: Context, job: Job): void {
  const turn = ctx.store.conversations.turn(job.id);
  if (!turn) return;
  // Detenido antes de pedir la respuesta: la sesión guardada no conoce el mensaje.
  if (!turn.message.ran) ctx.store.conversations.dropSession(turn.conversation.id);
  ctx.store.conversations.fail(turn.message.id, 'La respuesta se detuvo.');
}
