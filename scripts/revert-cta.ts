import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/server/config.ts';
import { createStore, restoreCtaWords } from '../src/server/db.ts';
import { SISTEMA_DE_DISENO } from '../src/server/domain.ts';
import { createLogger } from '../src/server/logger.ts';
import { addValues } from '../src/server/valores.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { DESIGN_VALUES } from '../src/server/workspace-updates/116-valores-del-diseno.ts';
import { llamadaALaAccion } from '../src/server/workspace-updates/246-llamada-a-la-accion.ts';

// Deja los datos listos para la versión anterior a #246: los archivos del workspace y la palabra de cada pieza.
const { dataDir, versionsKept } = loadConfig();
const db = join(dataDir, 'content.db');
const root = join(dataDir, 'workspace');
if (!existsSync(db) || !existsSync(root)) throw new Error(`No hay base o workspace en ${dataDir}.`);

const { number } = llamadaALaAccion;
const store = createStore(db);
try {
  const workspace = createWorkspace(root, { keep: versionsKept, now: () => new Date() });
  const updates = store.listWorkspaceUpdates().filter(({ reverted }) => !reverted);
  const update = updates.find((entry) => entry.number === number);
  if (update) {
    // Revertir devuelve cada archivo entero a como estaba: se llevaría lo que otra actualización escribió después en él.
    const touched = new Set(store.workspaceBackups(number).map(({ path }) => path));
    const later = updates.filter((entry) => (entry.applied > update.applied || (entry.applied === update.applied && entry.number > number))
      && store.workspaceBackups(entry.number).some(({ path }) => touched.has(path)));
    if (later.length) {
      const numbers = later.map((entry) => entry.number).join(', ');
      throw new Error(`Después de la ${number} se aplicaron otras actualizaciones en los mismos archivos (${numbers}). Vuelve con el respaldo que hizo el deploy.`);
    }
    revertWorkspaceUpdate({ store, workspace, log: createLogger(store) }, number);
    console.log(`Actualización ${number} revertida.`);
  }
  // Un perfil creado después nació sin el valor que la versión anterior exige para producir.
  for (const { id } of store.listProfiles()) {
    const files = workspace.files(id);
    const values = files.read('bases', SISTEMA_DE_DISENO.document);
    const complete = values && addValues(values, DESIGN_VALUES);
    if (complete && complete !== values) files.write('bases', SISTEMA_DE_DISENO.document, complete, 'restauracion');
  }
} finally {
  store.close();
}
console.log(`${restoreCtaWords(db)} piezas recuperaron su palabra. Instala la versión anterior antes de volver a abrir la app.`);
