/**
 * La revisión de los archivos de cada destino: qué midió el servidor de lo que sale, qué vio y declaró quien lo produjo y qué
 * opinó otra mirada, por separado. Sigue el modelo del informe del copy (copy-review.ts). Todo vale solo para la huella de los
 * bytes. Lo que se ve bien o mal lo dicen los documentos del perfil, no este archivo (ADR 0021).
 */
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import type { Context } from './context.ts';
import { channelId, type ChannelKey, type FileFacts, formatIn, isSent, isVideo, type Item, type MediaReport, type Publication, type ReviewCheck, spokenSlides } from './domain.ts';
import { reviewsCopy } from './copy-review.ts';
import type { DeliveryEvidence } from './evidence-store.ts';
import { fileReasons, filesFor, spokenSeconds } from './final-files.ts';
import { hashFile } from './insumos.ts';
import { mediaFolder } from './media.ts';
import { UnreadableMedia } from './render.ts';

type Destination = ChannelKey & Partial<Pick<Publication, 'format'>>;

/** Cuántas huellas se recuerdan sin volver a leer el archivo. */
const KEPT = 2000;
const hashes = new Map<string, { stamp: string; hash: string }>();

/** La huella de los bytes que hay ahora en esa ruta; null si no hay archivo. Solo se vuelve a leer si cambió en el disco. */
export function printOf(path: string): string | null {
  const info = statSync(path, { throwIfNoEntry: false, bigint: true });
  if (!info?.isFile()) return null;
  const stamp = [info.size, info.mtimeNs, info.ctimeNs, info.ino].join();
  const known = hashes.get(path);
  if (known?.stamp === stamp) return known.hash;
  const hash = hashFile(path);
  if (hashes.size >= KEPT) hashes.clear();
  hashes.set(path, { stamp, hash });
  return hash;
}

export const outputPrint = (prints: (string | null)[]): string => createHash('sha256').update(JSON.stringify(prints)).digest('hex');
const printsOf = (ctx: Context, assets: string[]) => assets.map((asset) => printOf(mediaFolder(ctx.config).path(asset)));

async function measure(ctx: Context, path: string): Promise<FileFacts> {
  const bytes = statSync(path).size;
  if (!bytes) return { damaged: true };
  if (!isVideo(path)) {
    const size = await ctx.media.imageSize(path);
    return size ? { bytes, size, seconds: null } : { damaged: true };
  }
  try {
    const { seconds, ...video } = await ctx.media.videoFacts(path);
    return { bytes, size: null, seconds, video };
  } catch (error) {
    if (error instanceof UnreadableMedia) return { damaged: true };
    throw error;
  }
}

/**
 * Mide lo que todavía no se midió de esos bytes. Un archivo dañado se mide otra vez: pudo fallar la lectura y no el archivo. Si falta la herramienta para medir, el archivo queda sin comprobar: no se da por
 * dañado ni por bueno.
 */
async function measureFiles(ctx: Context, id: string, assets: string[]): Promise<void> {
  for (const asset of new Set(assets)) {
    const path = mediaFolder(ctx.config).path(asset);
    try {
      const print = printOf(path);
      if (!print) continue;
      const known = ctx.store.evidence.last(id, print, 'medidas');
      if (known && !('damaged' in known)) continue;
      const facts = await measure(ctx, path);
      if (printOf(path) === print) ctx.store.evidence.add(id, print, 'medidas', facts);
    } catch (error) {
      ctx.log.error('salida.medidas', error instanceof Error ? error.message : String(error), { item_id: id });
    }
  }
}

/** Deja medidos los archivos de cada destino que falta por salir, antes de mostrarlos o confirmarlos. */
export async function inspect(ctx: Context, id: string): Promise<void> {
  const item = ctx.store.getItem(id);
  if (item) await measureFiles(ctx, id, ctx.store.listPublications(id).filter((publication) => !isSent(publication)).flatMap((publication) => [...filesFor(item, publication), ...(publication.assets ?? [])]));
}

/** Guarda qué vio y declaró el productor de la versión que acaba de entregar. `seen`: las huellas de los archivos que recibió tal cual. */
export function keepDelivery(ctx: Context, item: Item, evidence: DeliveryEvidence, seen: string[] = []): void {
  const prints = printsOf(ctx, item.assets);
  ctx.store.evidence.add(item.id, outputPrint(prints), 'entrega', evidence);
  for (const print of prints) if (print && seen.includes(print)) ctx.store.evidence.add(item.id, print, 'vista', true);
}

