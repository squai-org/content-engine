import { isUtf8 } from 'node:buffer';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { ATTENDANTS, attendantOf, attendantsProblem } from './attendants.ts';
import { DEFAULT_VERSIONS_KEPT } from './config.ts';
import { installedSkill, repairInstalledSkills, type SkillChange, type SkillFiles, type SkillVersion } from './installed-skills.ts';
import { copyReview, copyReviewPath, profileCriteria } from './workspace-updates/criterios-del-perfil.ts';
import { assetText } from './workspace-updates/assets.ts';
import { INITIAL_FILES, profileFiles } from './initial-files.ts';
import { AUDIO_SKILL, NATIVE_SKILL, PROPOSAL_SKILL, RECORDED_SKILL } from './workspace-updates/skills-de-video.ts';
import { LINKEDIN_SKILL, linkedinSkillPath } from './workspace-updates/218-texto-de-linkedin.ts';
import { ctaSkill, ctaSkillPath, withCtaSkill } from './workspace-updates/246-llamada-a-la-accion.ts';
import { weeklyPlanPath } from './workspace-updates/235-sin-taxonomia.ts';

/** El manifiesto con que nace el workspace: da su sección a un agente que el manifiesto propio no nombra. */
const DEFAULT_MANIFEST = parseManifest(INITIAL_FILES['contexto/manifiesto.md']);
import {
  type AgentSettings,
  EFFORTS,
  FORMATS,
  type FileVersion,
  InputError,
  type Insumos,
  profileDir,
  isResourceKey,
  PLAIN_VALUE,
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
  SISTEMA_DE_DISENO,
  type Values,
  type ValueSchema,
} from './domain.ts';
import { readValues, valueBlockProblems } from './valores.ts';
import { brandDrawingProblems, brandDrawings, brandSvg } from './peeps.ts';
import { citesResource, frozenLibrary, layeredLibrary, resourceLibrary } from './resources.ts';

/** Un archivo del catálogo de video: íconos y personajes SVG o fuentes, sin subcarpetas ni rutas relativas. */
const VIDEO_ASSET = /^(?:icons|peeps|fonts)\/[a-z0-9][a-z0-9_.-]*\.(?:svg|woff2)$/i;

export const KINDS = ['bases', 'servicios', 'research', 'informes', 'templates', 'skills', 'agents', 'manifiesto', 'redes', 'componentes', 'memoria', 'especialistas'] as const;
export type Kind = (typeof KINDS)[number];

/** Un archivo del workspace, visto desde un perfil. */
/** `own`: el del perfil aunque no exista y rija el General de su nombre, para recuperar lo retirado. */
export type File = { kind: Kind; name: string; own?: boolean };
export const fileKey = ({ kind, name }: File) => `${kind}/${name}`;

/** El texto de una versión guardada, con saltos de Unix; falla si no está, si es un borrado o si no es texto. */
export function savedText(files: Pick<ReturnType<Workspace['files']>, 'version'>, { kind, name }: File, id: number): string {
  const found = files.version(kind, name, id);
  if (!found || found.deleted || found.encoding) throw new InputError(`Ese archivo no tiene guardada la versión ${id}.`, 404);
  return found.content.replaceAll('\r\n', '\n');
}

/** `general`: la carpeta de la Biblioteca General de un tipo que también tiene archivos de cada perfil (en `dir`). `derived`: el archivo que el servidor arma con los demás. */
type KindSpec = { dir: string; extensions: string[]; nested?: string; general?: string; derived?: string };

/**
 * Carpeta del histórico de research semanal dentro de cada perfil: contenido traído de la web, fuera
 * de las bases y de lo que leen productor y revisor.
 */
export const RESEARCH_DIR = 'research';
/** Las notas de Claude de un perfil, una por tema, y el índice que Claude Code carga al empezar. */
export const memoryDir = (profile: string) => `${profileDir(profile)}/memoria`;
export const MEMORY_INDEX = 'MEMORY.md';
const RESEARCH_INDEX = 'indice.md';
const RESEARCH_WEEK = /^\d{4}-\d{2}-\d{2}\.md$/;

/** La carpeta de squai, dueño de lo que la versión anterior tenía en la raíz. */
const PROFILE = profileDir(SQUAI.id);
/** Las skills de los templates del perfil; las genéricas de formato siguen en `.claude/skills`. */
const PROFILE_SKILLS = `${PROFILE}/skills`;
export const SKILLS = '.claude/skills';
/** Lo que un perfil nuevo puede copiar de otro para no empezar de cero: templates con sus tokens, sistemas de diseño y de video, y las skills de sus templates. */
/** Los personajes de marca del perfil: los arma el motion con las partes de Open Peeps. */
const BRAND_CHARACTERS_FILE = 'personajes.md';
const COPIED = [BRAND_CHARACTERS_FILE, 'templates', 'skills', 'sistema-de-diseno.md', 'sistema-de-video.md'];
/** Dónde guardaba el research semanal la versión anterior, reemplazándolo cada semana (ya movido al perfil). */
const LEGACY_RESEARCH = `${PROFILE}/research-semanal.md`;
/** Las listas editoriales que un perfil tuvo hasta #236. Solo las lee la migración, que las retira (editorial.ts). */
export function taxonomyFile(profile: string): string {
  return `${profileDir(profile)}/taxonomia.json`;
}

/** Dónde vive cada tipo de archivo; los de perfil (bases, fichas, research, informes, templates) en la carpeta de `profile`. */
function specsFor(profile: string): Record<Kind, KindSpec> {
  const dir = profileDir(profile);
  return {
    bases: { dir, extensions: ['.md'] },
    servicios: { dir: `${dir}/servicios`, extensions: ['.md'] },
    research: { dir: `${dir}/${RESEARCH_DIR}`, extensions: ['.md'] },
    informes: { dir: `${dir}/informes`, extensions: ['.md'] },
    templates: { dir: `${dir}/templates`, extensions: ['.html', '.css'] },
    skills: { dir: SKILLS, extensions: [], nested: 'SKILL.md' },
    agents: { dir: '.claude/agents', extensions: ['.md'] },
    manifiesto: { dir: 'contexto', extensions: ['.md'] },
    redes: { dir: 'redes', extensions: ['.md'] },
    componentes: { dir: `${dir}/componentes`, general: 'componentes', extensions: ['.html'] },
    memoria: { dir: memoryDir(profile), extensions: ['.md'], derived: MEMORY_INDEX },
    especialistas: { dir: `${dir}/especialistas`, extensions: ['.md'] },
  };
}

