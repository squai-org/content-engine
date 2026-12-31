// Resume la salida TAP de `npm test`: qué prueba falló, dónde y con qué error.
// Uso: node scripts/fallos-del-ci.mjs <salida> [<salida>…]
import { existsSync, readFileSync } from 'node:fs';

const LINES = 14;
const WIDTH = 400;
/** GitHub antepone la hora a cada línea de un registro descargado. */
const clean = (line) => line.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/\x1b\[[\d;]*m/g, '');
const cut = (line) => (line.length > WIDTH ? `${line.slice(0, WIDTH)}…` : line);

/** Lo que dice `error:` en el bloque de una prueba: una línea, o todas las que siguen a `|-`. */
function errorOf(block) {
  const at = block.findIndex((line) => /^\s*error:/.test(line));
  if (at < 0) return [];
  const [, indent, first] = /^(\s*)error: ?(.*)$/.exec(block[at]);
  if (!/^[|>]/.test(first)) return [first.replace(/^(['"])(.*)\1$/, '$2')];
  const body = [];
  for (const line of block.slice(at + 1)) {
    if (line.trim() && line.search(/\S/) <= indent.length) break;
    if (line.trim()) body.push(line.slice(indent.length + 2));
  }
  return body;
}

export function failures(output) {
  const lines = output.split(/\r?\n/).map(clean);
  const found = [];
  lines.forEach((line, index) => {
    const name = /^\s*not ok \d+ - (.*)$/.exec(line)?.[1];
    // Una prueba esperada en rojo no es un fallo.
    if (name === undefined || / # TODO\b/.test(name)) return;
    const rest = lines.slice(index + 1, index + 400);
    const end = rest.findIndex((next) => /^\s*\.\.\.\s*$/.test(next));
    const block = end < 0 ? rest : rest.slice(0, end);
    const error = errorOf(block);
    // El grupo solo repite que algo de adentro falló.
    if (/^\d+ subtests? failed$/.test(error[0] ?? '')) return;
    const place = /location: '(.*)'/.exec(block.join('\n'))?.[1].replace(/^.*\/(?=(?:tests|src|verification)\/)/, '').replace(/:\d+$/, '');
    found.push(`- ${name}${place ? `\n  ${place}` : ''}${error.slice(0, LINES).map((part) => `\n    ${cut(part)}`).join('')}${error.length > LINES ? '\n    …' : ''}`);
  });
  for (const line of lines) if (/error TS\d+:/.test(line)) found.push(`- ${cut(line.replace('##[error]', ''))}`);
  return found;
}

if (process.argv[1]?.endsWith('fallos-del-ci.mjs')) {
  const found = process.argv.slice(2).filter((path) => existsSync(path)).flatMap((path) => failures(readFileSync(path, 'utf8')));
  if (found.length) console.log(found.join('\n'));
}
