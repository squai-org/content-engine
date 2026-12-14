import * as channels from './channels.ts';
import type { Context } from './context.ts';
import { conversionsSummary, DAY_MS, localClock, percent, type Performance, performanceOf, type RankedPiece, rankedLine, SQUAI } from './domain.ts';

/** El cuerpo del informe: lo publicado y medido en la semana, con el cálculo del rendimiento reciente. */
function reportText(performance: Performance): string {
  const { reach, saved, shares } = performance.totals;
  const link = (piece: RankedPiece) => rankedLine(piece, `[${piece.title}](${piece.permalink})`);
  return [
    performance.warning && `> ${performance.warning}`,
    '## Resumen',
    [
      `- Piezas publicadas con métricas: ${performance.pieces}`,
      `- Publicadas sin métricas: ${performance.unmeasured}`,
      `- Alcance: ${reach}`,
      `- Guardados: ${saved}`,
      `- Compartidos: ${shares}`,
      `- Guardados + compartidos sobre alcance: ${percent(reach ? (saved + shares) / reach : 0)}`,
      `- ${conversionsSummary(performance)}`,
    ].join('\n'),
    `## Mejores\n${performance.best.map(link).join('\n') || 'Ninguna pieza con alcance.'}`,
    `## Peores\n${performance.worst.map(link).join('\n') || 'Ninguna: las piezas de la semana caben todas entre las mejores.'}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Genera el informe de los últimos `report_days` días de la planificación de squai y lo guarda en el workspace, un archivo por
 * día de generación. Sin cuenta de Instagram conectada deja el informe con el aviso en vez de fallar;
 * si la analítica no se puede leer, falla y la cola reintenta.
 */
export async function weeklyReport(ctx: Pick<Context, 'store' | 'workspace' | 'networks' | 'now' | 'config'>): Promise<void> {
  const { date: to } = localClock(ctx.now(), ctx.config.timezone);
  const planning = ctx.store.getPlanning(SQUAI.id);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - planning.report_days * DAY_MS).toISOString().slice(0, 10);
  const channel = channels.squaiInstagram(ctx);
  const body = channel
    ? reportText(performanceOf(ctx.store.listItems(), ctx.store.listPermalinks(), (await channels.insights(ctx, channel)).media, ctx.now(), planning, planning.report_days))
    : '> La cuenta de Instagram no está conectada: no hay métricas de la semana. Conéctala en la pestaña Canales del perfil Squai.';
  ctx.workspace.write('informes', `${to}.md`, `# Informe semanal\n\nSemana del ${from} al ${to}.\n\n${body}\n`, 'informe');
}