/** Los íconos, personajes y fuentes comunes de los videos: `assets/video/{icons,peeps,fonts}`. */
export const VIDEO_ASSETS = 'assets/video';

/** Lee un archivo del catálogo de video (`icons/<nombre>.svg`, `peeps/<nombre>.svg`, `fonts/<archivo>`); null si no existe. */
export type AssetReader = (path: string) => Buffer | null;

/** El archivo del manifiesto de contexto dentro de su carpeta. */
export const MANIFEST = 'manifiesto.md';

/**
 * El agente cuya sección abre la línea `## agente` del manifiesto, en minúsculas; null si la línea no es un título.
 * Es una función y no una constante: el manifiesto se lee mientras se cargan los módulos que importan este.
 */
export function manifestHeading(line: string): string | null {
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

/** Una entrada de una sección: `- clave: a, b`. Función por lo mismo que `manifestHeading`. */
function manifestEntry(line: string) {
  return /^[-*]\s+([a-z0-9-]+)\s*:(.*)$/i.exec(line.trim());
}

/**
 * Los pasos con que el productor hace un video. En su sección del manifiesto cada uno es una clave más y dice qué skills
 * usa; el valor de aquí es la que nombraba el código, para un manifiesto de antes de tener esas claves.
 */
export const STEPS = {
  preproduccion: PROPOSAL_SKILL,
  composicion: NATIVE_SKILL,
  sonido: AUDIO_SKILL,
  grabacion: RECORDED_SKILL,
} as const;
export type Step = keyof typeof STEPS;

/** Bases y skills de un agente, por clave: `todos` aplica a cualquier formato. */
export type Manifest = Record<string, Record<string, string[]>>;

/**
 * Lee el manifiesto de contexto: cada `## agente` abre su sección y cada `- clave: a, b` dice qué
 * recibe ese agente con esa clave (un formato, `reel-grabado`, un paso o `todos`). Lo que termina en `.md`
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
    const entry = manifestEntry(line);
    if (!section || !entry) continue;
    const names = entry[2].split(',').map((name) => name.trim().replace(/^`|`$/g, '')).filter(Boolean);
    const key = entry[1].toLowerCase();
    section[key] = [...(section[key] ?? []), ...names];
  }
  return manifest;
}

/**
 * Lo que un cambio del manifiesto le quitaría a un agente sin que se note: ahí lo que no se entiende se toma por
 * explicación y lo que no existe se omite. `exists` dice si hay una base o una skill con ese nombre.
 */
export function manifestProblem(before: string, after: string, exists: (name: string) => boolean): string | null {
  const [old, next] = [parseManifest(before), parseManifest(after)];
  const lost = Object.keys(old).find((agent) => !next[agent]);
  if (lost) return `perdería la sección de ${lost}`;
  const names = (manifest: Manifest) => Object.values(manifest).flatMap((section) => Object.values(section).flat());
  const unknown = names(next).find((name) => !names(old).includes(name) && !exists(name));
  if (unknown) return `nombra «${unknown}», que no existe`;
  const keys = (manifest: Manifest) => Object.values(manifest).flatMap(Object.keys);
  const known = [...FORMATS, 'todos', 'reel-grabado', ...Object.keys(STEPS), ...keys(old)];
  const key = keys(next).find((each) => !known.includes(each));
  if (key) return `usa la clave «${key}», que no es de ningún formato ni de ningún paso`;
  const lines = after.split(/\r?\n/);
  const kept = before.split(/\r?\n/);
  const unread = lines.slice(lines.findIndex(manifestHeading)).find((line) =>
    !kept.includes(line) && /^(?:[-*]\s|[a-z0-9-]+\s*:)/i.test(line.trim()) && !manifestEntry(line));
  return unread ? `tiene una línea que no se entiende: «${unread.trim()}»` : null;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** Quita el frontmatter de un Markdown. */
export function body(markdown: string): string {
  // Saltos de línea de Unix: el prompt sale igual en cualquier sistema y no rompe la caché.
  return markdown.replace(FRONTMATTER, '').replace(/\r\n/g, '\n').trim();
}

/** Los valores de un campo del frontmatter separados por coma, como `tools: Read, Glob`. */
function frontmatterList(markdown: string, field: string): string[] {
  const front = FRONTMATTER.exec(markdown)?.[1] ?? '';
  const value = new RegExp(`^${field}:(.*)$`, 'm').exec(front)?.[1] ?? '';
  return value.split(',').map((name) => name.trim()).filter(Boolean);
}

/** Un campo de texto del frontmatter, también si sigue en las líneas de abajo (`>-` o `|`). */
export function frontmatterText(markdown: string, field: string): string {
  const front = FRONTMATTER.exec(markdown)?.[1] ?? '';
  const found = new RegExp(`^${field}:[ \\t]*(?:[>|][+-]?[ \\t]*)?(.*(?:\\r?\\n[ \\t]+.*)*)$`, 'm').exec(front)?.[1] ?? '';
  return found.replace(/\s+/g, ' ').trim().replace(/^(["'])(.*)\1$/, '$2');
}

/** La definición de un agente sin lo que limita sus herramientas: descripción, persona y skills precargadas. */
export function agentDefinition(markdown: string): { description: string; prompt: string; skills: string[] } {
  const front = FRONTMATTER.exec(markdown)?.[1] ?? '';
  return {
    description: /^description:(.*)$/m.exec(front)?.[1].trim() ?? '',
    prompt: markdown.replace(FRONTMATTER, '').trim(),
    skills: frontmatterList(markdown, 'skills'),
  };
}

/**
 * El archivo de un agente con el texto de unas skills en sus instrucciones, en lugar de dejar que Claude Code las
 * precargue del disco: así una pieza conserva las que tenía.
 */
export function withSkillTexts(markdown: string, skills: Named[]): string {
  const rest = frontmatterList(markdown, 'skills').filter((name) => !skills.some((skill) => skill.name === name));
  const header = markdown.replace(/^skills:.*$/m, `skills: ${rest.join(', ')}`).trimEnd();
  return `${[header, ...skills.map(({ name, text }) => `<skill nombre="${name}">\n${text}\n</skill>`)].join('\n\n')}\n`;
}

/** Un modelo por alias o ID (`claude-sonnet-5-5`, `opus`, `claude-opus-5-5[1m]`): nunca algo que parezca un flag. */
const MODEL = /^[a-z0-9][a-z0-9.\-[\]]*$/i;

/** Otro agente al que este puede pedir ayuda, siempre por su nombre. */
const SUBAGENT = /^Agent\(([a-z0-9][a-z0-9-]*)\)$/;

/**
 * Lo que el frontmatter de un agente fija para su ejecución, y los problemas de lo que declara:
 * herramientas fuera de SAFE_TOOLS, un modelo, un tope (turnos, minutos, presupuesto) o un esfuerzo inválidos. Lo inválido
 * no llega a los settings.
 */
export function agentSettings(markdown: string): { settings: AgentSettings; problems: string[] } {
  const field = (name: string) => frontmatterList(markdown, name).join(',');
  const listed = frontmatterList(markdown, 'tools');
  const subagents = listed.flatMap((tool) => SUBAGENT.exec(tool)?.[1] ?? []);
  const declared = listed.filter((tool) => !SUBAGENT.test(tool));
  const unsafe = declared.filter((tool) => !SAFE_TOOLS.includes(tool));
  const settings: AgentSettings = { tools: declared.filter((tool) => SAFE_TOOLS.includes(tool)), ...(subagents.length ? { subagents } : {}) };
  const problems = unsafe.length
    ? [`Herramientas no permitidas: ${unsafe.join(', ')}. Solo se permiten ${SAFE_TOOLS.join(', ')} y Agent(nombre) para pedir ayuda a otro agente.`]
    : [];
  const model = field('model');
  if (MODEL.test(model)) settings.model = model;
  else if (model) problems.push(`Modelo inválido: ${model}.`);
  const maxTurns = field('maxTurns');
  if (/^[1-9]\d*$/.test(maxTurns)) settings.maxTurns = Number(maxTurns);
  else if (maxTurns) problems.push(`maxTurns debe ser un entero positivo: ${maxTurns}.`);
  for (const limit of ['maxMinutes', 'maxBudgetUsd'] as const) {
    const value = field(limit);
    if (/^\d+(\.\d+)?$/.test(value) && Number(value) > 0) settings[limit] = Number(value);
    else if (value) problems.push(`${limit} debe ser un número mayor que cero: ${value}.`);
  }
  const enabled = field('enabled');
  if (enabled === 'true' || enabled === 'false') settings.enabled = enabled === 'true';
  else if (enabled) problems.push(`enabled debe ser true o false: ${enabled}.`);
  const effort = field('effort');
  if (EFFORTS.includes(effort)) settings.effort = effort;
  else if (effort) problems.push(`effort debe ser ${EFFORTS.join(', ')}: ${effort}.`);
  // Los agentes los comparten todos los perfiles: sus notas también, si las guardara el agente (ADR-0007).
  if (field('memory')) problems.push('Un agente no lleva memoria propia: la memoria es de cada perfil.');
  return { settings, problems };
}

/** Lo único que puede declarar un especialista propio de un perfil: la web y pedir ayuda a quien explora. Lo demás se lo da el servidor. */
export const SPECIALIST_TOOLS = ['WebSearch', 'WebFetch'];
export const SPECIALIST_HELPER = 'explorador';

function specialistProblems(markdown: string): string[] {
  const { settings: { tools, subagents = [] }, problems } = agentSettings(markdown);
  const extra = [...tools.filter((tool) => !SPECIALIST_TOOLS.includes(tool)), ...subagents.filter((name) => name !== SPECIALIST_HELPER).map((name) => `Agent(${name})`)];
  return extra.length ? [...problems, `Un especialista solo puede declarar ${SPECIALIST_TOOLS.join(', ')} y Agent(${SPECIALIST_HELPER}): sobra ${extra.join(', ')}.`] : problems;
}

/** Lo que se puede reescribir del frontmatter sin dar permisos; el nombre y cualquier otro campo los fija el servidor. */
const FREE_FIELDS = { agents: ['description', 'model', 'effort', 'maxTurns', 'maxMinutes', 'maxBudgetUsd', 'enabled', 'skills'], skills: ['description'] };

/** Las líneas del frontmatter que dicen quién es un agente o una skill y qué puede hacer. Si no cambian, tampoco sus permisos. */
export function permissionLines(kind: keyof typeof FREE_FIELDS, markdown: string): string {
  const free = new RegExp(`^(?:${FREE_FIELDS[kind].join('|')}):`);
  // Los saltos que admite YAML, para que ninguno esconda un campo en la línea de otro.
  const lines = (FRONTMATTER.exec(markdown)?.[1] ?? '').split(/\r\n|[\n\r\u0085\u2028\u2029]/);
  return lines.filter((line) => line.trim() && !free.test(line)).join('\n');
}

/**
 * Por qué un cambio dejaría sin servir a un agente o a una skill que servía, o le daría permisos. Claude Code no carga
 * un archivo con el encabezado mal formado, y cada ejecución de ese agente fallaría.
 */
export function definitionProblem(kind: keyof typeof FREE_FIELDS, before: string, after: string): string | null {
  if (permissionLines(kind, before) !== permissionLines(kind, after)) return 'cambiaría de nombre, herramientas o permisos: eso lo controla el servidor';
  const header = (markdown: string) => (/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown)?.[1] ?? '').split(/\r?\n/);
  const [old, next] = [header(before), header(after)];
  const [keyOf, valueOf] = [(line: string) => line.slice(0, line.indexOf(':')), (line: string) => line.slice(line.indexOf(':') + 1).trim()];
  const broken = next.find((line, index) =>
    !old.includes(line) && valueOf(line) && (!PLAIN_VALUE.test(valueOf(line)) || next.some((other, at) => at !== index && keyOf(other) === keyOf(line))));
  if (broken) return `tendría un encabezado que Claude no entiende: «${broken.trim()}»`;
  const described = (lines: string[]) => lines.some((line) => /^description:.*[\p{L}\p{N}]/u.test(line));
  if (described(old) && !described(next)) return 'se quedaría sin descripción en el encabezado, y Claude no lo cargaría';
  return body(after) ? null : 'quedaría sin instrucciones';
}

/** Lo que nadie cambia a mano, y por qué: lo escribe solo el servidor. */
export const READ_ONLY: Partial<Record<Kind, string>> = { informes: 'Los informes son de solo lectura.' };

/** `DESIGN.md` conserva el nombre que usa HyperFrames para la especificación de marca de un proyecto. */
const NAME = /^(?:[a-z0-9][a-z0-9-]*(\.[a-z]+)?|DESIGN\.md)$/;

/**
 * La procedencia de una skill oficial instalada por una actualización del workspace (`PROCEDENCIA.json` en su
 * carpeta): una skill con ella es de solo lectura en Biblioteca.
 */
export const OFFICIAL_SKILL_FILE = 'PROCEDENCIA.json';
/** La procedencia de una skill que la persona instaló desde el chat. Con ella se ofrece a los agentes sin nombrarla en el manifiesto. */
export const INSTALLED_SKILL_FILE = 'INSTALADA.json';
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
};

/** Nombre del archivo de la ficha de un servicio: "Squai Pro" → "squai-pro.md". */
export function serviceSheetName(service: string): string | null {
  const name = slug(service);
  return name ? `${name}.md` : null;
}

export type Named = { name: string; text: string };
/** Una skill que el manifiesto le da a un agente, con el archivo tal cual. `own`: es del perfil y no una general. */
export type AgentSkill = { name: string; description: string; markdown: string; own: boolean; auxiliaries: SkillAttachment[] };

/** Un archivo que acompaña al SKILL.md de una skill, con su ruta relativa a la carpeta. */
export type SkillAttachment = { path: string; content: Buffer };
/** Los auxiliares de una skill: los de su carpeta `dir` (relativa al workspace) y los que no se admiten. */
export type SkillAttachments = { dir: string; files: SkillAttachment[]; rejected: string[] };

/** Lo que admite un auxiliar de skill: texto, imágenes, fuentes y audio o video cortos. Los binarios ejecutables no. */
const ATTACHMENT = /(\.(md|txt|json|ya?ml|csv|tsv|html|css|[cm]?js|tsx?|py|sh|xml|svg|png|jpe?g|webp|gif|woff2?|ttf|otf|mp3|wav|mp4|pdf)|(^|\/)(LICENSE|NOTICE|README|COPYING))$/i;
const ATTACHMENT_BYTES = 5 * 1024 * 1024;
const SKILL_BYTES = 20 * 1024 * 1024;

/** Los auxiliares de la carpeta de una skill y los que se dejan fuera. Los enlaces no se siguen ni se nombran. */
function attachments(root: string, dir: string): SkillAttachments {
  const files: SkillAttachment[] = [];
  const rejected: string[] = [];
  if (!lstatSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory()) return { dir, files, rejected };
  let total = 0;
  for (const file of filesUnder(root, dir).sort()) {
    const path = file.slice(dir.length + 1);
    if (path === 'SKILL.md' || path === INSTALLED_SKILL_FILE || path === OFFICIAL_SKILL_FILE) continue;
    const size = statSync(join(root, file)).size;
    if (!ATTACHMENT.test(path) || size > ATTACHMENT_BYTES || total + size > SKILL_BYTES) {
      rejected.push(path);
      continue;
    }
    total += size;
    files.push({ path, content: readFileSync(join(root, file)) });
  }
  return { dir, files, rejected };
}

/** Lo que lee la producción de una pieza: sin research ni informes, que solo lee el planner. */
/** Los tipos de archivo que tiene cada perfil; los demás son de la Biblioteca General. */
const PROFILE_KINDS: readonly Kind[] = ['bases', 'servicios', 'research', 'informes', 'templates', 'memoria', 'especialistas'];
const PRODUCTION_KINDS: readonly Kind[] = ['bases', 'servicios', 'templates', 'skills', 'agents', 'manifiesto', 'redes', 'componentes'];
/** Los dibujos del catálogo de video que la lista de skills nombra: son de la biblioteca compartida, no del perfil. */
const DRAWING = /^(icono|personaje)-([a-z0-9][a-z0-9-]*\.svg)$/;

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
    manual = changed && (!!outside || ['archivos', 'marca', 'chat'].includes(last?.origin ?? '') || (last?.origin === 'restauracion' && !last.update));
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

/** Lo que mide una página, si lo dice: `<meta name="size" content="1080x1350">`. */
export function pageSize(html: string): { width: number; height: number } | null {
  const [, width, height] = /<meta name="size" content="(\d+)x(\d+)"/.exec(html) ?? [];
  return width ? { width: Number(width), height: Number(height) } : null;
}

export function templateMeta(html: string): Omit<TemplateInfo, 'name'> | null {
  const size = pageSize(html);
  const formats = /<meta name="formats" content="([^"]+)"/.exec(html);
  if (!size || !formats) return null;
  const engine = /<meta name="engine" content="([^"]+)"/.exec(html)?.[1] as Engine | undefined;
  return {
    ...size,
    formats: formats[1].split(',').map((format) => format.trim()),
    engine: engine && ENGINES.includes(engine) ? engine : 'nativo',
    footage: /<meta name="footage" content="si"/.test(html),
    photo: html.includes('{{image}}'),
  };
}

