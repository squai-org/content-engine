/**
 * El video que grabó la persona para un reel o una story, desde el chat: un adjunto del hilo pasa a ser la grabación de una
 * pieza que ya existe, con su guion aprobado o por aprobar, o de una nueva. También empieza una por grabar. Nada se graba en la pieza sin que ella confirme
 * cuál es el video: un adjunto también puede ser una referencia o un archivo terminado.
 */
import { createReadStream } from 'node:fs';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { attachmentFile } from './attachments.ts';
import { requireCited, withCitedNames } from './citas.ts';
import type { Context } from './context.ts';
import { InputError, isSent, isUnresolved, type Item, recordsVideo } from './domain.ts';
import { hashFile } from './insumos.ts';
import * as lifecycle from './lifecycle.ts';
import { FOOTAGE_EXTENSIONS, mediaFolder } from './media.ts';
import { ownPiece, requirePiece } from './pieces.ts';
import * as profiles from './profiles.ts';
import type { ActionKind } from './proposals.ts';

export const RECORDED_FORMATS = ['reel', 'story'] as const;
type Format = (typeof RECORDED_FORMATS)[number];
type Payload = { profile: string; item: string | null; attachment: string | null; format: Format; title: string; brief: string };

const KIND: Record<Format, string> = { reel: 'reel', story: 'story de video' };
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const lines = (...all: (string | false)[]) => all.filter(Boolean).join('\n');

function recordingOf(ctx: Context, profile: string, id: string) {
  const { folder, file, attachment } = attachmentFile(ctx, profile, id);
  const extension = extname(file).toLowerCase();
  if (!FOOTAGE_EXTENSIONS.includes(extension)) throw new InputError(`«${attachment.name}» no es un video: usa ${FOOTAGE_EXTENSIONS.join(', ')}.`);
  const path = join(folder, file);
  return { name: attachment.name, extension, path, body: () => Readable.toWeb(createReadStream(path)) as ReadableStream };
}

/** Las piezas del perfil que ya llevan esa grabación, aunque haya llegado con otro nombre. */
function madeWith(ctx: Context, profile: string, path: string): Item[] {
  const media = mediaFolder(ctx.config);
  const recorded = ctx.store.listItems().filter((item) => item.profile_id === profile && recordsVideo(item) && item.footage);
  if (!recorded.length) return [];
  const print = hashFile(path);
  return recorded.filter((item) => media.recordingPrint(item.id, item.footage) === print);
}

/** Los estados en que la pieza todavía puede cambiar de grabación. Una aprobada para publicar o ya enviada, no. */
function requireOpen(ctx: Context, item: Item): void {
  if (item.final_file) throw new InputError(lifecycle.FINAL, 409);
  if (!recordsVideo(item)) {
    throw new InputError(`«${item.title}» no se hace con un video grabado: es ${item.format === 'story' ? 'una story de foto' : `un ${item.format}`}. Su formato no cambia por el adjunto.`, 409);
  }
  const sending = item.status === 'error' && ctx.store.listPublications(item.id).some((publication) => isSent(publication) || isUnresolved(publication));
  if (sending || !['idea', 'preproduccion', 'esperando-material', 'produciendo', 'revision', 'error'].includes(item.status)) {
    throw new InputError(`«${item.title}» no puede cambiar su grabación ahora: está en ${item.status}.`, 409);
  }
}

const PROPOSES = 'El guion y la propuesta se escriben a partir de ella. Los apruebas en este hilo antes de producir el video.';
const TO_RECORD = 'Se escriben el guion y la propuesta. Los apruebas en este hilo y ahí mismo subes tu grabación, antes o después de aprobar.';

/** Qué pasa al confirmarla, según lo que la persona ya aprobó. */
function effect(ctx: Context, item: Item): string {
  if (item.status === 'esperando-material') return 'Es lo único que faltaba: el video se empieza a producir con lo que ya aprobaste.';
  if (item.iteration > 0) return 'El video se produce otra vez con esta grabación y lo que ya aprobaste.';
  if (!lifecycle.preproducing(item)) return 'El video se produce con esta grabación y lo que ya aprobaste.';
  return item.spec && !lifecycle.busy(ctx, item.id)
    ? 'El guion y la propuesta quedan como están. Al aprobarlos, el video se compone sobre ella.'
    : PROPOSES;
}

