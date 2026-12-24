/**
 * La marca de cada perfil: qué documentos la componen, qué valores tienen ahora y cómo se cambia desde el chat. No hay
 * otra copia: «Identidad visual» y «Voz y tono» se arman con esos documentos, los mismos que leen los agentes. Qué
 * escribir en ellos lo deciden el coordinador y la persona; aquí solo se cuida que el cambio sea el que se vio.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attachmentFile } from './attachments.ts';
import type { Context } from './context.ts';
import { BRAND_FIELDS, BRAND_SOURCES, type BrandField, type BrandSource, type BrandValues, InputError, resourceKey } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import type { ActionKind } from './proposals.ts';
import { resourceRefs, validateResources, withResourceNames } from './resources.ts';

const MAX_EDITS = 6;
const MAX_TEXT = 2000;

const COLOR = /^(?:#[\da-f]{3,8}|(?:rgb|hsl|oklch)a?\([^()]*\))$/i;
const FRONTMATTER = /^---\n([\s\S]*?)\n---/;

const SOURCES = Object.keys(BRAND_SOURCES) as BrandSource[];
const filesOf = (ctx: Pick<Context, 'workspace'>, profile: string) => ctx.workspace.profile(profile);
const read = (ctx: Pick<Context, 'workspace'>, profile: string, name: BrandSource) => filesOf(ctx, profile).read(BRAND_SOURCES[name].kind, name);
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

/** Las líneas de una sección del frontmatter de `DESIGN.md` (`colors`, `typography`). */
function block(front: string, name: string): string[] {
  const lines = front.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`${name}:`));
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^\S/.test(line));
  return end < 0 ? rest : rest.slice(0, end);
}

