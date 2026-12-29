/**
 * Preparar un archivo terminado para publicarlo desde el hilo: recibe el adjunto, los destinos, los textos y la fecha en
 * las veces que haga falta, y solo cuando a ningún destino le falta nada deja la propuesta que la persona confirma.
 * Guardar los datos nunca aprueba, programa ni publica.
 */
import { mkdirSync, statSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { assign, resume } from './assignments.ts';
import { attachmentFile } from './attachments.ts';
import * as channels from './channels.ts';
import type { Context } from './context.ts';
import { type ActionProposal, type Assignment, type ChannelId, channelId, type ChannelKey, type FinalFile, type Format, formatIn, InputError, isNetwork, type Item, type Job, NETWORK_LABEL, type Publication, type TextField } from './domain.ts';
import { IMAGE_EXTENSIONS, isWaiting, missing, STORED_AS } from './final-files.ts';
import * as lifecycle from './lifecycle.ts';
import { mediaFolder } from './media.ts';
import { requirePiece } from './pieces.ts';
import { propose } from './proposals.ts';
import { NOW, readWhen } from './scheduling.ts';

/** Qué pasa con un texto de un destino en este mensaje. */
export const TEXT_MODES = ['igual', 'dado', 'redactar', 'ninguno', 'pendiente'] as const;
type TextMode = (typeof TEXT_MODES)[number];
export const PLACES = ['', 'publicacion', 'story'] as const;

type Origin = Pick<ActionProposal, 'profile_id' | 'conversation_id' | 'message_id'>;
type Asked = { mode: TextMode; text: string };
type Destination = { key: ChannelKey; story: boolean | null; texts: Record<TextField, Asked>; request: string };
type Source = { attachment: string; name: string; path: string; extension: string };

const FIELDS = ['copy', 'first_comment'] as const;
const SPEC = { template: '', slides: [], script: '' };
const WHEN_MISSING = 'Falta cuándo sale: ahora, o qué día y a qué hora.';

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const same = (one: ChannelKey, other: ChannelKey) => channelId(one) === channelId(other);

/** El destino que nombró el agente: `perfil/red`, o solo la red si es del perfil del hilo. */
function readChannel(profile: string, value: unknown): ChannelKey {
  const [first, second] = text(value).trim().split('/');
  const key = second === undefined ? { profile_id: profile, network: first } : { profile_id: first, network: second };
  if (!key.profile_id || !isNetwork(key.network)) throw new InputError(`«${text(value)}» no es un canal: escríbelo como \`perfil/red\`, con instagram o linkedin.`);
  return { profile_id: key.profile_id, network: key.network };
}

function readText(mode: unknown, value: unknown, name: string): Asked {
  const known = TEXT_MODES.find((each) => each === mode);
  if (!known) throw new InputError(`Di qué pasa con ${name}: ${TEXT_MODES.join(', ')}.`);
  if (known === 'dado' && !text(value).trim()) throw new InputError(`Falta ${name} que dio la persona.`);
  // Lo que dio la persona se guarda tal cual, con sus saltos y espacios.
  return { mode: known, text: known === 'dado' ? text(value) : '' };
}

function readDestination(profile: string, entry: unknown): Destination {
  const input = (entry ?? {}) as Record<string, unknown>;
  const place = PLACES.find((each) => each === text(input.formato));
  if (place === undefined) throw new InputError('El formato de un destino es `publicacion` o `story`.');
  return {
    key: readChannel(profile, input.canal),
    story: place === '' ? null : place === 'story',
    texts: { copy: readText(input.copy_estado, input.copy, 'el copy'), first_comment: readText(input.comentario_estado, input.comentario, 'el primer comentario') },
    request: text(input.indicacion).trim(),
  };
}

function sourceOf(ctx: Context, profile: string, id: string): Source {
  const { folder, file, attachment } = attachmentFile(ctx, profile, id);
  const extension = STORED_AS[extname(file).toLowerCase()];
  if (!extension) throw new InputError(`«${attachment.name}» no se puede publicar como está: hace falta una imagen JPG, PNG o WebP, o un video MP4 o MOV.`);
  return { attachment: id, name: attachment.name, path: join(folder, file), extension };
}

/** Mide el archivo que se va a guardar: abrirlo es también comprobar que no está dañado. */
async function measured(ctx: Context, path: string, name: string): Promise<Pick<FinalFile, 'bytes' | 'size' | 'seconds'>> {
  const damaged = new InputError(`«${name}» no se puede abrir: puede estar dañado. Pide que lo adjunten otra vez.`);
  const { size: bytes } = statSync(path, { throwIfNoEntry: false }) ?? {};
  if (!bytes) throw damaged;
  if (IMAGE_EXTENSIONS.includes(STORED_AS[extname(path).toLowerCase()])) {
    const size = await ctx.media.imageSize(path);
    if (!size) throw damaged;
    return { bytes, size, seconds: null };
  }
  const seconds = await ctx.media.videoSeconds(path).catch(() => { throw damaged; });
  return { bytes, size: null, seconds };
}

/** Pone el archivo como versión nueva de la pieza. Lo que ya estaba aprobado deja de estarlo: era para otro archivo. */
async function place(ctx: Context, item: Item, source: Source, jpeg: boolean): Promise<Item> {
  const original = await measured(ctx, source.path, source.name);
  const extension = jpeg ? '.jpg' : source.extension;
  const asset = `${item.id}/v${item.iteration + 1}${extension}`;
  let kept = original;
  const current = ctx.store.getItem(item.id);
  if (!current) throw new InputError('La pieza ya no existe.', 404);
  reopen(ctx, item.id);
  const placed = await lifecycle.recordVersion(ctx, current, {
    copies: [],
    spec: SPEC,
    render: async (files) => {
      const target = files.path(asset);
      mkdirSync(dirname(target), { recursive: true });
      if (jpeg) {
        await ctx.media.toJpeg(source.path, target);
        kept = await measured(ctx, target, source.name);
      } else await copyFile(source.path, target);
      return [asset];
    },
  });
  if (!mediaFolder(ctx.config).has(asset)) throw new InputError('No se pudo guardar el archivo.');
  const file = placed.final_file as FinalFile;
  if (placed.status !== 'revision') ctx.store.setStatus(item.id, 'revision', null);
  ctx.store.addEvent(item.id, 'archivo', jpeg ? `${source.name}, convertido a JPG` : source.name);
  return ctx.store.updateItem(item.id, { final_file: { ...file, ...kept, attachment: source.attachment, name: source.name } });
}

/** Lo aprobado valía para lo que la persona vio: si cambia, hay que confirmarlo otra vez. */
function reopen(ctx: Context, id: string): void {
  const item = ctx.store.getItem(id);
  if (item?.status === 'aprobada' || item?.status === 'error') lifecycle.edit(ctx, id, { status: 'revision' });
}

/** El formato de cada destino. La pieza lleva el que comparten; el destino que sale distinto lleva el suyo. */
function setFormats(ctx: Context, item: Item, stories: Map<ChannelId, boolean>): Item {
  const video = !IMAGE_EXTENSIONS.includes(extname(item.assets[0] ?? ''));
  const feed: Format = video ? 'reel' : 'post';
  const publications = ctx.store.listPublications(item.id);
  const wanted = publications.map((publication): Format => {
    const now = formatIn(item, publication);
    if (lifecycle.isSent(publication)) return now;
    return stories.get(channelId(publication)) ?? now === 'story' ? 'story' : feed;
  });
  // Un destino recién sumado todavía no tiene formato que cambiar: ya nace sin aprobar.
  if (publications.some((publication, index) => publication.approved_account !== null && wanted[index] !== formatIn(item, publication))) reopen(ctx, item.id);
  const format = wanted.every((each) => each === 'story') ? 'story' : feed;
  publications.forEach((publication, index) => {
    const own = wanted[index] === format ? null : wanted[index];
    if (own !== publication.format) ctx.store.updatePublication(item.id, publication.profile_id, publication.network, { format: own });
  });
  return ctx.store.updateItem(item.id, { format, story_material: video ? 'video' : 'foto' });
}

/** Comprueba lo que pide un destino antes de guardar nada. */
function checkDestination(ctx: Context, item: Item | null, { key, story, texts }: Destination, owner: string, current: Publication | undefined): void {
  const profile = ctx.store.getProfile(owner);
  if (!profile) throw new InputError('El perfil ya no existe.', 404);
  const where = `${ctx.store.getProfile(key.profile_id)?.name ?? key.profile_id} en ${NETWORK_LABEL[key.network]}`;
  const asStory = story ?? (current && item ? formatIn(item, current) === 'story' : false);
  if (current && lifecycle.isSent(current)) throw new InputError(`${where} ya salió: no cambia.`, 409);
  if (asStory && key.network === 'linkedin') throw new InputError(`${where} no publica stories. Pregunta si sale como publicación o si se quita ese destino.`);
  // Un destino nuevo necesita su cuenta conectada; de uno que ya estaba, la tarjeta dice si se desconectó.
  const refused = current ? null : channels.refusal(ctx, profile, key, asStory ? 'story' : 'post');
  if (refused) throw new InputError(`${where}: ${refused} Conéctala con la persona o quita ese destino.`, 409);
  if (!asStory) return;
  if (FIELDS.some((field) => ['dado', 'redactar', 'pendiente'].includes(texts[field].mode))) {
    throw new InputError(`${where}: una story sale solo con la imagen o el video, sin copy ni primer comentario. Explícaselo a la persona y pregunta si sale sin ese texto o como publicación.`);
  }
  if (FIELDS.some((field) => texts[field].mode === 'igual' && current?.[field].trim())) {
    throw new InputError(`${where} ya tiene texto y una story sale sin él. Pregunta si lo quita; si acepta, usa \`ninguno\`.`);
  }
}

/** Guarda los textos de un destino y devuelve lo que hay que escribir. */
function saveTexts(ctx: Context, id: string, { key, texts, request }: Destination): TextField[] {
  const read = () => ctx.store.listPublications(id).find((entry) => same(entry, key)) as Publication;
  const before = read();
  const next = { copy: before.copy, first_comment: before.first_comment };
  for (const field of FIELDS) {
    if (texts[field].mode === 'dado') next[field] = texts[field].text;
    if (texts[field].mode === 'ninguno') next[field] = '';
  }
  const item = ctx.store.getItem(id) as Item;
  const story = formatIn(item, before) === 'story';
  const decided = texts.copy.mode === 'dado' || texts.copy.mode === 'ninguno';
  if (next.copy !== before.copy || next.first_comment !== before.first_comment || (decided && before.copy_version === null && !story)) {
    lifecycle.writeCopy(ctx, id, key, next, { author: 'persona', request, assignment_id: null });
  }
  const file = item.final_file as FinalFile;
  const channel = channelId(key);
  const after = read();
  const open = FIELDS.filter((field) => {
    const { mode } = texts[field];
    if (story || mode === 'dado' || mode === 'ninguno') return false;
    // El copy de un destino nuevo falta hasta que la persona diga otra cosa.
    return mode === 'redactar' || mode === 'pendiente' || isWaiting(file, before, field) || (field === 'copy' && after.copy_version === null);
  });
  const waiting = [...file.waiting.filter((entry) => entry.channel !== channel), ...open.map((field) => ({ channel, field, was: after[field] }))];
  ctx.store.updateItem(id, { final_file: { ...file, waiting } });
  // Lo que se va a escribir otra vez no puede salir mientras tanto con el texto anterior.
  if (open.length && before.approved_account !== null) reopen(ctx, id);
  return FIELDS.filter((field) => texts[field].mode === 'redactar');
}

/** Encarga los textos que la persona dejó en manos del agente. Un encargo sin terminar del mismo destino se retoma. */
function draft(ctx: Context, origin: Origin, id: string, { key, request }: Destination, fields: TextField[]): Assignment {
  const publication = ctx.store.listPublications(id).find((entry) => same(entry, key)) as Publication;
  const earlier = ctx.store.coordination.assignments(origin.conversation_id).filter(({ kind, status, target }) =>
    kind === 'copy' && status !== 'hecho' && target?.item_id === id && same(target, key) && target.fields?.join() === fields.join()).at(-1);
  if (earlier) return resume(ctx, earlier, request);
  const where = `${ctx.store.getProfile(key.profile_id)?.name ?? key.profile_id} en ${NETWORK_LABEL[key.network]}`;
  return assign(ctx, origin, 'copy', {
    brief: [`${fields.map((field) => (field === 'copy' ? 'Copy' : 'Primer comentario')).join(' y ')} para ${where}.`, request].filter(Boolean).join(' '),
    refs: [],
    target: { item_id: id, ...key, number: 0, working: publication.copy_version, fields },
  });
}

/** Si queda algo por confirmar de la pieza: ni lo ya aprobado ni lo que salió se vuelve a ofrecer. */
const confirmable = (ctx: Context, item: Item): boolean => {
  const pending = ctx.store.listPublications(item.id).filter((publication) => !lifecycle.isSent(publication));
  return pending.length > 0 && (item.status !== 'aprobada' || pending.some(({ withdrawn }) => withdrawn) || !!item.final_file?.when);
};

/** Deja la única tarjeta por confirmar, si ya no falta nada; si no, dice qué falta. */
function offer(ctx: Context, origin: Origin, item: Item): { proposal: ActionProposal | null; problems: string[] } {
  const when = item.final_file?.when ?? '';
  const problems = [...missing(ctx, item), ...(when || item.scheduled_at ? [] : [WHEN_MISSING])];
  if (problems.length || !confirmable(ctx, item)) return { proposal: null, problems };
  try {
    return { proposal: propose(ctx, origin, 'publicar', { pieza: item.id, cuando: when }), problems };
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    // Lo único que puede fallar aquí es la hora, que venció mientras se completaba lo demás.
    return { proposal: null, problems: [`${error.message} Pregunta otra.`] };
  }
}

export type Preparation = { pieza: string; titulo: string; falta: string[]; encargos: { encargo: string; estado: string }[]; propuesta: string | null };

/** Crea o completa la pieza con lo que se sabe hasta ahora. Repetir el mismo pedido no la duplica. */
export async function prepareFile(ctx: Context, origin: Origin, input: Record<string, unknown>): Promise<Preparation> {
  const { profile_id: owner, conversation_id } = origin;
  const attachment = text(input.adjunto).trim();
  if (attachment && !ctx.store.conversations.hasAttachment(conversation_id, attachment)) throw new InputError('Ese archivo no se envió en este hilo. Pide que lo adjunten aquí; no uses otro en su lugar.');
  const source = attachment ? sourceOf(ctx, owner, attachment) : null;
  const destinations = list(input.destinos).map((entry) => readDestination(owner, entry));
  const removed = list(input.quitar).map((entry) => readChannel(owner, entry));
  if (new Set([...destinations.map(({ key }) => key), ...removed].map(channelId)).size !== destinations.length + removed.length) throw new InputError('Hay un destino repetido.');
  const known = text(input.pieza).trim() ? requirePiece(ctx, owner, text(input.pieza).trim()) : alreadyOpen(ctx, origin, attachment, destinations);
  if (known && !known.final_file) throw new InputError(`«${known.title}» no es un archivo terminado: usa \`proponer_publicacion\`.`, 409);
  if (known && !lifecycle.allowed(known).content) throw new InputError(`«${known.title}» ya no se puede cambiar: está en ${known.status}.`, 409);
  if (!known && !source) throw new InputError('Falta el archivo. Pide que lo adjunten; no uses otra pieza en su lugar.');
  const title = known?.title || text(input.titulo).trim() || (source as Source).name;

  const now = known ? ctx.store.listPublications(known.id) : [];
  for (const destination of destinations) checkDestination(ctx, known, destination, owner, now.find((entry) => same(entry, destination.key)));
  for (const key of removed) if (!now.some((entry) => same(entry, key))) throw new InputError(`La pieza no sale en ${channelId(key)}.`, 404);
  if (!now.some((entry) => !removed.some((key) => same(entry, key))) && !destinations.length) throw new InputError('Falta dónde sale: pregunta en qué red. No lo supongas.');
  const when = text(input.cuando).trim();
  // Una hora vencida, imposible o a medias se resuelve ahora; nunca se vuelve un envío inmediato.
  if (when && when !== NOW) readWhen(ctx, known ?? ({ scheduled_at: null } as Item), when);

  const jpeg = input.convertir_a_jpg === true;
  const base = source ?? sourceOf(ctx, owner, (known?.final_file as FinalFile).attachment);
  if (jpeg && !IMAGE_EXTENSIONS.includes(base.extension)) throw new InputError('Solo una imagen se convierte a JPG. Para un video, pide el archivo en el formato que hace falta.');
  const replaced = !!known && !!source && source.attachment !== known.final_file?.attachment;

  let item = known ?? newPiece(ctx, origin, title, destinations.map(({ key }) => key), base, when);
  try {
    if (item.iteration === 0 || replaced || (jpeg && extname(item.assets[0] ?? '') !== '.jpg')) item = await place(ctx, item, base, jpeg && base.extension !== '.jpg');
  } catch (error) {
    // Sin archivo no hay pieza: la que se acaba de abrir no se queda a medias.
    if (!known) await lifecycle.remove(ctx, item.id);
    throw error;
  }
  const { id } = item;
  for (const { key, story } of destinations) lifecycle.activateChannel(ctx, id, key.profile_id, key.network, story ? 'story' : 'post');
  for (const key of removed) lifecycle.deactivateChannel(ctx, id, key.profile_id, key.network);
  if (removed.length) {
    const file = ctx.store.getItem(id)?.final_file as FinalFile;
    ctx.store.updateItem(id, { final_file: { ...file, waiting: file.waiting.filter(({ channel }) => !removed.some((key) => channelId(key) === channel)) } });
  }
  // Un destino nuevo sin formato sale como publicación; uno que ya estaba sigue como estaba.
  setFormats(ctx, item, new Map(destinations.flatMap(({ key, story }) => (story === null && now.some((entry) => same(entry, key)) ? [] : [[channelId(key), story ?? false] as const]))));
  if (when) ctx.store.updateItem(id, { final_file: { ...(ctx.store.getItem(id)?.final_file as FinalFile), when } });
  const drafts = destinations.flatMap((destination) => {
    const fields = saveTexts(ctx, id, destination);
    return fields.length ? [draft(ctx, origin, id, destination, fields)] : [];
  });
  const { proposal, problems } = offer(ctx, origin, ctx.store.getItem(id) as Item);
  return { pieza: id, titulo: title, falta: problems, encargos: drafts.map((each) => ({ encargo: each.id, estado: each.status })), propuesta: proposal?.id ?? null };
}

/**
 * La pieza que este hilo ya abrió con ese archivo para alguno de esos destinos y todavía se puede cambiar: un turno
 * cortado se repite entero. El mismo archivo para otra red es otra pieza: puede salir en otra fecha.
 */
const alreadyOpen = (ctx: Context, { profile_id, conversation_id }: Origin, attachment: string, destinations: Destination[]): Item | null =>
  ctx.store.listItems().find((item) =>
    item.conversation_id === conversation_id && item.profile_id === profile_id && item.final_file?.attachment === attachment && lifecycle.allowed(item).content &&
    ctx.store.listPublications(item.id).some((entry) => destinations.some(({ key }) => same(entry, key)))) ?? null;

/** La pieza de un archivo, marcada desde el primer momento: ninguna automatización la toma por una idea. */
function newPiece(ctx: Context, { profile_id, conversation_id, message_id }: Origin, title: string, keys: ChannelKey[], source: Source, when: string): Item {
  const { id } = ctx.store.createItem({ title, profile_id, conversation_id, message_id }, keys);
  return ctx.store.updateItem(id, { final_file: { attachment: source.attachment, name: source.name, bytes: 0, size: null, seconds: null, when: when || null, waiting: [] } });
}

/** Al terminar un texto de un archivo terminado, ofrece la tarjeta si era lo último que faltaba. Repetirlo no la duplica. */
export function offerWhenReady(ctx: Context, job: Job): void {
  const { coordination, conversations } = ctx.store;
  const assignment = coordination.assignmentOfJob(job.id);
  const item = assignment?.status === 'hecho' && assignment.target ? ctx.store.getItem(assignment.target.item_id) : null;
  if (!assignment || !item?.final_file) return;
  // La tarjeta va con lo último que se habló en el hilo.
  const message_id = conversations.messages(assignment.conversation_id).filter(({ author }) => author === 'persona').at(-1)?.id ?? assignment.message_id;
  const { proposal, problems } = offer(ctx, { ...assignment, message_id }, item);
  // Lo que todavía escribe otro encargo lo dirá el suyo.
  if (!proposal && problems.length && !coordination.textsInProgress(item.id).length) coordination.addNote(assignment.id, problems.join(' '));
}
