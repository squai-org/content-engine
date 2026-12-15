// Precarga de `launch --agentes-falsos`: cuando el servidor lanza el binario ce-verify-claude-falso,
// corre claude-falso.mjs con Node. Cualquier otro proceso se lanza tal cual.
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const childProcess = require('node:child_process');
const original = childProcess.spawn;
const script = fileURLToPath(new URL('./claude-falso.mjs', import.meta.url));
childProcess.spawn = function spawn(command, args, options) {
  if (command === 'ce-verify-claude-falso') return original.call(this, process.execPath, [script, ...(args ?? [])], options);
  return original.apply(this, arguments);
};
syncBuiltinESMExports();
