// Precarga de `launch --agentes-falsos`: cuando el servidor lanza el binario ce-verify-claude-falso,
// corre claude-falso.mjs con Node. También simula la transcripción local (`hyperframes transcribe`), que pide whisper:
// devuelve siempre las mismas palabras con sus tiempos. Cualquier otro proceso se lanza tal cual.
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const childProcess = require('node:child_process');
const original = childProcess.spawn;
const script = fileURLToPath(new URL('./claude-falso.mjs', import.meta.url));
const transcription = fileURLToPath(new URL('./transcripcion-falsa.mjs', import.meta.url));
childProcess.spawn = function spawn(command, args, options) {
  if (command === 'ce-verify-claude-falso') return original.call(this, process.execPath, [script, ...(args ?? [])], options);
  if (args?.[1] === 'transcribe') return original.call(this, process.execPath, [transcription, ...args.slice(2)], options);
  return original.apply(this, arguments);
};
syncBuiltinESMExports();
