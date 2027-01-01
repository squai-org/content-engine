import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { claudeExecutor } from './claude.ts';
import { claudeAdapter } from './claude-models.ts';
import { installedVersion, versionNotice } from './claude-version.ts';
import { createApp } from './app.ts';
import { graphInstagram } from './instagram.ts';
import { shareOnLinkedIn } from './linkedin.ts';
import { loadConfig } from './config.ts';
import { createStore } from './db.ts';
import { migrateAll } from './editorial.ts';
import { startPipeline } from './pipeline.ts';
import { createContext } from './wiring.ts';
import { downloadPhoto, downloadSound, mediaTools, folderRenderer } from './engines.ts';
import { mediaFolder } from './media.ts';
import { fileDownloader, pageReader } from './links.ts';
import { createLogger } from './logger.ts';
import { createMonitor } from './monitor.ts';
import { chromiumRenderer, pageSettler, slidesRenderer } from './render.ts';
import { consoleProblem, salaNotice, salaProblem } from './sala.ts';
import { createWorkspace } from './workspace.ts';
import { applyWorkspaceUpdates } from './workspace-updates.ts';
import { WORKSPACE_UPDATES } from './workspace-updates/index.ts';

const config = loadConfig();
mkdirSync(mediaFolder(config).root, { recursive: true });

const now = () => new Date();
const store = createStore(join(config.dataDir, 'content.db'), now);
const workspace = createWorkspace(join(config.dataDir, 'workspace'), {
  now,
  keep: config.versionsKept,
});
const log = createLogger(store);
const ctx = createContext({
  config,
  now,
  store,
  workspace,
  executor: claudeExecutor(config.claudeBin, config.agentMaxBudgetUsd, { isolated: true }),
  adapter: () => claudeAdapter(config.claudeBin),
  renderer: chromiumRenderer(config.chromiumPath),
  renderFolder: folderRenderer(config),
  renderSlides: slidesRenderer(config.chromiumPath),
  settlePages: pageSettler(config.chromiumPath),
  photos: (url) => downloadPhoto(url, config.photoSources),
  soundSource: downloadSound,
  readPage: pageReader(),
  downloadFile: fileDownloader(),
  media: mediaTools(config),
  networks: {
    instagram: graphInstagram({ config, store, now, log }),
    linkedin: shareOnLinkedIn({ config, store, now }),
  },
  monitor: createMonitor(config, store),
  log,
});

applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
migrateAll(ctx);
startPipeline(ctx, () => Boolean(ctx.monitor.pausedReason()));
serve({ fetch: createApp(ctx).fetch, port: config.port, hostname: config.host });
console.log(`content-engine en ${config.publicUrl}`);
void installedVersion(config.claudeBin).then((version) => {
  const found = versionNotice(version);
  if (found) log.warn('claude.version', found);
});
void (async () => {
  const found = salaNotice(await salaProblem(), await consoleProblem());
  if (found) log.warn('claude.sala', found);
})();
