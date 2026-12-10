import { runJob } from './agents.ts';
import { seedDefaults } from './automations.ts';
import { migrateLegacy } from './channels.ts';
import type { Context } from './context.ts';
import { DEFAULT_TAXONOMY, type Taxonomy } from './domain.ts';
import { importLegacy } from './learnings.ts';
import * as lifecycle from './lifecycle.ts';
import { createQueue } from './queue.ts';

/**
 * Arma el Context con su propia cola: las ejecuciones las corren los agentes y su resultado lo
 * aplica el ciclo de vida de la pieza. Deja creadas las automatizaciones de fábrica e importados,
 * una sola vez, los aprendizajes de la base de antes, la taxonomía que se guardaba en la base de datos y
 * la cuenta de Instagram de antes como canal de squai.
 */
export function createContext(parts: Omit<Context, 'queue'>): Context {
  seedDefaults(parts.store);
  importLegacy(parts);
  migrateTaxonomy(parts);
  migrateLegacy(parts);
  const ctx: Context = {
    ...parts,
    queue: createQueue({
      store: parts.store,
      now: parts.now,
      run: (job, signal) => runJob(ctx, job, signal),
      finished: (job) => lifecycle.runFinished(ctx, job),
      retried: (job, error) => lifecycle.runRetried(ctx, job, error),
      failed: (job, error) => lifecycle.runFailed(ctx, job, error),
      cancelled: (job) => lifecycle.runCancelled(ctx, job),
    }),
  };
  return ctx;
}

/** La taxonomía que la versión anterior guardaba en settings pasa al perfil, si el perfil aún no tiene. */
function migrateTaxonomy({ store, workspace }: Pick<Context, 'store' | 'workspace'>): void {
  if (workspace.hasTaxonomy()) return;
  const saved = store.getSetting<Partial<Taxonomy> | null>('taxonomy', null);
  if (saved) workspace.setTaxonomy({ ...DEFAULT_TAXONOMY, ...saved }, 'migracion');
}
