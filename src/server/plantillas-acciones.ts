/** Guardar el diseño de una pieza como plantilla y decir para qué sirve cada una: la persona confirma las dos cosas. */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { compositionFolder } from './composicion.ts';
import type { Context } from './context.ts';
import { InputError, type Item, resourceKey } from './domain.ts';
import { perfilDePieza, type ProfileFiles } from './insumos.ts';
import { FONTS, isSlide, offline, PORTRAIT, type Size, slideFile } from './laminas.ts';
import * as lifecycle from './lifecycle.ts';
import { BACKDROP_TYPES, mediaFolder } from './media.ts';
import { jpegSize } from './pdf.ts';
import { ownPiece, requirePiece } from './pieces.ts';
import {
  currentTemplate, designFile, drawParts, isText, linksOf, newTemplateId, type Part, sameName, sampleFolder, sampleLinks, sheetOf, templateCite, templateFile, templateId, withSheet, withSize,
} from './plantillas.ts';
import type { ActionKind } from './proposals.ts';
import { pageSize, VIDEO_ASSETS } from './workspace.ts';

const FORMATS = ['post', 'carrusel'];
const spoken = new Intl.ListFormat('es');
const line = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);

/** El identificador de una plantilla, venga como cita, como id de `buscar` o como archivo. */
function requireTemplate(files: ProfileFiles, value: unknown): { id: string; html: string; version: number } {
  const text = line(value);
  const [, cited, version] = /^plantilla:(.+)-v(\d+)$/.exec(text) ?? [];
  const id = cited ?? templateId(text.replace(/^(?:[a-z]+:)?(?:templates\/)?/, ''));
  const found = /^[a-z0-9][a-z0-9-]*$/.test(id) ? currentTemplate(files, id) : null;
  if (!found) throw new InputError('Esa plantilla no está en este perfil. Búscala con `buscar` y pregunta si hay más de una posible.', 404);
  if (version && Number(version) !== found.version) throw new InputError(`Esa plantilla va por la versión ${found.version}. Ábrela otra vez antes de cambiarla.`, 409);
  return { id, ...found };
}

function requireContext(value: unknown): string {
  const context = line(value);
  if (!context) throw new InputError('Falta el contexto: para qué sirve la plantilla, cuándo usarla y cuándo no.');
  return context;
}

function requireFreeName(files: ProfileFiles, value: unknown, except?: string): string {
  const name = line(value);
  if (!name || name.length > 80) throw new InputError('El nombre de la plantilla lleva de 1 a 80 caracteres.');
  const taken = sameName(files, name, except);
  if (taken) {
    const { version } = currentTemplate(files, taken) as { version: number };
    throw new InputError(`Ya hay una plantilla «${sheetOf(taken, files.read('templates', templateFile(taken)) ?? '').name}» (${templateCite(taken, version)}). Pregunta a la persona si quiere otro nombre o una versión nueva de esa.`, 409);
  }
  return name;
}

/** Los recursos de la pieza por su contenido: así un logo guardado vuelve a apuntar a su versión. */
function resourcesByContent({ resources }: ProfileFiles): Map<string, string> {
  return new Map(resources.list().map((resource) => [hash(resources.read(resourceKey(resource)).bytes.toString('base64')), resourceKey(resource)]));
}

type Source = { item: string; iteration: number };

/**
 * El diseño de una versión: sus láminas y lo que ellas piden. La hoja de marca, las fuentes y los dibujos comunes no se
 * copian, porque cada pieza los tiene; un recurso del perfil queda citado en su versión, y una foto va aparte.
 */
