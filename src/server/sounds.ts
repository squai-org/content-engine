/**
 * La biblioteca de sonidos, compartida entre perfiles. Los efectos y la lista de ánimos viven en el
 * workspace (llegan por actualización y se versionan); los temas de música, en medios con sus etiquetas
 * en la base.
 */
import { basename, extname } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import type { Context } from './context.ts';
import { InputError, type Music, type MusicTags, type MusicTrack, type SoundEffect, type SoundLibrary } from './domain.ts';
import { AUDIO_EXTENSIONS, mediaFolder } from './media.ts';

type SoundsContext = Pick<Context, 'config' | 'store' | 'workspace'>;

/** Guarda la lista de ánimos de la biblioteca, sin vacíos ni repetidos. */
export function saveMoods(ctx: Pick<Context, 'workspace'>, list: unknown): string[] {
  if (!Array.isArray(list) || list.some((mood) => typeof mood !== 'string')) {
    throw new InputError('Los ánimos son una lista de textos.');
  }
  const saved = [...new Set(list.map((mood: string) => mood.trim()).filter(Boolean))];
  ctx.workspace.setMoods(saved, 'archivos');
  return saved;
}

/** Los efectos de sonido del workspace, por nombre. */
export function effects({ workspace }: Pick<Context, 'workspace'>): SoundEffect[] {
  return workspace
    .effects()
    .filter((file) => AUDIO_EXTENSIONS.includes(extname(file).toLowerCase()))
    .map((file) => ({ name: basename(file, extname(file)), url: `/api/sonidos/efectos/${encodeURIComponent(file)}` }));
}

export function music(ctx: SoundsContext): Music[] {
  return ctx.store.listMusic().map((track) => view(ctx, track));
}

export function library(ctx: SoundsContext): SoundLibrary {
  return { moods: ctx.workspace.moods(), music: music(ctx), effects: effects(ctx) };
}

/** Un tema de la biblioteca, o null si no está (o se borró). */
export function track(ctx: Pick<Context, 'config' | 'store'>, id: string): Music | null {
  const found = ctx.store.getMusic(id);
  return found ? view(ctx, found) : null;
}

function found(ctx: SoundsContext, id: string): MusicTrack {
  const track = ctx.store.getMusic(id);
  if (!track) throw new InputError('No existe ese tema.', 404);
  return track;
}

function view(ctx: Pick<Context, 'config'>, track: MusicTrack): Music {
  return { ...track, url: mediaFolder(ctx.config).url(track.file) };
}

/** Sube un tema a la biblioteca, sin etiquetas: su título sale del nombre del archivo. */
export async function addMusic(ctx: SoundsContext, name: string, body: ReadableStream | null): Promise<Music> {
  const extension = extname(name).toLowerCase();
  if (!AUDIO_EXTENSIONS.includes(extension) || !body) {
    throw new InputError(`Formatos de audio permitidos: ${AUDIO_EXTENSIONS.join(', ')}.`);
  }
  const file = await mediaFolder(ctx.config).saveMusic(extension, body);
  return view(ctx, ctx.store.addMusic(file, basename(name, extname(name)).trim() || 'Tema'));
}

function positive(value: unknown, field: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new InputError(`${field} debe ser un número positivo.`);
  return value;
}

/** Cambia las etiquetas enviadas. El ánimo debe estar en la lista de la biblioteca; el origen es un enlace http(s). */
export function tagMusic(ctx: SoundsContext, id: string, body: Record<string, unknown>): Music {
  found(ctx, id);
  const tags: Partial<MusicTags> = {};
  if ('title' in body) {
    if (typeof body.title !== 'string' || !body.title.trim()) throw new InputError('El tema necesita un título.');
    tags.title = body.title.trim();
  }
  if ('mood' in body) {
    const mood = typeof body.mood === 'string' ? body.mood.trim() : null;
    if (mood === null || (mood && !ctx.workspace.moods().includes(mood))) {
      throw new InputError('El ánimo no está en la lista de la biblioteca.');
    }
    tags.mood = mood;
  }
  if ('bpm' in body) {
    const bpm = positive(body.bpm, 'El BPM');
    if (bpm !== null && !Number.isInteger(bpm)) throw new InputError('El BPM debe ser un número entero.');
    tags.bpm = bpm;
  }
  if ('duration' in body) tags.duration = positive(body.duration, 'La duración');
  if ('source' in body) {
    const source = typeof body.source === 'string' ? body.source.trim() : null;
    if (source === null || (source && !/^https?:\/\/[^\s]+$/i.test(source))) {
      throw new InputError('El enlace de origen debe ser una dirección http o https.');
    }
    tags.source = source;
  }
  ctx.store.tagMusic(id, tags);
  return view(ctx, found(ctx, id));
}

/**
 * Borra un tema y su audio. No se borra el que es la música de una pieza sin publicar: su producción o su mezcla
 * lo necesitan. Las piezas ya publicadas conservan en su historial cuál fue.
 */
export function removeMusic(ctx: SoundsContext, id: string): void {
  const track = found(ctx, id);
  const pieces = ctx.store.musicInUse(id);
  if (pieces.length) throw new InputError(`El tema es la música de ${pieces.map((title) => `«${title}»`).join(', ')}: elige otra antes de borrarlo.`, 409);
  ctx.store.removeMusic(id);
  mediaFolder(ctx.config).discard(track.file);
}
