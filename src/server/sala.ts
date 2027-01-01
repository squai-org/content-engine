/**
 * La sala de una ejecución: el sistema de archivos que existe para Claude y todo lo que lanza. Se arma con bubblewrap y
 * solo tiene los programas del servidor, el perfil, lo General y las carpetas del trabajo. La base, las claves, el código
 * instalado y los demás perfiles no están ahí: no dependen de que Claude Code respete una regla. Qué puede hacer dentro lo
 * siguen diciendo sus permisos (claude.ts).
 */
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { visibleFolders } from './isolation.ts';

const BWRAP = 'bwrap';
const SEPARATE = ['--unshare-user', '--unshare-pid', '--unshare-ipc', '--die-with-parent', '--new-session'];

/**
 * Las variables que recibe Claude: las del sistema, las suyas y las de la red. Las claves de la app no están entre ellas, y
 * una variable nueva de la app tampoco, porque la lista dice cuáles pasan y no cuáles se quitan.
 */
const PASSED = /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PROGRAMDATA|PROGRAMFILES|APPDATA|LOCALAPPDATA|USERPROFILE|USERNAME|TEMP|TMP|TMPDIR|HOME|USER|LOGNAME|SHELL|TERM|TZ|LANG|LANGUAGE|LC_\w+|LD_LIBRARY_PATH|(?:HTTPS?|ALL|NO)_PROXY|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|(?:CLAUDE|ANTHROPIC)_\w+)$/i;

export const claudeEnvironment = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([name]) => PASSED.test(name)));

/** De `/etc`, lo que un programa necesita para resolver nombres, comprobar certificados y saber la hora. El resto puede ser privado. */
const SYSTEM_FILES = [
  'alternatives', 'ca-certificates', 'crypto-policies', 'fonts', 'group', 'host.conf', 'hosts', 'ld.so.cache', 'ld.so.conf', 'ld.so.conf.d', 'localtime',
  'mime.types', 'nsswitch.conf', 'passwd', 'pki', 'protocols', 'resolv.conf', 'services', 'ssl',
].map((name) => `/etc/${name}`);

/** De la carpeta de Claude Code, lo que es de la instalación. Lo demás lo escribe cada ejecución: en la sala, cada perfil tiene lo suyo. */
const SHARED = ['.credentials.json', 'settings.json'];
/** Lo que se sabe que escribe, aunque todavía no exista. Lo que aparezca después se separa igual en la ejecución siguiente. */
const KNOWN = ['agent-memory', 'backups', 'debug', 'file-history', 'paste-cache', 'plans', 'projects', 'session-env', 'sessions', 'shell-snapshots', 'tasks', 'todos'];

const readOnly = (path: string) => ['--ro-bind-try', path, path];
const writable = (path: string) => ['--bind', path, path];

/** `/usr` y los enlaces o carpetas que llevan a sus programas. */
const system = (): string[] => [
  ...readOnly('/usr'),
  ...['/bin', '/sbin', '/lib', '/lib64'].flatMap((path) => {
    const found = lstatSync(path, { throwIfNoEntry: false });
    return !found ? [] : found.isSymbolicLink() ? ['--symlink', readlinkSync(path), path] : readOnly(path);
  }),
  ...SYSTEM_FILES.flatMap(readOnly),
  '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
];

const inSystem = (path: string) => path.startsWith(`${sep}usr${sep}`);

/** Dónde está un programa que se nombra sin su carpeta. */
function located(bin: string, env: NodeJS.ProcessEnv): string {
  if (isAbsolute(bin)) return bin;
  return (env.PATH ?? '').split(delimiter).map((dir) => join(dir, bin)).find((path) => existsSync(path)) ?? bin;
}

/** Las carpetas de un programa instalado fuera de `/usr`: donde se llama, donde está y, si es un paquete de npm, el paquete con los que usa. */
function programFolders(bin: string): string[] {
  if (!existsSync(bin)) return [];
  const real = realpathSync(bin);
  const packages = real.lastIndexOf(`${sep}node_modules${sep}`);
  return [...new Set([dirname(bin), dirname(real), ...(packages < 0 ? [] : [real.slice(0, packages + `${sep}node_modules`.length)])])].filter((dir) => !inSystem(`${dir}${sep}`));
}

const ACCOUNT = '.claude.json';
/** `~/.claude.json` dice con qué cuenta se inició sesión: cada perfil trabaja con una copia, y una nueva la reemplaza. */
function refreshAccount(home: string, own: string): void {
  const [source, copy] = [join(home, ACCOUNT), join(own, ACCOUNT)];
  if (existsSync(source) && (!existsSync(copy) || statSync(source).mtimeMs > statSync(copy).mtimeMs)) copyFileSync(source, copy);
}

