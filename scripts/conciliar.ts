/**
 * `npm run conciliar -- <content.db de ahora> <content.db de la otra>`: qué envíos se repetirían o saldrían sin deber si la otra
 * arrancara. No escribe en ninguna. Con `--anotar`, pone al día a la otra, que tiene que ser un respaldo detenido de la misma
 * instalación. Termina en 1 si queda algo por resolver.
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { compare, type Destination, settleSends } from '../src/server/conciliacion.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { anotar: { type: 'boolean', default: false } } });
const [ofNow, ofOther] = positionals;
if (!ofNow || !ofOther || !existsSync(ofNow) || !existsSync(ofOther)) throw new Error('Uso: npm run conciliar -- <content.db de ahora> <content.db de la otra> [--anotar]');

const current = new DatabaseSync(ofNow, { readOnly: true });
const other = new DatabaseSync(ofOther, { readOnly: !values.anotar });
const line = ({ title, profile_id, network, status, at, permalink, external_id, item_id }: Destination) => `  ${title} · ${profile_id}/${network} · ${status} · ${at ?? 'sin fecha'} · ${permalink ?? external_id ?? item_id}`;
const show = (title: string, found: Destination[]) => console.log([`${title}: ${found.length}`, ...found.map(line)].join('\n'));
try {
  if (values.anotar) show('Puestos al día en la otra', settleSends(current, other));
  const { unknownToOther, unknownToCurrent, both, onlyOther, uncertain, running } = compare(current, other);
  show('Salieron o pudieron salir, y la otra no lo sabe', unknownToOther);
  show('Salieron o pudieron salir en la otra, y la de ahora no lo sabe', unknownToCurrent);
  show('Solo la otra los enviaría', onlyOther);
  show('Ninguna sabe si salieron', uncertain);
  show('Pendientes en las dos: solo puede arrancar una', both);
  console.log(`Ejecuciones pendientes: ${running.current} en la de ahora, ${running.other} en la otra`);
  process.exitCode = [unknownToOther, unknownToCurrent, onlyOther, uncertain].some((found) => found.length) ? 1 : 0;
} finally {
  current.close();
  other.close();
}