/** Guarda qué anotó la mirada nueva de esos archivos. */
export const keepLook = (ctx: Context, id: string, paths: string[], images: number, notes: string[]): void =>
  ctx.store.evidence.add(id, outputPrint(paths.map(printOf)), 'mirada', { images, notes });

const measures = ({ width, height }: { width: number; height: number }) => `${width} × ${height}`;

/**
 * Cada archivo de un destino con lo que consta de él. `problems` impide confirmar; `warnings`, no: los límites de la red para un
 * video que compuso la app los decide su API al enviarlo (#180).
 */
function filesOf(ctx: Context, item: Item, publication: Destination, assets: string[]) {
  const story = formatIn(item, publication as Publication) === 'story';
  return printsOf(ctx, assets).map((print, index) => {
    const asset = assets[index];
    const name = isVideo(asset) ? 'El video' : assets.length > 1 ? `La lámina ${index + 1}` : 'La imagen';
    const facts = print ? ctx.store.evidence.last(item.id, print, 'medidas') : null;
    const again = item.final_file ? 'adjunta el archivo otra vez' : `pide un cambio para volver a ${name === 'El video' ? 'hacerlo' : 'hacerla'}`;
    const broken = !print ? `${name} ya no está: ${again}.` : facts && 'damaged' in facts ? `${name} no se puede abrir: ${again}.` : null;
    const limits = !facts || 'damaged' in facts ? [] : fileReasons(publication.network, story, facts, asset).map((reason) => (assets.length > 1 ? `${name}: ${reason}` : reason));
    const open = isVideo(asset) && !item.final_file;
    return { print, name, facts, problems: broken ? [broken] : open ? [] : limits, warnings: open ? limits : [] };
  });
}

/** Lo primero que impide que salgan los archivos de ese destino, o `assets` si son los que ya se le aprobaron. Null si no consta un problema. */
export const mediaProblem = (ctx: Context, item: Item, publication: Destination, assets = filesFor(item, publication)): string | null =>
  filesOf(ctx, item, publication, assets).flatMap(({ problems }) => problems)[0] ?? null;

function technical(files: ReturnType<typeof filesOf>): ReviewCheck[] {
  const video = files.some(({ facts }) => facts && !('damaged' in facts) && facts.video);
  const base = { aspect: 'archivo', origin: 'servidor', rule: video ? 'No revisa cada momento del video.' : '' } as const;
  const problems = files.flatMap((file) => file.problems);
  if (problems.length) return problems.map((evidence) => ({ ...base, status: 'bloqueo', evidence, action: '' }));
  const warnings = files.flatMap((file) => file.warnings);
  if (warnings.length) return warnings.map((evidence) => ({ ...base, status: 'aviso', evidence, action: 'La red puede rechazarlo, pero puedes confirmar.' }));
  const unknown = files.filter(({ facts }) => !facts).map(({ name }) => name);
  if (unknown.length) return [{ ...base, status: 'sin-comprobar', evidence: `Sin medir: ${unknown.join(', ')}.`, action: '' }];
  const facts = files.flatMap((file) => (file.facts && !('damaged' in file.facts) ? [file.facts] : []));
  const evidence = facts.map(({ size, video, seconds }) => (video ? `${measures(video)}, ${spokenSeconds(seconds ?? 0)}` : size ? measures(size) : ''));
  const same = new Set(evidence).size === 1;
  return [{ ...base, status: 'superada', evidence: `${same && files.length > 1 ? `${files.length} láminas de ${evidence[0]}` : evidence.join('; ')}.`, action: '' }];
}

const outdatedNote = (count: number) =>
  count ? ` Vio ${count === 1 ? 'una imagen' : `${count} imágenes`} de un borrador anterior, que no ${count === 1 ? 'cuenta' : 'cuentan'}.` : '';

