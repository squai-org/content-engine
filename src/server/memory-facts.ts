/**
 * Lo que pasó en un perfil y puede valer una nota: qué pidió corregir la persona, qué aprobó y qué descartó, con la pieza
 * de la que sale. Solo se guarda lo que dijo la persona y cómo era la pieza: ni la investigación, ni lo que trajo la web, ni
 * los adjuntos llegan hasta aquí.
 */
import type { Context } from './context.ts';
import { type Annotation, annotationList, annotationUnit, type Assignment, type ChannelKey, channelId, type CopyText, DAY_MS, guionText, type Item, namedMetrics, type Spec } from './domain.ts';
import { compositionFolder } from './composicion.ts';
import { pieceFacts } from './recientes.ts';
import type { ResultsReport } from './reports.ts';

type FactsContext = Pick<Context, 'store' | 'config'>;

/** Las cifras cambian a diario y las conclusiones no: se comparan una vez por semana, con holgura para el informe. */
const MEASURED_EVERY_MS = 6 * DAY_MS;
/** Las publicaciones medidas que se comparan, de la más nueva a la más vieja. */
const MAX_MEASURED = 30;

/** Un texto entero cansaría y repetiría la pieza: alcanza para ver qué cambió. */
const TEXT_CHARS = 600;
const cut = (text: string) => (text.length > TEXT_CHARS ? `${text.slice(0, TEXT_CHARS).trimEnd()}…` : text);

const titled = ({ title, format }: Item) => ({ titulo: title, formato: format });

/** Cómo era la pieza y qué dijo haber revisado quien la compuso. */
function pieceOf(ctx: FactsContext, item: Item) {
  const own = ctx.store.listPublications(item.id).find(({ profile_id }) => profile_id === item.profile_id);
  const revision = compositionFolder(ctx.config).delivery(item.id, item.iteration)?.review.trim();
  return { ...pieceFacts(item, own?.copy ?? ''), version: item.iteration, reviso_quien_la_hizo: revision ? cut(revision) : undefined };
}

/** La cuenta de otro perfil a la que se refiere una anotación; null si es de la pieza. */
function guestOf(item: Item, { target }: Annotation): string | null {
  const profile = typeof target === 'string' && target.includes('/') ? target.split('/')[0] : null;
  return profile === item.profile_id ? null : profile;
}

/** Una corrección ya aplicada. Lo que se pidió para la cuenta de otro perfil se anota en la memoria de ese perfil. */
export function corrected(ctx: FactsContext, item: Item, annotations: Annotation[]): void {
  for (const profile of new Set([null, ...annotations.map((annotation) => guestOf(item, annotation))])) {
    const asked = annotations.filter((annotation) => guestOf(item, annotation) === profile);
    if (!asked.length) continue;
    const piece = profile ? titled(item) : pieceOf(ctx, item);
    ctx.store.memory.record(profile ?? item.profile_id, item.id, 'correccion', { persona: annotationList(asked, annotationUnit(item)), pieza: piece });
  }
}

/** Un texto corregido desde el chat. El pedido lo redactó el coordinador, que pudo leer un adjunto: las palabras de la persona son las de su mensaje. */
export function textCorrected(ctx: FactsContext, item: Item, { message_id, conversation_id, brief }: Assignment, { profile_id, network }: ChannelKey, before: string, after: string): void {
  const said = ctx.store.conversations.messages(conversation_id).find(({ id }) => id === message_id)?.text ?? '';
  ctx.store.memory.record(profile_id, item.id, 'correccion', { persona: cut(said), pieza: titled(item), canal: network, pedido: cut(brief), antes: cut(before), despues: cut(after) });
}

/** Guarda lo que escribió el agente en una preproducción, para saber qué le cambió la persona al aprobarla. */
export const drafted = (ctx: FactsContext, { id, spec }: Item): void => {
  if (spec) ctx.store.memory.keepDraft(id, spec);
};

