import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/server/config.ts';
import { createStore, restoreCtaWords } from '../src/server/db.ts';
import { createLogger } from '../src/server/logger.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { llamadaALaAccion } from '../src/server/workspace-updates/246-llamada-a-la-accion.ts';

// Deja los datos listos para la versión anterior a #246: los archivos del workspace y la palabra de cada pieza.
const { dataDir, versionsKept } = loadConfig();
const db = join(dataDir, 'content.db');
const root = join(dataDir, 'workspace');
if (!existsSync(db) || !existsSync(root)) throw new Error(`No hay base o workspace en ${dataDir}.`);

const { number } = llamadaALaAccion;
const store = createStore(db);
try {
  const update = store.listWorkspaceUpdates().find((entry) => entry.number === number);
  if (update && !update.reverted) {
    const workspace = createWorkspace(root, { keep: versionsKept, now: () => new Date() });
    revertWorkspaceUpdate({ store, workspace, log: createLogger(store) }, number);
    console.log(`Actualización ${number} revertida.`);
  }
} finally {
  store.close();
}
console.log(`${restoreCtaWords(db)} piezas recuperaron su palabra. Instala la versión anterior antes de volver a abrir la app.`);
