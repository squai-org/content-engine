/**
 * Si un destino puede recibir lo que se le mandaría: formato, láminas, archivos, PDF, texto y permiso de su cuenta. La vista
 * previa, la confirmación y el reintento preguntan aquí, para que ninguno acepte lo que otro rechaza.
 */
import type { Context } from './context.ts';
import { technicalProblems } from './copy-review.ts';
import { documentFor, intact, LOST } from './documents.ts';
import { carouselProblem, formatFits, formatIn, type Item, NETWORK_LABEL, type Publication } from './domain.ts';
import { commentPermission, commentProblem, filesFor, missing } from './final-files.ts';
import { mediaProblem } from './output-review.ts';

/** Si la cuenta de un destino deja escribir su primer comentario; undefined si no lleva. */
export const commentOf = (ctx: Context, item: Item, { profile_id, network, format, first_comment }: Publication) =>
  first_comment.trim() && (format ?? item.format) !== 'story' ? commentPermission(network, ctx.store.getChannel(profile_id, network)?.scopes) : undefined;

/** Lo que impide que salga un destino, en sus archivos y en su texto. `approved`: lo que ya se le aprobó, si se va a reintentar. */
export function destinationProblems(ctx: Context, item: Item, publication: Publication, approved?: Pick<Publication, 'assets' | 'document'>): { file: string[]; text: string[] } {
  const { network } = publication;
  const format = formatIn(item, publication);
  const assets = approved?.assets ?? filesFor(item, publication);
  const document = approved?.document
    ? { ...(!intact(ctx, approved.document) && { problem: LOST }) }
    : documentFor(ctx, item, publication, assets);
  const file = [
    formatFits(format, network) ? '' : `${NETWORK_LABEL[network]} no recibe ese formato.`,
    format === 'carrusel' ? carouselProblem(assets.length, [network]) : '',
    mediaProblem(ctx, item, publication, assets) ?? '',
    document && 'problem' in document ? document.problem ?? '' : '',
  ].filter(Boolean);
  const text = item.final_file
    ? missing(ctx, item, publication)
    : [...technicalProblems(item, publication), ...(commentOf(ctx, item, publication) === 'sin-permiso' ? [commentProblem] : [])];
  return { file, text };
}
