import { isUtf8 } from 'node:buffer';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { DEFAULT_VERSIONS_KEPT } from './config.ts';
import { INITIAL_FILES, profileFiles, videoComponents } from './initial-files.ts';

/** El manifiesto con que nace el workspace: da su sección a un agente que el manifiesto propio no nombra. */
const DEFAULT_MANIFEST = parseManifest(INITIAL_FILES['contexto/manifiesto.md']);
import {
  type AgentSettings,
  EFFORTS,
  TEMPLATE_FORMATS,
  templateNeed,
  type FileVersion,
  type Format,
  InputError,
  type Insumos,
  type MissingTemplate,
  needLabel,
  type ProfileIdentity,
  profileDir,
  resourceKey,
  isResourceKey,
  requiresCtaWord,
  SAFE_TOOLS,
  SISTEMA_DE_VIDEO,
  SQUAI,
  type Taxonomy,
  type TemplateNeed,
  slug,
  type VersionOrigin,
  type VersionSource,
  type LibraryScope,
  VALUE_SCHEMAS,
  type Values,
  type ValueSchema,
} from './domain.ts';
import { readValues, valueBlockProblems } from './valores.ts';
import { brandDrawingProblems, brandDrawings, brandSvg } from './peeps.ts';
import { type Catalog, VIDEO_ASSETS } from './graficos.ts';
import type { CatalogSource } from './catalogo.ts';
import { frozenLibrary, layeredLibrary, resourceLibrary } from './resources.ts';

/** Un archivo del catálogo de video: íconos y personajes SVG o fuentes, sin subcarpetas ni rutas relativas. */
const VIDEO_ASSET = /^(?:icons|peeps|fonts)\/[a-z0-9][a-z0-9_.-]*\.(?:svg|woff2)$/i;

export const KINDS = ['bases', 'servicios', 'research', 'informes', 'templates', 'skills', 'agents', 'manifiesto', 'redes', 'componentes'] as const;
export type Kind = (typeof KINDS)[number];

/** `general`: la carpeta de la Biblioteca General de un tipo que también tiene archivos de cada perfil (en `dir`). */
type KindSpec = { dir: string; extensions: string[]; nested?: string; general?: string };

/**
 * Carpeta del histórico de research semanal dentro de cada perfil: contenido traído de la web, fuera
 * de las bases y de lo que leen productor y revisor.
 */
export const RESEARCH_DIR = 'research';
const RESEARCH_INDEX = 'indice.md';
const RESEARCH_WEEK = /^\d{4}-\d{2}-\d{2}\.md$/;

/** La carpeta de squai, dueño de lo que la versión anterior tenía en la raíz. */
const PROFILE = profileDir(SQUAI.id);
/** Las skills de los templates del perfil; las genéricas de formato siguen en `.claude/skills`. */
const PROFILE_SKILLS = `${PROFILE}/skills`;
const SKILLS = '.claude/skills';
/** Lo que un perfil nuevo puede copiar de otro para no nacer bloqueado: templates con sus tokens, sistemas de diseño y de video, y las skills de sus templates. */
/** Los personajes de marca del perfil: los arma el motion con las partes de Open Peeps. */
const BRAND_CHARACTERS_FILE = 'personajes.md';
const COPIED = [BRAND_CHARACTERS_FILE, 'templates', 'skills', 'sistema-de-diseno.md', 'sistema-de-video.md'];
/** Dónde guardaba el research semanal la versión anterior, reemplazándolo cada semana (ya movido al perfil). */
const LEGACY_RESEARCH = `${PROFILE}/research-semanal.md`;
/** La taxonomía de un perfil: pilares, servicios, embudo, llamadas a la acción, ganchos y situaciones. */
function taxonomyFile(profile: string): string {
  return `${profileDir(profile)}/taxonomia.json`;
}
/** Lo que tiene un perfil que no guardó su taxonomía: nada. Squai guarda la suya al arrancar (wiring.ts). */
const EMPTY_TAXONOMY: Taxonomy = { pillars: [], services: [], funnel: [], ctas: [], hooks: [], situations: [] };

/** Al leer o guardar, conserva solo las marcas de CTA que siguen en la lista del perfil. */
function forProfile(profile: ProfileIdentity, taxonomy: Taxonomy): Taxonomy {
  const { ctas, ctasWithWord = [] } = taxonomy;
  return {
    ...taxonomy,
    ...(profile.type === 'persona' && { services: [] }),
    ...(ctas.length > 0 && { ctasWithWord: ctas.filter((cta) => ctasWithWord.includes(cta)) }),
  };
}

/** Dónde vive cada tipo de archivo; los de perfil (bases, fichas, research, templates) en la carpeta de `profile`. */
function specsFor(profile: string): Record<Kind, KindSpec> {
  const dir = profileDir(profile);
  return {
    bases: { dir, extensions: ['.md'] },
    servicios: { dir: `${dir}/servicios`, extensions: ['.md'] },
    research: { dir: `${dir}/${RESEARCH_DIR}`, extensions: ['.md'] },
    informes: { dir: 'informes', extensions: ['.md'] },
    templates: { dir: `${dir}/templates`, extensions: ['.html', '.css'] },
    skills: { dir: SKILLS, extensions: [], nested: 'SKILL.md' },
    agents: { dir: '.claude/agents', extensions: ['.md'] },
    manifiesto: { dir: 'contexto', extensions: ['.md'] },
    redes: { dir: 'redes', extensions: ['.md'] },
    componentes: { dir: `${dir}/componentes`, general: 'componentes', extensions: ['.html'] },
  };
}

