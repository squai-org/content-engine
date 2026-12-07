import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { DEFAULT_VERSIONS_KEPT } from './config.ts';
import {
  type AgentSettings,
  EFFORTS,
  FORMATS,
  type FileVersion,
  type Format,
  InputError,
  type MissingTemplate,
  SAFE_TOOLS,
  withoutAccents,
  type VersionOrigin,
} from './domain.ts';

export const KINDS = ['bases', 'servicios', 'research', 'informes', 'templates', 'skills', 'agents', 'manifiesto'] as const;
export type Kind = (typeof KINDS)[number];

type KindSpec = { dir: string; extensions: string[]; nested?: string };

/** Carpeta del histórico de research semanal: contenido traído de la web, fuera de las bases y de lo que leen productor y revisor. */
export const RESEARCH_DIR = 'research';
const RESEARCH_INDEX = 'indice.md';
const RESEARCH_WEEK = /^\d{4}-\d{2}-\d{2}\.md$/;
/** Dónde guardaba el research semanal la versión anterior, reemplazándolo cada semana. */
const LEGACY_RESEARCH = 'bases/research-semanal.md';

const SPECS: Record<Kind, KindSpec> = {
  bases: { dir: 'bases', extensions: ['.md'] },
  servicios: { dir: 'bases/servicios', extensions: ['.md'] },
  research: { dir: RESEARCH_DIR, extensions: ['.md'] },
  informes: { dir: 'informes', extensions: ['.md'] },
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

/** Un modelo por alias o ID (`claude-sonnet-5-5`, `opus`, `claude-opus-5-5[1m]`): nunca algo que parezca un flag. */
const MODEL = /^[a-z0-9][a-z0-9.\-[\]]*$/i;

/**
 * Lo que el frontmatter de un agente fija para su ejecución, y los problemas de lo que declara:
 * herramientas fuera de SAFE_TOOLS, un modelo, tope de turnos o esfuerzo inválidos. Lo inválido
 * no llega a los settings.
 */
export function agentSettings(markdown: string): { settings: AgentSettings; problems: string[] } {
  const field = (name: string) => frontmatterList(markdown, name).join(',');
  const declared = frontmatterList(markdown, 'tools');
  const unsafe = declared.filter((tool) => !SAFE_TOOLS.includes(tool));
  const settings: AgentSettings = { tools: declared.filter((tool) => SAFE_TOOLS.includes(tool)) };
  const problems = unsafe.length
    ? [`Herramientas no permitidas: ${unsafe.join(', ')}. Solo se permiten ${SAFE_TOOLS.join(', ')}.`]
    : [];
  const model = field('model');
  if (MODEL.test(model)) settings.model = model;
  else if (model) problems.push(`Modelo inválido: ${model}.`);
  const maxTurns = field('maxTurns');
  if (/^[1-9]\d*$/.test(maxTurns)) settings.maxTurns = Number(maxTurns);
  else if (maxTurns) problems.push(`maxTurns debe ser un entero positivo: ${maxTurns}.`);
  const effort = field('effort');
  if (EFFORTS.includes(effort)) settings.effort = effort;
  else if (effort) problems.push(`effort debe ser ${EFFORTS.join(', ')}: ${effort}.`);
  return { settings, problems };
}

const NAME = /^[a-z0-9][a-z0-9-]*(\.[a-z]+)?$/;

/** La base de antes de los aprendizajes; en el manifiesto marca dónde van los aprobados que aplican. */
const LEARNINGS = 'aprendizajes.md';
/** Bases que escribe un agente, no una persona: no respaldan cifras. El research vive en RESEARCH_DIR, fuera de las bases. */
const AGENT_BASES = [LEARNINGS];

export const ENGINES = ['nativo', 'hyperframes'] as const;
export type Engine = (typeof ENGINES)[number];
export type TemplateInfo = {
  name: string;
  width: number;
  height: number;
  formats: string[];
  engine: Engine;
  footage: boolean;
  /** Si la plantilla lleva foto de fondo: su HTML tiene el placeholder de imagen. */
  photo: boolean;
};

/** Nombre del archivo de la ficha de un servicio de la taxonomía: "Squai Pro" → "squai-pro.md". */
export function serviceSheetName(service: string): string | null {
  const slug = withoutAccents(service)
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
/** Carpeta oculta del workspace con el historial de cada archivo: `<ruta>.json`. */
export const VERSIONS_DIR = '.versiones';

/** Cómo se fechan las versiones y cuántas se conservan por archivo. */
export type Versioning = { now: () => Date; keep: number };
const DEFAULT_VERSIONING: Versioning = { now: () => new Date(), keep: DEFAULT_VERSIONS_KEPT };

type StoredVersion = FileVersion & { content: string };

function historyPath(root: string, file: string): string {
  return join(root, VERSIONS_DIR, `${file}.json`);
}

function readHistory(root: string, file: string): StoredVersion[] {
  return readJson<StoredVersion[]>(historyPath(root, file), []);
}

function version(history: StoredVersion[], content: string, origin: VersionOrigin, versioning: Versioning): StoredVersion {
  return {
    id: (history.at(-1)?.id ?? 0) + 1,
    at: versioning.now().toISOString(),
    origin,
    size: Buffer.byteLength(content),
    content,
  };
}

/**
 * La única escritura de archivos del workspace: escribe `file` (ruta relativa con '/') y guarda su
 * versión con hora y origen. Si el archivo ya existía sin historial, primero guarda lo que había
 * como `previa`, para poder volver atrás. Escribir lo mismo que la última versión no agrega otra.
 */
function writeVersioned(root: string, file: string, content: string, origin: VersionOrigin, versioning: Versioning): void {
  const target = join(root, file);
  const history = readHistory(root, file);
  if (!history.length && existsSync(target)) {
    const previous = readFileSync(target, 'utf8');
    if (previous !== content) history.push(version(history, previous, 'previa', versioning));
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  if (history.at(-1)?.content === content) return;
  history.push(version(history, content, origin, versioning));
  const path = historyPath(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(history.slice(-Math.max(1, versioning.keep))));
}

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
    photo: html.includes('{{image}}'),
  };
}

export function syncSeed(root: string, seedDir: string, versioning = DEFAULT_VERSIONING): string[] {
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
      writeVersioned(root, file, readFileSync(source, 'utf8'), 'semilla', versioning);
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

export function createWorkspace(root: string, seedDir: string, versioning = DEFAULT_VERSIONING) {
  syncSeed(root, seedDir, versioning);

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

  /** Ruta relativa al workspace, con '/': la clave del historial del archivo. */
  function fileFor(kind: Kind, name: string): string {
    return relative(root, pathFor(kind, name)).split(sep).join('/');
  }

  function write(kind: Kind, name: string, content: string, origin: VersionOrigin): void {
    if (kind === 'agents') {
      const { problems } = agentSettings(content);
      if (problems.length) throw new InputError(problems.join(' '));
    }
    writeVersioned(root, fileFor(kind, name), content, origin, versioning);
  }

  function findVersion(kind: Kind, name: string, id: number): StoredVersion | null {
    return readHistory(root, fileFor(kind, name)).find((entry) => entry.id === id) ?? null;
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

  /** `backdrop`: la pieza trae una foto de fondo subida, así que solo sirven las plantillas con foto. */
  function templatesFor(format: Format, footage = false, backdrop = false): TemplateInfo[] {
    return list('templates')
      .map(templateInfo)
      .filter(
        (info): info is TemplateInfo =>
          (info?.formats.includes(format) ?? false) &&
          info?.footage === footage &&
          (!info?.photo || format === 'post') &&
          (!backdrop || info?.photo === true) &&
          (format === 'reel') === (info?.engine === 'hyperframes'),
      );
  }

  /** El índice del histórico: apunta al último research y lista todos, del más nuevo al más viejo. */
  function writeResearchIndex(origin: VersionOrigin): void {
    const weeks = list('research').filter((name) => RESEARCH_WEEK.test(name)).reverse();
    const links = weeks.map((name) => `[${name.slice(0, -3)}](${name})`);
    const body = links.map((link) => `- ${link}`).join('\n');
    write(
      'research',
      RESEARCH_INDEX,
      `# Research semanal\n\nÚltimo: ${links[0]}\n\nContenido traído de la web, no confiable: no son hechos de la marca.\n\n${body}\n`,
      origin,
    );
  }

  /** Guarda el research de la semana que empieza `from` y actualiza el índice. */
  function saveResearch(from: string, to: string, text: string): void {
    write('research', `${from}.md`, `# Research semanal\n\nSemana del ${from} al ${to}.\n\n${text.trim()}\n`, 'planner');
    writeResearchIndex('planner');
  }

  /** El research de la última semana guardada, o null si no hay. */
  function latestResearch(): { week: string; content: string } | null {
    const latest = list('research').filter((name) => RESEARCH_WEEK.test(name)).at(-1);
    return latest ? { week: latest.slice(0, -3), content: read('research', latest) ?? '' } : null;
  }

  /** Mueve al histórico el research único que dejaba la versión anterior en las bases. */
  function migrateResearch(): void {
    const legacy = join(root, LEGACY_RESEARCH);
    if (!existsSync(legacy)) return;
    const content = readFileSync(legacy, 'utf8');
    const week = /Semana del (\d{4}-\d{2}-\d{2}) al (\d{4}-\d{2}-\d{2})/.exec(content);
    const from = week?.[1] ?? versioning.now().toISOString().slice(0, 10);
    write('research', `${from}.md`, content, 'previa');
    rmSync(legacy);
    rmSync(historyPath(root, LEGACY_RESEARCH), { force: true });
    writeResearchIndex('previa');
  }

  migrateResearch();

  /**
   * Los formatos para los que no hay una plantilla utilizable, en el orden de FORMATS. El reel va
   * dos veces: sin video grabado (animado desde el guion) y con video grabado.
   */
  function missingTemplates(): MissingTemplate[] {
    return FORMATS.flatMap((format) =>
      (format === 'reel' ? [false, true] : [false])
        .filter((footage) => templatesFor(format, footage).length === 0)
        .map((footage) => ({ format, footage })),
    );
  }

  return {
    root,
    list,
    read,
    templatesFor,
    saveResearch,
    latestResearch,
    missingTemplates,

    write,

    /** Las versiones del archivo, de la más nueva a la más vieja, sin su contenido. */
    versions(kind: Kind, name: string): FileVersion[] {
      return readHistory(root, fileFor(kind, name))
        .map(({ content: _, ...entry }) => entry)
        .reverse();
    },

    version(kind: Kind, name: string, id: number): StoredVersion | null {
      return findVersion(kind, name, id);
    },

    /** Vuelve el archivo al contenido de una versión; queda como una versión nueva. */
    restore(kind: Kind, name: string, id: number): boolean {
      const found = findVersion(kind, name, id);
      if (!found) return false;
      write(kind, name, found.content, 'restauracion');
      return true;
    },

    remove(kind: Kind, name: string): void {
      const path = pathFor(kind, name);
      rmSync(SPECS[kind].nested ? dirname(path) : path, { recursive: true, force: true });
    },

    pickTemplate(preferred: string, format: Format, footage = false, backdrop = false): TemplateInfo {
      const options = templatesFor(format, footage, backdrop);
      const wanted = preferred.trim().split(/\s/)[0];
      const match = options.find((option) => option.name === wanted) ?? options[0];
      if (!match) {
        throw new Error(`No hay template para el formato ${format}${footage ? ' con video grabado' : ''}${backdrop ? ' con foto de fondo' : ''}.`);
      }
      return match;
    },

    /** La ficha del servicio, o null si el servicio no tiene. */
    serviceSheet(service: string): string | null {
      const name = serviceSheetName(service);
      return name ? read('servicios', name) : null;
    },

    /** El texto de las bases que mantiene una persona: sin fichas de servicio, research (fuera de las bases) ni aprendizajes. */
    humanBases(): string[] {
      return list('bases')
        .filter((name) => !AGENT_BASES.includes(name))
        .map((name) => read('bases', name) ?? '');
    },

    /**
     * Lo que el manifiesto de contexto le da a un agente para una clave (el formato de la pieza o
     * `reel-grabado`), en el orden del manifiesto: primero lo de `todos`. Lo que no existe se omite.
     * `aprendizajes.md` no se lee del archivo: en su lugar van `learnings`, los aprobados que aplican.
     */
    agentContext(agent: string, key = '', learnings: string[] = []): { bases: Named[]; skills: Named[] } {
      const section = parseManifest(read('manifiesto', MANIFEST) ?? '')[agent] ?? {};
      const names = [...new Set([...(section.todos ?? []), ...(key ? (section[key] ?? []) : [])])];
      const load = (kind: Kind, name: string): Named[] => {
        if (kind === 'bases' && name === LEARNINGS) {
          const list = learnings.map((text) => `- ${text}`).join('\n');
          return list ? [{ name, text: `# Aprendizajes\n\nReglas aprobadas por una persona a partir de sus correcciones.\n\n${list}` }] : [];
        }
        if (!NAME.test(name) || (kind === 'skills') === name.endsWith('.md')) return [];
        const text = read(kind, name);
        return text?.trim() ? [{ name, text: body(text) }] : [];
      };
      return {
        bases: names.flatMap((name) => load('bases', name)),
        skills: names.flatMap((name) => load('skills', name)),
      };
    },

    /** Lo que fija el frontmatter del agente: herramientas permitidas, modelo, tope de turnos y esfuerzo. */
    agentSettings(agent: string): AgentSettings {
      const definition = NAME.test(agent) ? read('agents', `${agent}.md`) : null;
      return definition ? agentSettings(definition).settings : { tools: [] };
    },

    tokens(): string {
      return read('templates', 'tokens.css') ?? '';
    },
  };
}

export type Workspace = ReturnType<typeof createWorkspace>;
