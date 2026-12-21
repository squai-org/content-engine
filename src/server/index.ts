import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { ENGINE_CAPABILITIES } from './capacidades.ts';
import { claudeExecutor } from './claude.ts';
import { createApp } from './app.ts';
import { graphInstagram } from './instagram.ts';
import { shareOnLinkedIn } from './linkedin.ts';
import { loadConfig } from './config.ts';
import { createStore } from './db.ts';
import { startPipeline } from './pipeline.ts';
import { createContext } from './wiring.ts';
import { downloadPhoto, downloadSound, mediaTools, videoComposer, folderRenderer } from './engines.ts';
import { mediaFolder } from './media.ts';
import { createLogger } from './logger.ts';
import { createMonitor } from './monitor.ts';
import { chromiumRenderer } from './render.ts';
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
  executor: claudeExecutor(config.claudeBin, config.agentMaxBudgetUsd),
  renderer: chromiumRenderer(config.chromiumPath),
  compose: videoComposer(config),
  renderFolder: folderRenderer(config),
  photos: downloadPhoto,
  soundSource: downloadSound,
  media: mediaTools(config),
  catalog: [workspace.catalog],
  capabilities: ENGINE_CAPABILITIES,
  networks: {
    instagram: graphInstagram({ config, store, now, log }),
    linkedin: shareOnLinkedIn({ config, store, now }),
  },
  monitor: createMonitor(config, store),
  log,
});

applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
startPipeline(ctx, () => Boolean(ctx.monitor.pausedReason()));
serve({ fetch: createApp(ctx).fetch, port: config.port, hostname: config.host });
console.log(`content-engine en ${config.publicUrl}`);
