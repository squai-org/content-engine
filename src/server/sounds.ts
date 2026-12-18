/**
 * La biblioteca de sonidos, compartida entre perfiles. Los efectos y la lista de ánimos viven en el
 * workspace (llegan por actualización y se versionan); los temas de música, en medios con sus etiquetas
 * en la base.
 */
import { archivoComun, perfilDePieza, type PiezaContext } from './insumos.ts';
import { basename, extname, join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import type { Context } from './context.ts';
import { InputError, SISTEMA_DE_VIDEO, type Item, type Music, type MusicTags, type MusicTrack, type SoundEffect, type SoundLibrary, type Values } from './domain.ts';
import { AUDIO_EXTENSIONS, mediaFolder } from './media.ts';
import type { VoiceLevels } from './render.ts';
import { EFFECTS_DIR } from './workspace.ts';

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

/** Archivos de la biblioteca, nunca rutas que proponga el agente. */
export function effectFiles({ workspace }: Pick<Context, 'workspace'>) {
  return new Map(workspace.effects()
    .filter((file) => AUDIO_EXTENSIONS.includes(extname(file).toLowerCase()))
    .map((file) => [basename(file, extname(file)), file]));
}

/** El pasa-altos y los niveles de la voz: los de la mezcla del sistema de video del perfil de la pieza. */
export function voiceLevels(ctx: PiezaContext, item: Item): VoiceLevels {
  const values = perfilDePieza(ctx, item).values(SISTEMA_DE_VIDEO);
  return { highpass: values.number('mezcla.voz-hz'), lufs: values.number('mezcla.lufs'), peakDb: values.number('mezcla.pico-db') };
}

/**
 * La mezcla de la pieza según lo que lleva: la cama de la música elegida si lleva música y los efectos de sus gráficos
 * si lleva efectos sonoros, con los niveles de esas skills; la voz del material, siempre. Sin música no hay cama que
 * pedir ni tema que elegir.
 */
export function audioMix(ctx: SoundsContext, item: Item, elements: { from: number; sfx?: unknown }[], selection: { on(category: 'musica' | 'sonido'): boolean; values: Values }) {
  const { values } = selection;
  const music = selection.on('musica');
  const track = music ? item.music_id && ctx.store.getMusic(item.music_id) : null;
  if (music && !track) throw new Error('Elige la música de la pieza antes de producir.');
  const files = effectFiles(ctx);
  const bed = music
    ? {
        bedDb: values.number('mezcla.cama-db'),
        duckDb: values.number('mezcla.ducking-db'),
        attack: values.number('mezcla.ataque-s'),
        release: values.number('mezcla.recuperacion-s'),
        pause: values.number('mezcla.pausa-s'),
        fadeIn: values.number('mezcla.entrada-s'),
        fadeOut: values.number('mezcla.salida-s'),
      }
    : null;
  const sound = selection.on('sonido');
  return {
    music: track ? mediaFolder(ctx.config).path(track.file) : null,
    bed,
    effects: !sound ? [] : elements.flatMap(({ from, sfx }) => {
      if (!sfx) return [];
      const file = files.get(String(sfx));
      if (!file) throw new Error(`No existe el efecto ${sfx} en la biblioteca de sonidos.`);
      // Con insumos, el efecto es la copia de la pieza: un cambio en la biblioteca no la altera.
      return [{ path: archivoComun(ctx, item, `${EFFECTS_DIR}/${file}`), at: from }];
    }),
    effectDb: sound ? values.number('mezcla.efectos-db') : 0,
    ...voiceLevels(ctx, item),
  };
}

export type AudioMix = ReturnType<typeof audioMix>;

/** Los efectos de sonido del workspace, por nombre. */
export function effects({ workspace }: Pick<Context, 'workspace'>): SoundEffect[] {
  return [...effectFiles({ workspace })].map(([name, file]) => ({ name, url: `/api/sonidos/efectos/${encodeURIComponent(file)}` }));
}

export function music(ctx: Pick<Context, 'config' | 'store'>): Music[] {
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
