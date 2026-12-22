// Transcripción falsa del arnés: escribe en --dir el transcript.json que dejaría whisper, con palabras y tiempos fijos.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const words = 'Un agente es un programa que decide solo. Recibe un objetivo, elige los pasos y usa herramientas.'.split(' ');
writeFileSync(
  join(args[args.indexOf('--dir') + 1], 'transcript.json'),
  JSON.stringify(words.map((text, index) => ({ text, start: 0.3 + index * 0.6, end: 0.8 + index * 0.6 }))),
);
