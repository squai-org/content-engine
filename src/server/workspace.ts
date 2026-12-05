import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { type Format, InputError } from './domain.ts';

export const KINDS = ['bases', 'servicios', 'templates', 'skills', 'agents', 'manifiesto'] as const;
export type Kind = (typeof KINDS)[number];

type KindSpec = { dir: string; extensions: string[]; nested?: string };

const SPECS: Record<Kind, KindSpec> = {
  bases: { dir: 'bases', extensions: ['.md'] },
  servicios: { dir: 'bases/servicios', extensions: ['.md'] },
  templates: { dir: 'templates', extensions: ['.html', '.css'] },
  skills: { dir: '.claude/skills', extensions: [], nested: 'SKILL.md' },
  agents: { dir: '.claude/agents', extensions: ['.md'] },
  manifiesto: { dir: 'contexto', extensions: ['.md'] },
};

/** El archivo del manifiesto de contexto dentro de su carpeta. */
export const MANIFEST = 'manifiesto.md';

/** Bases y skills de un agente, por clave: `todos` aplica a cualquier formato. */
export type Manifest = Record<string, Record<string, string[]>>;

/**
 * Lee el manifiesto de contexto: cada `## agente` abre su sección y cada `- clave: a, b` dice qué
 * recibe ese agente con esa clave (un formato, `reel-grabado` o `todos`). Lo que termina en `.md`
 * es una base; lo demás, una skill. El resto del texto es explicación y se ignora.
 */
export function parseManifest(text: string): Manifest {
  const manifest: Manifest = {};
  let section: Record<string, string[]> | null = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(\S+)\s*$/.exec(line);
    if (heading) {
      section = manifest[heading[1].toLowerCase()] ??= {};
      continue;
    }
    const entry = /^[-*]\s+([a-z0-9-]+)\s*:(.*)$/i.exec(line.trim());
    if (!section || !entry) continue;
    const names = entry[2].split(',').map((name) => name.trim().replace(/^`|`$/g, '')).filter(Boolean);
    const key = entry[1].toLowerCase();
    section[key] = [...(section[key] ?? []), ...names];
  }
  return manifest;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** Quita el frontmatter de un Markdown. */
function body(markdown: string): string {
  // Saltos de línea de Unix: el prompt sale igual en cualquier sistema y no rompe la caché.
  return markdown.replace(FRONTMATTER, '').replace(/\r\n/g, '\n').trim();
}

/** Los valores de un campo del frontmatter separados por coma, como `tools: Read, Glob`. */
function frontmatterList(markdown: string, field: string): string[] {
  const front = FRONTMATTER.exec(markdown)?.[1] ?? '';
  const value = new RegExp(`^${field}:(.*)$`, 'm').exec(front)?.[1] ?? '';
  return value.split(',').map((name) => name.trim()).filter(Boolean);
}

const NAME = /^[a-z0-9][a-z0-9-]*(\.[a-z]+)?$/;

export const ENGINES = ['nativo', 'hyperframes'] as const;
export type Engine = (typeof ENGINES)[number];
export type TemplateInfo = {
  name: string;
  width: number;
  height: number;
  formats: string[];
  engine: Engine;
  footage: boolean;
};

/** Nombre del archivo de la ficha de un servicio de la taxonomía: "Squai Pro" → "squai-pro.md". */
export function serviceSheetName(service: string): string | null {
  const slug = service
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug ? `${slug}.md` : null;
}

export type Named = { name: string; text: string };

export function isKind(value: string): value is Kind {
  return KINDS.includes(value as Kind);
}

const SEED_HISTORY = '.seed-history.json';
const SEED_MANIFEST = '.seed.json';

function fingerprint(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 16);
}

function walk(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    // Rutas con '/' en cualquier sistema: el manifiesto de la semilla no depende del separador.
    return entry.isDirectory() ? walk(path, base) : [relative(base, path).split(sep).join('/')];
  });
}

function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function templateMeta(html: string): Omit<TemplateInfo, 'name'> | null {
  const size = /<meta name="size" content="(\d+)x(\d+)"/.exec(html);
  const formats = /<meta name="formats" content="([^"]+)"/.exec(html);
  if (!size || !formats) return null;
  const engine = /<meta name="engine" content="([^"]+)"/.exec(html)?.[1] as Engine | undefined;
  return {
    width: Number(size[1]),
    height: Number(size[2]),
    formats: formats[1].split(',').map((format) => format.trim()),
    engine: engine && ENGINES.includes(engine) ? engine : 'nativo',
    footage: /<meta name="footage" content="si"/.test(html),
  };
}

