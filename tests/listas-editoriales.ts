/** Las listas editoriales de un perfil, como las dejaba el editor que se retiró en #236: para probar qué hace la app con ellas. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Context } from '../src/server/context.ts';
import type { Taxonomy } from '../src/server/domain.ts';
import { migrateAll } from '../src/server/editorial.ts';
import { createContext } from '../src/server/wiring.ts';
import { createWorkspace } from '../src/server/workspace.ts';

type Root = Pick<Context, 'workspace'>;

export const listsPath = ({ workspace }: Root, profile: string) => join(workspace.root, `bases/perfiles/${profile}/taxonomia.json`);
export const lists = (ctx: Root, profile: string) => (existsSync(listsPath(ctx, profile)) ? (JSON.parse(readFileSync(listsPath(ctx, profile), 'utf8')) as Partial<Taxonomy>) : null);

/** El archivo y su versión en el historial. */
export function saveLists(ctx: Root, profile: string, taxonomy: Partial<Taxonomy>, origin = 'archivos'): void {
  const content = JSON.stringify(taxonomy);
  const history = join(ctx.workspace.root, `.versiones/bases/perfiles/${profile}/taxonomia.json.json`);
  mkdirSync(dirname(history), { recursive: true });
  const before = existsSync(history) ? (JSON.parse(readFileSync(history, 'utf8')) as object[]) : [];
  writeFileSync(history, JSON.stringify([...before, { id: before.length + 1, at: '2026-12-01T00:00:00.000Z', origin, size: content.length, content }]));
  writeFileSync(listsPath(ctx, profile), content);
}

/** Arranca otra vez sobre los mismos datos, como un reinicio del servidor. */
export function restart(ctx: Context): Context {
  const { queue: _, ...parts } = ctx;
  const next = createContext({ ...parts, workspace: createWorkspace(ctx.workspace.root, { now: ctx.now, keep: ctx.config.versionsKept }) });
  migrateAll(next);
  return next;
}
