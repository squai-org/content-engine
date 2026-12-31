/** Los sonidos de la Biblioteca desde el chat: guardar un audio adjunto o de una fuente autorizada, corregir sus datos y borrarlo. */
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { attachmentFile } from './attachments.ts';
import type { Context } from './context.ts';
import { InputError, type Music, type MusicTrack, SOUND_KINDS, type SoundKind } from './domain.ts';
import type { ActionKind } from './proposals.ts';
import { importFromSource, importSound, removable, removeMusic, soundDetails, soundSource, tagMusic } from './sounds.ts';

/** Los datos de un sonido como los nombra la herramienta, con su nombre en la Biblioteca y cómo se leen en la tarjeta. */
const FIELDS = {
  titulo: ['title', 'Título'],
  descripcion: ['description', 'Descripción'],
  etiquetas: ['tags', 'Etiquetas'],
  animo: ['mood', 'Ánimo'],
  bpm: ['bpm', 'BPM'],
  duracion: ['duration', 'Duración'],
  autor: ['author', 'Autor'],
  licencia: ['license', 'Licencia'],
  atribucion: ['attribution', 'Atribución'],
  origen: ['source', 'Origen'],
} as const;
/** Un dato en null, vacío o sin elementos se quita. */
type Data = Record<string, string | number | string[] | null>;
/** Lo que se puede quitar: un sonido siempre tiene título. */
export const REMOVABLE = Object.keys(FIELDS).filter((name) => name !== 'titulo');
const KIND_NAME: Record<SoundKind, string> = { musica: 'música', efecto: 'efecto' };
type Payload =
  | { type: 'save'; profile: string; attachment: string; url: string; kind: SoundKind; data: Data }
  | { type: 'edit'; sound: string; data: Data }
  | { type: 'remove'; sound: string };

const SHARED = 'Los sonidos son de todos los perfiles.';

/** Solo lo que se dijo: un dato vacío queda como estaba, y el que se nombra en `quitar` se borra. */
function dataOf(input: Record<string, unknown>): { data: Data; lines: string[] } {
  const said = Object.entries(FIELDS).flatMap(([name, [field, label]]) => {
    const value = Array.isArray(input[name]) ? (input[name] as unknown[]).map(String) : typeof input[name] === 'string' ? (input[name] as string).trim() : Number(input[name]) || '';
    return value === '' || (Array.isArray(value) && !value.length) ? [] : [{ field, label, value }];
  });
  const gone = (Array.isArray(input.quitar) ? input.quitar : []).map((name) => {
    if (!REMOVABLE.includes(String(name))) throw new InputError(`Se puede quitar: ${REMOVABLE.join(', ')}.`);
    const [field, label] = FIELDS[name as keyof typeof FIELDS];
    if (said.some((each) => each.field === field)) throw new InputError(`Cambia o quita «${label}»: son dos cosas distintas.`);
    return { field, label, value: field === 'tags' ? [] : field === 'bpm' || field === 'duration' ? null : '' };
  });
  return {
    data: Object.fromEntries([...said, ...gone].map(({ field, value }) => [field, value])),
    lines: [...said.map(({ label, value }) => `${label}: ${Array.isArray(value) ? value.join(', ') : value}`), ...gone.map(({ label }) => `${label}: se quita`)],
  };
}

