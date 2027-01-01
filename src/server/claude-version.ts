/**
 * La versión de Claude Code con que se comprobó la app (`deploy/claude-code.version`). El instalador pone esa. Con otra la
 * app sigue funcionando sin subagentes, sin poder escribirle a quien trabaja y sin elegir modelo en el chat, porque todo eso se comprobó en esa. Las sesiones, las skills y la
 * memoria tienen su propio aviso si fallan: una sesión perdida se rehace y una memoria ajena corta la ejecución.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { claudeEnvironment } from './sala.ts';

export const CHECKED_VERSION = readFileSync(new URL('../../deploy/claude-code.version', import.meta.url), 'utf8').trim();

const known = new Map<string, Promise<string | null>>();

/** La última que respondió; sin preguntar todavía, undefined. */
let last: string | null | undefined;
/** Si ya se sabe que la instalada no es la comprobada. */
export const unchecked = (): boolean => last !== undefined && last !== CHECKED_VERSION;

/** La versión instalada; null si no se pudo leer. Se pregunta una vez por ejecutable. */
export function installedVersion(bin: string): Promise<string | null> {
  let version = known.get(bin);
  if (!version) {
    version = promisify(execFile)(bin, ['--version'], { timeout: 30_000, env: claudeEnvironment() }).then(({ stdout }) => /\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null, () => null);
    known.set(bin, version);
    // Un ejecutable que todavía no responde se vuelve a preguntar.
    void version.then((found) => {
      last = found;
      if (!found) known.delete(bin);
    });
  }
  return version;
}

/** Lo que se registra al arrancar si la versión instalada no es la comprobada; null si es esa. */
export const versionNotice = (version: string | null): string | null =>
  version === CHECKED_VERSION
    ? null
    : `Claude Code instalado: ${version ?? 'no responde'}. La app se comprobó con ${CHECKED_VERSION}: los agentes trabajan sin subagentes, no se les puede escribir mientras tanto y no se puede elegir modelo en el chat hasta instalar esa o comprobar la nueva con «npm run comprobar-claude».`;
