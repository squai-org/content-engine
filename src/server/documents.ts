/**
 * El PDF con que un carrusel sale en LinkedIn, hecho antes de confirmar. Se guarda con la huella de sus bytes en el nombre:
 * lo que se muestra, lo que se aprueba y lo que se envía es el mismo archivo, aunque después cambie cómo se arma (ADR 0296).
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import type { Context } from './context.ts';
import { formatIn, InputError, type Item, type Publication } from './domain.ts';
import { filesFor } from './final-files.ts';
import { carouselDocument } from './linkedin.ts';
import { mediaFolder } from './media.ts';
import { outputPrint, printOf } from './output-review.ts';

const NAME = /^documento-([0-9a-f]{64})\.pdf$/;
const ABANDONED_MS = 60 * 60 * 1000;
/** Lo que se dice si el PDF aprobado falta o ya no es el mismo. */
export const LOST = 'El PDF aprobado ya no está. Confirma la salida otra vez.';

export type PreparedDocument = { asset: string } | { problem: string };

const hashIn = (asset: string): string | undefined => NAME.exec(basename(asset))?.[1];

/** Si el archivo guardado sigue teniendo los bytes que dice su nombre. */
export const intact = (ctx: Context, asset: string): boolean => printOf(mediaFolder(ctx.config).path(asset)) === hashIn(asset);

/** Quita los PDF de láminas que ya no salen. Los que aprobó un destino se quedan. */
function discardOthers(ctx: Context, id: string, asset: string): void {
  const dir = dirname(mediaFolder(ctx.config).path(asset));
  const kept = new Set([asset, ...ctx.store.listPublications(id).flatMap(({ document }) => document ?? [])].map((each) => basename(each)));
  for (const name of readdirSync(dir)) {
    const path = mediaFolder(ctx.config).path(`${id}/${name}`);
    const left = name.startsWith('documento-') && name.endsWith('.tmp') && (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0) < Date.now() - ABANDONED_MS;
    if (left || (NAME.test(name) && !kept.has(name))) rmSync(path, { force: true });
  }
}

/** El PDF de esas láminas: el que ya se hizo con esos mismos bytes o uno nuevo. Null si no hay láminas o falta alguna. No habla con la red. */
export function prepareDocument(ctx: Context, id: string, assets: string[]): PreparedDocument | null {
  const { path } = mediaFolder(ctx.config);
  const prints = assets.map((asset) => printOf(path(asset)));
  if (!prints.length || prints.includes(null)) return null;
  const print = outputPrint(prints);
  const made = ctx.store.evidence.last(id, print, 'documento');
  if (made && intact(ctx, made.asset)) return made;
  try {
    const pdf = carouselDocument(assets.map(path));
    const asset = `${id}/documento-${createHash('sha256').update(pdf).digest('hex')}.pdf`;
    const target = path(asset);
    const incoming = `${dirname(target)}/documento-${randomUUID()}.tmp`;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(incoming, pdf);
    renameSync(incoming, target);
    ctx.store.evidence.add(id, print, 'documento', { asset });
    discardOthers(ctx, id, asset);
    return { asset };
  } catch (error) {
    if (error instanceof InputError) return { problem: error.message };
    ctx.log.error('salida.documento', error instanceof Error ? error.message : String(error), { item_id: id });
    return { problem: 'No se pudo armar el PDF del carrusel: pide un cambio para volver a hacer las láminas.' };
  }
}

/** El PDF que recibiría ese destino; null si no recibe uno. */
export const documentFor = (ctx: Context, item: Item, publication: Pick<Publication, 'profile_id' | 'network' | 'format'>, assets = filesFor(item, publication)): PreparedDocument | null =>
  publication.network === 'linkedin' && formatIn(item, publication) === 'carrusel' ? prepareDocument(ctx, item.id, assets) : null;

/** Los bytes de un PDF aprobado, comprobados contra su huella. */
export function documentBytes(ctx: Context, asset: string): Buffer {
  const path = mediaFolder(ctx.config).path(asset);
  const bytes = statSync(path, { throwIfNoEntry: false }) ? readFileSync(path) : null;
  if (!bytes || createHash('sha256').update(bytes).digest('hex') !== hashIn(asset)) throw new Error(LOST);
  return bytes;
}
