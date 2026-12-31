import type { Executor } from './agents.ts';
import type { Config } from './config.ts';
import type { Store } from './db.ts';
import type { Adapter, Network } from './domain.ts';
import type { FileDownloader, PageReader } from './links.ts';
import type { Logger } from './logger.ts';
import type { Monitor } from './monitor.ts';
import type { NetworkClient } from './networks.ts';
import type { Queue } from './queue.ts';
import type { FolderRenderer } from './composicion.ts';
import type { SlidesRenderer } from './laminas.ts';
import type { SoundSource } from './domain.ts';
import type { MediaTools, PageSettler, Photos, Renderer } from './render.ts';
import type { Workspace } from './workspace.ts';

/** Las dependencias del servidor. Solo tipos: lo arma `createContext` (wiring.ts). */
export type Context = {
  config: Config;
  now: () => Date;
  queue: Queue;
  store: Store;
  workspace: Workspace;
  executor: Executor;
  /** Con qué está instalado `executor` y qué modelos se pueden elegir con él. */
  adapter: () => Promise<Adapter>;
  renderer: Renderer;
  /** Renderiza la carpeta autónoma que compuso el productor (composicion.ts): sin red, con el audio que dispuso. */
  renderFolder: FolderRenderer;
  /** Dibuja las láminas que compuso el productor en la carpeta de la pieza (laminas.ts): sin red. */
  renderSlides: SlidesRenderer;
  /** Resuelve el código de las páginas de una plantilla antes de llevarlas a la carpeta de la pieza. */
  settlePages: PageSettler;
  photos: Photos;
  /** Baja el audio de una fuente de sonidos autorizada; quien llama ya comprobó el host. */
  soundSource: SoundSource;
  /** Lee la página de un enlace que envió la persona; quien llama ya comprobó que es suyo. */
  readPage: PageReader;
  /** Baja el archivo de un enlace que envió la persona. */
  downloadFile: FileDownloader;
  media: MediaTools;
  /** El cliente de cada red; las cuentas conectadas viven en los canales del store. */
  networks: Record<Network, NetworkClient>;
  monitor: Monitor;
  log: Logger;
};