export const useRecording: ActionKind<Payload> = {
  tracksPiece: true,
  prepare(ctx, profile, input) {
    const [attachment, brief] = [text(input.adjunto), text(input.encargo)];
    const item = text(input.pieza) ? requirePiece(ctx, profile, text(input.pieza)) : null;
    if (item) requireOpen(ctx, item);
    const recording = attachment ? recordingOf(ctx, profile, attachment) : null;
    const repeated = recording ? madeWith(ctx, profile, recording.path) : [];
    if (item) {
      if (!recording) throw new InputError('Falta el id del adjunto con la grabación. Si todavía no grabó, la pieza se prepara con `proponer_produccion`.');
      if (!lifecycle.stalled(ctx, item) && repeated.some(({ id }) => id === item.id)) {
        throw new InputError(`«${item.title}» ya tiene esa grabación.`, 409);
      }
      if (brief) throw new InputError('El encargo es para una pieza nueva: el cambio en una que ya existe se pide con `proponer_ajuste`.');
      return {
        payload: { profile, item: item.id, attachment, format: item.format as Format, title: item.title, brief: '' },
        target: item.id,
        item_id: item.id,
        summary: { title: `Usar «${recording.name}» como grabación de «${item.title}»`, detail: effect(ctx, item), confirm: 'Usar esta grabación' },
      };
    }
    const format = RECORDED_FORMATS.find((each) => each === input.formato);
    if (!format) throw new InputError(`Una pieza nueva lleva \`formato\`: ${RECORDED_FORMATS.join(' o ')}. Si no quedó claro, pregunta cuál.`);
    const title = text(input.titulo);
    if (!title) throw new InputError('Falta `titulo`: unas palabras para reconocer la pieza. No se publica.');
    const owner = profiles.owner(ctx, profile);
    profiles.channels(ctx, owner, undefined, format);
    requireCited(ctx, profile, brief);
    return {
      payload: { profile, item: null, attachment: attachment || null, format, title, brief },
      target: `grabacion:${title.toLowerCase()}`,
      summary: {
        title: `Hacer ${format === 'story' ? 'la' : 'el'} ${KIND[format]} «${title}»`,
        detail: lines(
          recording ? `Grabación: ${recording.name}` : 'Grabación: por hacer',
          repeated.length > 0 && `Ya hay una pieza con esta grabación: ${repeated.map((each) => `«${each.title}»`).join(', ')}.`,
          format === 'story' && `Sale como story de ${owner.name} en Instagram.`,
          withCitedNames(ctx, profile, brief),
          recording ? PROPOSES : TO_RECORD,
        ),
        short: lines(withCitedNames(ctx, profile, brief), recording ? `Grabación: ${recording.name}` : 'Grabación: por hacer', repeated.length > 0 && 'Ya hay una pieza con esta grabación.'),
        confirm: format === 'story' ? 'Hacer la story' : 'Hacer el reel',
      },
    };
  },
  // La persona decide qué grabación lleva la pieza. Que mientras tanto se escriba, se apruebe o se empiece a producir no
  // cambia esa decisión; otra grabación o una versión nueva del video, sí.
  version(ctx, profile, { item: id }) {
    const item = id ? ownPiece(ctx, profile, id) : null;
    return item && JSON.stringify([item.iteration, item.format, mediaFolder(ctx.config).recordingPrint(item.id, item.footage)]);
  },
  async validate(ctx, { profile, attachment }) {
    if (!attachment) return;
    const { name, path } = recordingOf(ctx, profile, attachment);
    const readable = await ctx.media.frameRate(path).then((rate) => /[1-9]/.test(rate), () => false);
    if (!readable) throw new InputError(`«${name}» no se puede abrir como video: puede estar dañado. Adjúntalo otra vez.`);
  },
  async run(ctx, { profile, item: id, attachment, format, title, brief }, proposal) {
    requireCited(ctx, profile, brief);
    const recording = attachment ? recordingOf(ctx, profile, attachment) : null;
    const media = mediaFolder(ctx.config);
    if (!id) {
      const origin = ctx.store.coordination.proposal(profile, proposal);
      const created = await lifecycle.createRecorded(ctx, {
        title, message: brief, format, story_material: 'video', profile_id: profile, conversation_id: origin?.conversation_id, message_id: origin?.message_id,
      }, profiles.channels(ctx, profiles.owner(ctx, profile), undefined, format), recording && ((item) => media.saveFootage(item, recording.extension, recording.body())));
      return { outcome: lifecycle.WRITING, item_id: created.id };
    }
    if (!recording) throw new InputError('Falta la grabación.');
    const before = requirePiece(ctx, profile, id);
    requireOpen(ctx, before);
    // Si va a escribirse o producirse con ella, se comprueba antes de reemplazar la anterior.
    if (!before.spec || !lifecycle.preproducing(before)) lifecycle.requireVideoSkills(ctx, before);
    const item = await lifecycle.replaceFootage(ctx, id, () => media.stageFootage(id, recording.extension, recording.body()));
    if (!lifecycle.busy(ctx, id)) return 'La grabación quedó en la pieza.';
    return lifecycle.preproducing(item) ? lifecycle.WRITING : 'La producción está en marcha con esta grabación.';
  },
};