/** Lo que la persona reescribió a mano en la preproducción que aprueba: las láminas, el guion, las tomas o la propuesta. */
export function draftApproved(ctx: FactsContext, item: Item): void {
  const draft = ctx.store.memory.takeDraft(item.id);
  if (!draft || !item.spec) return;
  const parts = (spec: Spec): Record<string, string> => ({
    ...Object.fromEntries(spec.slides.map(({ kicker, title, body }, index) => [`Lámina ${index + 1}`, [kicker, title, body].filter(Boolean).join(' · ')])),
    Guion: guionText(spec), Tomas: spec.tomas ?? '', ...Object.fromEntries((spec.propuesta ?? []).map(({ titulo, texto }) => [titulo, texto])),
  });
  const [before, after] = [parts(draft), parts(item.spec)];
  const changed = Object.keys(after).filter((part) => (before[part] ?? '') !== after[part]);
  if (changed.length) {
    ctx.store.memory.record(item.profile_id, item.id, 'correccion', {
      pieza: titled(item), preproduccion_reescrita: changed.map((part) => ({ parte: part, escribio_claude: cut(before[part] ?? ''), dejo_la_persona: cut(after[part]) })),
    });
  }
}

/** Los textos que la persona reescribió a mano sobre lo que había escrito el agente, por cuenta. */
function rewritten(ctx: FactsContext, item: Item) {
  const versions = ctx.store.copies.ofItem(item.id);
  return ctx.store.listPublications(item.id).flatMap((publication) => {
    const own = versions.filter((version) => channelId(version) === channelId(publication));
    const current = own.find(({ number }) => number === publication.copy_version);
    const written = own.findLast(({ author }) => author === 'agente');
    if (current?.author !== 'persona' || !written) return [];
    const text = ({ copy, first_comment }: CopyText) => cut([copy, first_comment && `Primer comentario: ${first_comment}`].filter(Boolean).join('\n'));
    if (text(written) === text(current)) return [];
    return [{ profile: publication.profile_id, text: { canal: publication.network, escribio_claude: text(written), dejo_la_persona: text(current) } }];
  });
}

export function approved(ctx: FactsContext, item: Item): void {
  const texts = rewritten(ctx, item);
  const of = (profile: string) => texts.filter((entry) => entry.profile === profile).map(({ text }) => text);
  ctx.store.memory.record(item.profile_id, item.id, 'aprobada', { pieza: pieceOf(ctx, item), textos_reescritos: of(item.profile_id) });
  for (const profile of new Set(texts.map(({ profile }) => profile))) {
    if (profile !== item.profile_id) ctx.store.memory.record(profile, item.id, 'correccion', { pieza: titled(item), textos_reescritos: of(profile) });
  }
}

/** Una pieza que la persona borró o devolvió, con lo que alcanzó a decir de ella. */
export function discarded(ctx: FactsContext, item: Item, how: string): void {
  ctx.store.memory.takeDraft(item.id);
  const said = item.annotations.filter((annotation) => !guestOf(item, annotation));
  ctx.store.memory.record(item.profile_id, item.id, 'descartada', { como: how, persona: said.length ? annotationList(said, annotationUnit(item)) : undefined, pieza: pieceOf(ctx, item) });
}

/** Lo que resultó de cada publicación medida, junto a cómo era la pieza. */
export function measured(ctx: FactsContext & Pick<Context, 'now'>, profile: string, { sources }: ResultsReport): void {
  const last = ctx.store.memory.lastFact(profile, 'metricas');
  if (last && ctx.now().getTime() - Date.parse(last) < MEASURED_EVERY_MS) return;
  const found = sources.flatMap(({ network, publications }) => publications.filter(({ status }) => status === 'available').map((publication) => ({ network, publication })));
  const publicaciones = found
    .sort((a, b) => b.publication.publishedAt.localeCompare(a.publication.publishedAt))
    .slice(0, MAX_MEASURED)
    .flatMap(({ network, publication }) => {
      const item = ctx.store.getItem(publication.item);
      if (!item) return [];
      const copy = ctx.store.listPublications(item.id).find((entry) => entry.profile_id === profile && entry.network === network)?.copy ?? '';
      const reported = Object.fromEntries(Object.entries({ ...publication.metrics, conversions: publication.conversions }).filter(([, value]) => value !== null));
      return [{ pieza_id: item.id, canal: network, publicada: publication.publishedAt.slice(0, 10), ...pieceFacts(item, copy), metricas: namedMetrics(reported) }];
    });
  if (publicaciones.length) ctx.store.memory.record(profile, null, 'metricas', { nota: 'Métricas acumuladas hasta la fecha del hecho. Lo que falta no se midió: no es cero.', publicaciones });
}
