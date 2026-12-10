import type { Executor } from './agents.ts';
import type { Config } from './config.ts';
import type { Store } from './db.ts';
import type { Network } from './domain.ts';
import type { Logger } from './logger.ts';
import type { Monitor } from './monitor.ts';
import type { NetworkClient } from './networks.ts';
import type { Queue } from './queue.ts';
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
  photos: Photos;
  media: MediaTools;
  /** El cliente de cada red; las cuentas conectadas viven en los canales del store. */
  networks: Record<Network, NetworkClient>;
  monitor: Monitor;
  log: Logger;
};
