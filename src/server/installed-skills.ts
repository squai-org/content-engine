/**
 * Las versiones de una skill instalada desde el chat. Cada una guarda la skill entera, con sus referencias, así que volver a
 * una no mezcla el texto de antes con los archivos de ahora. La carpeta de la skill es la copia de la última versión: se
 * cambia de una vez y, si algo falla a mitad, sigue la que estaba (ADR-0037).
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Context } from './context.ts';
import { InputError, type SkillPackage } from './domain.ts';
import { inOrder } from './skill-packages.ts';
import { filesUnder, INSTALLED_SKILL_FILE, VERSIONS_DIR, type Versioning } from './workspace.ts';

export type SkillFiles = SkillPackage['files'];
/** Qué se hizo con la skill para llegar a esa versión. */
export type SkillChange = 'instalada' | 'actualizada' | 'cambiada' | 'restaurada' | 'activada' | 'desactivada';
/**
 * `files` es null si quedó desactivada. `origin` es de dónde vino el paquete; un cambio hecho en la app conserva el suyo.
 * `edited`: su texto no es el del paquete, porque se cambió en la app.
 */
export type SkillVersion = { number: number; at: string; change: SkillChange; origin: string; revision: string; files: SkillFiles | null; edited?: true };

/** El historial va junto al de los demás archivos. Un paquete no puede traer uno que se llame así: no tendría extensión. */
const HISTORY = 'paquetes.json';
/** Dónde se prepara una versión antes de ponerla, y a dónde se aparta la que estaba. Es una función porque `workspace.ts` importa este módulo. */
const stagingDir = (root: string) => join(root, VERSIONS_DIR, 'en-cambio');

/** La huella corta de lo que trae una skill: dos paquetes iguales la comparten. */
export const revisionOf = (files: SkillFiles) => createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 12);

/** La procedencia que queda en la carpeta de la skill. `version` falta en las instaladas antes de llevar versiones. */
type Provenance = { origen: string; revision: string; instalada: string; version?: number };

function provenanceOf(folder: string): Provenance | null {
  try {
    return JSON.parse(readFileSync(join(folder, INSTALLED_SKILL_FILE), 'utf8')) as Provenance;
  } catch {
    return null;
  }
}