/**
 * La carpeta del catálogo de skills: una carpeta por entrada con su SKILL.md y su ejemplo. Vive fuera de
 * `.claude/skills` para que ni Claude Code ni el manifiesto la carguen: una opción llega al agente solo si se elige.
 */
const CATALOG_DIR = 'catalogo';
const CATALOG_ENTRY = /^catalogo\/[a-z0-9][a-z0-9_-]*\/SKILL\.md$/i;
const CATALOG_FILE = /^[a-z0-9][a-z0-9_-]*\.[a-z0-9]+$/i;

/** El archivo del manifiesto de contexto dentro de su carpeta. */
export const MANIFEST = 'manifiesto.md';

/**
 * El agente cuya sección abre la línea `## agente` del manifiesto, en minúsculas; null si la línea no es un título.
 * Es una función y no una constante: el manifiesto se lee mientras se cargan los módulos que importan este.
 */
function manifestHeading(line: string): string | null {
  return /^##\s+(\S+)\s*$/.exec(line)?.[1].toLowerCase() ?? null;
}

/**
 * Las líneas del manifiesto con `entry` al final de la sección del agente, antes de las líneas en blanco que la
 * separan de la siguiente; null si el agente no tiene sección.
 */
export function withSectionEntry(lines: string[], agent: string, entry: string): string[] | null {
  const start = lines.findIndex((line) => manifestHeading(line) === agent);
  if (start < 0) return null;
  const next = lines.findIndex((line, index) => index > start && manifestHeading(line) !== null);
  let end = next < 0 ? lines.length : next;
  while (end > start + 1 && !lines[end - 1].trim()) end -= 1;
  return [...lines.slice(0, end), entry, ...lines.slice(end)];
}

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
    const heading = manifestHeading(line);
    if (heading) {
      section = manifest[heading] ??= {};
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

/** `DESIGN.md` conserva el nombre que usa HyperFrames para la especificación de marca de un proyecto. */
const NAME = /^(?:[a-z0-9][a-z0-9-]*(\.[a-z]+)?|DESIGN\.md)$/;

/**
 * La procedencia de una skill oficial instalada por una actualización del workspace (`PROCEDENCIA.json` en su
 * carpeta): una skill con ella es de solo lectura en Biblioteca.
 */
export const OFFICIAL_SKILL_FILE = 'PROCEDENCIA.json';
export type OfficialSkill = { origin: string; version: string; revision: string; license: string };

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
  /** Si la plantilla es un marco de reel animado: su HTML tiene el lugar de la composición. */
  marco: boolean;
};

/** Nombre del archivo de la ficha de un servicio de la taxonomía: "Squai Pro" → "squai-pro.md". */
export function serviceSheetName(service: string): string | null {
  const name = slug(service);
  return name ? `${name}.md` : null;
}

export type Named = { name: string; text: string };

/** Lo que lee la producción de una pieza: sin research ni informes, que solo lee el planner. */
/** Los tipos de archivo que tiene cada perfil; los demás son de la Biblioteca General. */
const PROFILE_KINDS: readonly Kind[] = ['bases', 'servicios', 'research', 'templates'];
const PRODUCTION_KINDS: readonly Kind[] = ['bases', 'servicios', 'templates', 'skills', 'agents', 'manifiesto', 'redes', 'componentes'];
/** Los dibujos del catálogo de video que la lista de skills nombra: son de la biblioteca compartida, no del perfil. */
const DRAWING = /^(?:icono|personaje)-/;

/** Unos insumos aprobados y de dónde salen sus contenidos: lo que una pieza lee en lugar del perfil actual. */
export type Congelado = {
  insumos: Insumos;
  blob: (hash: string) => Buffer<ArrayBuffer> | null;
  /** Un archivo común del workspace (relativo a su raíz) en la copia de la pieza, copiado la primera vez que lo usa. */
  shared: (rel: string) => string | null;
};

export function isKind(value: string): value is Kind {
  return KINDS.includes(value as Kind);
}

/** Carpeta oculta del workspace con el historial de cada archivo: `<ruta>.json`. */
/** La carpeta de los recursos visuales de la Biblioteca General. */
const GENERAL_RESOURCES = 'recursos';

export const VERSIONS_DIR = '.versiones';
/** La biblioteca de sonidos, compartida entre perfiles: sus efectos y la lista de ánimos de los temas. */
export const EFFECTS_DIR = 'sonidos/efectos';
const MOODS_FILE = 'sonidos/animos.json';

/** Cómo se fechan las versiones y cuántas se conservan por archivo. */
export type Versioning = { now: () => Date; keep: number };
const DEFAULT_VERSIONING: Versioning = { now: () => new Date(), keep: DEFAULT_VERSIONS_KEPT };

type StoredVersion = FileVersion & { content: string };

export function historyPath(root: string, file: string): string {
  return join(root, VERSIONS_DIR, `${file}.json`);
}

function readHistory(root: string, file: string): StoredVersion[] {
  return readJson<StoredVersion[]>(historyPath(root, file), []);
}

function version(
  history: StoredVersion[],
  content: string | Uint8Array,
  origin: VersionOrigin,
  versioning: Versioning,
  source?: VersionSource,
): StoredVersion {
  const binary = typeof content !== 'string' && !isUtf8(content);
  return {
    id: (history.at(-1)?.id ?? 0) + 1,
    at: versioning.now().toISOString(),
    origin,
    size: Buffer.byteLength(content),
    ...(source && { source }),
    ...(binary && { encoding: 'base64' as const }),
    content: typeof content === 'string' ? content : Buffer.from(content).toString(binary ? 'base64' : 'utf8'),
  };
}

