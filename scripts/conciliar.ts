/**
 * `npm run conciliar -- <content.db de ahora> <content.db de la otra>`: dice qué envíos se repetirían si la otra arrancara.
 * No cambia nada. Con `--anotar`, le anota a la otra, detenida, los que ya salieron. Termina en 1 si queda algo por resolver.
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { compare, type Send, settleSends } from '../src/server/conciliacion.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { anotar: { type: 'boolean', default: false } } });
const [current, other] = positionals;
if (!current || !other || !existsSync(current) || !existsSync(other)) throw new Error('Uso: npm run conciliar -- <content.db de ahora> <content.db de la otra> [--anotar]');

const mine = new DatabaseSync(current, { readOnly: true });
const theirs = new DatabaseSync(other, { readOnly: !values.anotar });
const line = ({ title, profile, network, status, at, link, id, item }: Send) => `  ${title} · ${profile}/${network} · ${status} · ${at ?? 'sin fecha'} · ${link ?? id ?? item}`;
const show = (title: string, sends: Send[]) => console.log(`${title}: ${sends.length}\n${sends.map(line).join('\n')}`.trimEnd());
try {
  if (values.anotar) show('Anotados como ya enviados en la otra', settleSends(mine, theirs));
  const { repeated, both, uncertain, running } = compare(mine, theirs);
  show('Ya salieron y la otra los repetiría', repeated);
  show('Los enviarían las dos', both);
  show('No se sabe si salieron', uncertain);
  console.log(`Ejecuciones pendientes: ${running.current} en la de ahora, ${running.other} en la otra`);
  process.exitCode = repeated.length || both.length || uncertain.length ? 1 : 0;
} finally {
  mine.close();
  theirs.close();
}
