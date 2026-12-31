/**
 * Preparar un archivo terminado para publicarlo desde el hilo: recibe el adjunto, los destinos, los textos y la fecha en
 * las veces que haga falta, y solo cuando a ningún destino le falta nada deja la propuesta que la persona confirma.
 * Guardar los datos nunca aprueba, programa ni publica.
 */
import { mkdirSync, statSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { assign, cancel, requireRoom, resume } from './assignments.ts';
import { attachmentFile } from './attachments.ts';
import * as channels from './channels.ts';
import type { Context } from './context.ts';
import { type ActionProposal, type Assignment, type ChannelId, channelId, type ChannelKey, type FinalFile, type Format, formatIn, InputError, isVideo, type Item, type Job, type Network, NETWORK_LABEL, type Publication, sentNotice, type TextField } from './domain.ts';
import { isWaiting, missing, needsJpeg, STORED_AS, TEXT_FIELDS, textNames, updateFile } from './final-files.ts';
import * as lifecycle from './lifecycle.ts';
import { mediaFolder } from './media.ts';
import { inspect } from './output-review.ts';
import { requirePiece } from './pieces.ts';
import { propose } from './proposals.ts';
import { NOW, readWhen } from './scheduling.ts';

/** Qué pasa con un texto de un destino en este mensaje. */
export const TEXT_MODES = ['igual', 'dado', 'redactar', 'ninguno', 'pendiente'] as const;
type TextMode = (typeof TEXT_MODES)[number];
export const PLACES = ['', 'feed', 'story'] as const;

type Origin = Pick<ActionProposal, 'profile_id' | 'conversation_id' | 'message_id'>;
type Asked = { mode: TextMode; text: string };
type Destination = { key: ChannelKey; story: boolean | null; texts: Record<TextField, Asked>; request: string };
type Source = { attachment: string; name: string; path: string; extension: string };

const SPEC = { template: '', slides: [], script: '' };
const WHEN_MISSING = 'Falta cuándo sale: ahora, o qué día y a qué hora.';

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const same = (one: ChannelKey, other: ChannelKey) => channelId(one) === channelId(other);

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
  if (place === undefined) throw new InputError('El formato de un destino es `feed` o `story`.');
  return {
    key: channels.readChannel(profile, input.canal),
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
async function measured(ctx: Context, path: string, name: string): Promise<Pick<FinalFile, 'bytes' | 'size' | 'seconds' | 'video'>> {
  const damaged = new InputError(`«${name}» no se puede abrir: puede estar dañado. Pide que lo adjunten otra vez.`);
  const { size: bytes } = statSync(path, { throwIfNoEntry: false }) ?? {};
  if (!bytes) throw damaged;
  if (!isVideo(STORED_AS[extname(path).toLowerCase()])) {
    const size = await ctx.media.imageSize(path);
    if (!size) throw damaged;
    return { bytes, size, seconds: null };
  }
  const { seconds, ...video } = await ctx.media.videoFacts(path).catch((error: Error) => {
    ctx.log.error('archivo', error.message);
    throw damaged;
  });
  return { bytes, size: null, seconds, video };
}

/** Pone el archivo como versión nueva de la pieza. Lo que ya estaba aprobado deja de estarlo: era para otro archivo. */
async function place(ctx: Context, item: Item, source: Source): Promise<Item> {
  const kept = await measured(ctx, source.path, source.name);
  const asset = `${item.id}/v${item.iteration + 1}${source.extension}`;
  const current = ctx.store.getItem(item.id);
  if (!current) throw new InputError('La pieza ya no existe.', 404);
  if (current.status === 'aprobada' || current.status === 'error') lifecycle.edit(ctx, item.id, { status: 'revision' });
  const placed = await lifecycle.recordVersion(ctx, current, {
    copies: [],
    spec: SPEC,
    render: async (files) => {
      const target = files.path(asset);
      mkdirSync(dirname(target), { recursive: true });
      await copyFile(source.path, target);
      return [asset];
    },
  });
  if (!mediaFolder(ctx.config).has(asset)) throw new InputError('No se pudo guardar el archivo.');
  if (placed.status !== 'revision') ctx.store.setStatus(item.id, 'revision', null);
  ctx.store.addEvent(item.id, 'archivo', source.name);
  const updated = updateFile(ctx, item.id, { video: undefined, ...kept, jpeg: undefined, versions: undefined, making: undefined, attachment: source.attachment, name: source.name });
  // Medir espera: hasta aquí la pieza ya dice todo lo del archivo nuevo, y nadie confirma con los datos del de antes.
  await inspect(ctx, item.id);
  return ctx.store.getItem(item.id) ?? updated;
}

/**
 * Deja lista la copia en JPG de la imagen si alguna de esas redes no recibe el original, que queda como llegó. Los
 * destinos que sí lo reciben no cambian, así que sumar o quitar una red no toca lo que ya se confirmó en otra.
 */
export async function convertFor(ctx: Context, id: string, networks: Network[]): Promise<void> {
  const item = ctx.store.getItem(id);
  const [original] = item?.assets ?? [];
  const network = networks.find((each) => original && needsJpeg(each, original));
  if (!item?.final_file || !network || item.final_file.jpeg || !lifecycle.allowed(item).content) return;
  const { name } = item.final_file;
  const media = mediaFolder(ctx.config);
  const asset = `${id}/v${item.iteration}.jpg`;
  try {
    await ctx.media.toJpeg(media.path(original), media.path(asset));
  } catch (error) {
    ctx.log.error('archivo', `No se pudo convertir «${name}» a JPG: ${String(error)}`, { item_id: id });
    throw new InputError(`«${name}» no se pudo convertir a JPG, y ${NETWORK_LABEL[network]} no recibe el original. Inténtalo otra vez o adjunta un JPG.`);
  }
  if (ctx.store.getItem(id)?.assets[0] !== original) throw new InputError('El archivo cambió mientras se convertía. Inténtalo otra vez.', 409);
  updateFile(ctx, id, { jpeg: { asset, bytes: statSync(media.path(asset)).size } });
  ctx.store.addEvent(id, 'archivo', `${name}, con copia en JPG para ${NETWORK_LABEL[network]}`);
}

/** Lo que se está escribiendo sobre el archivo anterior empieza otra vez con el nuevo. */
async function rewrite(ctx: Context, id: string): Promise<void> {
  for (const { profile_id, id: assignment } of ctx.store.coordination.textsInProgress(id)) {
    await cancel(ctx, profile_id, assignment);
    const stopped = ctx.store.coordination.assignment(profile_id, assignment);
    if (stopped && stopped.status !== 'hecho') resume(ctx, stopped);
  }
}

/** El formato de cada destino. La pieza lleva el que comparten; el destino que sale distinto lleva el suyo. */
function setFormats(ctx: Context, item: Item, stories: Map<ChannelId, boolean>): Item {
  const video = isVideo(item.assets[0] ?? '');
  const feed: Format = video ? 'reel' : 'post';
  const publications = ctx.store.listPublications(item.id);
  const wanted = publications.map((publication): Format => {
    const now = formatIn(item, publication);
    if (lifecycle.isSent(publication)) return now;
    return stories.get(channelId(publication)) ?? now === 'story' ? 'story' : feed;
  });
  publications.forEach((publication, index) => {
    if (wanted[index] !== formatIn(item, publication)) lifecycle.withdraw(ctx, item.id, publication, 'Cambió su formato y perdió su aprobación.');
  });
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
  const where = channels.where(ctx, key);
  const asStory = story ?? (current && item ? formatIn(item, current) === 'story' : false);
  if (current && lifecycle.isSent(current)) throw new InputError(`${where} ${sentNotice(current)}: no cambia.`, 409);
  if (asStory && key.network === 'linkedin') throw new InputError(`${where} no publica stories.`);
  // Un destino nuevo necesita su cuenta conectada; de uno que ya estaba, la tarjeta dice si se desconectó.
  const refused = current ? null : channels.refusal(ctx, profile, key, asStory ? 'story' : 'post');
  if (refused) throw new InputError(`${where}: ${refused}`, 409);
  if (!asStory) return;
  if (TEXT_FIELDS.some((field) => ['dado', 'redactar', 'pendiente'].includes(texts[field].mode))) {
    throw new InputError(`${where}: una story sale solo con la imagen o el video, sin copy ni primer comentario.`);
  }
  if (TEXT_FIELDS.some((field) => texts[field].mode === 'igual' && current?.[field].trim())) {
    throw new InputError(`${where} ya tiene texto y una story sale sin él. Se quita con \`ninguno\`.`);
  }
}

/** Guarda los textos de un destino y devuelve lo que hay que escribir. */
function saveTexts(ctx: Context, id: string, destination: Destination, wasStory: boolean): TextField[] {
  const { key, texts, request } = destination;
  const read = () => ctx.store.listPublications(id).find((entry) => same(entry, key)) as Publication;
  const before = read();
  const next = { copy: before.copy, first_comment: before.first_comment };
  for (const field of TEXT_FIELDS) {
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
  const open = TEXT_FIELDS.filter((field) => {
    const { mode } = texts[field];
    if (story || mode === 'dado' || mode === 'ninguno') return false;
    // El copy de un destino nuevo, o de una story que pasa al feed, falta hasta que la persona diga otra cosa.
    return mode === 'redactar' || mode === 'pendiente' || isWaiting(file, before, field) || (field === 'copy' && (after.copy_version === null || (wasStory && !after.copy.trim())));
  });
  const waiting = [...file.waiting.filter((entry) => entry.channel !== channel), ...open.map((field) => ({ channel, field, was: after[field] }))];
  updateFile(ctx, id, { waiting });
  // Lo que se va a escribir otra vez no puede salir mientras tanto con el texto anterior.
  if (open.length) lifecycle.withdraw(ctx, id, key, 'Se va a escribir otro texto y perdió su aprobación.');
  return redacted(destination);
}

const redacted = ({ texts }: Destination) => TEXT_FIELDS.filter((field) => texts[field].mode === 'redactar');

/** El último encargo de esos mismos textos de ese destino. */
const lastDraft = (ctx: Context, conversation: string, id: string, { key }: Destination, fields: TextField[]): Assignment | undefined =>
  ctx.store.coordination.assignments(conversation).filter(({ kind, target }) =>
    kind === 'copy' && target?.item_id === id && same(target, key) && target.fields?.join() === fields.join()).at(-1);

/** Encarga los textos que la persona dejó en manos del agente. Un encargo sin terminar del mismo destino se retoma. */
async function draft(ctx: Context, origin: Origin, id: string, destination: Destination, fields: TextField[]): Promise<Assignment> {
  const { key, request } = destination;
  const publication = ctx.store.listPublications(id).find((entry) => same(entry, key)) as Publication;
  const earlier = lastDraft(ctx, origin.conversation_id, id, destination, fields);
  if (earlier && earlier.status !== 'hecho') {
    const news = earlier.brief.includes(request) ? '' : request;
    // Lo que se está escribiendo no conoce la indicación nueva: se corta y sigue con ella.
    if (news && earlier.status === 'pendiente') await cancel(ctx, origin.profile_id, earlier.id);
    return resume(ctx, ctx.store.coordination.assignment(origin.profile_id, earlier.id) as Assignment, news);
  }
  return assign(ctx, origin, 'copy', {
    brief: [`Escribir ${textNames(fields)} para ${channels.where(ctx, key)}.`, request].filter(Boolean).join(' '),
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
    return { proposal: null, problems: [error.message] };
  }
}

export type Preparation = { pieza: string; titulo: string; falta: string[]; ya_confirmados: string[]; encargos: { encargo: string; estado: string }[]; propuesta: string | null };

/** Crea o completa la pieza con lo que se sabe hasta ahora. Repetir el mismo pedido no la duplica. */
export async function prepareFile(ctx: Context, origin: Origin, input: Record<string, unknown>): Promise<Preparation> {
  const { profile_id: owner, conversation_id } = origin;
  const attachment = text(input.adjunto).trim();
  if (attachment && !ctx.store.conversations.hasAttachment(conversation_id, attachment)) throw new InputError('Ese archivo no se envió en este hilo. Pide que lo adjunten aquí; no uses otro en su lugar.');
  const source = attachment ? sourceOf(ctx, owner, attachment) : null;
  const destinations = list(input.destinos).map((entry) => readDestination(owner, entry));
  const removed = list(input.quitar).map((entry) => channels.readChannel(owner, entry));
  if (new Set([...destinations.map(({ key }) => key), ...removed].map(channelId)).size !== destinations.length + removed.length) throw new InputError('Hay un destino repetido.');
  const known = text(input.pieza).trim() ? requirePiece(ctx, owner, text(input.pieza).trim()) : alreadyOpen(ctx, origin, attachment, destinations);
  if (known && !known.final_file) throw new InputError(`«${known.title}» no es un archivo terminado: usa \`proponer_publicacion\`.`, 409);
  if (known && !lifecycle.allowed(known).content) throw new InputError(`«${known.title}» ya no se puede cambiar: está en ${known.status}.`, 409);
  if (!known && !source) throw new InputError('Falta el archivo. Pide que lo adjunten; no uses otra pieza en su lugar.');
  const title = known?.title || text(input.titulo).trim() || (source as Source).name;

  const now = known ? ctx.store.listPublications(known.id) : [];
  for (const destination of destinations) checkDestination(ctx, known, destination, owner, now.find((entry) => same(entry, destination.key)));
  for (const key of removed) {
    const current = now.find((entry) => same(entry, key));
    if (!current) throw new InputError(`La pieza no sale en ${channelId(key)}.`, 404);
    if (lifecycle.isSent(current)) throw new InputError(`${channels.where(ctx, key)} ${sentNotice(current)}: no se puede retirar.`, 409);
  }
  const stories = new Set(known ? now.filter((entry) => formatIn(known, entry) === 'story').map(channelId) : []);
  if (!now.some((entry) => !removed.some((key) => same(entry, key))) && !destinations.length) throw new InputError('Falta dónde sale: pregunta en qué red. No lo supongas.');
  const when = text(input.cuando).trim();
  // Una hora vencida, imposible o a medias se resuelve ahora; nunca se vuelve un envío inmediato.
  if (when && when !== NOW) readWhen(ctx, known ?? { scheduled_at: null }, when);
  // Un turno que se repite no encarga otra vez lo que su mensaje ya dejó escrito.
  for (const destination of known ? destinations : []) {
    const fields = redacted(destination);
    const last = fields.length ? lastDraft(ctx, conversation_id, known!.id, destination, fields) : undefined;
    if (last?.status === 'hecho' && last.message_id === origin.message_id) for (const field of fields) destination.texts[field] = { mode: 'igual', text: '' };
  }
  const fresh = destinations.filter((destination) => redacted(destination).length && (!known || (lastDraft(ctx, conversation_id, known.id, destination, redacted(destination))?.status ?? 'hecho') === 'hecho'));
  if (fresh.length) requireRoom(ctx, origin, fresh.length);

  const base = source ?? sourceOf(ctx, owner, (known?.final_file as FinalFile).attachment);
  const replaced = !!known && !!source && source.attachment !== known.final_file?.attachment;

  let item = known ?? newPiece(ctx, origin, title, destinations.map(({ key }) => key), base, when);
  try {
    if (item.iteration === 0 || replaced) item = await place(ctx, item, base);
    if (replaced) await rewrite(ctx, item.id);
    const staying = now.filter((entry) => !lifecycle.isSent(entry) && !removed.some((key) => same(entry, key)));
    await convertFor(ctx, item.id, [...staying, ...destinations.map(({ key }) => key)].map(({ network }) => network));
  } catch (error) {
    // Sin archivo no hay pieza: la que se acaba de abrir no se queda a medias.
    if (!known) await lifecycle.remove(ctx, item.id);
    throw error;
  }
  const { id } = item;
  for (const { key, story } of destinations) lifecycle.activateChannel(ctx, id, key.profile_id, key.network, story ? 'story' : 'post');
  for (const key of removed) lifecycle.deactivateChannel(ctx, id, key.profile_id, key.network);
  const { waiting = [], making } = ctx.store.getItem(id)?.final_file ?? {};
  // El video que se preparaba era del archivo anterior o de un destino que ya no está.
  const work = ctx.store.latestJob(id);
  if (!making && work?.action === 'video' && (work.status === 'queued' || work.status === 'running')) await ctx.queue.cancel(work.id);
  if (removed.length) updateFile(ctx, id, { waiting: waiting.filter(({ channel }) => !removed.some((key) => channelId(key) === channel)) });
  // Un destino nuevo sin formato sale como publicación; uno que ya estaba sigue como estaba.
  setFormats(ctx, item, new Map(destinations.flatMap(({ key, story }) => (story === null && now.some((entry) => same(entry, key)) ? [] : [[channelId(key), story ?? false] as const]))));
  if (when) updateFile(ctx, id, { when });
  const drafts: Assignment[] = [];
  for (const destination of destinations) {
    const fields = saveTexts(ctx, id, destination, stories.has(channelId(destination.key)));
    if (fields.length) drafts.push(await draft(ctx, origin, id, destination, fields));
  }
  const saved = ctx.store.getItem(id) as Item;
  const { proposal, problems } = offer(ctx, origin, saved);
  // Lo que la persona ya confirmó sale a su hora aunque a otro destino le falte algo.
  const confirmed = saved.status === 'aprobada' ? ctx.store.listPublications(id).filter((entry) => !lifecycle.isSent(entry) && lifecycle.isApproved(saved, entry)) : [];
  return { pieza: id, titulo: title, falta: problems, ya_confirmados: confirmed.map(channelId), encargos: drafts.map((each) => ({ encargo: each.id, estado: each.status })), propuesta: proposal?.id ?? null };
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

/** Al terminar otra versión del video, o si no se pudo hacer, ofrece en su hilo la tarjeta con lo que sale o dice qué falta todavía. */
export function offerVersion(ctx: Context, job: Job, conversation_id: string | null): void {
  const item = job.item_id ? ctx.store.getItem(job.item_id) : null;
  const message_id = conversation_id ? lastAsked(ctx, conversation_id) : undefined;
  if (!item?.final_file || !conversation_id || message_id === undefined) return;
  const { proposal, problems } = offer(ctx, { profile_id: item.profile_id, conversation_id, message_id }, item);
  if (!proposal && problems.length && !ctx.store.coordination.textsInProgress(item.id).length) ctx.store.addEvent(item.id, 'aviso', `Para confirmarla todavía falta algo. ${problems.join(' ')}`);
}

/** El último mensaje de la persona: la tarjeta va con lo último que se habló en el hilo. */
const lastAsked = (ctx: Context, conversation: string) => ctx.store.conversations.messages(conversation).filter(({ author }) => author === 'persona').at(-1)?.id;

/** Al terminar un texto de un archivo terminado, ofrece la tarjeta si era lo último que faltaba. Repetirlo no la duplica. */
export function offerWhenReady(ctx: Context, job: Job): void {
  const { coordination } = ctx.store;
  const assignment = coordination.assignmentOfJob(job.id);
  const item = assignment?.status === 'hecho' && assignment.target ? ctx.store.getItem(assignment.target.item_id) : null;
  if (!assignment || !item?.final_file) return;
  const message_id = lastAsked(ctx, assignment.conversation_id) ?? assignment.message_id;
  const { proposal, problems } = offer(ctx, { ...assignment, message_id }, item);
  // Lo que todavía escribe otro encargo lo dirá el suyo.
  if (!proposal && problems.length && !coordination.textsInProgress(item.id).length) coordination.addNote(assignment.id, problems.join(' '));
}
