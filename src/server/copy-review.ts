/**
 * El informe del texto de cada destino: qué midió el servidor, qué declaró quien lo escribió y qué opinó otra mirada, por
 * separado. Lo que mide el servidor se calcula de nuevo en cada lectura; el juicio se guarda y vale solo para la huella con
 * que se hizo. Los criterios de tono están en los documentos del perfil, no aquí (ADR 0021).
 */
import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import type { Declared } from './copy-store.ts';
import {
  type ChannelKey,
  channelId,
  type CopyReport,
  type CopyText,
  copyLimitProblems,
  FIGURES_EVENT,
  formatIn,
  isSent,
  type Item,
  type ItemEvent,
  localClock,
  MAX_CAPTION,
  NETWORK_LABEL,
  type Publication,
  type ReviewCheck,
} from './domain.ts';
import { figuresIn, figureSources, guestSources, undeclaredNumbers, unsupportedFigures } from './figures.ts';

/** El agente que da la otra mirada. Viene apagado: su archivo lo enciende. */
export const CRITIC = 'critico';
/** Si la revisión del copy está encendida: lo dice el archivo del agente. Apagada no se lee, no se guarda y no se muestra; lo guardado queda. */
export const reviewsCopy = (ctx: Context): boolean => ctx.workspace.agentSettings(CRITIC).enabled === true;
/** La clave del manifiesto con los criterios editables para revisar un texto. */
const CRITERIA = 'copy';

/** La pieza de un texto; una que todavía no existe no tiene id. */
export type Piece = Pick<Item, 'id' | 'profile_id' | 'format' | 'service' | 'spec' | 'final_file'>;
export type ReviewedText = ChannelKey & CopyText & Partial<Pick<Publication, 'copy_version' | 'format'>>;
type Document = { name: string; text: string };
type Materials = { sources: Map<string, string>; documents: Document[]; criteria: Document[] };

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const isStory = (piece: Piece, text: ReviewedText) => formatIn(piece as Item, text as Publication) === 'story';

/**
 * Lo que respalda y lo que instruye ese texto, como está ahora en el perfil que firma y solo en ese (ADR 0007). No son los insumos
 * con que se aprobó la pieza: el informe responde por lo que se va a confirmar hoy.
 */
function materialsOf(ctx: Context, piece: Piece, { profile_id, network }: ReviewedText): Materials {
  const files = ctx.workspace.profile(profile_id);
  const today = localClock(ctx.now(), ctx.config.timezone).date;
  const read = (kind: 'bases' | 'redes', file: string, name = file) => ({ name, text: files.read(kind, file)?.trim() ?? '' });
  const { bases, skills } = files.agentContext(CRITIC, CRITERIA, [], { installed: false });
  const criteria = skills.map(({ name, markdown }) => ({ name: `skills/${name}`, text: markdown }));
  const all = [
    read('bases', 'ficha.md'),
    read('redes', `${network}.md`, `redes/${network}.md`),
    ...bases,
    ...criteria,
  ].filter(({ text }) => text);
  return {
    sources: profile_id === piece.profile_id
      ? figureSources(files, profile_id, piece.service, today)
      : guestSources(files, profile_id, today, piece.spec, ctx.store.listPublications(piece.id).filter((entry) => entry.profile_id === piece.profile_id)),
    documents: all.filter(({ name }, index) => all.findIndex((other) => other.name === name) === index),
    criteria,
  };
}

/** Lo técnico que impide que ese texto salga. Una story sale sin texto; un archivo terminado puede salir sin copy en Instagram si así se decidió. */
export function technicalProblems(piece: Piece, text: ReviewedText): string[] {
  if (isStory(piece, text)) return [];
  if (text.copy.trim()) return copyLimitProblems(text.copy, text.network);
  return piece.final_file && text.network === 'instagram' && text.copy_version != null ? [] : ['Falta el copy.'];
}

function limits(piece: Piece, text: ReviewedText): ReviewCheck[] {
  const base = { aspect: 'limite', origin: 'servidor' } as const;
  const rule = `${NETWORK_LABEL[text.network]} admite hasta ${MAX_CAPTION[text.network]} caracteres de copy.`;
  const problems = technicalProblems(piece, text);
  return [
    ...(problems.length
      ? problems.map((evidence): ReviewCheck => ({ ...base, status: 'bloqueo', rule, evidence, action: 'Corrige el texto: así no se puede confirmar.' }))
      : [{ ...base, status: 'superada' as const, rule, evidence: `Tiene ${text.copy.length} caracteres.`, action: '' }]),
    ...(text.first_comment.trim()
      ? [{ ...base, status: 'sin-comprobar' as const, rule: 'La app no conoce el límite de esta red para el primer comentario.', evidence: `Tiene ${text.first_comment.length} caracteres.`, action: '' }]
      : []),
  ];
}