function writeAll(folder: string, files: SkillFiles): void {
  for (const { path, text } of files) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

/** Las versiones de la skill de `folder`, relativa a la raíz del workspace. */
export function installedSkill(root: string, folder: string, { now, keep }: Versioning) {
  const target = join(root, folder);
  const history = join(root, VERSIONS_DIR, folder, HISTORY);

  /** Lo que hay ahora en la carpeta, sin su procedencia; null si no hay una instalada. */
  function current(): SkillFiles | null {
    if (!existsSync(join(target, INSTALLED_SKILL_FILE))) return null;
    return inOrder(filesUnder(root, folder)
      .map((file) => file.slice(folder.length + 1))
      .filter((path) => path !== INSTALLED_SKILL_FILE)
      .map((path) => ({ path, text: readFileSync(join(target, path), 'utf8') })));
  }

  /** De la más vieja a la más nueva. Una instalada antes de llevar versiones cuenta como la primera. */
  function versions(): SkillVersion[] {
    if (existsSync(history)) return JSON.parse(readFileSync(history, 'utf8')) as SkillVersion[];
    const [files, found] = [current(), provenanceOf(target)];
    return files && found ? [{ number: found.version ?? 1, at: found.instalada, change: 'instalada', origin: found.origen, revision: revisionOf(files), files }] : [];
  }

  /** Pone en la carpeta los archivos de una versión, o la quita. Si no se puede, deja la que estaba y lanza el error. */
  function place({ number, at, origin, revision, files }: SkillVersion): void {
    const work = join(stagingDir(root), randomUUID());
    const [next, before] = [join(work, 'nueva'), join(work, 'anterior')];
    try {
      mkdirSync(work, { recursive: true });
      const provenance: Provenance = { origen: origin, revision, instalada: at, version: number };
      if (files) writeAll(next, [...files, { path: INSTALLED_SKILL_FILE, text: `${JSON.stringify(provenance, null, 2)}\n` }]);
      if (existsSync(target)) renameSync(target, before);
      try {
        mkdirSync(dirname(target), { recursive: true });
        if (files) renameSync(next, target);
      } catch (error) {
        if (existsSync(before)) renameSync(before, target);
        throw error;
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  function save(all: SkillVersion[]): void {
    mkdirSync(dirname(history), { recursive: true });
    const draft = `${history}.${randomUUID()}`;
    try {
      // Dos como mínimo: con una sola, desactivarla sería perderla.
      writeFileSync(draft, JSON.stringify(all.slice(-Math.max(2, keep))));
      renameSync(draft, history);
    } finally {
      rmSync(draft, { force: true });
    }
  }

  return {
    current,
    versions,

    /** Deja la skill con esos archivos, o desactivada con null, y guarda la versión. Si falla, no cambia nada. */
    change(change: SkillChange, files: SkillFiles | null, origin?: string): SkillVersion {
      const past = versions();
      const last = past.at(-1);
      const found = current();
      // Lo que cambió en la carpeta sin pasar por aquí, como una actualización del workspace, también se puede recuperar.
      if (last?.files && found && revisionOf(found) !== last.revision) {
        past.push({ ...last, number: last.number + 1, at: now().toISOString(), change: 'cambiada', revision: revisionOf(found), files: found, edited: true });
      }
      // Sin historial en disco, un corte a mitad no tendría a qué volver.
      if (past.length && !existsSync(history)) save(past);
      const revision = files ? revisionOf(files) : (last?.revision ?? '');
      const edited = change === 'cambiada' || (['restaurada', 'activada'].includes(change) && past.some((each) => each.edited && each.revision === revision));
      const version: SkillVersion = {
        number: (past.at(-1)?.number ?? 0) + 1,
        at: now().toISOString(),
        change,
        origin: origin ?? last?.origin ?? '',
        revision,
        files,
        ...(edited && { edited }),
      };
      place(version);
      try {
        save([...past, version]);
      } catch (error) {
        const before = past.at(-1);
        // Con el número guardado: el historial que quedó en disco no conoce otro.
        if (last && before) place({ ...before, number: last.number });
        else rmSync(target, { recursive: true, force: true });
        throw error;
      }
      return version;
    },

    /** Tras un corte a mitad de un cambio, la carpeta vuelve a ser la de la última versión guardada. */
    repair(): void {
      const last = existsSync(history) ? versions().at(-1) : null;
      if (!last) return;
      const placed = provenanceOf(target);
      if (last.files ? placed?.version !== last.number : placed) place(last);
    },
  };
}

/** Termina de deshacer los cambios de skills que cortó un reinicio. `folders` son las carpetas donde puede haber instaladas. */
export function repairInstalledSkills(root: string, folders: string[], versioning: Versioning): void {
  for (const folder of folders) {
    for (const file of filesUnder(root, `${VERSIONS_DIR}/${folder}`)) {
      const [name, last] = file.split('/').slice(-2);
      if (last === HISTORY) installedSkill(root, `${folder}/${name}`, versioning).repair();
    }
  }
  rmSync(stagingDir(root), { recursive: true, force: true });
}

/** Una skill instalada que alcanza un perfil: dónde está y sus versiones. `active`: la que está en uso; null si está desactivada. */
export type Installed = { name: string; scope: string | null; versions: SkillVersion[]; active: SkillVersion | null };

export const lastOf = (versions: SkillVersion[]) => versions[versions.length - 1];

/** La skill instalada con ese nombre que ve el perfil: la que está en uso o, si no hay, una desactivada. */
export function installedAt(ctx: Context, profile: string, name: string): Installed | null {
  const found = [profile, null].flatMap((scope): Installed[] => {
    const versions = ctx.workspace.files(scope).skillVersions(name);
    if (!versions.length) return [];
    const last = lastOf(versions);
    return [{ name, scope, versions, active: last.files ? last : null }];
  });
  return found.find(({ active }) => active) ?? found[0] ?? null;
}

/** Las instaladas que ve el perfil, también las desactivadas. */
export const installedFor = (ctx: Context, profile: string): Installed[] =>
  [...new Set([profile, null].flatMap((scope) => ctx.workspace.files(scope).installedSkills()))].flatMap((name) => installedAt(ctx, profile, name) ?? []);

/** Lo que una sesión pudo leer de las instaladas: cambia con cada versión. */
export const installedPrint = (ctx: Context, profile: string): string =>
  installedFor(ctx, profile).map(({ name, scope, versions }) => `${scope ?? '*'}/${name}@${lastOf(versions).number}`).join(',');

export function requireInstalled(ctx: Context, profile: string, asked: unknown): Installed {
  // Vale su nombre o el id con que la devuelven `buscar` y `abrir`.
  const name = typeof asked === 'string' ? asked.trim().slice(asked.trim().lastIndexOf('/') + 1) : '';
  const files = ctx.workspace.files(profile);
  if (files.official('skills', name)) throw new InputError(`«${name}» es una skill oficial: se consulta, y solo cambia con la app.`, 403);
  const found = installedAt(ctx, profile, name);
  if (!found) throw new InputError(`«${name}» no es una skill instalada desde el chat en este perfil.`, 404);
  return found;
}
