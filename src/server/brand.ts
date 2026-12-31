/**
 * La marca de cada perfil: qué documentos la componen, qué valores tienen ahora y cómo se cambia su logo. No hay otra
 * copia: «Identidad visual» y «Voz y tono» se arman con esos documentos, los mismos que leen los agentes. Sus textos se
 * cambian como cualquier otro archivo (`file-changes.ts`).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { attachmentFile, attachmentForm, readableFile } from './attachments.ts';
import type { Context } from './context.ts';
import { BRAND_SOURCES, type BrandSource, type BrandValues, GUIDE, InputError, profileDir, resourceKey } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import type { ActionKind } from './proposals.ts';
import { resourceRefs, validateResources } from './resources.ts';
import { assetText } from './workspace-updates/assets.ts';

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

/** Lo que solo da forma al archivo: llaves, comentarios y el nombre de una sección. */
const STRUCTURE = /^\s*(?:$|---|[:.\w\s-]*\{|\}|\/?\*.*|.*\*\/|[\w-]+:\s*(?:\{\})?)\s*$/;

/** Los colores y las tipografías que dice un fragmento de los documentos de la marca, y cuántas líneas más trae. */
export function tokensOf(text: string): { colors: Map<string, string>; fonts: Map<string, string>; rest: number } {
  const found = { colors: new Map<string, string>(), fonts: new Map<string, string>(), rest: 0 };
  for (const line of text.split('\n')) {
    if (STRUCTURE.test(line)) continue;
    const { name, value } = property(line) ?? { name: '', value: '' };
    if (COLOR.test(value)) found.colors.set(name.replace(/^colou?r /, ''), value);
    else if (/^(?:fuente|font|family)/.test(name)) found.fonts.set(name, value.split(',')[0].replace(/["']/g, '').trim());
    else found.rest++;
  }
  return found;
}

const guideFolder = (profile: string) => `${profileDir(profile)}/guia`;

/** Los archivos de la guía vigente, en su orden. Un adjunto enviado no se borra: es el original. */
export function guideFiles(ctx: Pick<Context, 'workspace' | 'store'>, profile: string) {
  const ids = (read(ctx, profile, GUIDE) ?? '').matchAll(/\/guia\/([\da-f-]{36})\.\w+/g);
  return [...new Set([...ids].map(([, id]) => id))].flatMap((id) => {
    const found = ctx.store.attachments.get(id);
    return found?.profile_id === profile ? [found] : [];
  });
}

/** Los valores vigentes de la identidad visual, leídos de lo que usan las imágenes y el video. */
export function values(ctx: Pick<Context, 'workspace' | 'store'>, profile: string): BrandValues {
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
    guide: guideFiles(ctx, profile).map(({ id, name, mime }) => ({ name, mime, url: `/profiles/${profile}/attachments/${id}` })),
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
    return content?.trim() ? [JSON.stringify({ id: `marca:${kind}/${name}`, titulo: title, version: hash(content) })] : [];
  }).join('\n');
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const nameOf = (ctx: Context, profile: string) => ctx.store.getProfile(profile)?.name ?? profile;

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
        short: logos.length === 1 ? `Sustituye a «${logos[0].name}».` : 'Se añade a los logos del perfil.',
        confirm: 'Cambiar el logo',
      },
    };
  },
  version: (ctx, profile) => ownLogos(ctx, profile).map(resourceKey).join(','),
  async run(ctx, { profile, attachment: id }) {
    const uploads = await validateResources(attachmentForm(ctx, profile, id, { kind: 'logo' }), ctx.config.chromiumPath);
    lifecycle.keepInputs(ctx, profile);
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

const guideVersion = (ctx: Context, profile: string) => hash(read(ctx, profile, GUIDE) ?? '');

/** Usar unos adjuntos del chat como la guía de marca del perfil. Los originales se copian sin tocarlos a donde leen los agentes. */
export const useGuide: ActionKind<{ profile: string; attachments: string[]; contents: string }> = {
  prepare(ctx, profile, { adjuntos, contenido }) {
    const ids = [...new Set((Array.isArray(adjuntos) ? adjuntos : []).map(text))].filter(Boolean);
    if (!ids.length) throw new InputError('Falta el adjunto con la guía.');
    const contents = text(contenido);
    if (!contents) throw new InputError('Falta qué dice la guía.');
    const names = ids.map((id) => `«${readableFile(ctx, profile, id).attachment.name}»`).join(', ');
    const before = guideFiles(ctx, profile).map(({ name }) => `«${name}»`).join(', ');
    const name = nameOf(ctx, profile);
    return {
      payload: { profile, attachments: ids, contents },
      target: 'guia',
      summary: {
        title: `Usar ${names} como guía de marca de ${name}`,
        detail: [
          contents,
          before ? `Sustituye a ${before}, que queda en el historial.` : 'El original se conserva sin cambios.',
          `Se aplicará a las nuevas piezas de ${name}. Las que ya están en marcha siguen como empezaron.`,
        ].join('\n'),
        short: [contents.split('\n')[0], ...(before ? [`Sustituye a ${before}.`] : [])].join('\n'),
        confirm: 'Usar esta guía',
      },
    };
  },
  version: guideVersion,
  attachments: ({ attachments }) => attachments,
  standing(ctx, profile, { attachments }) {
    const current = guideFiles(ctx, profile).map(({ id }) => id);
    if (attachments.every((id) => current.includes(id))) return 'vigente';
    return current.length ? 'corregida' : 'retirada';
  },
  run(ctx, { profile, attachments, contents }) {
    const files = attachments.map((id) => readableFile(ctx, profile, id));
    lifecycle.keepInputs(ctx, profile);
    mkdirSync(join(ctx.workspace.root, guideFolder(profile)), { recursive: true });
    const lines = files.map(({ attachment: { id, name }, bytes }) => {
      const path = `${guideFolder(profile)}/${id}${extname(name).toLowerCase()}`;
      writeFileSync(join(ctx.workspace.root, path), bytes);
      return `- ${name}: \`${path}\``;
    });
    const index = assetText('210-guia.md').replace('{{archivos}}', () => lines.join('\n')).replace('{{contenido}}', () => contents);
    filesOf(ctx, profile).write('bases', GUIDE, index, 'marca');
    return `La guía ya rige para las nuevas piezas de ${nameOf(ctx, profile)}. El original está en Marca.`;
  },
};
