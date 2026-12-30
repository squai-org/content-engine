/**
 * Lo último que hizo un perfil, para que una pieza nueva no repita su composición, su gancho ni su estructura. Son solo
 * hechos: qué cuenta como repetirse lo decide el agente.
 */
import { dirname, extname } from 'node:path';
import { compositionFolder } from './composicion.ts';
import type { Context } from './context.ts';
import { guionText, type Item } from './domain.ts';
import { BACKDROP_TYPES, mediaFolder } from './media.ts';

const RECENT_PIECES = 8;
const EXCERPT = 240;

type RecentContext = { config: { dataDir?: string }; store?: Partial<Pick<Context['store'], 'listItems' | 'listPublications'>> };

const brief = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > EXCERPT ? `${line.slice(0, EXCERPT - 1).trimEnd()}…` : line;
};

/** La primera imagen final de una pieza, en disco; null si es un video o si ya no está. */
export function finalImage(ctx: { config: { dataDir?: string } }, item: Pick<Item, 'assets'>): string | null {
  const { dataDir } = ctx.config;
  const asset = item.assets.find((name) => extname(name).toLowerCase() in BACKDROP_TYPES);
  if (!dataDir || !asset) return null;
  const media = mediaFolder({ dataDir });
  return media.has(asset) ? media.path(asset) : null;
}

/** Cómo está armada: las láminas en orden, o lo que se aprobó de un video. */
function structureOf({ spec }: Item): string[] | string {
  if (!spec) return '';
  if (spec.slides.length) return spec.slides.map(({ kicker, title, body }) => brief([kicker, title, body].filter(Boolean).join(' · ')));
  return brief([guionText(spec), ...(spec.propuesta ?? []).map(({ texto }) => texto)].filter(Boolean).join(' · '));
}

/** Cómo es una pieza, en pocas líneas: con qué arranca y cómo está armada. */
export const pieceFacts = (item: Item, copy: string) => ({
  titulo: item.title,
  formato: item.format,
  gancho: item.hook || undefined,
  situacion: item.situation || undefined,
  abre_con: brief(copy.trim().split('\n')[0]) || undefined,
  estructura: structureOf(item),
});

/**
 * Las últimas piezas del perfil, sin `except`, y las carpetas de sus imágenes. `open`: cómo las mira el agente, por la
 * ruta de su imagen o con la herramienta `abrir`.
 */
export function recentPieces(ctx: RecentContext, profile: string, { except, open = 'ruta' }: { except?: string; open?: 'ruta' | 'abrir' } = {}): { text: string; dirs: string[] } {
  const pieces = (ctx.store?.listItems?.() ?? [])
    .filter((item) => item.profile_id === profile && item.id !== except && item.spec)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, RECENT_PIECES)
    .map((item) => ({ item, image: finalImage(ctx, item) }));
  if (!pieces.length) return { text: '', dirs: [] };
  const lines = pieces.map(({ item, image }) => {
    const copy = ctx.store?.listPublications?.(item.id).find((publication) => publication.profile_id === profile)?.copy ?? '';
    return JSON.stringify({
      id: open === 'abrir' ? `piezas:${item.id}` : item.id,
      ...pieceFacts(item, copy),
      imagen: open === 'ruta' ? (image ?? undefined) : undefined,
    });
  });
  const how = open === 'abrir' ? 'Con `abrir` ves cada una completa, con su imagen.' : 'Las que tienen `imagen` se miran con `Read`.';
  return {
    text: `Lo último que hizo el perfil. ${how}\n${lines.join('\n')}`,
    dirs: open === 'ruta' ? [...new Set(pieces.flatMap(({ image }) => (image ? [dirname(image)] : [])))] : [],
  };
}

type SoundsContext = { config: { dataDir: string }; store: Pick<Context['store'], 'listItems' | 'listSounds'> };

/** Los sonidos de una versión: los que se eligieron en Sonidos, por id, y los archivos que nombra su composición. */
export function soundsOf(ctx: SoundsContext, item: Pick<Item, 'id' | 'iteration' | 'spec'>) {
  const titles = new Map(ctx.store.listSounds().map(({ id, title }) => [id, title]));
  const ids = item.spec?.sounds ?? [];
  return {
    elegidos: ids.filter((id) => titles.has(id)).map((id) => `${id} · ${titles.get(id)}`),
    ya_no_estan_en_sonidos: ids.filter((id) => !titles.has(id)),
    suenan: compositionFolder(ctx.config).usedSounds(item.id, item.iteration),
  };
}

/** Lo que sonó en los últimos videos del perfil de una pieza, sin ella. Vacío si no hay ninguno. */
export function recentSounds(ctx: SoundsContext, piece: Pick<Item, 'id' | 'profile_id'>): string {
  const lines = ctx.store.listItems()
    .filter((item) => item.profile_id === piece.profile_id && item.id !== piece.id && item.iteration > 0 && item.spec?.sounds)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, RECENT_PIECES)
    .map((item) => {
      const { elegidos, suenan } = soundsOf(ctx, item);
      return JSON.stringify({ titulo: item.title, elegidos, suenan });
    });
  return lines.length ? `Sonidos de los últimos videos del perfil, del más nuevo al más viejo:\n${lines.join('\n')}` : '';
}