/** `nombre: valor` de una línea de CSS o de frontmatter, con el nombre como se lee. */
function property(line: string): { name: string; value: string } | null {
  const found = /^\s*(?:--)?([\w-]+):\s*(.*?);?\s*$/.exec(line);
  return found && { name: found[1].replaceAll('-', ' '), value: found[2].replace(/^(["'])(.*)\1$/, '$2') };
}

/** Los valores vigentes de la identidad visual, leídos de lo que usan las imágenes y el video. */
export function values(ctx: Pick<Context, 'workspace'>, profile: string): BrandValues {
  const tokens = (read(ctx, profile, 'tokens.css') ?? '').split(/\r?\n/).flatMap((line) => (/^\s*--/.test(line) && property(line)) || []);
  const front = FRONTMATTER.exec((read(ctx, profile, 'DESIGN.md') ?? '').replaceAll('\r\n', '\n'))?.[1] ?? '';
  const design = (name: string) => block(front, name).flatMap((line) => property(line) ?? []);
  const { resources } = filesOf(ctx, profile);
  // Si la marca cita su logo, ese es el vigente; si no, los que el perfil tiene como logo.
  const cited = tokens.filter(({ name }) => name === 'logo').flatMap(({ value }) => resourceRefs(value)).flatMap((key) => {
    try {
      return [resources.read(key).resource];
    } catch {
      return [];
    }
  });
  const logos = cited.length ? cited : resources.list().filter(({ kind, scope }) => kind === 'logo' && scope === 'perfil');
  return {
    logos: logos.map((resource) => ({ name: resource.name, url: `/profiles/${profile}/resources/${resourceKey(resource)}` })),
    colors: [
      ...tokens.filter(({ value }) => COLOR.test(value)).map((color) => ({ ...color, use: 'imagen' as const })),
      ...design('colors').filter(({ value }) => COLOR.test(value)).map((color) => ({ ...color, use: 'video' as const })),
    ],
    fonts: [
      ...tokens.filter(({ name }) => /^(?:fuente|font)/.test(name)).map(({ value }) => ({ value, use: 'imagen' as const })),
      ...design('typography').filter(({ name, value }) => name === 'family' && value).map(({ value }) => ({ value, use: 'video' as const })),
    ],
  };
}

/** Los documentos de la marca y su versión: el coordinador abre solo el que necesita y sabe si cambió. */
export function sourcesText(ctx: Pick<Context, 'workspace'>, profile: string): string {
  return SOURCES.flatMap((name) => {
    const content = read(ctx, profile, name);
    const { kind, title } = BRAND_SOURCES[name];
    return content?.trim() ? [JSON.stringify({ fuente: name, titulo: title, id: `marca:${kind}/${name}`, version: hash(content) })] : [];
  }).join('\n');
}

type Edit = { fuente: BrandSource; seccion: string; anterior: string; instruccion: string };
type Payload = { profile: string; field: BrandField; scope: string; edits: Edit[] };

const text = (value: unknown) => (typeof value === 'string' ? value.replaceAll('\r\n', '\n').trim() : '');

function readEdit(value: unknown): Edit {
  const { fuente, seccion, anterior, instruccion } = (value ?? {}) as Record<string, unknown>;
  const source = SOURCES.find((name) => name === fuente);
  if (!source) throw new InputError(`Usa una de estas fuentes: ${SOURCES.join(', ')}.`);
  const edit = { fuente: source, seccion: text(seccion), anterior: text(anterior), instruccion: text(instruccion) };
  if (!edit.anterior && !edit.instruccion) throw new InputError('Falta la instrucción nueva.');
  if (edit.anterior === edit.instruccion) throw new InputError('La instrucción nueva es igual a la vigente: no hay nada que cambiar.');
  if (edit.anterior.length > MAX_TEXT || edit.instruccion.length > MAX_TEXT) {
    throw new InputError(`Cada fragmento admite hasta ${MAX_TEXT} caracteres: cambia solo lo necesario.`);
  }
  return edit;
}

/** El documento con el texto añadido al final de una sección o, sin ella, al final. */
function append(content: string, { fuente, seccion, instruccion }: Edit): string {
  const { title } = BRAND_SOURCES[fuente];
  if (fuente.endsWith('.css')) throw new InputError(`En «${title}» copia en \`anterior\` la línea que cambia o la que queda al lado.`);
  const lines = content.trimEnd().split('\n');
  let end = lines.length;
  if (seccion) {
    const level = (line: string) => /^#+(?=\s)/.exec(line)?.[0].length ?? 0;
    const heading = (line: string) => line.replace(/^#+\s*/, '').trim().toLowerCase();
    const start = lines.findIndex((line) => level(line) && heading(line) === heading(seccion));
    if (start < 0) throw new InputError(`«${title}» no tiene la sección «${seccion}».`);
    const next = lines.findIndex((line, index) => index > start && level(line) > 0 && level(line) <= level(lines[start]));
    if (next > 0) end = next;
  }
  return `${[lines.slice(0, end).join('\n').trimEnd(), instruccion, lines.slice(end).join('\n')].filter(Boolean).join('\n\n')}\n`;
}

/** Los documentos como quedarían con los cambios. Lo que no se nombra queda como estaba. */
function draft(ctx: Context, profile: string, edits: Edit[]): Map<BrandSource, string> {
  const files = filesOf(ctx, profile);
  const next = new Map<BrandSource, string>();
  for (const edit of edits) {
    const { title } = BRAND_SOURCES[edit.fuente];
    const content = next.get(edit.fuente) ?? (read(ctx, profile, edit.fuente) ?? '').replaceAll('\r\n', '\n');
    if (edit.anterior) {
      const at = content.indexOf(edit.anterior);
      if (at < 0) throw new InputError(`«${title}» no dice eso ahora. Ábrelo y copia en \`anterior\` el fragmento exacto.`);
      if (content.includes(edit.anterior, at + 1)) throw new InputError(`Ese fragmento aparece varias veces en «${title}»: copia uno más largo.`);
      next.set(edit.fuente, content.slice(0, at) + edit.instruccion + content.slice(at + edit.anterior.length));
    } else next.set(edit.fuente, append(content, edit));
    for (const key of resourceRefs(edit.instruccion)) files.resources.read(key);
  }
  // Una regla vive en un solo documento: repetida, un cambio posterior dejaría dos versiones.
  for (const { fuente, instruccion } of edits) {
    if (!instruccion || fuente.endsWith('.css')) continue;
    const repeated = SOURCES.find((name) => name !== fuente && (next.get(name) ?? read(ctx, profile, name) ?? '').includes(instruccion));
    if (repeated) throw new InputError(`Esa instrucción ya está en «${BRAND_SOURCES[repeated].title}»: no la repitas en otro documento.`);
  }
  for (const [name, content] of next) files.check(BRAND_SOURCES[name].kind, name, content);
  return next;
}

/** El cambio como lo lee la persona: los recursos citados, por su nombre. */
function changesText(ctx: Context, { profile, scope, edits }: Payload): string {
  const { resources } = filesOf(ctx, profile);
  return [
    ...edits.flatMap(({ fuente, anterior, instruccion }) => [
      `${BRAND_SOURCES[fuente].title}:`,
      ...(anterior
        ? [`Antes: ${withResourceNames(anterior, resources)}`, instruccion ? `Después: ${withResourceNames(instruccion, resources)}` : 'Se quita.']
        : [`Se añade: ${withResourceNames(instruccion, resources)}`]),
    ]),
    `Alcance: ${scope}`,
  ].join('\n');
}

const nameOf = (ctx: Context, profile: string) => ctx.store.getProfile(profile)?.name ?? profile;

/** Cambiar la marca del perfil. Rige desde el siguiente encargo; lo que ya está en marcha conserva la de antes. */
export const changeBrand: ActionKind<Payload> = {
  prepare(ctx, profile, { campo, alcance, conflicto, cambios }) {
    const field = (Object.keys(BRAND_FIELDS) as BrandField[]).find((name) => name === campo);
    if (!field) throw new InputError(`Usa uno de estos campos: ${Object.keys(BRAND_FIELDS).join(', ')}.`);
    const scope = text(alcance);
    if (!scope) throw new InputError('Falta el alcance: a qué piezas aplica.');
    if (!Array.isArray(cambios) || !cambios.length || cambios.length > MAX_EDITS) throw new InputError(`Propón entre 1 y ${MAX_EDITS} cambios.`);
    const payload = { profile, field, scope, edits: cambios.map(readEdit) };
    draft(ctx, profile, payload.edits);
    const name = nameOf(ctx, profile);
    const conflict = text(conflicto);
    return {
      payload,
      target: field,
      summary: {
        title: `Cambiar ${BRAND_FIELDS[field]} de ${name}`,
        detail: [
          changesText(ctx, payload),
          ...(conflict ? [`Choca con la guía: ${conflict}`] : []),
          `Se aplicará a las nuevas piezas de ${name}. Las que ya están en marcha conservan sus instrucciones.`,
        ].join('\n'),
        confirm: 'Cambiar la marca',
      },
    };
  },
  version: (ctx, profile, { edits }) => hash(JSON.stringify([...new Set(edits.map(({ fuente }) => fuente))].map((name) => read(ctx, profile, name)))),
  run(ctx, payload) {
    const { profile, edits } = payload;
    const next = draft(ctx, profile, edits);
    const done = changesText(ctx, payload);
    lifecycle.keepBrand(ctx, profile);
    const files = filesOf(ctx, profile);
    for (const [name, content] of next) files.write(BRAND_SOURCES[name].kind, name, content, 'marca');
    return `${done}\nYa rige para las nuevas piezas de ${nameOf(ctx, profile)}.`;
  },
};

const LOGO_TYPES = ['image/svg+xml', 'image/png', 'image/jpeg', 'image/webp'];
const ownLogos = (ctx: Context, profile: string) =>
  filesOf(ctx, profile).resources.list().filter(({ kind, scope }) => kind === 'logo' && scope === 'perfil');

/** Cambiar el logo del perfil por una imagen adjunta en el chat. Con un solo logo, es su versión siguiente. */
export const changeLogo: ActionKind<{ profile: string; attachment: string }> = {
  prepare(ctx, profile, { adjunto }) {
    const { attachment } = attachmentFile(ctx, profile, text(adjunto));
    if (!LOGO_TYPES.includes(attachment.mime)) throw new InputError('El logo tiene que ser una imagen SVG, PNG, JPG o WebP.');
    const logos = ownLogos(ctx, profile);
    const name = nameOf(ctx, profile);
    return {
      payload: { profile, attachment: attachment.id },
      target: 'logo',
      summary: {
        title: `Cambiar el logo de ${name}`,
        detail: [
          `Archivo: ${attachment.name}.`,
          logos.length === 1 ? `Sustituye a «${logos[0].name}», que queda en su historial.` : 'Se añade a los logos del perfil.',
          'Alcance: todas las piezas',
          `Se aplicará a las nuevas piezas de ${name}. Las que ya están en marcha conservan el logo anterior.`,
        ].join('\n'),
        confirm: 'Cambiar el logo',
      },
    };
  },
  version: (ctx, profile) => ownLogos(ctx, profile).map(resourceKey).join(','),
  async run(ctx, { profile, attachment: id }) {
    const { folder, file, attachment } = attachmentFile(ctx, profile, id);
    const form = new FormData();
    form.set('kind', 'logo');
    form.set('files', new File([readFileSync(join(folder, file))], attachment.name, { type: attachment.mime }));
    const uploads = await validateResources(form, ctx.config.chromiumPath);
    lifecycle.keepBrand(ctx, profile);
    const files = filesOf(ctx, profile);
    const logos = ownLogos(ctx, profile);
    const current = logos.length === 1 ? logos[0] : null;
    const [saved] = files.resources.save(uploads, current?.id);
    // Los documentos y templates citan el logo por versión: pasan a la nueva, o seguirían usando la anterior.
    if (current) {
      for (const kind of ['bases', 'templates'] as const) {
        for (const name of files.list(kind)) {
          const content = files.read(kind, name) ?? '';
          const next = content.replaceAll(new RegExp(`recurso:${current.id}-v\\d+`, 'g'), `recurso:${resourceKey(saved)}`);
          if (next !== content) files.write(kind, name, next, 'marca');
        }
      }
    }
    return `El logo cambió. Ya rige para las nuevas piezas de ${nameOf(ctx, profile)}.`;
  },
};
