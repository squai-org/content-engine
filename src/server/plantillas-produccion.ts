/**
 * Las plantillas que recibe quien compone un post o un carrusel: las de su formato, con su contexto y su muestra, las que
 * nombra el pedido en la versión que cita, y la lista de las demás. Qué usar, combinar o descartar lo decide quien compone.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { filesUnder } from './composicion.ts';
import type { Context } from './context.ts';
import type { Item } from './domain.ts';
import { citedTemplate, type ProfileFiles } from './insumos.ts';
import { isSlide, offer, readableTemplate, TEMPLATES, write } from './laminas.ts';
import type { McpResult, Tool } from './mcp.ts';
import { currentTemplate, drawSample, formatsOf, isDesign, partsOf, savedTemplate, sheetOf, templateCite, type TemplateCite, templateCites, templateFile, templateId, unpack, versionOf } from './plantillas.ts';
import { imageContent } from './resource-tools.ts';

const SAMPLES = 'muestras';
const spoken = new Intl.ListFormat('es');
type Staged = { lines: string[]; missing: TemplateCite[]; offered: Map<string, string>; tools: Tool[] };
type Request = { item: Item; profile: ProfileFiles; dir: string; format: string; signal?: AbortSignal; onProblem: (text: string) => void };

/** Lo que cita el pedido de una pieza, con sus anotaciones. */
export const citedTemplates = ({ message, annotations }: Pick<Item, 'message' | 'annotations'>): TemplateCite[] => templateCites(JSON.stringify([message, annotations]));

export async function stageTemplates(ctx: Context, { item, profile, dir, format, signal, onProblem }: Request): Promise<Staged> {
  const live = ctx.workspace.profile(item.profile_id);
  const offered = new Map<string, string>();
  /** Deja una plantilla y su muestra en la carpeta, y la cuenta. */
  const stage = async (id: string, html: string, version: number | null, path: string, files: ProfileFiles, asked: boolean): Promise<{ line: string; images: string[] }> => {
    const { name, context } = sheetOf(id, html);
    const cite = version === null ? '' : templateCite(id, version);
    if (cite) offered.set(cite, name);
    const design = isDesign(html);
    if (design) {
      if (!existsSync(join(dir, path))) unpack(dir, partsOf(html), files, path);
    } else offer(join(dir, path), () => readableTemplate(dir, files, html));
    const { images, problems } = await drawSample(ctx, files, html, signal).catch((error: unknown) => {
      signal?.throwIfAborted();
      return { images: [], problems: [error instanceof Error ? error.message : String(error)] };
    });
    if (problems.length) onProblem(`Sin muestra de «${name}»: ${problems.join(' ')}`);
    const base = posix.basename(path, '.html');
    const samples = images.map((image, index) => {
      const sample = `${SAMPLES}/${base}-${index + 1}.jpg`;
      write(join(dir, sample), readFileSync(image));
      return `\`${sample}\``;
    });
    const how = design
      ? 'Es un diseño guardado, con los textos de la pieza de la que salió: una lámina copiada a la raíz de la carpeta se ve igual.'
      : `Lleva \`{{campos}}\` donde iba el texto.${/<script/i.test(html) ? ' Su script aquí no corre: lo que hacía va en el HTML o el CSS de la lámina.' : ''}`;
    return {
      line: `\`${path}\`: plantilla «${name}»${cite && `, \`${cite}\``}.${asked ? ' Es la que nombra la persona, en esa versión.' : ''} ${context ? `Contexto: ${context}` : 'Nadie ha escrito para qué sirve.'}${samples.length ? ` Muestra: ${samples.join(', ')}.` : ''} ${how}`,
      images,
    };
  };

  const cited = citedTemplates(item);
  const lines: string[] = [];
  const missing: TemplateCite[] = [];
  const own = profile.templatesFor({ format: format as Item['format'] }).map(({ name }) => {
    const id = templateId(name);
    const html = profile.read('templates', name) as string;
    const current = profile === live || live.read('templates', name) === html ? currentTemplate(live, id)?.version : versionOf(live, id, html);
    return { id, html, version: current ?? null };
  });
  for (const each of cited) {
    const html = citedTemplate(ctx, item, each);
    if (html === null || !formatsOf(html).length) missing.push(each);
    // La vigente del formato ya va en la lista: ahí se dice que es la citada.
    else if (!own.some(({ id, version }) => id === each.id && version === each.version)) {
      lines.push((await stage(each.id, html, each.version, `${TEMPLATES}/${each.id}-v${each.version}${isDesign(html) ? '' : '.html'}`, profile, true)).line);
    }
  }
  for (const { id, html, version } of own) {
    const path = `${TEMPLATES}/${isDesign(html) ? (version === null ? id : `${id}-v${version}`) : templateFile(id)}`;
    lines.push((await stage(id, html, version, path, profile, cited.some((each) => each.id === id && each.version === version))).line);
  }

  const others = live.list('templates').filter((name) => name.endsWith('.html')).map(templateId).flatMap((id) => {
    if (own.some((each) => each.id === id)) return [];
    const found = currentTemplate(live, id);
    const formats = found ? formatsOf(found.html) : [];
    return found && formats.length ? [`«${sheetOf(id, found.html).name}», \`${templateCite(id, found.version)}\`, de ${spoken.format(formats)}: ${sheetOf(id, found.html).context || 'nadie ha escrito para qué sirve'}`] : [];
  });
  if (others.length) lines.push(`Otras plantillas del perfil, que trae la herramienta \`abrir_plantilla\`: ${others.join('; ')}.`);

  const open: Tool = {
    name: 'abrir_plantilla',
    description: 'Trae a la carpeta una plantilla de este perfil que no está en ella, o una versión anterior, y muestra cómo se ve.',
    inputSchema: { type: 'object', properties: { plantilla: { type: 'string', description: 'Como `plantilla:<id>-v<n>`.' } }, required: ['plantilla'], additionalProperties: false },
    async run({ plantilla }): Promise<McpResult> {
      const [wanted] = templateCites(String(plantilla ?? ''));
      const html = wanted && savedTemplate(live, wanted);
      if (!html || !formatsOf(html).length) return { content: [{ type: 'text', text: 'No existe esa plantilla en este perfil, o ya no se conserva esa versión.' }], isError: true };
      const { line, images } = await stage(wanted.id, html, wanted.version, `${TEMPLATES}/${wanted.id}-v${wanted.version}${isDesign(html) ? '' : '.html'}`, live, false);
      return { content: [{ type: 'text', text: line }, ...images.flatMap((image) => imageContent(readFileSync(image), 'image/jpeg') ?? [])], isError: false };
    },
  };
  return { lines, missing, offered, tools: lines.length ? [open] : [] };
}

/** Las muestras y los diseños guardados que ninguna lámina usa: no hace falta conservarlos en cada versión. */
export function unusedTemplates(dir: string): string[] {
  const files = filesUnder(dir);
  const written = files.filter((path) => isSlide(path) || (!path.startsWith(`${TEMPLATES}/`) && path.endsWith('.css'))).map((path) => readFileSync(join(dir, path), 'utf8')).join('\n');
  return files.filter((path) => path.startsWith(`${SAMPLES}/`) || (path.startsWith(`${TEMPLATES}/`) && path.split('/').length > 2 && !written.includes(path.split('/').slice(0, 2).join('/'))));
}
