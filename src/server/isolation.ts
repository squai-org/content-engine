/**
 * El límite de lectura de cada ejecución (ADR-0007): la carpeta de su perfil, la de su pieza y lo General. Claude Code
 * deja leer todo su directorio de trabajo aunque la lista de permitidos nombre una sola carpeta, así que lo ajeno se
 * niega por su nombre, una regla por carpeta, y las reglas se arman al lanzar cada ejecución.
 */
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { profileDir } from './domain.ts';
import { memoryDir, SKILLS, taxonomyFile, VERSIONS_DIR } from './workspace.ts';

/**
 * La Biblioteca General: lo único que comparten todos los perfiles. Una carpeta que no está aquí ni es de un perfil no
 * la lee ningún agente. Nada de esto lleva datos de una marca.
 */
export const GENERAL = ['.claude/agents', '.claude/skills', 'contexto', 'redes', 'recursos', 'componentes', 'assets', 'sonidos'] as const;

/** Una carpeta absoluta como patrón de regla de permisos de Claude Code (`//c/ruta/**` en Windows, `//ruta/**` si no). */
export function absoluteRule(dir: string): string {
  const posix = dir.replace(/\\/g, '/').replace(/\/+$/, '');
  const drive = /^([a-z]):\//i.exec(posix);
  return `/${drive ? `/${drive[1].toLowerCase()}${posix.slice(2)}` : posix}/**`;
}

/** Un nombre literal dentro de una regla: lo que tendría sentido en un patrón va como `?`, un carácter cualquiera. */
const literal = (path: string) => path.replace(/[^\p{L}\p{N}\p{M}/._ -]/gu, '?');

/** Las reglas que niegan lo que hay bajo `dir` y no está en `allowed`. */
function denyOutside(root: string, dir: string, allowed: string[]): string[] {
  const path = join(root, dir);
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const file = dir ? `${dir}/${entry.name}` : entry.name;
    if (allowed.includes(file)) return [];
    if (allowed.some((own) => own.startsWith(`${file}/`))) return denyOutside(root, file, allowed);
    const rule = literal(file);
    if (entry.isFile()) return [`Read(./${rule})`];
    // Un enlace puede llevar a un archivo o a una carpeta.
    return [...(entry.isDirectory() ? [] : [`Read(./${rule})`]), `Read(./${rule}/**)`];
  });
}

/**
 * Lo que una ejecución de `profile` no lee: los demás perfiles, su historial, lo que nadie declaró General y lo que
 * Claude Code guarda para todos (hilos de otros chats, memoria, resultados largos). Sin perfil, solo queda lo General.
 * Una regla de `Read` también vale para Glob, Grep y un enlace que lleve ahí.
 */
export function deniedReads(root: string, profile: string | null, env: NodeJS.ProcessEnv = process.env): string[] {
  const allowed = [...GENERAL, ...(profile ? [profileDir(profile)] : [])];
  const config = env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  const temporary = join(env.CLAUDE_CODE_TMPDIR ?? '/tmp', `claude-${process.getuid?.() ?? 0}`);
  return [
    ...denyOutside(root, '', [...allowed, VERSIONS_DIR]),
    ...denyOutside(root, VERSIONS_DIR, allowed.map((dir) => `${VERSIONS_DIR}/${dir}`)),
    // El historial de las skills guarda versiones que ya no rigen, y el de las notas, las que se borraron: de ahí volverían.
    `Read(./${VERSIONS_DIR}/${SKILLS}/**)`,
    ...(profile ? [`${profileDir(profile)}/skills`, memoryDir(profile)].map((dir) => `Read(./${VERSIONS_DIR}/${dir}/**)`) : []),
    // Las listas editoriales de antes no orientan a nadie, tampoco mientras esperan a que se resuelva lo pendiente.
    ...(profile ? [`Read(./${taxonomyFile(profile)})`, `Read(./${VERSIONS_DIR}/${taxonomyFile(profile)}.json)`] : []),
    `Read(${absoluteRule(config)})`,
    `Read(${absoluteRule(temporary)})`,
  ];
}

/** Lo que existe del workspace en la sala de un perfil: lo General, lo suyo y el historial de los dos. */
export function visibleFolders(profile: string | null): string[] {
  const allowed = [...GENERAL, ...(profile ? [profileDir(profile)] : [])];
  return [...allowed, ...allowed.map((dir) => `${VERSIONS_DIR}/${dir}`)];
}

/** La carpeta de notas de Claude de cada perfil. Mientras no exista, su memoria queda apagada. */
export function memoryFolder(root: string, profile: string | null): string | null {
  const folder = profile && join(root, memoryDir(profile));
  return folder && existsSync(folder) ? folder : null;
}

/**
 * Lo que ninguna ejecución escribe. Con la memoria encendida, Claude Code deja escribir en su carpeta a cualquier agente
 * con Write o Edit aunque ninguna regla lo permita, también a quien está leyendo la web. Las notas las guarda el servidor
 * (ADR-0011).
 */
export const deniedWrites = (profile: string | null): string[] => (profile ? [`Edit(./${memoryDir(profile)}/**)`] : []);
