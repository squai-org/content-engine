import type { Context } from './context.ts';
import { localClock, type Performance, performanceOf, type RankedPiece } from './domain.ts';

/** Cuántos días mira el informe semanal hacia atrás desde que se genera. */
export const REPORT_DAYS = 7;

const DAY_MS = 86_400_000;

function pieceLine(piece: RankedPiece): string {
  const conversions = piece.conversions === null ? '' : ` · ${piece.conversions} conversiones`;
  return `- [${piece.title}](${piece.permalink}) · ${(piece.rate * 100).toFixed(1)}% · guardados + compartidos ${piece.saves_shares} · alcance ${piece.reach}${conversions}`;
}

/** El cuerpo del informe: lo publicado y medido en la semana, con el cálculo del rendimiento reciente. */
function reportText(performance: Performance): string {
  const totals = performance.groups.format;
  const sum = (field: 'reach' | 'saves_shares') => totals.reduce((acc, group) => acc + group[field], 0);
  const { total, pieces } = performance.conversions;
  return [
    performance.warning && `> ${performance.warning}`,
    '## Resumen',
    [
      `- Piezas publicadas con métricas: ${performance.pieces}`,
      `- Alcance: ${sum('reach')}`,
      `- Guardados + compartidos: ${sum('saves_shares')}`,
      pieces
        ? `- Conversiones registradas: ${total} en ${pieces} ${pieces === 1 ? 'pieza' : 'piezas'}`
        : '- Conversiones registradas: ninguna',
    ].join('\n'),
    `## Mejores\n${performance.best.map(pieceLine).join('\n') || 'Ninguna pieza con alcance.'}`,
    `## Peores\n${performance.worst.map(pieceLine).join('\n') || 'Ninguna: las piezas de la semana caben todas entre las mejores.'}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Genera el informe de los últimos `REPORT_DAYS` días y lo guarda en el workspace, un archivo por
 * día de generación. Sin cuenta de Instagram conectada deja el informe con el aviso en vez de fallar;
 * si la analítica no se puede leer, falla y la cola reintenta.
 */
export async function weeklyReport(ctx: Pick<Context, 'store' | 'workspace' | 'instagram' | 'now' | 'config'>): Promise<void> {
  const { date: to } = localClock(ctx.now(), ctx.config.timezone);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - REPORT_DAYS * DAY_MS).toISOString().slice(0, 10);
  const body = ctx.instagram.ready()
    ? reportText(performanceOf(ctx.store.listItems(), (await ctx.instagram.insights()).media, ctx.now(), REPORT_DAYS))
    : '> La cuenta de Instagram no está conectada: no hay métricas de la semana. Conéctala en Conexiones.';
  ctx.workspace.write('informes', `${to}.md`, `# Informe semanal\n\nSemana del ${from} al ${to}.\n\n${body}\n`, 'informe');
}