/**
 * La única escritura de archivos del workspace: escribe `file` (ruta relativa con '/') y guarda su
 * versión con hora y origen. Si el archivo ya existía sin historial, primero guarda lo que había
 * como `previa`, para poder volver atrás. Los lotes numerados siempre dejan versión. Devuelve si
 * se reemplazó una edición manual en Archivos o directamente en disco.
 */
function writeVersioned(
  root: string,
  file: string,
  content: string | Uint8Array | null,
  origin: VersionOrigin,
  versioning: Versioning,
  source?: VersionSource,
  update?: number,
): boolean {
  const target = join(root, file);
  const history = readHistory(root, file);
  const last = history.at(-1);
  let manual = false;
  if ((!last || update) && existsSync(target)) {
    const previous = readFileSync(target);
    const changed = content === null || !previous.equals(Buffer.from(content));
    const outside = last && (last.deleted || !previous.equals(Buffer.from(last.content, last.encoding)));
    if (changed && (!last || outside)) history.push(version(history, previous, 'previa', versioning));
    manual = changed && (!!outside || last?.origin === 'archivos' || (last?.origin === 'restauracion' && !last.update));
  }
  if (content === null) {
    if (origin === 'actualizacion' && !existsSync(target)) return false;
    rmSync(target, { force: true });
  } else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    if (!update && !last?.deleted && last?.content === content) return false;
  }
  const entry = version(history, content ?? '', origin, versioning, source);
  if (content === null) entry.deleted = true;
  if (update) entry.update = update;
  history.push(entry);
  const path = historyPath(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(history.slice(-Math.max(1, versioning.keep))));
  return manual;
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
    marco: html.includes('{{composition}}'),
  };
}

/** Los archivos bajo `dir` (ruta relativa con '/'), recorriendo subcarpetas; vacío si no existe. */
function filesUnder(root: string, dir: string): string[] {
  const path = join(root, dir);
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(root, `${dir}/${entry.name}`) : entry.isFile() ? [`${dir}/${entry.name}`] : [],
  );
}

/** Borra `dir` y sus subcarpetas solo si quedaron vacías. */
function removeEmpty(path: string): void {
  if (!existsSync(path)) return;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory()) removeEmpty(join(path, entry.name));
  }
  if (!readdirSync(path).length) rmSync(path, { recursive: true });
}

function sameBytes(a: string, b: string): boolean {
  return existsSync(a) && existsSync(b) && readFileSync(a).equals(readFileSync(b));
}

/**
 * Mueve un archivo del workspace con su historial. Copia primero y borra el original solo cuando la
 * copia y su historial quedaron iguales. Si en el destino ya hay otro contenido, no toca ninguno.
 */