/** Las cifras declaradas que siguen escritas en el texto: las de las láminas o las que quitó un cambio a mano no cuentan. */
const claimsOf = (text: ReviewedText, declared: Declared) => figuresIn(declared?.figures ?? [], [text.copy, text.first_comment]);

function figures(text: ReviewedText, declared: Declared, sources: Map<string, string>): ReviewCheck[] {
  const texts = [text.copy, text.first_comment];
  const base = { aspect: 'cifras', origin: 'servidor' } as const;
  const claims = claimsOf(text, declared);
  const checks = claims.map((figure): ReviewCheck => {
    if (!unsupportedFigures([figure], texts, sources).length) {
      return { ...base, status: 'superada', rule: 'La cifra está escrita igual en la fuente que se declaró. No prueba que el dato sea cierto.', evidence: `«${figure.text}» en ${figure.source}`, action: '' };
    }
    const evidence = sources.has(figure.source.trim())
      ? `«${figure.text}» no está en lo vigente de ${figure.source}.`
      : `«${figure.text}» cita ${figure.source || 'ninguna fuente'}, que no es una fuente de este texto.`;
    return { ...base, status: 'aviso', rule: 'Una cifra declarada debe estar escrita igual en su fuente vigente.', evidence, action: 'Comprueba el dato, cambia la cifra o agrégala a su fuente.' };
  });
  const loose = undeclaredNumbers(texts, claims);
  if (loose.length) {
    checks.push({ ...base, status: 'sin-comprobar', rule: 'Nadie declaró de dónde salen estos números.', evidence: loose.map((number) => `«${number}»`).join(', '), action: 'Compruébalos antes de confirmar.' });
  } else if (!claims.length) {
    checks.push(declared && !declared.inherited
      ? { ...base, origin: 'productor', status: 'sin-comprobar', rule: 'Quien lo escribió no declaró cifras.', evidence: 'No hay números con dígitos. Una cifra escrita con palabras no se detecta.', action: '' }
      : { ...base, status: 'sin-comprobar', rule: 'Nadie declaró si este texto lleva cifras.', evidence: 'No hay números con dígitos. Una cifra escrita con palabras no se detecta.', action: '' });
  }
  return checks;
}

/** Un aspecto de tono sin comprobar, con su motivo. */
export const unjudged = (reason: string): ReviewCheck =>
  ({ aspect: 'tono', origin: 'juicio', status: 'sin-comprobar', rule: 'El tono se compara con la ficha del canal y los criterios del perfil.', evidence: reason, action: 'Léelo antes de confirmar.' });

const UNREADABLE = 'No se pudieron leer los documentos del perfil.';

/** Lo que falta para que otra mirada revise el tono, o null si se puede pedir. */
const unavailable = ({ criteria }: Materials): string | null => (criteria.length ? null : 'El perfil no tiene criterios para revisar textos.');

/** `reading` es lo que tuvo delante quien juzgó: el texto, la cuenta y los documentos. Si algo cambia, su juicio ya no vale. */
export type Judgement = { reading: string; tone: ReviewCheck[] };
/** El informe de ahora y, si `pending`, lo que hace falta para pedir el juicio que le falta. */
export type Draft = { report: CopyReport; reading: string; documents: Document[]; criteria: Document[]; pending: boolean };

const isJudged = (tone: ReviewCheck[]) => tone.some(({ status }) => status !== 'sin-comprobar');
const versionsOf = (documents: Document[]) => documents.map(({ name, text }) => ({ name, version: sha(text).slice(0, 12) }));

export function draft(ctx: Context, piece: Piece, text: ReviewedText, declared: Declared): Draft {
  let materials: Materials | null = null;
  try {
    materials = materialsOf(ctx, piece, text);
  } catch (error) {
    ctx.log.error('copy.informe', `${UNREADABLE} ${String(error)}`, { ...(piece.id && { item_id: piece.id }) });
  }
  const { sources = new Map<string, string>(), documents = [], criteria = [] } = materials ?? {};
  const account = ctx.store.getChannel(text.profile_id, text.network)?.accountId ?? null;
  const reading = sha([text.copy, text.first_comment, account, documents]);
  const fingerprint = sha([reading, [...sources], claimsOf(text, declared)]);
  if (isStory(piece, text)) {
    const rule = 'Una story sale sin copy ni primer comentario.';
    const checks = (['limite', 'cifras', 'tono'] as const).map((aspect): ReviewCheck => ({ aspect, origin: 'servidor', status: 'no-aplica', rule, evidence: '', action: '' }));
    return { report: { fingerprint, checks, documents: [] }, reading, documents, criteria, pending: false };
  }
  const saved = piece.id ? ctx.store.copies.lastReport({ item_id: piece.id, profile_id: text.profile_id, network: text.network }, reading) : null;
  const judged = saved?.checks.filter(({ aspect }) => aspect === 'tono') ?? [];
  const settled = isJudged(judged);
  const reason = materials ? unavailable(materials) : UNREADABLE;
  const checks: ReviewCheck[] = [
    ...limits(piece, text),
    ...(materials ? figures(text, declared, sources) : [{ aspect: 'cifras' as const, origin: 'servidor' as const, status: 'sin-comprobar' as const, rule: UNREADABLE, evidence: '', action: 'Compruébalas antes de confirmar.' }]),
    ...(settled || (judged.length && !reason) ? judged : [unjudged(reason ?? 'Nadie ha revisado el tono de este texto con los documentos de ahora.')]),
  ];
  return {
    // Sin un juicio hecho nadie los consultó: nombrarlos daría por leído lo que no se leyó.
    report: { fingerprint, checks, documents: settled ? versionsOf(documents) : [] },
    reading, documents, criteria,
    pending: !reason && !settled && !!text.copy.trim(),
  };
}