function designOf(ctx: Context, { item: id, iteration }: Source): { parts: Part[]; size: Size } {
  const item = ctx.store.getItem(id) as Item;
  const folder = compositionFolder(ctx.config);
  const saved = folder.delivery(id, iteration);
  if (!saved?.files.some(isSlide)) throw new InputError(`La versión ${iteration} de «${item.title}» no guarda su diseño. Pide un ajuste de su composición y guarda la versión que salga.`, 409);
  const insumos = iteration === item.iteration ? item.insumos : (ctx.store.listItemVersions(id).find((version) => version.iteration === iteration)?.insumos ?? item.insumos);
  const profile = perfilDePieza(ctx, { ...item, insumos });
  const brand = offline(profile.tokens());
  const known = resourcesByContent(profile);
  const read = (path: string) => readFileSync(folder.deliveredFile(id, iteration, path) as string);
  const common = (path: string, bytes: Buffer) => {
    if (path === 'marca/tokens.css') return bytes.toString('utf8') === brand;
    if (path === FONTS) return true;
    const source = path.startsWith('recursos/') ? join(ctx.workspace.root, VIDEO_ASSETS, path.slice('recursos/'.length)) : '';
    return !!source && existsSync(source) && readFileSync(source).equals(bytes);
  };
  const image = item.iteration === iteration ? item.assets[0] : mediaFolder(ctx.config).version(id, iteration).images(1)[0];
  const media = mediaFolder(ctx.config);
  const first = read(slideFile(1)).toString('utf8');
  const size = pageSize(first) ?? ((image && media.has(image) && jpegSize(readFileSync(media.path(image)))) || PORTRAIT);

  const parts: Part[] = [];
  const pending = saved.files.filter(isSlide).sort((a, b) => parseInt(a.slice(7)) - parseInt(b.slice(7)));
  const seen = new Set(pending);
  for (let path = pending.shift(); path; path = pending.shift()) {
    const bytes = read(path);
    if (common(path, bytes)) continue;
    const resource = isSlide(path) ? undefined : known.get(hash(bytes.toString('base64')));
    if (resource) parts.push({ path, resource });
    else if (isText(path)) {
      const text = path === slideFile(1) ? withSize(bytes.toString('utf8'), size) : bytes.toString('utf8');
      parts.push({ path, text });
      for (const link of linksOf(path, text)) if (!seen.has(link) && saved.files.includes(link)) { seen.add(link); pending.push(link); }
    } else if (BACKDROP_TYPES[extname(path).toLowerCase()]) parts.push({ path, bytes });
    else throw new InputError(`El diseño usa ${path}, que no está en la Biblioteca. Guárdalo primero como recurso.`, 409);
  }
  return { parts, size };
}

type Save = Source & { profile: string; name: string; context: string; formats: string[]; replaces: string | null };

export const saveTemplate: ActionKind<Save> = {
  prepare(ctx, profile, { pieza, version, nombre, contexto, formatos, reemplaza }) {
    const item = requirePiece(ctx, profile, pieza);
    if (!FORMATS.includes(item.format)) throw new InputError(`«${item.title}» no es un post ni un carrusel: solo esos diseños se guardan como plantilla.`, 409);
    const iteration = Number(version) || item.iteration;
    if (!iteration || item.final_file) throw new InputError(`«${item.title}» no tiene un diseño hecho aquí que guardar.`, 409);
    const files = ctx.workspace.profile(profile);
    const replaced = line(reemplaza) ? requireTemplate(files, reemplaza) : null;
    const name = requireFreeName(files, line(nombre) || (replaced && sheetOf(replaced.id, replaced.html).name), replaced?.id);
    const context = requireContext(contexto);
    const asked = Array.isArray(formatos) ? FORMATS.filter((format) => formatos.includes(format)) : [];
    const formats = asked.length ? asked : [item.format];
    const { parts } = designOf(ctx, { item: item.id, iteration });
    const photos = parts.filter((part) => 'bytes' in part).length;
    const images = iteration === item.iteration ? item.assets : (ctx.store.listItemVersions(item.id).find((each) => each.iteration === iteration)?.assets ?? []);
    const owner = ctx.store.getProfile(profile)?.name ?? profile;
    return {
      payload: { profile, item: item.id, iteration, name, context, formats, replaces: replaced?.id ?? null },
      target: replaced ? `plantilla:${replaced.id}` : `${item.id}:plantilla`,
      item_id: item.id,
      summary: {
        title: replaced ? `Guardar una versión nueva de la plantilla «${name}»` : `Guardar la plantilla «${name}»`,
        detail: [
          `Perfil: ${owner}. Solo la usan sus piezas.`,
          `Formatos: ${spoken.format(formats)}`,
          `Sale de: «${item.title}», versión ${iteration}`,
          `Contexto: ${context}`,
          ...(photos ? [`Guarda también ${photos === 1 ? 'su foto' : `sus ${photos} fotos`}, solo para mostrar el diseño.`] : []),
          replaced ? `La versión ${replaced.version} se conserva y las piezas que la usan no cambian.` : 'La pieza no cambia.',
        ].join('\n'),
        short: context,
        confirm: replaced ? 'Guardar versión nueva' : 'Guardar plantilla',
        sample: images.map((asset) => `media/${asset}`),
      },
    };
  },
  version(ctx, profile, { item, iteration, replaces }) {
    if (!ownPiece(ctx, profile, item)) return null;
    return hash([compositionFolder(ctx.config).visualPrint(item, iteration), replaces && ctx.workspace.profile(profile).read('templates', templateFile(replaces))]);
  },
  async validate(ctx, payload) {
    const files = ctx.workspace.profile(payload.profile);
    const { parts, size } = designOf(ctx, payload);
    const { problems } = await drawParts(ctx, sampleFolder(ctx.config, randomUUID()), files, size, parts);
    if (problems.length) throw new InputError(`El diseño no se puede volver a dibujar: ${problems.join(' ')}`, 409);
  },
  run(ctx, { profile, item, iteration, name, context, formats, replaces }) {
    const files = ctx.workspace.profile(profile);
    requireFreeName(files, name, replaces ?? undefined);
    const design = designOf(ctx, { item, iteration });
    lifecycle.keepInputs(ctx, profile);
    const parts = design.parts.map((part): Part => {
      if (!('bytes' in part)) return part;
      const extension = extname(part.path).toLowerCase();
      // Se guarda retirada: el diseño la conserva en su versión, y no se ofrece como recurso de la marca.
      const [photo] = files.resources.save([{ kind: 'imagen', name: `${name}${extension}`, mime: BACKDROP_TYPES[extension].mime, bytes: part.bytes, origin: { type: 'plantilla' } }]);
      files.resources.retire(photo.id);
      return { path: part.path, resource: resourceKey(photo) };
    });
    const id = replaces ?? newTemplateId(files, name);
    files.write('templates', templateFile(id), designFile({ name, context, formats, size: design.size, parts, origin: `pieza:${item}-v${iteration}` }), 'chat');
    const { version } = currentTemplate(files, id) as { version: number };
    return `La plantilla «${name}» quedó en la Biblioteca de ${ctx.store.getProfile(profile)?.name ?? profile}, versión ${version}.`;
  },
};

