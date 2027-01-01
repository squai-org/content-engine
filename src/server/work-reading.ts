/**
 * El trabajo de quien hizo una pieza, para el coordinador que lo consulta. Es la única vía por la que le llega: nada de esto
 * va en su contexto ni en el hilo.
 */
import { DATA_ONLY } from './catalog.ts';
import type { Context } from './context.ts';
import { compositionFolder } from './composicion.ts';
import { InputError, type Item } from './domain.ts';
import { requirePiece } from './pieces.ts';
import { removed } from './thread.ts';
import { ofPiece } from './work.ts';
import { helpers, said, tell } from './work-steps.ts';

/** Lo que se lee de cada informe y de cada mensaje. */
const REPORT_CHARS = 4000;
/** Lo que se lee de con qué volvió cada subagente. */
const HELPER_CHARS = 800;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

/** Qué pasó en la última ejecución de la pieza: sus pasos, quién ayudó y lo que le escribió la persona. */
function lastRun(ctx: Context, item: Item, known: (text: string) => string | undefined): object | undefined {
  const job = ctx.store.latestJob(item.id);
  const work = job && ofPiece(ctx, item);
  if (!work) return undefined;
  return {
    estado: work.status,
    pasos: tell(ctx, item.profile_id, job).steps.map(({ text }) => text),
    subagentes: helpers(ctx, item.profile_id, job).map(({ title, status, found }) => ({ titulo: title, estado: status, encontro: found === null ? undefined : known(cut(found, HELPER_CHARS)) })),
    le_escribio_la_persona: said(ctx, job).map(({ text, read }) => ({ texto: cut(text, REPORT_CHARS), leido: read })),
  };
}

/** Lo que se pidió en una versión, lo que contó quien la hizo y, de la última, cómo la trabajó. */
export function readWork(ctx: Context, profile: string, { pieza, version }: Record<string, unknown>): object {
  const item = requirePiece(ctx, profile, String(pieza).replace(/^piezas:/, ''));
  const reports = ctx.store.pieceReports.of(item.id);
  const report = version === undefined ? reports[0] : reports.find((each) => each.version === version);
  if (version !== undefined && !report) throw new InputError(`«${item.title}» no tiene informe de la versión ${Number(version)}. Los guardados son de: ${reports.map((each) => each.version).join(', ') || 'ninguna'}.`, 404);
  // Lo que la persona quitó de la memoria tampoco vuelve por aquí.
  const gone = removed(ctx, profile);
  const known = (text: string) => (gone(text) ? undefined : text);
  return {
    aviso: DATA_ONLY,
    pieza: item.title,
    version_vigente: item.iteration,
    informe: report && { version: report.version, pedido: report.asked ? known(cut(report.asked, REPORT_CHARS)) : undefined, texto: known(cut(report.text, REPORT_CHARS)) },
    ultimo_trabajo: version === undefined ? lastRun(ctx, item, known) : undefined,
    otras_versiones: reports.flatMap((each) => (each === report ? [] : [each.version])),
  };
}

/** La marca de que los informes que estaban solo en las carpetas ya se guardaron. */
const KEPT = 'informes.guardados';

/** Guarda los informes de las versiones de antes, que solo estaban en su carpeta. Una vez. */
export function keepOldReports(ctx: Context): void {
  if (ctx.store.getSetting(KEPT, false)) return;
  const folder = compositionFolder(ctx.config);
  for (const { id, iteration } of ctx.store.listItems()) {
    for (let version = 1; version <= iteration; version += 1) {
      const text = folder.delivery(id, version)?.review.trim();
      const saved = text && ctx.store.listItemVersions(id).find((each) => each.iteration === version);
      if (text) ctx.store.pieceReports.keep(id, { version, asked: null, text }, saved ? saved.created_at : undefined);
    }
  }
  ctx.store.setSetting(KEPT, true);
}
