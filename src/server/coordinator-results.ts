/**
 * Los resultados que el coordinador consulta en un hilo (#229). La tarjeta guarda lo que se leyó al responder, con su
 * fuente y sus fechas, y como mucho sugiere el siguiente encargo: sugerir no encarga nada.
 */
import type { Context } from './context.ts';
import type { Assignment, Card } from './domain.ts';
import { readResults, type ResultsReport } from './reports.ts';

type Origin = Pick<Assignment, 'profile_id' | 'conversation_id' | 'message_id'>;

/** Cuántas publicaciones por cuenta lee el agente; la tarjeta las muestra todas. */
const MAX_PUBLICATIONS = 30;
const MAX_SUGGESTION = 500;
const STATUS = { available: 'con métricas', missing: 'sin datos', inaccessible: 'inaccesible' };
const NAMES = { likes: 'me_gusta', comments: 'comentarios', reach: 'alcance', saved: 'guardados', shares: 'compartidos', views: 'visualizaciones', conversions: 'conversiones' };

const given = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const named = <T>(metrics: Partial<Record<keyof typeof NAMES, T>>) =>
  Object.fromEntries(Object.entries(metrics).map(([key, value]) => [NAMES[key as keyof typeof NAMES], value]));

function forAgent({ period, sources }: ResultsReport) {
  return {
    nota: 'null es sin dato, no cero. Las métricas son acumuladas hasta la fecha de lectura.',
    periodo: { desde: period.from, hasta: period.to, zona: period.timezone },
    fuentes: sources.map(({ network, account, username, warning, publications, summary, groups }) => ({
      red: network,
      cuenta: account,
      usuario: username,
      aviso: warning || undefined,
      resumen: {
        con_metricas: summary.publications.available,
        sin_datos: summary.publications.missing,
        inaccesibles: summary.publications.inaccessible,
        metricas: named(summary.metrics),
      },
      agrupaciones: Object.fromEntries(Object.entries(groups).map(([dimension, rows]) =>
        [dimension, rows.map(({ value, publications, metrics }) => ({ valor: value, publicaciones: publications, metricas: named(metrics) }))])),
      publicaciones: publications.slice(0, MAX_PUBLICATIONS).map((publication) => ({
        pieza: publication.item,
        titulo: publication.title,
        enlace: publication.permalink,
        publicada: publication.publishedAt,
        leida: publication.measuredAt,
        estado: STATUS[publication.status],
        clasificacion: publication.classification,
        ...named({ ...publication.metrics, conversions: publication.conversions }),
      })),
      publicaciones_sin_listar: Math.max(0, publications.length - MAX_PUBLICATIONS) || undefined,
    })),
  };
}

/** Lee los resultados del perfil, los deja como tarjeta del mensaje y devuelve al agente lo mismo que verá la persona. */
export async function consultResults(ctx: Context, origin: Origin, args: Record<string, unknown>) {
  const query = {
    from: given(args.desde),
    to: given(args.hasta),
    network: given(args.red),
    account: given(args.cuenta),
    item: given(args.pieza)?.replace(/^piezas:/, ''),
  };
  const report = await readResults(ctx, origin.profile_id, query);
  const suggestion = given(args.sugerencia)?.slice(0, MAX_SUGGESTION) ?? null;
  ctx.store.coordination.saveResults(origin, JSON.stringify(query), report, suggestion);
  return forAgent(report);
}

export const resultsCards = (ctx: Context, conversation: string): { message_id: number; card: Card }[] =>
  ctx.store.coordination.results(conversation).map(({ id, message_id, report, suggestion }) =>
    ({ message_id, card: { type: 'resultados', id, report: report as ResultsReport, suggestion } }));
