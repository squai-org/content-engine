/**
 * El hilo junta en una sola tarjeta lo que se hizo con una publicación: escribir sus textos, proponer cuándo sale y
 * confirmarla. Lo que puso a trabajar una pieza, como producirla y ajustarla, también sale una vez. Cada una va donde se
 * habló de ella por última vez, con su estado de ahora. Aquí no hay interfaz: se decide qué muestra la tarjeta, y la de una
 * publicación la pinta `components/Publicacion.tsx`.
 */
import { type Card, type CardPublication, type ConversationView, NETWORK_LABEL, type Status, STATUS_LABEL } from './api.ts';
import type { Tono } from './components/Insignia.tsx';
import { deliveryBadge } from './envios.ts';

export type Assignment = Extract<Card, { type: 'encargo' }>;
export type Proposal = Extract<Card, { type: 'propuesta' }>;
export type PublicationCard = Omit<CardPublication, 'channel'> & {
  type: 'publicacion';
  id: string;
  title: string;
  /** El último encargo de cada destino, si es posterior a la propuesta. */
  assignments: Assignment[];
  /** La última que se preparó; las que reemplazó ya no cuentan. */
  proposal: Proposal | null;
};
export type ThreadCard = Card | PublicationCard;

const spoken = new Intl.ListFormat('es');
const distinct = (lines: string[]) => [...new Set(lines)];

/** De qué publicación habla una tarjeta, si habla de una. */
const about = (card: Card): CardPublication | null => (card.type === 'encargo' || card.type === 'propuesta' ? card.publication : null);
/** Corregir un texto no hace una publicación: se suma a la que ya está en el hilo. */
const opens = (card: Card): boolean => card.type === 'propuesta' || (card.type === 'encargo' && card.kind === 'copy');

/** La pieza que puso a trabajar una tarjeta. Lo que falta confirmar o falló al confirmarse se cuenta aparte. */
const workedOn = (card: ThreadCard): string | null =>
  card.type === 'preproduccion' || (card.type === 'propuesta' && card.worked) ? (card.piece?.id ?? null) : null;
/** Un video que espera algo de la persona, o que se está escribiendo: solo su tarjeta lo muestra. */
const irreplaceable = (card: ThreadCard) => card.type === 'preproduccion' && card.status !== 'lista' && card.status !== 'produciendo';

/** Las tarjetas de cada mensaje, en su orden: una sola por publicación y una sola por pieza puesta a trabajar. */
export function joinCards(messages: ConversationView['messages']): Map<number, ThreadCard[]> {
  const joined = joinPublications(messages);
  const shown = new Map<string, ThreadCard>();
  for (const card of [...joined.values()].flat()) {
    const piece = workedOn(card);
    const before = piece && shown.get(piece);
    if (piece && !(before && irreplaceable(before))) shown.set(piece, card);
  }
  return new Map([...joined].map(([id, cards]) => [id, cards.filter((card) => {
    const piece = workedOn(card);
    return !piece || shown.get(piece) === card;
  })]));
}

/** Las tarjetas de cada mensaje con las de una misma publicación en una sola. */
export function joinPublications(messages: ConversationView['messages']): Map<number, ThreadCard[]> {
  const said = messages.flatMap(({ cards }, place) => cards.map((card) => ({ card, place })));
  const known = new Set(said.flatMap(({ card }) => (opens(card) ? (about(card)?.item ?? []) : [])));
  const joined = new Map<string, typeof said>();
  for (const each of said) {
    const item = about(each.card)?.item;
    if (item && known.has(item)) joined.set(item, [...(joined.get(item) ?? []), each]);
  }
  return new Map(messages.map(({ id, cards }) => [id, cards.flatMap((card): ThreadCard[] => {
    const item = about(card)?.item;
    const all = item ? joined.get(item) : undefined;
    if (!all) return [card];
    return all.at(-1)?.card === card ? [publicationCard(all)] : [];
  })]));
}

function publicationCard(all: { card: Card; place: number }[]): PublicationCard {
  const offer = all.findLast(({ card }) => card.type === 'propuesta');
  const proposal = (offer?.card as Proposal | undefined) ?? null;
  // Una propuesta llega cuando ya no falta ningún texto: lo que se escribió antes está dentro de ella.
  const written = new Map<string, Assignment>();
  for (const { card, place } of all) {
    if (card.type === 'encargo' && (card.status === 'pendiente' || !offer || place > offer.place)) written.set(card.publication?.channel ?? '', card);
  }
  // Todas llevan la publicación como está ahora; la fecha que se propuso solo la lleva la propuesta.
  const { channel: _channel, ...now } = about(proposal ?? all[all.length - 1].card) as CardPublication;
  const output = proposal?.summary.output;
  return {
    ...now,
    type: 'publicacion',
    id: `publicacion-${now.item}`,
    title: now.piece?.title ?? output?.title ?? 'Publicación',
    networks: now.networks.length ? now.networks : [...new Set(output?.destinations.map(({ network }) => network))],
    assignments: [...written.values()],
    proposal,
  };
}

/**
 * Cómo se escribió cada texto de una publicación, por el mensaje que lo encargó. Su tarjeta ya no lo dice una vez que hay algo
 * por confirmar: es parte de lo que hizo la IA, y se lee ahí.
 */
