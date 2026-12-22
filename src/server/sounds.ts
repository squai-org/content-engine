/**
 * La biblioteca de sonidos, compartida entre perfiles. Los efectos y la lista de ánimos viven en el
 * workspace (llegan por actualización y se versionan); los temas de música, en medios con sus etiquetas
 * en la base.
 */
import { archivoComun, perfilDePieza, type PiezaContext } from './insumos.ts';
import { basename, extname, join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import type { Context } from './context.ts';
import { InputError, SISTEMA_DE_VIDEO, SOUND_KINDS, type Item, type SoundDetails, type SoundImport, type SoundKind, type Music, type MusicTags, type MusicTrack, type SoundEffect, type SoundLibrary, type Values } from './domain.ts';
import { AUDIO_EXTENSIONS, mediaFolder } from './media.ts';
import type { VoiceLevels } from './render.ts';
import { proposesComposition } from './preproduccion.ts';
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
  // Con propuesta de composición nadie elige la música: el motor anterior rinde sin cama hasta que el formato se componga en carpeta.
  if (music && !track && !proposesComposition(item, perfilDePieza(ctx, item))) throw new Error('Elige la música de la pieza antes de producir.');
  const files = effectFiles(ctx);
  const bed = track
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
  return { moods: ctx.workspace.moods(), music: music(ctx), effects: effects(ctx), imported: imported(ctx) };
}

/** Los efectos importados a la biblioteca, aparte de los instalados en el workspace. */
export function imported(ctx: Pick<Context, 'config' | 'store'>): Music[] {
  return ctx.store.listSounds().filter((sound) => sound.kind === 'efecto').map((sound) => view(ctx, sound));
}