export function syncSeed(root: string, seedDir: string): string[] {
  if (!existsSync(seedDir)) return [];
  mkdirSync(root, { recursive: true });
  const history = readJson<Record<string, string[]>>(join(seedDir, SEED_HISTORY), {});
  const manifestPath = join(root, SEED_MANIFEST);
  const manifest = readJson<Record<string, string>>(manifestPath, {});
  const fresh = !existsSync(manifestPath);
  const written: string[] = [];
  for (const file of walk(seedDir)) {
    if (file === SEED_HISTORY) continue;
    const source = join(seedDir, file);
    const target = join(root, file);
    const seedHash = fingerprint(source);
    const copy = () => {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, readFileSync(source));
      manifest[file] = seedHash;
      written.push(file);
    };
    if (!existsSync(target)) {
      if (manifest[file] !== seedHash) copy();
      continue;
    }
    const current = fingerprint(target);
    if (current === seedHash) manifest[file] = seedHash;
    else if (manifest[file] === current || (fresh && history[file]?.includes(current))) copy();
  }
  const current = new Set(walk(seedDir));
  for (const file of Object.keys(manifest)) {
    if (current.has(file)) continue;
    const target = join(root, file);
    if (existsSync(target) && (fingerprint(target) === manifest[file] || history[file]?.includes(fingerprint(target)))) {
      rmSync(target, { force: true });
    }
    delete manifest[file];
  }
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 1)}\n`);
  return written;
}

export function createWorkspace(root: string, seedDir: string) {
  syncSeed(root, seedDir);

  function pathFor(kind: Kind, name: string): string {
    const spec = SPECS[kind];
    if (!NAME.test(name)) throw new InputError('Nombre inválido.');
    if (spec.nested) {
      if (name.includes('.')) throw new InputError('Nombre inválido.');
      return join(root, spec.dir, name, spec.nested);
    }
    if (!spec.extensions.some((extension) => name.endsWith(extension))) {
      throw new InputError(`Extensión permitida: ${spec.extensions.join(', ')}.`);
    }
    return join(root, spec.dir, name);
  }

  function list(kind: Kind): string[] {
    const spec = SPECS[kind];
    const dir = join(root, spec.dir);
    if (!existsSync(dir)) return [];
    const entries = readdirSync(dir, { withFileTypes: true });
    const names = spec.nested
      ? entries
          .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, 'SKILL.md')))
          .map((entry) => entry.name)
      : entries
          .filter((entry) => entry.isFile() && spec.extensions.some((e) => entry.name.endsWith(e)))
          .map((entry) => entry.name);
    return names.sort();
  }

  function read(kind: Kind, name: string): string | null {
    const path = pathFor(kind, name);
    return existsSync(path) ? readFileSync(path, 'utf8') : null;
  }

  function templateInfo(name: string): TemplateInfo | null {
    const html = read('templates', name);
    if (!html || name.endsWith('.css')) return null;
    const meta = templateMeta(html);
    return meta ? { name, ...meta } : null;
  }

  function templatesFor(format: Format, footage = false): TemplateInfo[] {
    return list('templates')
      .map(templateInfo)
      .filter(
        (info): info is TemplateInfo =>
          (info?.formats.includes(format) ?? false) &&
          info?.footage === footage &&
          (format === 'reel') === (info?.engine === 'hyperframes'),
      );
  }

  return {
    root,
    list,
    read,
    templatesFor,

    write(kind: Kind, name: string, content: string): void {
      const path = pathFor(kind, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    },

    remove(kind: Kind, name: string): void {
      const path = pathFor(kind, name);
      rmSync(SPECS[kind].nested ? dirname(path) : path, { recursive: true, force: true });
    },

    pickTemplate(preferred: string, format: Format, footage = false): TemplateInfo {
      const options = templatesFor(format, footage);
      const wanted = preferred.trim().split(/\s/)[0];
      const match = options.find((option) => option.name === wanted) ?? options[0];
      if (!match) {
        throw new Error(`No hay template para el formato ${format}${footage ? ' con video grabado' : ''}.`);
      }
      return match;
    },

    /** La ficha del servicio, o null si el servicio no tiene. */
    serviceSheet(service: string): string | null {
      const name = serviceSheetName(service);
      return name ? read('servicios', name) : null;
    },

    /**
     * Lo que el manifiesto de contexto le da a un agente para una clave (el formato de la pieza o
     * `reel-grabado`), en el orden del manifiesto: primero lo de `todos`. Lo que no existe se omite.
     */
    agentContext(agent: string, key = ''): { bases: Named[]; skills: Named[] } {
      const section = parseManifest(read('manifiesto', MANIFEST) ?? '')[agent] ?? {};
      const names = [...new Set([...(section.todos ?? []), ...(key ? (section[key] ?? []) : [])])];
      const load = (kind: Kind, name: string): Named[] => {
        if (!NAME.test(name) || (kind === 'skills') === name.endsWith('.md')) return [];
        const text = read(kind, name);
        return text?.trim() ? [{ name, text: body(text) }] : [];
      };
      return {
        bases: names.flatMap((name) => load('bases', name)),
        skills: names.flatMap((name) => load('skills', name)),
      };
    },

    /** Las herramientas del frontmatter del agente; vacío si no declara. */
    agentTools(agent: string): string[] {
      const definition = NAME.test(agent) ? read('agents', `${agent}.md`) : null;
      return definition ? frontmatterList(definition, 'tools') : [];
    },

    tokens(): string {
      return read('templates', 'tokens.css') ?? '';
    },

    appendLearning(text: string): void {
      const path = join(root, 'bases', 'aprendizajes.md');
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, `\n- ${text.trim().replace(/\s+/g, ' ')}\n`);
    },
  };
}

export type Workspace = ReturnType<typeof createWorkspace>;