type Describe = { profile: string; id: string; name: string; context: string };

export const describeTemplate: ActionKind<Describe> = {
  prepare(ctx, profile, { plantilla, nombre, contexto }) {
    const files = ctx.workspace.profile(profile);
    const { id, html, version } = requireTemplate(files, plantilla);
    const before = sheetOf(id, html);
    const name = line(nombre) ? requireFreeName(files, nombre, id) : before.name;
    const context = requireContext(contexto);
    if (name === before.name && context === before.context) throw new InputError('La plantilla ya dice eso: no hay nada que cambiar.');
    if (withSheet(html, { name, context }) === html) throw new InputError('Esa plantilla no dice sus formatos: no se le puede poner contexto.', 409);
    return {
      payload: { profile, id, name, context },
      target: `plantilla:${id}`,
      summary: {
        title: `${before.context ? 'Cambiar' : 'Escribir'} el contexto de la plantilla «${before.name}»`,
        detail: [
          `Perfil: ${ctx.store.getProfile(profile)?.name ?? profile}`,
          ...(name === before.name ? [] : [`Nombre nuevo: ${name}`]),
          ...(before.context && before.context !== context ? [`Antes: ${before.context}`] : []),
          `Contexto: ${context}`,
          'El diseño no cambia.',
        ].join('\n'),
        short: [context, ...(name === before.name ? [] : [`Nombre nuevo: ${name}`])].join('\n'),
        confirm: 'Guardar contexto',
        sample: sampleLinks(files, profile, { id, version }, html),
      },
    };
  },
  version: (ctx, profile, { id }) => {
    const html = ctx.workspace.profile(profile).read('templates', templateFile(id));
    return html === null ? null : hash(html);
  },
  run(ctx, { profile, id, name, context }) {
    const files = ctx.workspace.profile(profile);
    const { html } = requireTemplate(files, id);
    requireFreeName(files, name, id);
    lifecycle.keepInputs(ctx, profile);
    files.write('templates', templateFile(id), withSheet(html, { name, context }), 'chat');
    return `«${name}» ya dice para qué sirve. Se usa desde el siguiente encargo.`;
  },
};
