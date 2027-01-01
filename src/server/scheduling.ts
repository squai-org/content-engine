/**
 * Confirmar qué sale y cuándo. `output` reúne lo que saldría de una pieza; `schedule` lo aprueba y le pone hora solo si
 * sigue siendo lo que vio la persona. El visor y las tarjetas del hilo pasan por aquí.
 */
import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import { commentOf, destinationProblems } from './capabilities.ts';
import { reportOf } from './copy-review.ts';
import { cardPiece } from './destinations.ts';
import { documentFor } from './documents.ts';
import { type CardPublication, carouselProblem, formatIn, InputError, isConnected, type Item, NETWORK_LABEL, type Output, type OutputDestination, readSchedule, spokenDate } from './domain.ts';
import { filesFor, jpegFor, missing, versionFor } from './final-files.ts';
import * as lifecycle from './lifecycle.ts';
import { inspect, mediaReport } from './output-review.ts';
import { ownPiece, requirePiece } from './pieces.ts';
import type { ActionKind } from './proposals.ts';

const SOON = 'Empieza a publicarse en menos de un minuto.';
const PAST = 'Esa hora ya pasó. Elige una futura.';
const CHANGED = 'La pieza cambió mientras la mirabas. Revisa cómo está ahora y confirma otra vez.';

/** Salir en cuanto se confirme, en lugar de a una fecha. */
export const NOW = 'ahora';

const place = ({ profile_name, network }: Output['destinations'][number]) => `${profile_name} en ${NETWORK_LABEL[network]}`;

/** Por qué no se puede confirmar la salida, o null. */
function refusal(ctx: Context, item: Item, destinations: OutputDestination[], problems: ReturnType<typeof destinationProblems>[]): string | null {
  const { allowed } = lifecycle.view(ctx, item);
  if (item.status !== 'aprobada' && !allowed.moves.includes('aprobada')) return `«${item.title}» no se puede programar ahora: está en ${item.status}.`;
  // Una cuenta que se desconectó se conoce; una que nunca se conectó no se puede confirmar.
  const unknown = destinations.find(({ username, connected }) => !username && !connected);
  if (unknown) return `${place(unknown)} no tiene cuenta. Conéctala en Ajustes, en su perfil, o quita ese canal de la pieza.`;
  const long = item.format === 'carrusel' ? carouselProblem(item.assets.length, destinations.map(({ network }) => network)) : '';
  if (long) return long;
  const files = problems.map(({ file }) => file[0] ?? null);
  const first = files.findIndex((problem) => problem !== null);
  // El destino se nombra solo si los demás no tienen el mismo problema.
  const file = first < 0 ? null : files.every((problem) => problem === files[first]) ? files[first] : `${place(destinations[first])}: ${files[first]}`;
  if (item.final_file) return missing(ctx, item).join(' ') || file;
  if (file) return file;
  // Una story sale sin texto.
  const empty = item.format === 'story' ? [] : destinations.filter(({ copy }) => !copy.trim());
  if (empty.length) return `Falta el copy de ${empty.map(place).join(' y de ')}.`;
  return destinations.flatMap((destination, index) => problems[index].text.map((problem) => `${place(destination)}: ${problem}`)).join(' ') || null;
}

const printed = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

/**
 * Lo que falta por salir de la pieza, tal como está ahora. `before` son las huellas que tendría sin el PDF y sin la revisión de los
 * archivos: las que llevan las tarjetas que ya esperaban cuando se añadió cada cosa (#296 y #295).
 */
