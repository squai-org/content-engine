import type { Executor } from './agents.ts';
import type { CatalogSource } from './catalogo.ts';
import type { Config } from './config.ts';
import type { Store } from './db.ts';
import type { CapabilityAdapter, Network } from './domain.ts';
import type { Logger } from './logger.ts';
import type { Monitor } from './monitor.ts';
import type { NetworkClient } from './networks.ts';
import type { Queue } from './queue.ts';
import type { FolderRenderer } from './composicion.ts';
import type { SoundSource } from './domain.ts';
import type { Composer, MediaTools, Photos, Renderer } from './render.ts';
import type { Workspace } from './workspace.ts';

/** Las dependencias del servidor. Solo tipos: lo arma `createContext` (wiring.ts). */
export type Context = {
  config: Config;
  now: () => Date;
  queue: Queue;
  store: Store;
  workspace: Workspace;
  executor: Executor;
  renderer: Renderer;
  compose: Composer;
  /** Renderiza la carpeta autónoma que compuso el productor (composicion.ts): sin red, con el audio que dispuso. */
  renderFolder: FolderRenderer;
  photos: Photos;
  /** Baja el audio de una fuente de sonidos autorizada; quien llama ya comprobó el host. */
  soundSource: SoundSource;
  media: MediaTools;
  /** Las fuentes del catálogo de skills (el workspace) y las capacidades de render que aporta el motor. */
  catalog: CatalogSource[];
  capabilities: readonly CapabilityAdapter[];
  /** El cliente de cada red; las cuentas conectadas viven en los canales del store. */
  networks: Record<Network, NetworkClient>;
  monitor: Monitor;
  log: Logger;
};