/** Los archivos bajo `dir` (ruta relativa con '/'), recorriendo subcarpetas; vacío si no existe. */
export function filesUnder(root: string, dir: string): string[] {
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

const generalLibrary = (root: string, now: () => Date) => resourceLibrary(join(root, GENERAL_RESOURCES), now);

/** Los recursos que alcanza un perfil: los suyos y los generales. No crea ni migra nada en el workspace. */
export function profileResources(root: string, id: string, now = DEFAULT_VERSIONING.now) {
  return layeredLibrary(resourceLibrary(join(root, profileDir(id), 'recursos'), now), generalLibrary(root, now));
}

export function createWorkspace(root: string, versioning = DEFAULT_VERSIONING) {
  mkdirSync(root, { recursive: true });
  migrateToProfile(root, versioning);
  ensureInitialFiles(root, versioning);
  const profiles = join(root, dirname(PROFILE));
  repairInstalledSkills(root, [SKILLS, ...(existsSync(profiles) ? readdirSync(profiles).map((id) => `${profileDir(id)}/skills`) : [])], versioning);

  /** Si existe ese agente entre los generales. */
  const hasAgent = (name: string) => NAME.test(name) && existsSync(join(root, '.claude/agents', `${name}.md`));

  /**
   * Los archivos vistos desde un perfil: bases, fichas, research y templates en su carpeta; las skills
   * juntan las genéricas de la raíz y las de sus templates; lo demás es compartido.
   */
  /**
   * Los archivos de un perfil, o los de la Biblioteca General con `null`: ahí no hay documentos, fichas, research ni
   * templates, y las skills son solo las genéricas. Con `ownNewSkills`, una skill que todavía no existe se crea en el
   * perfil y no entre las genéricas.
   */
  function files(profile: string | null, ownNewSkills = false, ownOnly = false) {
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
      if (!spec.general || ownOnly) return spec.dir;
      return ownFile(spec, name) || (!!profile && !existsSync(join(root, spec.general, name))) ? spec.dir : spec.general;
    }

    function pathFor(kind: Kind, name: string): string {
      const spec = scoped(kind);
      const drawing = kind === 'skills' && DRAWING.exec(name);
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

    /** Si es una skill que se instaló desde el chat. */
    function installed(name: string): boolean {
      return NAME.test(name) && !name.includes('.') && existsSync(join(root, skillDir(name), name, INSTALLED_SKILL_FILE));
    }

    /** Las versiones de una skill instalada en este ámbito: las del perfil o, sin él, las Generales. */
    const packages = (name: string) => installedSkill(root, `${profileSkills ?? SKILLS}/${name}`, versioning);

    /** De la más vieja a la más nueva; vacío si en este ámbito nunca se instaló una con ese nombre. */
    const skillVersions = (name: string): SkillVersion[] => (NAME.test(name) && !name.includes('.') ? packages(name).versions() : []);

    /** Cambia entera una skill instalada, o la desactiva con null. Su texto queda además en el historial de archivos. */
    function changeSkill(name: string, change: SkillChange, content: SkillFiles | null, origin?: string): SkillVersion {
      if (!NAME.test(name) || name.includes('.')) throw new InputError('Nombre inválido.');
      const folder = `${profileSkills ?? SKILLS}/${name}`;
      if (change === 'instalada' && existsSync(join(root, folder, 'SKILL.md'))) throw new InputError(`Ya existe la skill «${name}».`, 409);
      const version = packages(name).change(change, content, origin);
      try {
        writeVersioned(root, `${folder}/SKILL.md`, content?.[0].text ?? null, change === 'restaurada' ? 'restauracion' : 'chat', versioning);
      } catch {
        // La versión ya está puesta y guardada: sin esta copia de su texto no se pierde nada, y decir que falló sería falso.
      }
      return version;
    }

    /** El historial de archivos solo tiene su SKILL.md: volver con él dejaría el texto de antes con las referencias de ahora. */
    function requireWhole(kind: Kind, name: string): void {
      if (kind === 'skills' && installed(name)) throw new InputError(`«${name}» es una skill instalada: se vuelve a una de sus versiones entera, desde el chat.`, 409);
    }

    /** Las skills instaladas de este ámbito, también las desactivadas. */
    function installedSkills(): string[] {
      const own = profileSkills ?? SKILLS;
      const folders = [own, `${VERSIONS_DIR}/${own}`].flatMap((dir) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir)) : []));
      return [...new Set(folders)].filter((name) => skillVersions(name).length > 0).sort();
    }

    function editable(kind: Kind, name: string): void {
      if (official(kind, name)) throw new InputError('Las skills oficiales de HyperFrames son de solo lectura: se actualizan con el workspace.', 403);
    }

    /** Lanza `InputError` si ese contenido no se puede guardar en el archivo. */
    function check(kind: Kind, name: string, content: string): void {
      editable(kind, name);
      if (kind === 'agents' || kind === 'especialistas') {
        const problems = kind === 'agents' ? agentSettings(content).problems : specialistProblems(content);
        if (problems.length) throw new InputError(problems.join(' '));
      }
      if (kind === 'manifiesto' && name === ATTENDANTS) {
        const problem = attendantsProblem(content, hasAgent);
        if (problem) throw new InputError(problem);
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
    }

    function write(kind: Kind, name: string, content: string, origin: VersionOrigin): void {
      check(kind, name, content);
      const file = fileFor(kind, name);
      // El texto de una instalada se cambia en la app: es una versión más de ella, con sus mismas referencias.
      if (kind === 'skills' && installed(name)) {
        const skill = installedSkill(root, dirname(file), versioning);
        const [main, ...rest] = skill.current() ?? [];
        if (main && main.text !== content) skill.change('cambiada', [{ ...main, text: content }, ...rest]);
      }
      writeVersioned(root, file, content, origin, versioning);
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
            .filter((entry) => entry.isFile() && entry.name !== spec.derived && spec.extensions.some((e) => entry.name.endsWith(e)))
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
      /** Si los auxiliares son los de cuando se aprobó la pieza. En el workspace son siempre los de ahora. */
      pinsSkillFiles: () => true,
      /** Los auxiliares de una skill, de la misma carpeta que su texto. */
      skillFiles(name: string): SkillAttachments {
        return attachments(root, dirname(fileFor('skills', name)));
      },
      installed,
      installedSkills,
      skillVersions,
      changeSkill,
      requireWhole,
      list,
      read,
      check,
      write,
      official,

      /** De quién es un archivo: del perfil (documentos, fichas, research, templates y sus skills) o General. */
      scope(kind: Kind, name: string): LibraryScope {
        const { general, dir } = specs[kind];
        // Lo que todavía no existe se crea en el perfil, salvo una skill.
        const own = kind === 'skills' ? profileSkill(name) : !!general && !!profile && folderFor(specs[kind], name) === dir;
        return PROFILE_KINDS.includes(kind) || own ? 'perfil' : 'general';
      },

      /** Los archivos propios del perfil que se quitaron y siguen en el historial. */
      retired(kind: Kind): string[] {
        const { dir } = scoped(kind);
        const history = join(root, VERSIONS_DIR, dir);
        if (!existsSync(history)) return [];
        return readdirSync(history)
          .filter((file) => file.endsWith('.json'))
          .map((file) => file.slice(0, -'.json'.length))
          .filter((name) => !existsSync(join(root, dir, name)) && readHistory(root, `${dir}/${name}`).at(-1)?.deleted);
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
        requireWhole(kind, name);
        const found = findVersion(kind, name, id);
        if (!found || found.deleted || found.encoding) return false;
        write(kind, name, found.content, 'restauracion');
        return true;
      },

      remove(kind: Kind, name: string): void {
        editable(kind, name);
        const path = pathFor(kind, name);
        // Una instalada se desactiva: sus versiones quedan para volver a ella.
        if (kind === 'skills' && installed(name)) {
          const file = fileFor(kind, name);
          installedSkill(root, dirname(file), versioning).change('desactivada', null);
          writeVersioned(root, file, null, 'archivos', versioning);
          return;
        }
        const folder = specs[kind].nested && !(kind === 'skills' && DRAWING.test(name));
        rmSync(folder ? dirname(path) : path, { recursive: true, force: true });
      },

      /** Quita un archivo y deja en su historial que se quitó, para poder volver a él. */
      retire(kind: Kind, name: string, origin: VersionOrigin): void {
        writeVersioned(root, fileFor(kind, name), null, origin, versioning);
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
    /** Los de ahora para unos insumos que no los conservaron: los de la misma skill, del perfil o General. */
    function unpinned(name: string): SkillAttachments {
      const own = insumos.profile_skills.includes(name);
      const live = files(own ? insumos.profile : null);
      const fixed = insumos.files[`skills/${name}`] !== undefined;
      return fixed && (!own || live.profileSkill(name)) ? live.skillFiles(name) : { dir: '', files: [], rejected: [] };
    }
    return {
      profileSkill: (name) => insumos.profile_skills.includes(name),
      pinsSkillFiles: () => insumos.skill_files !== undefined,
      skillFiles: (name) => insumos.skill_files === undefined ? unpinned(name) : {
        dir: '',
        // El que falta o no coincide con su huella no está: nunca se completa con el de ahora.
        files: Object.entries(insumos.skill_files[name] ?? {}).flatMap(([path, { sha256 }]) => {
          const content = blob(sha256);
          return content ? [{ path, content }] : [];
        }),
        rejected: [],
      },
      official: () => null,
      installed: () => false,
      installedSkills: () => [],
      skillVersions: () => [],
      changeSkill: frozen,
      requireWhole: () => {},
      retired: () => [],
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
      check: frozen,
      write: frozen,
      versions: () => [],
      version: () => null,
      restore: frozen,
      remove: frozen,
      retire: frozen,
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
      // Qué pide cada pieza sale de la estrategia de su perfil: no viene con el diseño de otro.
      const copied = COPIED.flatMap((path) => {
        const file = `${from}/${path}`;
        return path.endsWith('.md') ? (existsSync(join(root, file)) ? [file] : []) : filesUnder(root, file);
      }).filter((file) => file !== ctaSkillPath(copyFrom) && file !== weeklyPlanPath(SQUAI.id) && file !== `${profileDir(SQUAI.id)}/skills/investigacion-semanal/SKILL.md`);
      for (const file of copied) {
        // Las skills nombran sus referencias por ruta: en la copia apuntan a las de la copia.
        const content = readFileSync(join(root, file), 'utf8').replaceAll(`${from}/`, `${dir}/`);
        const version = readHistory(root, file).at(-1)?.id;
        writeVersioned(root, `${dir}${file.slice(from.length)}`, content, 'copia', versioning, { profile: copyFrom, ...(version && { version }) });
      }
    }
    const files = {
      ...profileFiles(id),
      ...profileCriteria(id, (path) => existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null),
      // La actualización 294 solo alcanza a los perfiles que ya existían.
      [copyReviewPath(id)]: copyReview(),
      [`${dir}/templates/tokens.css`]: assetText('247-story-foto.css'),
      [ctaSkillPath(id)]: ctaSkill(id),
      ...(existsSync(join(root, SKILLS, 'copy-linkedin')) ? {} : { [linkedinSkillPath(id)]: withCtaSkill(LINKEDIN_SKILL) }),
    };
    for (const [file, content] of Object.entries(files)) {
      if (!existsSync(join(root, file))) writeVersioned(root, file, content, 'inicial', versioning);
    }
  }

  /**
   * Todo lo de un perfil: sus archivos, sus templates, sus fichas de servicio y lo que el manifiesto
   * le da a cada agente, con los nombres de base resueltos en su carpeta. El manifiesto, los agentes y
   * las skills genéricas son compartidos. Con `frozen`, lo mismo leído de los insumos aprobados de una pieza.
   */
  /** Los recursos visuales de la Biblioteca General: los ven todos los perfiles y se gestionan solo desde General. */
  const generalResources = generalLibrary(root, versioning.now);

  function profile(id: string, frozen?: Congelado) {
    const { profileSkill, ...own } = frozen ? frozenFiles(frozen) : files(id);
    const { list, read } = own;
    const resources = frozen
      ? frozenLibrary(frozen.insumos.resources, frozen.blob)
      : profileResources(root, id, versioning.now);

    /**
     * Si es una skill que se instaló, aunque después se desactivara: una pieza con insumos conserva las que ya estaban
     * cuando se fijaron, y `list` no nombra las demás.
     */
    const addedSkill = (name: string) => [files(id), files(null)].some((scope) => scope.installed(name) || (!!frozen && scope.skillVersions(name).length > 0));

    /** Un archivo común del workspace: con insumos, la copia de la pieza; si no, null y se lee el del workspace. */
    const common = (rel: string): string | null => frozen?.shared(rel) ?? null;

    /** La skill con ese nombre o, si a su carpeta le cambiaron el nombre, la que todavía lo declara; null si no hay o está vacía. */
    function findSkill(name: string): { name: string; markdown: string } | null {
      if (!NAME.test(name)) return null;
      const markdown = read('skills', name);
      if (markdown?.trim()) return { name, markdown };
      const renamed = list('skills').filter((other) => !DRAWING.test(other)).map((other) => ({ name: other, markdown: read('skills', other) ?? '' }));
      return renamed.find((skill) => frontmatterText(skill.markdown, 'name') === name) ?? null;
    }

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

    /** Las plantillas de un post o un carrusel, los únicos formatos que las tienen. Con `backdrop`, solo las que llevan foto. */
    function templatesFor({ format, footage = false, backdrop = false }: TemplateNeed): TemplateInfo[] {
      if (format !== 'post' && format !== 'carrusel') return [];
      return list('templates')
        .map(templateInfo)
        .filter((info): info is TemplateInfo =>
          info !== null && info.engine === 'nativo' && info.formats.includes(format) &&
          info.footage === footage && (!info.photo || format === 'post') && (!backdrop || info.photo));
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
          if (citesResource(read('templates', name) ?? '', resourceId)) refs.push(name);
          const path = `${profileDir(id)}/templates/${name}`;
          for (const version of readHistory(root, path)) {
            if (citesResource(version.content, resourceId)) refs.push(`${name} · v${version.id}`);
          }
        }
        return refs;
      },
      commonResources(): string[] {
        return filesUnder(root, VIDEO_ASSETS).map(path => path.slice(VIDEO_ASSETS.length + 1)).filter(path => VIDEO_ASSET.test(path)).sort();
      },
      templatesFor,
      writeResearchIndex,

      /** Guarda con `put` lo que lee la producción del perfil y devuelve sus huellas por `tipo/nombre`. */
      snapshot(put: (content: string | Uint8Array) => string): Pick<Insumos, 'files' | 'profile_skills' | 'skill_files'> & { rejected: string[] } {
        const files: Record<string, string> = {};
        for (const kind of PRODUCTION_KINDS) {
          for (const name of list(kind)) {
            // Quién atiende un encargo no es insumo de ninguna pieza.
            if (kind === 'manifiesto' && name === ATTENDANTS) continue;
            const text = kind === 'skills' && DRAWING.test(name) ? null : read(kind, name);
            if (text !== null) files[`${kind}/${name}`] = put(text);
          }
        }
        const skill_files: NonNullable<Insumos['skill_files']> = {};
        const rejected: string[] = [];
        for (const name of list('skills').filter((each) => !DRAWING.test(each))) {
          const found = own.skillFiles(name);
          rejected.push(...found.rejected.map((path) => `${name}/${path}`));
          if (!found.files.length) continue;
          const origin = profileSkill(name) ? 'perfil' : 'general';
          skill_files[name] = Object.fromEntries(found.files.map(({ path, content }) =>
            [path, { sha256: put(content), origin, version: readHistory(root, `${found.dir}/${path}`).at(-1)?.id ?? null }]));
        }
        return { files, profile_skills: list('skills').filter(profileSkill), skill_files, rejected };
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

      /** La plantilla con ese nombre, si el perfil la tiene para ese formato. Si no está no se cambia por otra: sería otro diseño. */
      findTemplate(name: string, need: TemplateNeed): TemplateInfo | null {
        const wanted = name.trim().split(/\s/)[0];
        return templatesFor(need).find((option) => option.name === wanted) ?? null;
      },

      /** Las fichas de servicio del perfil. */
      serviceSheets(): Named[] {
        return list('servicios').map((name) => ({ name, text: read('servicios', name) ?? '' })).filter(({ text }) => text.trim());
      },

      /** Cómo se llama el servicio de cada ficha: su título, o el nombre del archivo si dicen otra cosa. */
      serviceNames(): string[] {
        return this.serviceSheets().map(({ name, text }) => {
          const title = /^#\s+(.+)$/m.exec(text)?.[1].trim() ?? '';
          return serviceSheetName(title) === name ? title : name.replace(/\.md$/, '');
        });
      },

      /** La ficha del servicio, o null si el servicio no tiene. */
      serviceSheet(service: string): string | null {
        const name = serviceSheetName(service);
        return name ? read('servicios', name) : null;
      },

      /** El texto de las bases que mantiene una persona: sin fichas de servicio, research (fuera de las bases) ni aprendizajes. */
      humanBases(): Named[] {
        return list('bases')
          .filter((name) => !AGENT_BASES.includes(name))
          .map((name) => ({ name, text: read('bases', name) ?? '' }));
      },

      /** Las skills que el manifiesto le da a un paso de un video, con su texto; null si el perfil no tiene esa. */
      stepSkills(step: Step | 'youtube'): { name: string; markdown: string | null }[] {
        const names = parseManifest(read('manifiesto', MANIFEST) ?? '').productor?.[step] ?? [step === 'youtube' ? 'edicion-youtube' : STEPS[step]];
        const skills = step === 'youtube' ? names.filter(name => !name.endsWith('.md')) : names;
        return skills.map((name) => findSkill(name) ?? { name, markdown: null });
      },

      /**
       * Lo que el manifiesto de contexto le da a un agente para unas claves (el formato de la pieza o
       * `reel-grabado`, y los pasos de un video), en el orden del manifiesto: primero lo de `todos`. Lo que no existe se omite. Un
       * agente sin sección en el manifiesto recibe la inicial.
       * `aprendizajes.md` no se lee del archivo: en su lugar van `learnings`, los aprobados que aplican.
       * De cada base va su texto; de cada skill, además, la descripción con la que se ofrece.
       * Las skills que la persona instaló van detrás, para todos: se ofrecen con su descripción y se abren si sirven. Con
       * `installed: false` no van, para quien recibe el texto entero de cada skill.
       */
      agentContext(agent: string, keys: string | string[] = [], learnings: string[] = [], { installed = true } = {}): { bases: Named[]; skills: AgentSkill[] } {
        const section = parseManifest(read('manifiesto', MANIFEST) ?? '')[agent] ?? DEFAULT_MANIFEST[agent] ?? {};
        // Claude Code busca las skills del frontmatter en `.claude/skills`: las del perfil ya no están ahí, así que
        // se ofrecen con las del manifiesto.
        const definition = NAME.test(agent) ? (read('agents', `${agent}.md`) ?? '') : '';
        const preloaded = frontmatterList(definition, 'skills').filter((name) => NAME.test(name) && profileSkill(name));
        const added = installed ? list('skills').filter(addedSkill) : [];
        const names = [...new Set([...(section.todos ?? []), ...[keys].flat().flatMap((key) => section[key] ?? []), ...preloaded, ...added])];
        const valid = (kind: Kind, name: string) => NAME.test(name) && (kind === 'skills') !== name.endsWith('.md');
        const base = (name: string): Named[] => {
          if (name === LEARNINGS) {
            const list = learnings.map((text) => `- ${text}`).join('\n');
            return list ? [{ name, text: `# Aprendizajes\n\nReglas aprobadas por una persona a partir de sus correcciones.\n\n${list}` }] : [];
          }
          const text = valid('bases', name) ? read('bases', name) : null;
          return text?.trim() ? [{ name, text: name === SISTEMA_DE_DISENO.document ? text.trim() : body(text) }] : [];
        };
        const skill = (name: string): AgentSkill[] => {
          const found = valid('skills', name) ? findSkill(name) : null;
          return found ? [{ ...found, description: frontmatterText(found.markdown, 'description'), own: profileSkill(found.name), auxiliaries: own.skillFiles(found.name).files }] : [];
        };
        return { bases: names.flatMap(base), skills: names.flatMap(skill) };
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

    };
  }

  /** Hasta #245 el informe semanal era solo el de squai y vivía en la raíz: pasa a su carpeta con su historial. */
  for (const file of filesUnder(root, 'informes')) moveVersioned(root, file, `${PROFILE}/${file}`);
  for (const dir of ['informes', `${VERSIONS_DIR}/informes`]) removeEmpty(join(root, dir));

  /** Mueve al histórico de squai el research único que dejaba la versión anterior en las bases. */
  function migrateResearch(): void {
    const legacy = join(root, LEGACY_RESEARCH);
    if (!existsSync(legacy)) return;
    const content = readFileSync(legacy, 'utf8');
    const week = /Semana del (\d{4}-\d{2}-\d{2}) al (\d{4}-\d{2}-\d{2})/.exec(content);
    const from = week?.[1] ?? versioning.now().toISOString().slice(0, 10);
    const { write, writeResearchIndex } = profile(SQUAI.id);
    write('research', `${from}.md`, content, 'previa');
    rmSync(legacy);
    rmSync(historyPath(root, LEGACY_RESEARCH), { force: true });
    writeResearchIndex('previa');
  }

  migrateResearch();

  return {
    root,
    files,
    /** Los archivos del perfil vistos desde donde se lee y se escribe `file`. */
    filesFor: (profile: string, { own }: File) => files(profile, false, own),
    profile,
    createProfile,
    generalResources,

    writeUpdate(file: string, content: string | Uint8Array | null, number: number, origin: 'actualizacion' | 'restauracion'): boolean {
      return writeVersioned(root, file, content, origin, versioning, undefined, number);
    },

    /** El agente que atiende un encargo del chat, según `contexto/encargos.md`. */
    attendant: (kind: string): string => attendantOf(kind, files(null).read('manifiesto', ATTENDANTS), hasAgent),

    /** Lo que fija el frontmatter del agente: herramientas permitidas, modelo, esfuerzo y topes. */
    agentSettings(agent: string): AgentSettings {
      const definition = NAME.test(agent) ? files(null).read('agents', `${agent}.md`) : null;
      return definition ? agentSettings(definition).settings : { tools: [] };
    },

    /** Los ánimos posibles de un tema de la biblioteca de sonidos (vacía si no llegó ninguna lista). */
    moods(): string[] {
      return readJson<string[]>(join(root, MOODS_FILE), []);
    },

    setMoods(moods: string[], origin: VersionOrigin): void {
      writeVersioned(root, MOODS_FILE, `${JSON.stringify(moods, null, 2)}\n`, origin, versioning);
    },

    /** Los archivos de efectos de sonido de la biblioteca, por nombre. */
    effects(): string[] {
      const dir = join(root, EFFECTS_DIR);
      return existsSync(dir) ? readdirSync(dir).sort() : [];
    },

    /**
     * Las listas de antes de un perfil y los valores que confirmó una persona al editarlas, según su historial. Un archivo
     * que no se puede leer falla en vez de contar como vacío.
     */
    taxonomySource(profile: string): { stored: Partial<Taxonomy> | null; confirmed: Partial<Taxonomy>[] } {
      const file = taxonomyFile(profile);
      const path = join(root, file);
      return {
        stored: existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Partial<Taxonomy>) : null,
        confirmed: readHistory(root, file)
          .filter(({ origin, deleted }) => !deleted && (origin === 'archivos' || origin === 'restauracion'))
          .map(({ content }) => JSON.parse(content) as Partial<Taxonomy>),
      };
    },

    /** Retira las listas de antes de un perfil (`null`) o las devuelve a su archivo. Su historial se conserva. */
    writeTaxonomy(profile: string, taxonomy: Partial<Taxonomy> | null): void {
      writeVersioned(root, taxonomyFile(profile), taxonomy && `${JSON.stringify(taxonomy, null, 2)}\n`, 'migracion', versioning);
    },
  };
}

export type Workspace = ReturnType<typeof createWorkspace>;