/** Busca entre los sonidos importados por texto (nombre, descripción, etiquetas, autor, ánimo) y tipo. */
export function search(ctx: Pick<Context, 'config' | 'store'>, query: { q?: string; kind?: string }): Music[] {
  if (query.kind && !SOUND_KINDS.includes(query.kind as SoundKind)) throw new InputError(`El tipo de sonido es ${SOUND_KINDS.join(' o ')}.`);
  const words = (query.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return ctx.store.listSounds()
    .filter((sound) => !query.kind || sound.kind === query.kind)
    .filter((sound) => {
      const text = [sound.title, sound.description, sound.tags.join(' '), sound.author, sound.mood, sound.license].join(' ').toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .map((sound) => view(ctx, sound));
}

/** De dónde llegó un sonido y con qué permisos: una anotación por importación. */
export function provenance(ctx: Pick<Context, 'store'>, id: string): SoundImport[] {
  if (!ctx.store.getMusic(id)) throw new InputError('No existe ese sonido.', 404);
  return ctx.store.soundImports(id);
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

/** Lo que acompaña a un sonido al importarlo; todo es opcional salvo lo que la fuente exige. */
export type SoundInput = {
  name: string;
  kind?: unknown;
  title?: unknown;
  description?: unknown;
  tags?: unknown;
  author?: unknown;
  license?: unknown;
  attribution?: unknown;
  source?: unknown;
  mood?: unknown;
  bpm?: unknown;
  duration?: unknown;
};

const text = (value: unknown, field: string): string => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new InputError(`${field} debe ser un texto.`);
  return value.trim();
};

function link(value: unknown): string {
  const source = text(value, 'El origen');
  if (source && !/^https?:\/\/\S+$/.test(source)) throw new InputError('El origen debe ser un enlace http(s).');
  return source;
}

function labels(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const list = typeof value === 'string' ? value.split(',') : value;
  if (!Array.isArray(list) || list.some((tag) => typeof tag !== 'string')) throw new InputError('Las etiquetas son una lista de textos.');
  return [...new Set(list.map((tag: string) => tag.trim()).filter(Boolean))];
}

/** Valida todo lo que viaja con el archivo antes de guardarlo, para no dejar nada a medias. */
function details(ctx: SoundsContext, input: SoundInput) {
  const kind = input.kind === undefined || input.kind === '' ? 'musica' : input.kind;
  if (!SOUND_KINDS.includes(kind as SoundKind)) throw new InputError(`El tipo de sonido es ${SOUND_KINDS.join(' o ')}.`);
  const mood = text(input.mood, 'El ánimo');
  if (mood && !ctx.workspace.moods().includes(mood)) throw new InputError('Ese ánimo no está en la lista de la biblioteca.');
  const bpm = input.bpm === undefined || input.bpm === '' ? null : positive(Number(input.bpm), 'El BPM');
  if (bpm !== null && !Number.isInteger(bpm)) throw new InputError('El BPM debe ser un número entero.');
  const duration = input.duration === undefined || input.duration === '' ? null : positive(Number(input.duration), 'La duración');
  return {
    kind: kind as SoundKind,
    title: text(input.title, 'El título') || basename(input.name, extname(input.name)).trim() || 'Tema',
    description: text(input.description, 'La descripción'),
    tags: labels(input.tags),
    author: text(input.author, 'El autor'),
    license: text(input.license, 'La licencia'),
    attribution: text(input.attribution, 'La atribución'),
    source: link(input.source),
    mood,
    bpm,
    duration,
  };
}

/**
 * Importa un sonido (música o efecto) a la biblioteca: el mismo proceso para la interfaz y para el productor.
 * Un archivo inválido no deja nada; el mismo contenido con otro nombre reutiliza el archivo ya guardado y
 * suma su procedencia.
 */
export async function importSound(ctx: SoundsContext, input: SoundInput, body: ReadableStream | null): Promise<Music> {
  const extension = extname(input.name).toLowerCase();
  if (!AUDIO_EXTENSIONS.includes(extension) || !body) {
    throw new InputError(`Formatos de audio permitidos: ${AUDIO_EXTENSIONS.join(', ')}.`);
  }
  const data = details(ctx, input);
  const folder = mediaFolder(ctx.config);
  const file = await folder.saveMusic(extension, body);
  try {
    const hash = folder.digest(file);
    const same = sameContent(ctx, hash);
    const origin = { name: input.name, source: data.source, author: data.author, license: data.license, attribution: data.attribution };
    if (same) {
      folder.discard(file);
      ctx.store.addSoundImport(same.id, origin);
      return view(ctx, same);
    }
    const created = ctx.store.addMusic(file, data.title, { ...data, hash });
    ctx.store.addSoundImport(created.id, origin);
    return view(ctx, created);
  } catch (error) {
    folder.discard(file);
    throw error;
  }
}

/** El sonido de la biblioteca con ese contenido; los anteriores a la huella se completan al revisarlos. */
function sameContent(ctx: SoundsContext, hash: string): MusicTrack | null {
  const folder = mediaFolder(ctx.config);
  for (const sound of ctx.store.listSounds()) {
    const own = sound.hash || (() => {
      try {
        const digest = folder.digest(sound.file);
        ctx.store.setSoundHash(sound.id, digest);
        return digest;
      } catch {
        return '';
      }
    })();
    if (own === hash) return sound;
  }
  return null;
}

/**
 * Importa desde una fuente autorizada del workspace (host https de `FUENTES_DE_SONIDO`), fuera del entorno de
 * render. La licencia de la fuente queda anotada si la persona no indica otra; una descarga fallida no deja nada.
 */
export async function importFromSource(ctx: SoundsContext & Pick<Context, 'soundSource'>, url: unknown, input: Omit<SoundInput, 'name' | 'source'> & { name?: string }): Promise<Music> {
  let address: URL | undefined;
  try {
    address = new URL(String(url));
  } catch {}
  const license = address ? ctx.config.soundSources[address.hostname.toLowerCase()] : undefined;
  if (address?.protocol !== 'https:' || license === undefined) {
    throw new InputError(`El sonido debe venir de una fuente autorizada: ${Object.keys(ctx.config.soundSources).join(', ') || 'ninguna'}.`);
  }
  let body;
  try {
    body = await ctx.soundSource(address.href);
  } catch (error) {
    throw new InputError(`No se pudo descargar el sonido: ${(error as Error).message}`, 409);
  }
  const name = input.name?.trim() || decodeURIComponent(basename(address.pathname)) || 'sonido';
  return importSound(ctx, { ...input, name, source: address.href, license: input.license || license }, body);
}

/** Sube un tema a la biblioteca, sin etiquetas: su título sale del nombre del archivo. */
export function addMusic(ctx: SoundsContext, name: string, body: ReadableStream | null): Promise<Music> {
  return importSound(ctx, { name }, body);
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
  const extra: Partial<SoundDetails> = {};
  if ('description' in body) extra.description = text(body.description, 'La descripción');
  if ('tags' in body) extra.tags = labels(body.tags);
  for (const [field, label] of [['author', 'El autor'], ['license', 'La licencia'], ['attribution', 'La atribución']] as const) {
    if (field in body) extra[field] = text(body[field], label);
  }
  if ('kind' in body) {
    if (!SOUND_KINDS.includes(body.kind as SoundKind)) throw new InputError(`El tipo de sonido es ${SOUND_KINDS.join(' o ')}.`);
    extra.kind = body.kind as SoundKind;
  }
  ctx.store.tagMusic(id, { ...tags, ...extra });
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
