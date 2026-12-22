import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from './context.ts';
import { InputError, type ProfileIdentity, type ProfileSkillPreferences } from './domain.ts';
import { filesUnder, historyPath, VERSIONS_DIR } from './workspace.ts';

type UpdateContext = Pick<Context, 'workspace' | 'store' | 'log'>;
type Content = string | Uint8Array;
export type WorkspaceUpdate = {
  number: number;
  title: string;
  apply(files: {
    profiles: ProfileIdentity[];
    read(path: string): string | null;
    /** El archivo tal cual, para copiar uno que puede no ser texto. */
    bytes(path: string): Buffer | null;
    write(path: string, content: Content): void;
    remove(path: string): void;
    /** Los archivos dentro de una carpeta del workspace, con su ruta completa; vacío si no existe. */
    list(dir: string): string[];
    /** Las preferencias de skills de video de un perfil: se respaldan como los archivos y la reversión las devuelve. */
    preferences: {
      read(profile: string): ProfileSkillPreferences;
      write(profile: string, preferences: ProfileSkillPreferences): void;
    };
  }): void;
};

type Change = (path: string, content: Content | null) => void;

/**
 * El respaldo de las preferencias de un perfil va junto al de los archivos, con una clave que ninguna ruta puede
 * tener (las rutas no llevan dos puntos): `preferencias:<perfil>`.
 */
const PREFERENCES = 'preferencias:';

/** Solo rutas relativas canónicas. Un enlace en la ruta del archivo o del historial podría salir del workspace. */
function targetPath(root: string, file: string): string {
  const parts = file.split('/');
  if (parts[0].toLowerCase() === VERSIONS_DIR || /[\\:\0]/.test(file) || parts.some(part => !part || /[. ]$/.test(part))) {
    throw new Error(`Ruta inválida: ${file}`);
  }
  for (const relative of [file, `${VERSIONS_DIR}/${file}.json`]) {
    let current = root;
    for (const part of relative.split('/')) {
      current = join(current, part);
      const stat = lstatSync(current, { throwIfNoEntry: false });
      if (!stat) break;
      if (stat.isSymbolicLink()) throw new Error(`Ruta inválida: ${file}`);
    }
  }
  return join(root, file);
}

function snapshot(path: string): Buffer | null {
  return existsSync(path) ? readFileSync(path) : null;
}

/** SQLite serializa los lotes. Ante un error también hay que deshacer el disco, incluido el historial podado. */
function batch(
  { store, workspace, log }: UpdateContext,
  number: number,
  origin: 'actualizacion' | 'restauracion',
  run: (change: Change, backups: Map<string, Buffer | null>, manual: Set<string>) => void,
): void {
  const backups = new Map<string, Buffer | null>();
  const histories = new Map<string, Buffer | null>();
  const manual = new Set<string>();
  function change(path: string, content: Content | null) {
    const target = targetPath(workspace.root, path);
    if (!backups.has(path)) {
      const before = snapshot(target);
      if (origin === 'actualizacion' && content === null && before === null) return;
      const history = snapshot(historyPath(workspace.root, path));
      backups.set(path, before);
      histories.set(path, history);
    }
    if (workspace.writeUpdate(path, content, number, origin)) manual.add(path);
  }

  try {
    store.withWorkspaceTransaction(() => run(change, backups, manual));
  } catch (error) {
    // Las preferencias vuelven solas con el ROLLBACK: solo el disco se deshace a mano.
    for (const path of [...backups.keys()]) if (path.startsWith(PREFERENCES)) backups.delete(path);
    if (origin === 'restauracion' && error instanceof InputError && !backups.size) throw error;
    const failures: unknown[] = [];
    function restore(path: string, content: Buffer | null) {
      try {
        if (content === null) rmSync(path, { force: true });
        else writeFileSync(path, content);
      } catch (failure) {
        failures.push(failure);
      }
    }
    for (const [path, content] of backups) restore(join(workspace.root, path), content);
    for (const [path, content] of histories) restore(historyPath(workspace.root, path), content);
    log.error('workspace.update', `Falló ${origin} ${number}: ${String(error)}`);
    if (failures.length) throw new AggregateError([error, ...failures], `No se pudo deshacer el lote ${number}.`);
    throw error;
  }
}

export function applyWorkspaceUpdates(ctx: UpdateContext, updates: readonly WorkspaceUpdate[]): void {
  const { store, workspace } = ctx;
  const ordered = [...updates].sort((a, b) => a.number - b.number);
  for (const [index, { number }] of ordered.entries()) {
    if (!Number.isSafeInteger(number) || number < 1 || ordered[index - 1]?.number === number) {
      const message = `Número de actualización inválido o repetido: ${number}.`;
      ctx.log.error('workspace.update', message);
      throw new Error(message);
    }
  }
  for (const update of ordered) {
    batch(ctx, update.number, 'actualizacion', (change, backups, manual) => {
      if (store.hasWorkspaceUpdate(update.number)) return;
      update.apply({
        profiles: store.listProfiles(),
        read: path => snapshot(targetPath(workspace.root, path))?.toString('utf8') ?? null,
        bytes: path => snapshot(targetPath(workspace.root, path)),
        write: change,
        remove: path => change(path, null),
        list: dir => (targetPath(workspace.root, dir), filesUnder(workspace.root, dir)),
        preferences: {
          read: profile => store.getSkillPreferences(profile),
          write(profile, preferences) {
            const key = PREFERENCES + profile;
            if (!backups.has(key)) backups.set(key, Buffer.from(JSON.stringify(store.getSkillPreferences(profile))));
            store.setSkillPreferences(profile, preferences);
          },
        },
      });
      store.registerWorkspaceUpdate(update.number, update.title, [...manual], backups);
    });
  }
}

export function revertWorkspaceUpdate(ctx: UpdateContext, number: number): void {
  const { store } = ctx;
  batch(ctx, number, 'restauracion', change => {
    const update = store.listWorkspaceUpdates().find(u => u.number === number);
    if (!update) throw new InputError('No existe esa actualización.', 404);
    if (update.reverted) throw new InputError('Actualización ya revertida.', 409);
    for (const { path, content } of store.workspaceBackups(number)) {
      if (!path.startsWith(PREFERENCES)) change(path, content);
      else store.setSkillPreferences(path.slice(PREFERENCES.length), JSON.parse(Buffer.from(content ?? '{}').toString('utf8')) as ProfileSkillPreferences);
    }
    store.markWorkspaceUpdateReverted(number);
  });
}