export function writingNotes(messages: ConversationView['messages']): Map<number, string[]> {
  const cards = [...joinPublications(messages).values()].flat();
  const told = new Map(cards.flatMap((card) => (card.type === 'publicacion' ? [[card.item, card.assignments]] : [])));
  return new Map(messages.map(({ id, cards: own }) => [id, own.flatMap((card) => {
    const shown = card.type === 'encargo' && card.publication && told.get(card.publication.item);
    return shown && !shown.includes(card) && card.status === 'hecho' && card.note ? [card.note] : [];
  })]));
}

/** La propuesta de una pieza que espera a la persona, para confirmarla junto a lo que va a salir. */
export const openProposal = (messages: ConversationView['messages'], item: string): Proposal | null => {
  const cards = [...joinPublications(messages).values()].flat();
  const found = cards.find((card): card is PublicationCard => card.type === 'publicacion' && card.item === item);
  return found && standing(found).step === 'confirmar' ? found.proposal : null;
};

/** En qué va la publicación. Una tarjeta enseña un solo estado, y de él salen sus botones. */
export type Standing = {
  /** `trabajando`: avanza sola. `confirmar` y `reintentar`: espera a la persona. `abrir`: se ve en el panel. `quieta`: no hay nada que abrir. */
  step: 'trabajando' | 'confirmar' | 'reintentar' | 'abrir' | 'quieta';
  badge: [string, Tono];
  /** Qué pasa, en una frase por renglón. */
  lines: string[];
  /** Los encargos que se pueden detener o reintentar. */
  over: Assignment[];
};

const OF_PIECE: Partial<Record<Status, Tono>> = { revision: 'advertencia', aprobada: 'programada', publicando: 'acento', publicada: 'exito', error: 'error' };
const SETTLED: Status[] = ['aprobada', 'publicando', 'publicada', 'error'];

export function standing({ piece, held, at, assignments, proposal }: PublicationCard, now = new Date().toISOString()): Standing {
  const quiet = { lines: [], over: [] };
  if (!piece) {
    // Solo se promete que no sale si su hora no llegó: de lo demás, el hilo no sabe si se publicó antes de borrarse.
    const unsent = at !== null && at !== 'ahora' && at > now;
    return { ...quiet, step: 'quieta', badge: ['Eliminada', 'neutra'], lines: [unsent ? 'Se eliminó y no se va a publicar.' : 'La pieza ya no está en este perfil.'] };
  }
  const writing = assignments.filter(({ status }) => status === 'pendiente');
  if (writing.length) {
    const started = writing.some(({ running }) => running);
    return { step: 'trabajando', badge: [started ? 'En curso' : 'En cola', 'acento'], lines: distinct(writing.map(({ now: doing }) => doing ?? 'El texto espera su turno')), over: writing };
  }
  if (proposal?.status === 'confirmando') return { ...quiet, step: 'trabajando', badge: ['En curso', 'acento'], lines: [at === 'ahora' ? 'Enviando la publicación' : 'Programando la publicación'] };
  const asks = assignments.filter(({ status }) => status === 'aclaracion');
  if (asks.length) return { ...quiet, step: 'quieta', badge: ['Falta un dato', 'advertencia'], lines: distinct([...asks.flatMap(({ question }) => question ?? []), 'Responde en el chat para seguir.']) };
  const failed = assignments.filter(({ status }) => status === 'fallido' || status === 'cancelado');
  if (failed.length) {
    const broke = failed.some(({ status }) => status === 'fallido');
    return { step: 'reintentar', badge: broke ? ['Falló', 'error'] : ['Detenida', 'neutra'], lines: distinct(failed.flatMap(({ error }) => error ?? [])), over: failed };
  }
  const ofPiece: Standing = { ...quiet, step: 'abrir', badge: held && piece.status === 'aprobada' ? ['Por aprobar', 'advertencia'] : (deliveryBadge(piece.status, piece.channels) ?? [STATUS_LABEL[piece.status], OF_PIECE[piece.status] ?? 'neutra']) };
  // Lo último fue escribir un texto y todavía no se puede confirmar: su nota dice qué falta.
  if (assignments.length) return { ...ofPiece, lines: distinct(assignments.flatMap(({ note }) => note || [])) };
  if (proposal?.status === 'propuesta') return { ...quiet, step: 'confirmar', badge: ['Por confirmar', 'advertencia'], lines: proposal.error ? [proposal.error] : [] };
  if (!proposal || proposal.status === 'confirmada' || SETTLED.includes(piece.status)) return ofPiece;
  if (proposal.status === 'fallida') return { ...ofPiece, badge: ['Falló', 'error'], lines: proposal.error ? [proposal.error] : [] };
  if (proposal.status === 'descartada') return { ...ofPiece, badge: ['Descartada', 'neutra'] };
  return { ...ofPiece, badge: ['Desactualizada', 'neutra'], lines: proposal.error ? [proposal.error] : [] };
}

/** Las redes en que sale, como «Instagram y LinkedIn». */
export const spokenNetworks = ({ networks }: Pick<PublicationCard, 'networks'>): string => spoken.format(networks.map((network) => NETWORK_LABEL[network]));

/** Cuándo sale, en corto: «mar, 30 mar, 16:00». Vacío si no se sabe. */
export function shortDate({ at, timezone }: Pick<PublicationCard, 'at' | 'timezone'>): string {
  if (at === 'ahora') return 'Al confirmar';
  return at ? new Intl.DateTimeFormat('es', { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at)) : '';
}
