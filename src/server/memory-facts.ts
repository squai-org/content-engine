/**
 * Lo que pasó en un perfil y puede valer una nota: qué pidió corregir la persona, qué aprobó y qué descartó, con la pieza
 * de la que sale. Solo se guarda lo que dijo la persona y cómo era la pieza: ni la investigación, ni lo que trajo la web, ni
 * los adjuntos llegan hasta aquí.
 */
import type { Context } from './context.ts';
import { type Annotation, annotationList, annotationUnit, channelId, type Item, type Publication } from './domain.ts';
import { compositionFolder } from './composicion.ts';
import { pieceFacts } from './recientes.ts';

type FactsContext = Pick<Context, 'store' | 'config'>;

/** Un texto entero cansaría y repetiría la pieza: alcanza para ver qué cambió. */
const TEXT_CHARS = 600;
const cut = (text: string) => (text.length > TEXT_CHARS ? `${text.slice(0, TEXT_CHARS).trimEnd()}…` : text);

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
    const piece = profile ? { titulo: item.title, formato: item.format } : pieceOf(ctx, item);
    ctx.store.memory.record(profile ?? item.profile_id, item.id, 'correccion', { persona: annotationList(asked, annotationUnit(item)), pieza: piece });
  }
}

/** Un texto corregido desde el chat. */
export function textCorrected(ctx: FactsContext, item: Item, { profile_id, network }: Pick<Publication, 'profile_id' | 'network'>, asked: string, before: string, after: string): void {
  if (!asked.trim()) return;
  ctx.store.memory.record(profile_id, item.id, 'correccion', { persona: asked.trim(), pieza: { titulo: item.title, formato: item.format }, canal: network, antes: cut(before), despues: cut(after) });
}

/** Los textos que la persona reescribió a mano sobre lo que había escrito el agente, por cuenta. */
function rewritten(ctx: FactsContext, item: Item) {
  const versions = ctx.store.copies.ofItem(item.id);
  return ctx.store.listPublications(item.id).flatMap((publication) => {
    const own = versions.filter((version) => channelId(version) === channelId(publication));
    const current = own.find(({ number }) => number === publication.copy_version);
    const written = own.findLast(({ author }) => author === 'agente');
    if (current?.author !== 'persona' || !written || written.copy === current.copy) return [];
    return [{ profile: publication.profile_id, text: { canal: publication.network, escribio_claude: cut(written.copy), dejo_la_persona: cut(current.copy) } }];
  });
}

export function approved(ctx: FactsContext, item: Item): void {
  const texts = rewritten(ctx, item);
  const of = (profile: string) => texts.filter((entry) => entry.profile === profile).map(({ text }) => text);
  ctx.store.memory.record(item.profile_id, item.id, 'aprobada', { pieza: pieceOf(ctx, item), textos_reescritos: of(item.profile_id) });
  for (const profile of new Set(texts.map(({ profile }) => profile))) {
    if (profile !== item.profile_id) ctx.store.memory.record(profile, item.id, 'correccion', { pieza: { titulo: item.title, formato: item.format }, textos_reescritos: of(profile) });
  }
}

/** Una pieza que la persona borró o devolvió, con lo que alcanzó a decir de ella. */
export function discarded(ctx: FactsContext, item: Item, how: string): void {
  const said = item.annotations.filter((annotation) => !guestOf(item, annotation));
  ctx.store.memory.record(item.profile_id, item.id, 'descartada', { como: how, persona: said.length ? annotationList(said, annotationUnit(item)) : undefined, pieza: pieceOf(ctx, item) });
}