function trackOf(ctx: Context, asked: unknown): MusicTrack {
  const track = ctx.store.getMusic(String(asked ?? '').trim().replace(/^recursos:sound\//, ''));
  if (!track) throw new InputError('No existe ese sonido. Usa el id que devuelven `buscar` y `abrir`.', 404);
  return track;
}

export const changeSound: ActionKind<Payload> = {
  prepare(ctx, profile, input) {
    const { accion, sonido, adjunto, enlace, tipo } = input;
    const { data, lines } = dataOf(input);
    const kind = SOUND_KINDS.find((each) => each === tipo);
    if (accion === 'guardar') {
      if (!kind) throw new InputError(`El tipo de sonido es ${SOUND_KINDS.join(' o ')}.`);
      const url = typeof enlace === 'string' ? enlace.trim() : '';
      if (!adjunto === !url) throw new InputError('Un sonido se guarda desde un audio adjunto o desde un enlace: indica uno de los dos.');
      const attachment = adjunto ? attachmentFile(ctx, profile, String(adjunto)).attachment : null;
      if (attachment && !attachment.mime.startsWith('audio/')) throw new InputError(`«${attachment.name}» no es un audio.`);
      const source = attachment ? null : soundSource(ctx, url);
      soundDetails({ ...data, kind, name: attachment?.name ?? source?.name ?? '' });
      return {
        payload: { type: 'save', profile, attachment: attachment?.id ?? '', url: source?.address.href ?? '', kind, data },
        target: `sonido:${attachment?.id ?? url}`,
        summary: {
          title: `Guardar «${attachment?.name ?? data.title ?? source?.address.hostname}» en los sonidos`,
          detail: [SHARED, `Tipo: ${KIND_NAME[kind]}`, ...(source ? [`Enlace: ${source.address.href}`, ...(data.license ? [] : [`Licencia: ${source.license}`])] : []), ...lines].join('\n'),
          short: `${KIND_NAME[kind][0].toUpperCase()}${KIND_NAME[kind].slice(1)} para todos los perfiles.`,
          confirm: 'Guardar en la Biblioteca',
        },
      };
    }
    const track = trackOf(ctx, sonido);
    if (accion === 'corregir') {
      if (kind && kind !== track.kind) {
        data.kind = kind;
        lines.unshift(`Tipo: ${KIND_NAME[kind]}`);
      }
      if (!lines.length) throw new InputError('Falta decir qué dato cambia.');
      soundDetails({ ...data, name: track.file });
      return {
        payload: { type: 'edit', sound: track.id, data },
        target: `sonido:${track.id}`,
        summary: { title: `Corregir los datos de «${track.title}»`, detail: [SHARED, ...lines, 'Lo demás queda igual.'].join('\n'), short: lines.join(' · '), confirm: 'Corregir' },
      };
    }
    if (accion !== 'borrar') throw new InputError('La acción es `guardar`, `corregir` o `borrar`.');
    removable(ctx, track.id);
    return {
      payload: { type: 'remove', sound: track.id },
      target: `sonido:${track.id}`,
      summary: {
        title: `Borrar «${track.title}» de los sonidos`,
        detail: `${SHARED}\nSe borra el audio y no se puede recuperar. Las piezas publicadas conservan cuál usaron.`,
        short: 'Se borra para todos los perfiles y no se puede recuperar.',
        confirm: 'Borrar',
      },
    };
  },
  version(ctx, _profile, payload) {
    if (payload.type === 'save') return null;
    const track = ctx.store.getMusic(payload.sound);
    return track && JSON.stringify(track);
  },
  attachments: (payload) => (payload.type === 'save' && payload.attachment ? [payload.attachment] : []),
  standing(ctx, _profile, payload, { resource_id }) {
    if (payload.type === 'remove') return 'vigente';
    return ctx.store.getMusic(payload.type === 'save' ? resource_id ?? '' : payload.sound) ? 'vigente' : 'retirada';
  },
  async run(ctx, payload) {
    if (payload.type === 'remove') {
      const { title } = trackOf(ctx, payload.sound);
      removeMusic(ctx, payload.sound);
      return `«${title}» se borró de los sonidos.`;
    }
    if (payload.type === 'edit') return `Los datos de «${tagMusic(ctx, payload.sound, payload.data).title}» quedaron corregidos.`;
    const { profile, attachment: id, url, kind, data } = payload;
    const saved = ({ id, title }: Music) => ({ outcome: `«${title}» ya está en los sonidos.`, resource_id: id });
    if (url) return saved(await importFromSource(ctx, url, { ...data, kind }));
    const { folder, file, attachment } = attachmentFile(ctx, profile, id);
    const audio = Readable.toWeb(createReadStream(join(folder, file))) as ReadableStream;
    return saved(await importSound(ctx, { ...data, kind, name: attachment.name }, audio));
  },
};