/** Lo propio de un perfil dentro de la carpeta de Claude Code: cada entrada tapa la compartida con la suya, carpeta o archivo. */
function ownEntries(config: string, own: string): string[] {
  for (const name of KNOWN) mkdirSync(join(config, name), { recursive: true });
  return readdirSync(config, { withFileTypes: true }).filter(({ name }) => !SHARED.includes(name)).flatMap((entry) => {
    const copy = join(own, entry.name);
    if (entry.isDirectory()) mkdirSync(copy, { recursive: true });
    else if (entry.name === ACCOUNT) refreshAccount(config, own);
    else if (entry.isFile() && !existsSync(copy)) writeFileSync(copy, entry.name.endsWith('.json') ? '{}' : '');
    return !existsSync(copy) ? [] : ['--bind', copy, join(config, entry.name)];
  });
}

export type SalaFolders = {
  cwd: string;
  profile: string | null;
  /** Lo que lee además de su perfil y lo General. */
  readable: string[];
  /** Donde escribe. */
  writable: string[];
};

/** Cómo lanzar `bin` con `args` dentro de la sala de ese trabajo. `env` es el de Claude, ya sin las claves. */
export function inSala(bin: string, args: string[], { cwd, profile, readable, writable: written }: SalaFolders, env: NodeJS.ProcessEnv): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
  const home = env.HOME ?? homedir();
  const config = env.CLAUDE_CONFIG_DIR ?? join(home, '.claude');
  const folder = join(home, '.salas', profile ?? '_general');
  const [own, sessions] = [join(folder, 'casa'), join(folder, 'sesiones')];
  const program = located(bin, env);
  for (const dir of [config, own, sessions]) mkdirSync(dir, { recursive: true });
  refreshAccount(home, own);
  // Cada montaje tapa lo que había debajo: van de lo general a lo de este trabajo, y lo que se escribe, al final.
  const mounts = [
    ...system(),
    '--bind', own, home,
    ...[...programFolders(program), ...programFolders(process.execPath)].flatMap(readOnly),
    ...writable(config),
    ...ownEntries(config, sessions),
    '--dir', cwd,
    ...visibleFolders(profile).map((dir) => join(cwd, dir)).flatMap(readOnly),
    ...readable.flatMap(readOnly),
    ...written.flatMap(writable),
  ];
  const { TMPDIR: _tmp, CLAUDE_CODE_TMPDIR: _claudeTmp, ...passed } = env;
  return { command: BWRAP, args: [...SEPARATE, '--info-fd', '3', ...mounts, '--chdir', cwd, '--', program, ...args], env: passed };
}

/**
 * Claude dentro de la sala: bubblewrap no le pasa las señales, así que se le mandan a él. `info` es lo que escribió en su
 * descriptor; null si todavía no se sabe o ya no está.
 */
export function insidePid(info: string): number | null {
  try {
    const init = (JSON.parse(info) as { 'child-pid': number })['child-pid'];
    const [child] = readFileSync(`/proc/${init}/task/${init}/children`, 'utf8').trim().split(' ');
    return Number(child) || null;
  } catch {
    return null;
  }
}

function reasonOf(error: unknown): string {
  const { code, stderr, message } = error as NodeJS.ErrnoException & { stderr?: string };
  return code === 'ENOENT' ? 'falta instalar bubblewrap' : (stderr?.trim() || message);
}

let ready = false;

/** Por qué no se puede abrir una sala en esta máquina; null si se puede. Mientras falle se vuelve a probar: instalarlo basta. */
export async function salaProblem(): Promise<string | null> {
  if (ready) return null;
  if (process.platform !== 'linux') return 'solo funciona en Linux';
  try {
    await promisify(execFile)(BWRAP, [...SEPARATE, ...system(), '--', '/usr/bin/true'], { timeout: 10_000 });
    ready = true;
    return null;
  } catch (error) {
    return reasonOf(error);
  }
}

let consoleReady = false;
/** Si ya se comprobó que aquí hay consola. */
export const consoleOpen = (): boolean => consoleReady;

/**
 * Por qué no se puede dar la consola; null si se puede. Claude Code encierra cada comando en otra sala dentro de la suya, y
 * su red pasa por socat.
 */
export async function consoleProblem(): Promise<string | null> {
  if (consoleReady) return null;
  const problem = await salaProblem();
  if (problem) return problem;
  if (!existsSync('/usr/bin/socat')) return 'falta instalar socat';
  const within = [...SEPARATE, ...system(), '--', `/usr/bin/${BWRAP}`, '--unshare-user', '--unshare-pid', '--unshare-net', '--ro-bind', '/', '/', '--proc', '/proc', '--', '/usr/bin/true'];
  const failed = await promisify(execFile)(BWRAP, within, { timeout: 10_000 }).then(() => null, reasonOf);
  consoleReady = failed === null;
  return failed;
}

/** Lo que se registra al arrancar si Claude va a trabajar sin sala o sin consola; null si tiene las dos. */
export const salaNotice = (problem: string | null, noConsole: string | null = problem): string | null =>
  problem
    ? `Claude trabaja sin sala aislada: ${problem}. Lo protegen solo los permisos de Claude Code, y no tiene consola. Ver deploy/v2/README.md.`
    : noConsole && `Claude trabaja sin consola: ${noConsole}. Ver deploy/v2/README.md.`;