/** Qué recibió de verdad el productor. Una muestra de un video nunca cuenta como haberlo visto entero. */
function watched(ctx: Context, item: Item, files: ReturnType<typeof filesOf>, delivery: DeliveryEvidence | null, video: boolean): ReviewCheck {
  const base = { aspect: 'imagen', origin: 'productor', rule: '', action: '' } as const;
  const outdated = outdatedNote(delivery?.outdated ?? 0);
  if (video) {
    const { seconds = [], sheets = 0 } = delivery ?? {};
    const parts = [
      seconds.length && `${seconds.length === 1 ? 'el instante' : 'los instantes'} ${seconds.map((second) => spokenSeconds(second)).join('; ')}`,
      sheets && (sheets === 1 ? 'una hoja de capturas' : `${sheets} hojas de capturas`),
    ].filter(Boolean);
    return {
      ...base, status: 'sin-comprobar',
      evidence: parts.length ? `Vio ${parts.join(' y ')} de un borrador igual. No vio el video final.${outdated}` : `No consta que viera el video final.${outdated}`,
    };
  }
  const missing = files.flatMap(({ print }, index) => (print && ctx.store.evidence.last(item.id, print, 'vista') ? [] : [index + 1]));
  if (!missing.length) return { ...base, status: 'superada', evidence: files.length > 1 ? `Vio las ${files.length} láminas finales.` : 'Vio la imagen final.' };
  const seen = files.map((_, index) => index + 1).filter((number) => !missing.includes(number));
  const evidence = files.length === 1 ? 'No consta que viera la imagen final.'
    : seen.length ? `Vio ${spokenSlides(seen)} de ${files.length}. No consta que viera ${spokenSlides(missing)}.` : 'No consta que viera ninguna de las láminas finales.';
  return { ...base, status: 'sin-comprobar', evidence: evidence + outdated };
}

function sound(files: ReturnType<typeof filesOf>, delivery: DeliveryEvidence | null): ReviewCheck[] {
  const [facts] = files.map((file) => file.facts);
  if (facts && !('damaged' in facts) && facts.video && !facts.video.audio) {
    return [{ aspect: 'audio', origin: 'servidor', status: 'no-aplica', rule: '', evidence: 'El video no trae audio.', action: '' }];
  }
  return [delivery?.heard
    ? { aspect: 'audio', origin: 'productor', status: 'superada', rule: 'Recibió el volumen de todo el video, no lo escuchó.', evidence: `«${delivery.heard}»`, action: '' }
    : { aspect: 'audio', origin: 'productor', status: 'sin-comprobar', rule: '', evidence: 'No consta que alguien lo revisara.', action: '' }];
}

/** Lo editorial: qué declaró el productor y qué opinó la mirada nueva, si vio justo estos archivos. */
function editorial(ctx: Context, item: Item, print: string, files: number, delivery: DeliveryEvidence | null, video: boolean): ReviewCheck[] {
  const look = ctx.store.evidence.last(item.id, print, 'mirada');
  const scope = !look ? '' : video ? `Vio ${look.images} momentos del video final.` : files > 1 ? `Vio las ${files} láminas finales.` : 'Vio la imagen final.';
  const judgement = { aspect: 'visual', origin: 'juicio', rule: '', action: '' } as const;
  return [
    ...(delivery?.declared.trim() ? [{ aspect: 'visual' as const, origin: 'productor' as const, status: 'superada' as const, rule: 'La app no lo comprueba.', evidence: `«${delivery.declared.trim()}»`, action: '' }] : []),
    ...(!look ? [{ ...judgement, status: 'sin-comprobar' as const, evidence: 'Ninguna otra mirada vio estos archivos.' }]
      : look.notes.length ? look.notes.map((note) => ({ ...judgement, status: 'aviso' as const, evidence: `${note} (${scope})` }))
        : [{ ...judgement, status: 'superada' as const, evidence: `No señaló nada. ${scope}` }]),
  ];
}

/** La revisión de los archivos de un destino, tal como están ahora en el disco; null si no sale ninguno o si ya salió y no se conservan. */
export function mediaReport(ctx: Context, item: Item, publication: Publication): MediaReport | null {
  const assets = isSent(publication) && publication.assets ? publication.assets : filesFor(item, publication);
  if (!assets.length) return null;
  const files = filesOf(ctx, item, publication, assets);
  if (isSent(publication) && files.some(({ print }) => !print)) return null;
  const video = assets.some(isVideo);
  const print = outputPrint(files.map((file) => file.print));
  const delivery = ctx.store.evidence.last(item.id, print, 'entrega');
  return {
    fingerprint: print,
    checks: [
      ...technical(files),
      // Un archivo que ya trajo hecho la persona no tiene productor que lo revise.
      ...(item.final_file ? [] : [watched(ctx, item, files, delivery, video)]),
      ...(video ? sound(files, delivery) : []),
      ...editorial(ctx, item, print, files.length, delivery, video),
    ],
  };
}

/** La revisión de los archivos de cada destino, por `perfil/red`. Con el agente `critico` apagado no se muestra ninguna. */
export const mediaReportsOf = (ctx: Context, item: Item): Record<string, MediaReport> | undefined =>
  reviewsCopy(ctx) ? Object.fromEntries(ctx.store.listPublications(item.id).flatMap((publication) => {
    const report = mediaReport(ctx, item, publication);
    return report ? [[channelId(publication), report]] : [];
  })) : undefined;
