// La pieza terminada: lo que ven la persona, el juez y las medidas. Nada en ella dice qué versión de la app la hizo.
import type { Context } from '../server/context.ts';
import type { ChannelCopy, Format, Item, Slide } from '../server/domain.ts';

/** Una pieza terminada como la vería la persona, sin nada que diga qué versión de la app la hizo. */
export type Piece = {
  title: string;
  profile_id: string;
  format: Format;
  copies: ChannelCopy[];
  slides: Slide[];
  script: string;
  cta_word: string;
  /** Sus imágenes o su video, junto a este archivo. */
  files: string[];
};

/** Lo que se lee de una pieza del store, esté o no terminada. */
export function pieceOf(ctx: Pick<Context, 'store'>, item: Item, files: string[]): Piece {
  return {
    title: item.title,
    profile_id: item.profile_id,
    format: item.format,
    copies: ctx.store.listPublications(item.id).map(({ profile_id, network, copy, first_comment }) => ({ channel: `${profile_id}/${network}`, copy, first_comment })),
    slides: item.spec?.slides ?? [],
    script: item.spec?.script ?? '',
    cta_word: item.cta_word,
    files,
  };
}

/** Lo primero que se lee: la portada, si tiene, y la primera línea del texto. */
export function opening(piece: Pick<Piece, 'copies' | 'slides'>): string {
  const first = (piece.copies[0]?.copy ?? '').split('\n').find((line) => line.trim()) ?? '';
  return [piece.slides[0]?.title ?? '', first].join('\n').trim();
}

/** Todo lo que se lee en la pieza. */
export function allText(piece: Pick<Piece, 'copies' | 'slides' | 'script'>): string {
  return [
    ...piece.slides.flatMap((slide) => [slide.kicker, slide.title, slide.body, slide.note ?? '']),
    piece.script,
    ...piece.copies.map((copy) => copy.copy),
  ].filter(Boolean).join('\n');
}
