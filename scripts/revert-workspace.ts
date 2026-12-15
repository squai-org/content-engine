import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/server/config.ts';
import { createStore } from '../src/server/db.ts';
import { createLogger } from '../src/server/logger.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';

const number = Number(process.argv[2]);
if (!Number.isSafeInteger(number) || number < 1 || process.argv.length !== 3) {
  throw new Error('Uso: npm run workspace:revert -- N');
}
const { dataDir, versionsKept } = loadConfig();
const db = join(dataDir, 'content.db');
const root = join(dataDir, 'workspace');
if (!existsSync(db) || !existsSync(root)) throw new Error(`No hay base o workspace en ${dataDir}.`);

const store = createStore(db);
try {
  const workspace = createWorkspace(root, { keep: versionsKept, now: () => new Date() });
  revertWorkspaceUpdate({ store, workspace, log: createLogger(store) }, number);
  console.log(`Actualización ${number} revertida.`);
} finally {
  store.close();
}