/** El mismo borrador para el texto en uso de un destino, con lo que declaró quien lo escribió. */
export const draftOf = (ctx: Context, item: Item, publication: Publication): Draft =>
  draft(ctx, item, publication, ctx.store.copies.declared(publication, publication.copy_version));

/** El informe de un destino, o undefined con la revisión apagada. */
export const reportOf = (ctx: Context, item: Item, publication: Publication): CopyReport | undefined =>
  reviewsCopy(ctx) ? draftOf(ctx, item, publication).report : undefined;

const waiting = (publication: Publication) => !isSent(publication);

/** El informe de cada destino que falta por salir, o undefined con la revisión apagada. */
export const reportsOf = (ctx: Context, item: Item): Record<string, CopyReport> | undefined =>
  reviewsCopy(ctx)
    ? Object.fromEntries(ctx.store.listPublications(item.id).filter(waiting).map((publication) => [channelId(publication), draftOf(ctx, item, publication).report]))
    : undefined;

/** El historial de la pieza como lo ve la persona: con la revisión apagada, sin las cifras sin respaldo que se anotaron. */
export const eventsOf = (ctx: Context, id: string): ItemEvent[] => {
  const events = ctx.store.listEvents(id);
  return reviewsCopy(ctx) ? events : events.filter(({ kind }) => kind !== FIGURES_EVENT);
};

/** El juicio como comprobaciones. Una cita que no está en el texto, o un documento que no recibió, no cuentan como evidencia. */
export function toneChecks(text: CopyText, documents: Document[], findings: Record<string, unknown>[]): ReviewCheck[] {
  const base = { aspect: 'tono', origin: 'juicio' } as const;
  if (!findings.length) {
    return [{ ...base, status: 'superada', rule: 'La mirada nueva comparó el texto con los documentos del canal y del perfil.', evidence: 'No señaló nada. Es un juicio, no una certeza.', action: '' }];
  }
  const said = (value: unknown) => String(value ?? '').trim();
  return findings.map((finding) => {
    const [rule, document, quote, reason] = ['regla', 'documento', 'cita', 'motivo'].map((name) => said(finding[name]));
    const quoted = quote && [text.copy, text.first_comment].some((part) => part.includes(quote)) ? `«${quote}»` : '';
    return {
      ...base,
      status: 'aviso',
      rule: [rule || 'La mirada nueva no dijo qué regla.', documents.some(({ name }) => name === document) ? `(${document})` : ''].filter(Boolean).join(' '),
      evidence: [quoted, reason].filter(Boolean).join(': '),
      action: 'Decide si lo cambias. No impide confirmar.',
    };
  });
}

/**
 * Guarda el informe de un destino tal como está ahora, con el juicio que se acaba de hacer. Un juicio tardío, de otro texto, otra
 * cuenta u otros documentos, se descarta: nunca se aplica a otra revisión. Con la revisión apagada no se guarda nada.
 */
export function keep(ctx: Context, id: string, { profile_id, network }: ChannelKey, judgement: Judgement | null = null): boolean {
  if (!reviewsCopy(ctx)) return false;
  const item = ctx.store.getItem(id);
  const publication = ctx.store.listPublications(id).find((entry) => entry.profile_id === profile_id && entry.network === network);
  if (!item || !publication || !waiting(publication)) return false;
  const { report, reading, documents } = draftOf(ctx, item, publication);
  if (judgement && judgement.reading !== reading) return false;
  ctx.store.copies.keepReport(publication, reading, judgement
    ? { ...report, checks: [...report.checks.filter(({ aspect }) => aspect !== 'tono'), ...judgement.tone], documents: isJudged(judgement.tone) ? versionsOf(documents) : [] }
    : report);
  return true;
}