function read(ctx: Context, item: Item): { output: Output; before: string[] } {
  const profileName = (id: string) => ctx.store.getProfile(id)?.name ?? id;
  const pending = ctx.store.listPublications(item.id).filter((publication) => !lifecycle.isSent(publication));
  const accounts = pending.map(({ profile_id, network }) => ctx.store.getChannel(profile_id, network));
  const destinations = pending.map((publication, index) => {
    const { profile_id, network, copy, first_comment, copy_version } = publication;
    const account = accounts[index];
    const version = versionFor(item, publication);
    const review = reportOf(ctx, item, publication);
    return { profile_id, network, copy, first_comment, copy_version, format: formatIn(item, publication), profile_name: profileName(profile_id), username: account?.username ?? '', connected: !!account && isConnected(account, ctx.now()), ...(review && { review }), ...(jpegFor(item, network) && { jpg: true as const }), ...(version && { video: { asset: version.asset, from: version.from, to: version.to } }) };
  });
  const { title, format, iteration, scheduled_at, status } = item;
  // Si todos reciben la misma copia o versión, se muestra esa: es exactamente lo que sale.
  const [first, ...rest] = pending.map((publication) => filesFor(item, publication));
  const assets = first && rest.every((files) => files.join() === first.join()) ? first : item.assets;
  const shown = { title, format, iteration, assets, scheduled_at, destinations };
  const state = [status, accounts.map((account) => account?.accountId), pending.map((publication) => [publication.status, publication.withdrawn])];
  // La huella y los documentos del informe no son lo que sale: solo cuenta que cambie algo de lo comprobado.
  const checked = destinations.map(({ review, ...destination }) => ({ ...destination, ...(review && { checks: review.checks }) }));
  // De los archivos cuentan sus bytes y lo que impide confirmarlos: medir después lo que ya se veía no cambia qué se confirma.
  const files = pending.map((publication) => mediaReport(ctx, item, publication));
  const seen = checked.map((destination, index) => {
    const media = files[index];
    return { ...destination, ...(media && { files: media.fingerprint, blocks: media.checks.filter(({ status }) => status === 'bloqueo') }) };
  });
  const problems = pending.map((publication) => destinationProblems(ctx, item, publication));
  const documents = pending.map((publication) => {
    const made = documentFor(ctx, item, publication);
    return made && 'asset' in made ? made.asset : undefined;
  });
  const complete = destinations.map((destination, index): OutputDestination => {
    const comment = commentOf(ctx, item, pending[index]);
    // De un archivo terminado, lo que falta ya dice también por qué no sirve el archivo.
    const { file, text } = problems[index];
    const found = item.final_file && text.length ? text : [...file, ...text];
    return { ...destination, files: filesFor(item, pending[index]), ...(documents[index] && { document: documents[index] }), ...(comment && { comment }), ...(found.length > 0 && { problems: found }) };
  });
  const withoutDocument = printed([{ ...shown, destinations: seen }, state]);
  return {
    output: {
      ...shown,
      destinations: complete,
      owner: profileName(item.profile_id),
      file: item.final_file?.name ?? null,
      timezone: ctx.config.timezone,
      seen: documents.some(Boolean) ? printed([withoutDocument, documents]) : withoutDocument,
      blocked: refusal(ctx, item, destinations, problems),
    },
    before: [withoutDocument, printed([{ ...shown, destinations: checked }, state])],
  };
}

export const output = (ctx: Context, item: Item): Output => read(ctx, item).output;

/** La huella de ahora, para compararla con `seen`. Si la salida sigue como la mostró una tarjeta anterior a #295 o a #296, es la misma. */
function seenNow(ctx: Context, item: Item, seen: string): string {
  const { output: { seen: now }, before } = read(ctx, item);
  return before.includes(seen) ? seen : now;
}

export const pieceOutput = (ctx: Context, id: string): Output => output(ctx, existing(ctx, id));

function existing(ctx: Context, id: string): Item {
  const item = ctx.store.getItem(id);
  if (!item) throw new InputError('La pieza ya no existe.', 404);
  return item;
}

/**
 * Si repetir la confirmación no pide nada nuevo: la pieza está saliendo, publicada o en la agenda a esa hora, y cada
 * destino que falta sigue aprobado para la cuenta que tiene.
 */
function repeated(ctx: Context, item: Item, at: string, now: string): boolean {
  if (!item.scheduled_at || (at === NOW ? item.scheduled_at > now : item.scheduled_at !== at)) return false;
  if (!['aprobada', 'publicando', 'publicada'].includes(item.status)) return false;
  return ctx.store.listPublications(item.id).every((publication) =>
    lifecycle.isSent(publication) || (!publication.withdrawn && publication.approved_account === lifecycle.accountOf(ctx, publication)));
}

/**
 * Aprueba la salida que vio la persona (`seen`) para ese instante, o para `NOW`. Quien ve lo de ahora siempre confirma;
 * quien repite una confirmación que ya valió no cambia nada.
 */
export function schedule(ctx: Context, id: string, { at, seen }: { at: string; seen: string }): Item {
  const item = existing(ctx, id);
  const now = ctx.now().toISOString();
  const current = output(ctx, item);
  if (seenNow(ctx, item, seen) !== seen) {
    if (repeated(ctx, item, at, now)) return item;
    throw new InputError(CHANGED, 409);
  }
  if (current.blocked) throw new InputError(current.blocked, 409);
  if (at !== NOW && at <= now) throw new InputError(PAST, 409);
  return lifecycle.approveOutput(ctx, id, at === NOW ? now : at);
}