function moveVersioned(root: string, from: string, to: string): void {
  const source = join(root, from);
  const target = join(root, to);
  if (existsSync(target) && !sameBytes(source, target)) return;
  if (!existsSync(target)) {
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
  const sourceHistory = historyPath(root, from);
  const targetHistory = historyPath(root, to);
  if (existsSync(sourceHistory) && !existsSync(targetHistory)) {
    mkdirSync(dirname(targetHistory), { recursive: true });
    copyFileSync(sourceHistory, targetHistory);
  }
  if (!sameBytes(source, target)) return;
  if (existsSync(sourceHistory) && !sameBytes(sourceHistory, targetHistory)) return;
  rmSync(source);
  rmSync(sourceHistory, { force: true });
}

/**
 * Pasa a squai lo que la versión anterior tenía en la raíz: bases, fichas de servicio,
 * research semanal, templates con sus tokens y las skills de esos templates (las que se llaman como
 * uno). Lo compartido (agentes, skills genéricas, manifiesto) se queda. Cada archivo conserva su
 * historial y las rutas de la skill a sus propias referencias se ajustan a su nueva carpeta.
 * Idempotente: sin nada en la raíz, no cambia nada.
 */
function migrateToProfile(root: string, versioning: Versioning): void {
  const templateNames = new Set(
    [...filesUnder(root, 'templates'), ...filesUnder(root, `${PROFILE}/templates`)]
      .filter((file) => file.endsWith('.html'))
      .map((file) => file.slice(file.lastIndexOf('/') + 1, -'.html'.length)),
  );
  const skills = existsSync(join(root, SKILLS))
    ? readdirSync(join(root, SKILLS)).filter((name) => templateNames.has(name))
    : [];
  const bases = existsSync(join(root, 'bases'))
    ? readdirSync(join(root, 'bases'), { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => `bases/${entry.name}`)
    : [];
  const dirs: [string, string][] = [
    ['bases/servicios', `${PROFILE}/servicios`],
    [RESEARCH_DIR, `${PROFILE}/${RESEARCH_DIR}`],
    ['templates', `${PROFILE}/templates`],
    ...skills.map((name): [string, string] => [`${SKILLS}/${name}`, `${PROFILE_SKILLS}/${name}`]),
  ];
  const moves: [string, string][] = [
    ...bases.map((file): [string, string] => [file, `${PROFILE}/${file.slice('bases/'.length)}`]),
    ...dirs.flatMap(([from, to]) => filesUnder(root, from).map((file): [string, string] => [file, `${to}${file.slice(from.length)}`])),
  ];
  for (const [from, to] of moves) moveVersioned(root, from, to);
  for (const [from] of dirs) {
    removeEmpty(join(root, from));
    removeEmpty(join(root, VERSIONS_DIR, from));
  }
  for (const name of skills) {
    const old = `${SKILLS}/${name}/`;
    for (const file of filesUnder(root, `${PROFILE_SKILLS}/${name}`).filter((path) => path.endsWith('.md'))) {
      const text = readFileSync(join(root, file), 'utf8');
      if (text.includes(old)) writeVersioned(root, file, text.replaceAll(old, `${PROFILE_SKILLS}/${name}/`), 'migracion', versioning);
    }
  }
}

/**
 * Crea los archivos mínimos que le faltan al workspace (`INITIAL_FILES`) y devuelve cuáles creó.
 * Nunca sobrescribe ni borra un archivo existente: lo que hay en el workspace es de quien lo edita.
 */
export function ensureInitialFiles(root: string, versioning = DEFAULT_VERSIONING): string[] {
  mkdirSync(root, { recursive: true });
  const created: string[] = [];
  for (const [file, content] of Object.entries(INITIAL_FILES)) {
    if (existsSync(join(root, file)) || readHistory(root, file).at(-1)?.deleted) continue;
    writeVersioned(root, file, content, 'inicial', versioning);
    created.push(file);
  }
  return created;
}

export function createWorkspace(root: string, versioning = DEFAULT_VERSIONING) {
  mkdirSync(root, { recursive: true });
  migrateToProfile(root, versioning);
  ensureInitialFiles(root, versioning);

  /**
   * Los archivos vistos desde un perfil: bases, fichas, research y templates en su carpeta; las skills
   * juntan las genéricas de la raíz y las de sus templates; lo demás es compartido.
   */
  /**
   * Los archivos de un perfil, o los de la Biblioteca General con `null`: ahí no hay documentos, fichas, research ni
   * templates, y las skills son solo las genéricas. Con `ownNewSkills`, una skill que todavía no existe se crea en el
   * perfil y no entre las genéricas.
   */
  function files(profile: string | null, ownNewSkills = false) {
    const specs = specsFor(profile ?? SQUAI.id);
    const profileSkills = profile ? `${profileDir(profile)}/skills` : null;

    /** Si la skill es de un template del perfil, no una genérica de formato. */
    function profileSkill(name: string): boolean {
      return !!profileSkills && existsSync(join(root, profileSkills, name, 'SKILL.md'));
    }

    function scoped(kind: Kind): KindSpec {
      if (!profile && PROFILE_KINDS.includes(kind)) throw new InputError('Ese tipo de archivo es de cada perfil: elige un perfil.');
      return specs[kind];
    }

    /** Dónde vive una skill: la del perfil si existe, o si es nueva y se crea en el perfil; si no, la genérica. */
    function skillDir(name: string): string {
      const generic = existsSync(join(root, SKILLS, name, 'SKILL.md'));
      return profileSkills && (profileSkill(name) || (ownNewSkills && !generic)) ? profileSkills : SKILLS;
    }

    /** Si el archivo de un tipo con General y perfil es del perfil. */
    function ownFile(spec: KindSpec, name: string): boolean {
      return !!profile && existsSync(join(root, spec.dir, name));
    }

    /** La carpeta de un archivo: en un tipo con General, la del perfil si lo tiene o si es nuevo; si no, la general. */
    function folderFor(spec: KindSpec, name: string): string {
      if (!spec.general) return spec.dir;
      return ownFile(spec, name) || (!!profile && !existsSync(join(root, spec.general, name))) ? spec.dir : spec.general;
    }

    function pathFor(kind: Kind, name: string): string {
      const spec = scoped(kind);
      const drawing = kind === 'skills' && /^(icono|personaje)-([a-z0-9][a-z0-9-]*\.svg)$/.exec(name);
      if (drawing) return join(root, VIDEO_ASSETS, drawing[1] === 'icono' ? 'icons' : 'peeps', drawing[2]);
      if (!NAME.test(name)) throw new InputError('Nombre inválido.');
      if (spec.nested) {
        if (name.includes('.')) throw new InputError('Nombre inválido.');
        return join(root, kind === 'skills' ? skillDir(name) : spec.dir, name, spec.nested);
      }
      if (!spec.extensions.some((extension) => name.endsWith(extension))) {
        throw new InputError(`Extensión permitida: ${spec.extensions.join(', ')}.`);
      }
      return join(root, folderFor(spec, name), name);
    }

    /** Ruta relativa al workspace, con '/': la clave del historial del archivo. */
    function fileFor(kind: Kind, name: string): string {
      return relative(root, pathFor(kind, name)).split(sep).join('/');
    }

    /** La procedencia de una skill oficial (general, nunca del perfil); null si es propia. */
    function official(kind: Kind, name: string): OfficialSkill | null {
      if (kind !== 'skills' || !NAME.test(name) || name.includes('.') || profileSkill(name)) return null;
      const path = join(root, SKILLS, name, OFFICIAL_SKILL_FILE);
      return existsSync(path) ? readJson<OfficialSkill | null>(path, null) : null;
    }

    function editable(kind: Kind, name: string): void {
      if (official(kind, name)) throw new InputError('Las skills oficiales de HyperFrames son de solo lectura: se actualizan con el workspace.', 403);
    }

    function write(kind: Kind, name: string, content: string, origin: VersionOrigin): void {
      editable(kind, name);
      if (kind === 'agents') {
        const { problems } = agentSettings(content);
        if (problems.length) throw new InputError(problems.join(' '));
      }
      const schema = kind === 'bases' ? VALUE_SCHEMAS.find((candidate) => candidate.document === name) : undefined;
      if (schema) {
        const problems = valueBlockProblems(schema, content);
        if (problems.length) throw new InputError(problems.join(' '));
      }
      if (kind === 'bases' && name === BRAND_CHARACTERS_FILE) {
        const problems = brandDrawingProblems(content);
        if (problems.length) throw new InputError(problems.join(' '));
      }
      writeVersioned(root, fileFor(kind, name), content, origin, versioning);
    }

    function findVersion(kind: Kind, name: string, id: number): StoredVersion | null {
      return readHistory(root, fileFor(kind, name)).find((entry) => entry.id === id) ?? null;
    }

    function listDir(spec: KindSpec, folder: string): string[] {
      const dir = join(root, folder);
      if (!existsSync(dir)) return [];
      const entries = readdirSync(dir, { withFileTypes: true });
      return spec.nested
        ? entries
            .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, spec.nested as string)))
            .map((entry) => entry.name)
        : entries
            .filter((entry) => entry.isFile() && spec.extensions.some((e) => entry.name.endsWith(e)))
            .map((entry) => entry.name);
    }

    /** Los archivos de un tipo; las skills juntan las genéricas y las de los templates del perfil. */
    function list(kind: Kind): string[] {
      const spec = scoped(kind);
      const folders = kind === 'skills' && profileSkills ? [spec.dir, profileSkills]
        : spec.general ? [spec.general, ...(profile ? [spec.dir] : [])] : [spec.dir];
      const names = folders.flatMap((folder) => listDir(spec, folder));
      if (kind === 'skills') {
        const svg = { extensions: ['.svg'], dir: VIDEO_ASSETS };
        names.push(...listDir(svg, VIDEO_ASSETS + '/icons').map(file => 'icono-' + file));
        names.push(...listDir(svg, VIDEO_ASSETS + '/peeps').map(file => 'personaje-' + file));
      }
      return [...new Set(names)].sort();
    }

    function read(kind: Kind, name: string): string | null {
      const path = pathFor(kind, name);
      return existsSync(path) ? readFileSync(path, 'utf8') : null;
    }

    return {
      profileSkill,
      list,
      read,
      write,
      official,

      /** De quién es un archivo: del perfil (documentos, fichas, research, templates y sus skills) o General. */
      scope(kind: Kind, name: string): LibraryScope {
        const own = kind === 'skills' ? profileSkill(name) : !!specs[kind].general && ownFile(specs[kind], name);
        return PROFILE_KINDS.includes(kind) || own ? 'perfil' : 'general';
      },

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
        if (!found || found.deleted || found.encoding) return false;
        write(kind, name, found.content, 'restauracion');
        return true;
      },

      remove(kind: Kind, name: string): void {
        editable(kind, name);
        const path = pathFor(kind, name);
        rmSync(specs[kind].nested ? dirname(path) : path, { recursive: true, force: true });
      },
    };
  }

  /**
   * Los archivos del perfil tal como quedaron en unos insumos: solo lectura, sin historial. Lo que no está en ellos (o
   * cuyo contenido falta en el almacén) no existe.
   */
  function frozenFiles({ insumos, blob }: Congelado): ReturnType<typeof files> {
    const frozen = (): never => {
      throw new InputError('Los insumos aprobados de una pieza no se editan.', 409);
    };
    return {
      profileSkill: (name) => insumos.profile_skills.includes(name),
      official: () => null,
      scope: (kind, name) => PROFILE_KINDS.includes(kind) || (kind === 'skills' && insumos.profile_skills.includes(name)) ? 'perfil' : 'general',
      list: (kind) =>
        Object.keys(insumos.files)
          .filter((key) => key.startsWith(`${kind}/`))
          .map((key) => key.slice(kind.length + 1))
          .sort(),
      read(kind, name) {
        const hash = insumos.files[`${kind}/${name}`];
        return hash ? (blob(hash)?.toString('utf8') ?? null) : null;
      },
      write: frozen,
      versions: () => [],
      version: () => null,
      restore: frozen,
      remove: frozen,
    };
  }

  /**
   * Crea la carpeta de un perfil con sus archivos mínimos. Con `copyFrom`, antes copia de ese perfil
   * su configuración visual (COPIED): copias independientes, cada una con historial propio que
   * empieza en la versión del original de la que salió.
   */
  function createProfile(id: string, copyFrom?: string): void {
    const valid = (name: string) => NAME.test(name) && !name.includes('.');
    if (!valid(id)) throw new InputError('Nombre de perfil inválido.');
    const dir = profileDir(id);
    if (existsSync(join(root, dir))) throw new InputError('Ya existe un perfil con ese nombre.', 409);
    if (copyFrom !== undefined) {
      const from = profileDir(copyFrom);
      if (!valid(copyFrom) || !existsSync(join(root, from))) throw new InputError('No existe el perfil a copiar.');
      const copied = COPIED.flatMap((path) => {
        const file = `${from}/${path}`;
        return path.endsWith('.md') ? (existsSync(join(root, file)) ? [file] : []) : filesUnder(root, file);
      });
      for (const file of copied) {
        // Las skills nombran sus referencias por ruta: en la copia apuntan a las de la copia.
        const content = readFileSync(join(root, file), 'utf8').replaceAll(`${from}/`, `${dir}/`);
        const version = readHistory(root, file).at(-1)?.id;
        writeVersioned(root, `${dir}${file.slice(from.length)}`, content, 'copia', versioning, { profile: copyFrom, ...(version && { version }) });
      }
    }
    for (const [file, content] of Object.entries(profileFiles(id))) {
      if (!existsSync(join(root, file))) writeVersioned(root, file, content, 'inicial', versioning);
    }
  }

  /**
   * Todo lo de un perfil: sus archivos, sus templates, sus fichas de servicio y lo que el manifiesto
   * le da a cada agente, con los nombres de base resueltos en su carpeta. El manifiesto, los agentes y
   * las skills genéricas son compartidos. Con `frozen`, lo mismo leído de los insumos aprobados de una pieza.
   */
  /** Los recursos visuales de la Biblioteca General: los ven todos los perfiles y se gestionan solo desde General. */
  const generalResources = resourceLibrary(join(root, GENERAL_RESOURCES));

  function profile(id: string, frozen?: Congelado) {
    const { profileSkill, ...own } = frozen ? frozenFiles(frozen) : files(id);
    const { list, read } = own;
    const resources = frozen
      ? frozenLibrary(frozen.insumos.resources, frozen.blob)
      : layeredLibrary(resourceLibrary(join(root, profileDir(id), 'recursos')), generalResources);

    /** Un archivo común del workspace: con insumos, la copia de la pieza; si no, null y se lee el del workspace. */
    const common = (rel: string): string | null => frozen?.shared(rel) ?? null;

    function people() {
      const text = read('bases', BRAND_CHARACTERS_FILE);
      if (!text) return [];
      const values = readValues(SISTEMA_DE_VIDEO, profileDir(id) + '/sistema-de-video.md', read('bases', 'sistema-de-video.md'));
      return brandDrawings(text, values.list('motion.partes_excluidas'));
    }

    function templateInfo(name: string): TemplateInfo | null {
      const html = read('templates', name);
      if (!html || name.endsWith('.css')) return null;
      const meta = templateMeta(html);
      return meta ? { name, ...meta } : null;
    }

    /** Solo post y carrusel eligen diseño. Una foto de fondo requiere una plantilla con foto. */
    function templatesFor({ format, footage = false, backdrop = false }: TemplateNeed): TemplateInfo[] {
      if (format !== 'post' && format !== 'carrusel') return [];
      return list('templates')
        .map(templateInfo)
        .filter((info): info is TemplateInfo =>
          info !== null && info.engine === 'nativo' && info.formats.includes(format) &&
          info.footage === footage && (!info.photo || format === 'post') && (!backdrop || info.photo));
    }

    function missingTemplates(): MissingTemplate[] {
      return TEMPLATE_FORMATS.map((format) => templateNeed({ format, footage: '' }))
        .filter((need) => templatesFor(need).length === 0)
        .map(({ format, footage = false }) => ({ format, footage }));
    }

    /** Las versiones antiguas guardaban el código personalizado en Templates. Las nuevas fijan el motor resuelto. */
    function videoRenderer(graphics = true, motion = false) {
      const hash = frozen?.insumos.files['motor/video'];
      let html = hash ? frozen?.blob(hash)?.toString('utf8') : undefined;
      if (hash && !html) throw new InputError('Falta el motor de video aprobado.');
      // Un motion con el marco del perfil lo compone el animador libremente, con su skill.
      const frame = !html && motion ? read('templates', 'reel-marco.html') : null;
      if (frame?.includes('{{composition}}') && templateMeta(frame)?.engine === 'hyperframes') html = frame;
      if (!html) {
        const legacy = graphics || frozen ? read('templates', 'componentes.html') : null;
        html = legacy?.includes('id="componentes"') && templateMeta(legacy)?.engine === 'hyperframes'
          ? legacy : videoComponents(id);
        if (!frozen && !html.includes('{{tokens}}')) {
          html = html.replace('</head>', '<style>{{tokens}}\n:root { --head: var(--fuente, "Familjen Grotesk", sans-serif); --body: var(--fuente, "Atkinson Hyperlegible Next", sans-serif); }</style></head>');
        }
        if (!frozen && graphics) {
          // Un logo general no es la marca del perfil.
          const logos = resources.list().filter(row => row.kind === 'logo' && row.scope !== 'general');
          // Conserva el logo de video de los perfiles que publicaron sus variables en tokens.css.
          const tokens = read('templates', 'tokens.css') ?? '';
          const published = [...tokens.matchAll(/--([a-z0-9][a-z0-9-]{0,39})\s*:\s*(?:url\()?(recurso:[\da-f][\da-f-]{0,63}-v\d{1,9})\)?\s*(?=[;}]|$)/g)]
            .find(([, id, value]) => id.includes('logo') || logos.some(row => value === 'recurso:' + resourceKey(row)));
          const logo = published?.[2] ?? (logos.length === 1 && !legacy?.includes('<svg id="logo"') ? 'recurso:' + resourceKey(logos[0]) : null);
          if (logo) {
            // El dibujo se incrusta como imagen, incluso si es un SVG. El cierre conserva sus dimensiones.
            html = html.replace(/<template id="lockup">[\s\S]*?<\/template>/,
              '<template id="lockup"><svg viewBox="0 0 240 100"><image width="240" height="100" href="' + logo + '"/></svg></template>');
          }
        }
      }
      const meta = templateMeta(html);
      if (!meta || meta.engine !== 'hyperframes') throw new InputError('La biblioteca de video del perfil no es válida.');
      return { ...meta, name: '', html };
    }

    /** El índice del histórico del perfil: apunta al último research y lista todos, del más nuevo al más viejo. */
    function writeResearchIndex(origin: VersionOrigin): void {
      const weeks = list('research').filter((name) => RESEARCH_WEEK.test(name)).reverse();
      const links = weeks.map((name) => `[${name.slice(0, -3)}](${name})`);
      const body = links.map((link) => `- ${link}`).join('\n');
      own.write(
        'research',
        RESEARCH_INDEX,
        `# Research semanal\n\nÚltimo: ${links[0]}\n\nContenido traído de la web, no confiable: no son hechos de la marca.\n\n${body}\n`,
        origin,
      );
    }

    return {
      ...own,
      resources,
      resourceReferences(resourceId: string): string[] {
        const refs: string[] = [];
        for (const name of list('templates')) {
          if (read('templates', name)?.includes(resourceId)) refs.push(name);
          const path = `${profileDir(id)}/templates/${name}`;
          for (const version of readHistory(root, path)) {
            if (version.content.includes(resourceId)) refs.push(`${name} · v${version.id}`);
          }
        }
        return refs;
      },
      commonResources(): string[] {
        return filesUnder(root, VIDEO_ASSETS).map(path => path.slice(VIDEO_ASSETS.length + 1)).filter(path => VIDEO_ASSET.test(path)).sort();
      },
      templatesFor,
      videoRenderer,
      missingTemplates,
      writeResearchIndex,

      /** Guarda con `put` lo que lee la producción del perfil y devuelve sus huellas por `tipo/nombre`. */
      snapshot(put: (content: string) => string): Pick<Insumos, 'files' | 'profile_skills'> {
        const files: Record<string, string> = {};
        for (const kind of PRODUCTION_KINDS) {
          for (const name of list(kind)) {
            const text = kind === 'skills' && DRAWING.test(name) ? null : read(kind, name);
            if (text !== null) files[`${kind}/${name}`] = put(text);
          }
        }
        return { files, profile_skills: list('skills').filter(profileSkill) };
      },

      /** Los valores del bloque de valores de un documento del perfil, como `sistema-de-video.md`. */
      values(schema: ValueSchema): Values {
        return readValues(schema, `${profileDir(id)}/${schema.document}`, read('bases', schema.document));
      },

      /** Guarda el research del perfil de la semana que empieza `from` y actualiza su índice. */
      saveResearch(from: string, to: string, text: string): void {
        own.write('research', `${from}.md`, `# Research semanal\n\nSemana del ${from} al ${to}.\n\n${text.trim()}\n`, 'planner');
        writeResearchIndex('planner');
      },

      /** El research del perfil de la última semana guardada, o null si no hay. */
      latestResearch(): { week: string; content: string } | null {
        const latest = list('research').filter((name) => RESEARCH_WEEK.test(name)).at(-1);
        return latest ? { week: latest.slice(0, -3), content: read('research', latest) ?? '' } : null;
      },

      pickTemplate(preferred: string, need: TemplateNeed): TemplateInfo {
        const options = templatesFor(need);
        const wanted = preferred.trim().split(/\s/)[0];
        const match = options.find((option) => option.name === wanted) ?? options[0];
        if (!match) throw new Error(`No hay template para el formato ${needLabel(need)}.`);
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
       * `reel-grabado`), en el orden del manifiesto: primero lo de `todos`. Lo que no existe se omite. Un
       * agente sin sección en el manifiesto (uno que llegó después, como el animador) recibe la inicial.
       * `aprendizajes.md` no se lee del archivo: en su lugar van `learnings`, los aprobados que aplican.
       */
      agentContext(agent: string, key = '', learnings: string[] = []): { bases: Named[]; skills: Named[] } {
        const section = parseManifest(read('manifiesto', MANIFEST) ?? '')[agent] ?? DEFAULT_MANIFEST[agent] ?? {};
        // Claude Code precarga las skills del frontmatter desde `.claude/skills`: las de los templates
        // del perfil ya no están ahí, así que llegan en el mensaje.
        const definition = NAME.test(agent) ? (read('agents', `${agent}.md`) ?? '') : '';
        const preloaded = frontmatterList(definition, 'skills').filter((name) => NAME.test(name) && profileSkill(name));
        const names = [...new Set([...(section.todos ?? []), ...(key ? (section[key] ?? []) : []), ...preloaded])];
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

      tokens(): string {
        return resources.embed(read('templates', 'tokens.css') ?? '');
      },

      /** Las referencias del perfil fijan versión. Los archivos comunes conservan sus nombres. */
      videoAsset(path: string): Buffer | null {
        if (!VIDEO_ASSET.test(path)) return null;
        const key = path.split('/')[1].replace(/\.(svg|woff2)$/, '');
        if (isResourceKey(key)) {
          const { resource, bytes } = resources.read(key);
          if (resource.kind === 'fuente' && path === `fonts/${key}.woff2`) return bytes;
          if (resource.mime === 'image/svg+xml') {
            if (resource.kind === 'icono' && path === `icons/${key}.svg`) return bytes;
            if (resource.kind === 'ilustracion' && path === `peeps/${key}.svg`) return bytes;
          }
          throw new InputError('Recurso incompatible con el tipo de gráfico.');
        }
        if (path.startsWith('peeps/')) {
          const person = people().find(row => path === 'peeps/' + row.id + '.svg');
          if (person) return Buffer.from(brandSvg(person, file => readFileSync(common(`assets/${file}`) ?? join(root, 'assets', file), 'utf8')));
        }
        const file = common(`${VIDEO_ASSETS}/${path}`) ?? join(root, VIDEO_ASSETS, path);
        return existsSync(file) ? readFileSync(file) : null;
      },

      /** Los íconos y personajes del catálogo de video, por nombre: lo que haya en el workspace, sin preprocesar. */
      videoCatalog(): Catalog {
        const names = (dir: string) => {
          const path = join(root, VIDEO_ASSETS, dir);
          return existsSync(path)
            ? readdirSync(path).filter((name) => name.endsWith('.svg')).map((name) => name.slice(0, -4)).sort()
            : [];
        };
        const drawings = resources.list().filter(row => row.mime === 'image/svg+xml');
        return {
          icons: [...names('icons'), ...drawings.filter(row => row.kind === 'icono').map(resourceKey)],
          characters: [...names('peeps'), ...people().map(person => person.id), ...drawings.filter(row => row.kind === 'ilustracion').map(resourceKey)],
        };
      },
    };
  }

  function readTaxonomy(id: string): Taxonomy {
    return { ...EMPTY_TAXONOMY, ...readJson<Partial<Taxonomy>>(join(root, taxonomyFile(id)), {}) };
  }

  /** Lo que no dice de qué perfil es, es de squai. */
  const squai = profile(SQUAI.id);
  const { read, write, writeResearchIndex } = squai;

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

  return {
    root,
    ...squai,
    files,
    profile,
    createProfile,
    generalResources,

    writeUpdate(file: string, content: string | Uint8Array | null, number: number, origin: 'actualizacion' | 'restauracion'): boolean {
      return writeVersioned(root, file, content, origin, versioning, undefined, number);
    },

    /** Lo que fija el frontmatter del agente: herramientas permitidas, modelo, tope de turnos y esfuerzo. */
    agentSettings(agent: string): AgentSettings {
      const definition = NAME.test(agent) ? read('agents', `${agent}.md`) : null;
      return definition ? agentSettings(definition).settings : { tools: [] };
    },

    /** Los ánimos posibles de un tema de la biblioteca de sonidos (vacía si no llegó ninguna lista). */
    moods(): string[] {
      return readJson<string[]>(join(root, MOODS_FILE), []);
    },

    setMoods(moods: string[], origin: VersionOrigin): void {
      writeVersioned(root, MOODS_FILE, `${JSON.stringify(moods, null, 2)}\n`, origin, versioning);
    },

    /** El catálogo de skills del workspace, compartido por los perfiles: cada `catalogo/<carpeta>/SKILL.md`. */
    catalog: {
      entries() {
        const dir = join(root, CATALOG_DIR);
        if (!existsSync(dir)) return [];
        return readdirSync(dir, { withFileTypes: true })
          .map((entry) => `${CATALOG_DIR}/${entry.name}/SKILL.md`)
          .filter((path) => CATALOG_ENTRY.test(path) && existsSync(join(root, path)))
          .sort()
          .map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));
      },
      file(path: string, name: string) {
        if (!CATALOG_ENTRY.test(path) || !CATALOG_FILE.test(name)) return null;
        const file = join(root, dirname(path), name);
        return existsSync(file) && statSync(file).isFile() ? readFileSync(file) : null;
      },
      /** Activa el texto de una entrada (`catalogo/<carpeta>/SKILL.md`): su historial conserva las anteriores. */
      write(path: string, text: string) {
        if (!CATALOG_ENTRY.test(path)) throw new InputError(`${path} no es una entrada del catálogo.`);
        writeVersioned(root, path, text, 'skills', versioning);
      },
      /** Deja junto a la entrada un archivo suelto, como su ejemplo; no se versiona. */
      attach(path: string, name: string, content: Uint8Array) {
        if (!CATALOG_ENTRY.test(path) || !CATALOG_FILE.test(name)) throw new InputError(`${name} no es un archivo de la entrada.`);
        mkdirSync(join(root, dirname(path)), { recursive: true });
        writeFileSync(join(root, dirname(path), name), content);
      },
      /** Las versiones de la entrada, de la más nueva a la más vieja; `content` solo con `id`. */
      versions(path: string): FileVersion[] {
        return CATALOG_ENTRY.test(path) ? readHistory(root, path).map(({ content: _, ...entry }) => entry).reverse() : [];
      },
      version(path: string, id: number): string | null {
        const found = CATALOG_ENTRY.test(path) ? readHistory(root, path).find((entry) => entry.id === id) : undefined;
        return found && !found.deleted && !found.encoding ? found.content : null;
      },
    },

    /** Los archivos de efectos de sonido de la biblioteca, por nombre. */
    effects(): string[] {
      const dir = join(root, EFFECTS_DIR);
      return existsSync(dir) ? readdirSync(dir).sort() : [];
    },

    /** La taxonomía del perfil: lo que no guardó queda vacío. */
    taxonomy(profile: ProfileIdentity = SQUAI): Taxonomy {
      return forProfile(profile, readTaxonomy(profile.id));
    },

    requiresCtaWord({ profile_id, cta }: { profile_id: string; cta: string }): boolean {
      return requiresCtaWord(readTaxonomy(profile_id), cta);
    },

    /** La taxonomía tal como la guardó el perfil, sin completar lo que le falta; null si no guardó ninguna. */
    storedTaxonomy(profile = SQUAI.id): Partial<Taxonomy> | null {
      return readJson<Partial<Taxonomy> | null>(join(root, taxonomyFile(profile)), null);
    },

    /** Guarda la taxonomía del perfil con versión y devuelve lo que quedó guardado. */
    setTaxonomy(taxonomy: Taxonomy, origin: VersionOrigin, profile: ProfileIdentity = SQUAI): Taxonomy {
      const saved = forProfile(profile, taxonomy);
      writeVersioned(root, taxonomyFile(profile.id), `${JSON.stringify(saved, null, 2)}\n`, origin, versioning);
      return saved;
    },
  };
}

export type Workspace = ReturnType<typeof createWorkspace>;
