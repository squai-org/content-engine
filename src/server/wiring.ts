import { runJob } from './agents.ts';
import * as assignments from './assignments.ts';
import { seedDefaults } from './automations.ts';
import * as chat from './chat.ts';
import type { Context } from './context.ts';
import { SQUAI, type Taxonomy } from './domain.ts';
import { isMigrated } from './editorial.ts';
import { importLegacy } from './learnings.ts';
import { offerVersion, offerWhenReady } from './final-file-preparation.ts';
import { makeVersion, versionStopped } from './final-video.ts';
import * as lifecycle from './lifecycle.ts';
import * as memory from './memory-run.ts';
import { RESTARTED } from './proposals.ts';
import { createQueue } from './queue.ts';
import { SQUAI_TAXONOMY } from './workspace-updates/117-planificacion-y-taxonomia.ts';

/**
 * Arma el Context con su propia cola: las ejecuciones las corren los agentes y su resultado lo
 * aplica el ciclo de vida de la pieza. Deja creadas las automatizaciones de fábrica e importados,
 * una sola vez, los aprendizajes de la base de antes, la taxonomía de squai (la que se guardaba en la base de
 * datos o la que daba el código) y la cuenta de Instagram de antes como canal de squai.
 */
export function createContext(parts: Omit<Context, 'queue'>): Context {
  seedDefaults(parts.store);
  importLegacy(parts);
  migrateTaxonomy(parts);
  migrateInstagram(parts);
  parts.store.coordination.interruptConfirming(RESTARTED);
  const ctx: Context = {
    ...parts,
    queue: createQueue({
      store: parts.store,
      now: parts.now,
      run: (job, signal) => {
        if (job.action === 'chat') return chat.answerTurn({ ctx, job, signal });
        if (job.action === 'encargo') return assignments.runAssignment({ ctx, job, signal }).then(() => offerWhenReady(ctx, job));
        if (job.action === 'montaje') return assignments.runAssignment({ ctx, job, signal });
        if (job.action === 'video') return makeVersion({ ctx, job, signal }).then((conversation) => offerVersion(ctx, job, conversation));
        if (job.action === 'memoria') return memory.tidy({ ctx, job, signal });
        return runJob({ ctx, job, signal });
      },
      finished: (job) => lifecycle.runFinished(ctx, job),
      retried: (job, error) => lifecycle.runRetried(ctx, job, error),
      failed: (job, error) => (job.action === 'video' ? offerVersion(ctx, job, versionStopped(ctx, job, error)) : lifecycle.runFailed(ctx, job, error)),
      cancelled: (job) => {
        if (job.action === 'chat') return chat.turnCancelled(ctx, job);
        if (job.action === 'encargo' || job.action === 'montaje') return assignments.assignmentCancelled(ctx, job);
        if (job.action === 'video') return offerVersion(ctx, job, versionStopped(ctx, job, 'Se canceló.'));
        return lifecycle.runCancelled(ctx, job);
      },
    }),
  };
  return ctx;
}

// Lo que la versión anterior guardaba en settings y ahora vive en otro lugar. Cada migración copia, y
// solo con la copia hecha borra lo de antes: si el arranque se corta, el siguiente vuelve a migrar.
// Las de esquema van en createStore (db.ts) y las de archivos en createWorkspace (workspace.ts).

/** Donde la versión anterior guardaba la taxonomía, antes de los perfiles. */
const LEGACY_TAXONOMY_KEY = 'taxonomy';
/** Donde la versión anterior guardaba la conexión de Instagram, antes de los canales. */
const LEGACY_CONNECTION_KEY = 'instagram';
/** La conexión de Instagram que guardaba la versión anterior en settings. */
type LegacyConnection = { userId: string; username: string; token: string; expiresAt: number | null };

/**
 * Hasta #117 la taxonomía de squai que faltaba (toda, o una lista que no había guardado) la daba el código.
 * Ahora queda guardada: lo que squai guardó, o si no la que la versión anterior tenía en settings, completado
 * con lo que daba el código. Solo agrega: lo guardado no se toca.
 */
function migrateTaxonomy({ store, workspace }: Pick<Context, 'store' | 'workspace'>): void {
  // Migrada a la estrategia (#234), la taxonomía de fábrica no vuelve a crearse.
  if (isMigrated({ store }, SQUAI.id)) return;
  const legacy = store.getSetting<Partial<Taxonomy> | null>(LEGACY_TAXONOMY_KEY, null);
  const stored = workspace.storedTaxonomy(SQUAI.id);
  if (!stored || Object.keys(SQUAI_TAXONOMY).some((key) => !(key in stored))) {
    workspace.setTaxonomy({ ...SQUAI_TAXONOMY, ...legacy, ...stored }, 'migracion', SQUAI);
  }
  if (legacy) store.deleteSetting(LEGACY_TAXONOMY_KEY);
}

/**
 * La cuenta de Instagram de antes de los canales pasa a ser el canal de squai, una sola vez: la conexión
 * que guardaba settings o, sin ella, IG_USER_ID e IG_ACCESS_TOKEN del servidor. Si squai ya tiene canal
 * de Instagram, aunque esté desconectado, no se toca.
 */
function migrateInstagram({ store, config }: Pick<Context, 'store' | 'config'>): void {
  const saved = store.getSetting<LegacyConnection | null>(LEGACY_CONNECTION_KEY, null);
  if (!store.getChannel(SQUAI.id, 'instagram')) {
    if (saved) {
      store.saveChannel(SQUAI.id, 'instagram', {
        accountId: saved.userId,
        username: saved.username,
        avatar: '',
        token: saved.token,
        expiresAt: saved.expiresAt,
      });
    } else if (config.igUserId && config.igAccessToken) {
      store.saveChannel(SQUAI.id, 'instagram', {
        accountId: config.igUserId,
        username: '',
        avatar: '',
        token: config.igAccessToken,
        expiresAt: null,
      });
    }
  }
  if (saved) store.deleteSetting(LEGACY_CONNECTION_KEY);
}