/** Cuándo pidió la persona que saliera: «ahora», una fecha y hora locales o, si no dijo, la que la pieza ya tiene. */
export function readWhen(ctx: Context, item: Pick<Item, 'scheduled_at'>, when: string): { at: string; warning?: string } {
  if (when === NOW) return { at: NOW };
  if (!when) {
    if (!item.scheduled_at) throw new InputError('Falta la fecha y la hora.');
    if (item.scheduled_at <= ctx.now().toISOString()) throw new InputError('La fecha que tiene la pieza ya pasó.');
    return { at: item.scheduled_at };
  }
  const [, date, time] = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(when) ?? [];
  if (!date) throw new InputError('Escribe la fecha y la hora como AAAA-MM-DD HH:MM.');
  const { at, error, warning } = readSchedule(date, time, ctx.config.timezone, ctx.now(), null);
  if (!at) throw new InputError(error ?? PAST);
  return { at, warning };
}

/** La publicación de una pieza como la resume el hilo. `at`: cuándo se propuso que saliera, si se propuso. */
export function publicationOf(ctx: Context, profile: string, id: string, at: string | null = null): CardPublication {
  const item = ownPiece(ctx, profile, id);
  const publications = item ? ctx.store.listPublications(id) : [];
  const networks = [...new Set(publications.map(({ network }) => network))];
  const held = publications.some((publication) => !lifecycle.isSent(publication) && publication.withdrawn);
  return { item: id, piece: item && cardPiece(ctx, item), image: item?.assets[0] ?? null, held, networks, at: at ?? (item && planned(ctx, item)), timezone: ctx.config.timezone };
}

/** Cuándo sale una pieza: la fecha que tiene o, si su archivo todavía no se confirma, la que se pidió con él. */
function planned(ctx: Context, item: Item): string | null {
  const when = item.final_file?.when;
  if (!when || ['aprobada', 'publicando', 'publicada'].includes(item.status)) return item.scheduled_at;
  try {
    return readWhen(ctx, item, when).at;
  } catch {
    // La hora que se pidió ya pasó: falta elegir otra.
    return null;
  }
}

/** Aprobar una pieza y darle su hora desde el hilo. La tarjeta muestra la salida completa: es lo que se confirma. */
export const confirmOutput: ActionKind<{ item: string; at: string; seen: string }> = {
  prepare(ctx, profile, { pieza, cuando }) {
    const item = requirePiece(ctx, profile, pieza);
    const shown = output(ctx, item);
    if (shown.blocked) throw new InputError(shown.blocked, 409);
    const { at, warning } = readWhen(ctx, item, typeof cuando === 'string' ? cuando.trim() : '');
    return {
      payload: { item: item.id, at, seen: shown.seen },
      target: item.id,
      item_id: item.id,
      summary: {
        ...(at !== NOW
          ? { title: `Programar «${item.title}» para el ${spokenDate(at, shown.timezone)}`, detail: [`Hora de ${shown.timezone}.`, warning].filter(Boolean).join(' '), confirm: 'Programar' }
          : { title: `Publicar «${item.title}» ahora`, detail: SOON, confirm: 'Publicar ahora' }),
        output: shown,
      },
    };
  },
  version(ctx, profile, { item: id, seen }) {
    const item = ownPiece(ctx, profile, id);
    return item && seenNow(ctx, item, seen);
  },
  validate: (ctx, { item }) => inspect(ctx, item),
  // La fecha también se mueve desde el calendario, y un cambio puede quitarle la aprobación.
  standing(ctx, profile, { item: id, at }) {
    const item = ownPiece(ctx, profile, id);
    if (!item?.scheduled_at || !['aprobada', 'publicando', 'publicada', 'error'].includes(item.status)) return 'corregida';
    return (at === NOW ? item.scheduled_at <= ctx.now().toISOString() : item.scheduled_at === at) ? 'vigente' : 'corregida';
  },
  run(ctx, { item, at, seen }) {
    schedule(ctx, item, { at, seen });
    return at !== NOW ? `Programada para el ${spokenDate(at, ctx.config.timezone)}.` : SOON;
  },
};
