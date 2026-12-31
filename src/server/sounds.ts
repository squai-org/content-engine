/**
 * La biblioteca de sonidos, compartida entre perfiles. Los efectos de fábrica viven en el workspace (llegan por
 * actualización); los temas de música y lo importado, en medios con sus etiquetas en la base.
 */
import { perfilDePieza, type PiezaContext } from './insumos.ts';
import { basename, extname } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import type { Context } from './context.ts';
import { InputError, SISTEMA_DE_VIDEO, SOUND_KINDS, type Item, type SoundDetails, type SoundImport, type SoundKind, type Music, type MusicTags, type MusicTrack, type SoundEffect, type SoundLibrary } from './domain.ts';
import { AUDIO_EXTENSIONS, mediaFolder } from './media.ts';
import type { VoiceLevels } from './render.ts';

type SoundsContext = Pick<Context, 'config' | 'store' | 'workspace'>;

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

/** Los efectos de sonido del workspace, por nombre. */
export function effects({ workspace }: Pick<Context, 'workspace'>): SoundEffect[] {
  return [...effectFiles({ workspace })].map(([name, file]) => ({ name, url: `/api/sonidos/efectos/${encodeURIComponent(file)}` }));
}

export function music(ctx: Pick<Context, 'config' | 'store'>): Music[] {
  return ctx.store.listMusic().map((track) => view(ctx, track));
}

/** Lo que se sabe de un sonido, como lo lee la persona; sin lo que nadie anotó. */
export const facts = ({ kind, description, tags, mood, bpm, duration, author, license, attribution, source }: MusicTrack): [string, string][] =>
  ([
    ['Tipo', kind === 'musica' ? 'Música' : 'Efecto'], ['Descripción', description], ['Etiquetas', tags.join(', ')], ['Ánimo', mood],
    ['BPM', bpm ? String(bpm) : ''], ['Duración', duration ? `${duration} s` : ''], ['Autor', author], ['Licencia', license], ['Atribución', attribution], ['Origen', source],
  ] as [string, string][]).filter(([, value]) => value);

export function library(ctx: SoundsContext, prefix = ''): SoundLibrary {
  return { music: music(ctx), effects: effects(ctx).map(effect => ({ ...effect, url: prefix + effect.url })), imported: imported(ctx) };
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

function found(ctx: SoundsContext, id: string): MusicTrack {
  const track = ctx.store.getMusic(id);
  if (!track) throw new InputError('No existe ese tema.', 404);
  return track;
}

function view(ctx: Pick<Context, 'config'>, track: MusicTrack): Music {
  return { ...track, url: new URL(ctx.config.publicUrl).pathname.replace(/\/$/, '') + mediaFolder(ctx.config).url(track.file) };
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

/** El enlace de una fuente autorizada, con su licencia. Lanza `InputError` si no lo es. */
export function soundSource(ctx: Pick<Context, 'config'>, url: unknown): { address: URL; license: string } {
  const address = URL.parse(String(url));
  const license = address ? ctx.config.soundSources[address.hostname.toLowerCase()] : undefined;
  if (address?.protocol !== 'https:' || license === undefined) {
    throw new InputError(`El sonido debe venir de una fuente autorizada: ${Object.keys(ctx.config.soundSources).join(', ') || 'ninguna'}.`);
  }
  return { address, license };
}

/**
 * Importa desde una fuente autorizada del workspace (host https de `FUENTES_DE_SONIDO`), fuera del entorno de
 * render. La licencia de la fuente queda anotada si la persona no indica otra; una descarga fallida no deja nada.
 */
export async function importFromSource(ctx: SoundsContext & Pick<Context, 'soundSource'>, url: unknown, input: Omit<SoundInput, 'name' | 'source'> & { name?: string }): Promise<Music> {
  const { address, license } = soundSource(ctx, url);
  let body;
  try {
    body = await ctx.soundSource(address.href);
  } catch (error) {
    throw new InputError(`No se pudo descargar el sonido: ${(error as Error).message}`, 409);
  }
  const name = input.name?.trim() || decodeURIComponent(basename(address.pathname)) || 'sonido';
  return importSound(ctx, { ...input, name, source: address.href, license: input.license || license }, body);
}

function positive(value: unknown, field: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new InputError(`${field} debe ser un número positivo.`);
  return value;
}

/** Cambia las etiquetas enviadas; el origen es un enlace http(s). */
export function tagMusic(ctx: SoundsContext, id: string, body: Record<string, unknown>): Music {
  found(ctx, id);
  const tags: Partial<MusicTags> = {};
  if ('title' in body) {
    if (typeof body.title !== 'string' || !body.title.trim()) throw new InputError('El tema necesita un título.');
    tags.title = body.title.trim();
  }
  if ('mood' in body) {
    tags.mood = text(body.mood, 'El ánimo');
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

/** El sonido, si se puede borrar: no es la música de una pieza sin publicar. */
export function removable(ctx: SoundsContext, id: string): MusicTrack {
  const track = found(ctx, id);
  const pieces = ctx.store.musicInUse(id);
  if (pieces.length) throw new InputError(`El tema es la música de ${pieces.map((title) => `«${title}»`).join(', ')}: elige otra antes de borrarlo.`, 409);
  return track;
}

/**
 * Borra un tema y su audio. No se borra el que es la música de una pieza sin publicar: su producción o su mezcla
 * lo necesitan. Las piezas ya publicadas conservan en su historial cuál fue.
 */
export function removeMusic(ctx: SoundsContext, id: string): void {
  const track = removable(ctx, id);
  ctx.store.removeMusic(id);
  mediaFolder(ctx.config).discard(track.file);
}
