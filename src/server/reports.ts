import * as channels from './channels.ts';
import type { Context } from './context.ts';
import { conversionsSummary, DAY_MS, localClock, percent, type Item, NETWORK_LABEL, type Performance, type Profile, type RankedPiece, rankedLine } from './domain.ts';
import { type Channel, InputError, type Insights, isConnected, isNetwork, type MediaInsight, type Network,
  NETWORKS, PERFORMANCE_DIMENSIONS, type PerformanceDimension, rankPerformance } from './domain.ts';
import * as facts from './memory-facts.ts';
import { ChannelDisconnected } from './networks.ts';

type ResultsContext = Pick<Context, 'store' | 'networks' | 'now' | 'config'>;
export type ResultsQuery = { from?: string; to?: string; network?: string; account?: string; item?: string };

const METRIC_NAMES = { likes: 'me_gusta', comments: 'comentarios', reach: 'alcance', saved: 'guardados', shares: 'compartidos', views: 'visualizaciones', conversions: 'conversiones' };
/** Las métricas con el nombre que lee un agente. */
export const namedMetrics = <T>(metrics: Partial<Record<keyof typeof METRIC_NAMES, T>>) =>
  Object.fromEntries(Object.entries(metrics).map(([key, value]) => [METRIC_NAMES[key as keyof typeof METRIC_NAMES], value]));

const METRICS = ['likes', 'comments', 'reach', 'saved', 'shares', 'views'] as const;
type Metrics = Record<(typeof METRICS)[number], number | null>;
type ResultPublication = {
  item: string;
  title: string;
  permalink: string | null;
  publishedAt: string;
  dateSource: 'network' | 'publication' | 'schedule' | 'history';
  measuredAt: string | null;
  status: 'available' | 'missing' | 'inaccessible';
  reason: 'account-unavailable' | 'post-unavailable' | null;
  classification: Record<PerformanceDimension, string | null>;
  metrics: Metrics;
  conversions: number | null;
  conversionSource: 'manual' | null;
};

type SourceRead = { data: Insights | null; unavailable: boolean; warning: string };

async function readSource(ctx: ResultsContext, channel: Channel): Promise<SourceRead> {
  if (!isConnected(channel, ctx.now())) return { data: null, unavailable: true, warning: 'La cuenta está desconectada.' };
  try {
    const data = await channels.insights(ctx, channel);
    return { data, unavailable: false, warning: data.warning };
  } catch (error) {
    if (error instanceof ChannelDisconnected) return { data: null, unavailable: true, warning: 'La red rechazó la conexión de la cuenta.' };
    return { data: null, unavailable: false, warning: 'La red no entregó la analítica en esta consulta.' };
  }
}

function reportDay(value: string | undefined): string | null {
  if (value === undefined) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new InputError('Fecha inválida. Usa AAAA-MM-DD.');
  }
  return value;
}

function metricCounts(media?: MediaInsight): Metrics {
  const missing = new Set<string>(media?.unreported);
  return Object.fromEntries(METRICS.map(key => {
    const value = media?.[key];
    return [key, typeof value === 'number' && Number.isFinite(value) && !missing.has(key) ? value : null];
  })) as Metrics;
}

function summarize(publications: ResultPublication[]) {
  const states = { available: 0, missing: 0, inaccessible: 0 };
  const keys = [...METRICS, 'conversions'] as const;
  const metrics = Object.fromEntries(keys.map(key => [key, { total: null, measured: 0 }])) as
    Record<(typeof keys)[number], { total: number | null; measured: number }>;
  for (const pub of publications) {
    states[pub.status]++;
    for (const key of keys) {
      const value = key === 'conversions' ? pub.conversions : pub.metrics[key];
      if (value === null) continue;
      metrics[key].total = (metrics[key].total ?? 0) + value;
      metrics[key].measured++;
    }
  }
  return { publications: states, metrics };
}

function groupResults(publications: ResultPublication[]) {
  return Object.fromEntries(PERFORMANCE_DIMENSIONS.map(key => {
    const groups = new Map<string | null, ResultPublication[]>();
    for (const pub of publications) {
      const value = pub.classification[key];
      if (!groups.has(value)) groups.set(value, []);
      groups.get(value)!.push(pub);
    }
    return [key, [...groups].map(([value, rows]) => ({ value, ...summarize(rows) }))];
  })) as Record<PerformanceDimension, ({ value: string | null } & ReturnType<typeof summarize>)[]>;
}

/**
 * Consulta solo piezas y cuentas del perfil indicado. El intervalo incluye ambos días en la zona
 * de la aplicación y filtra por publicación. Las métricas son acumuladas al instante de lectura.
 */
export async function readResults(ctx: ResultsContext, profile: string, query: ResultsQuery = {}) {
  if (!ctx.store.getProfile(profile)) throw new InputError('No existe ese perfil.', 404);
  if (query.item !== undefined && ctx.store.getItem(query.item)?.profile_id !== profile) throw new InputError('Pieza no encontrada.', 404);
  if (query.network !== undefined && !isNetwork(query.network)) throw new InputError('Red no válida.');
  if (query.account !== undefined && (!query.network || !query.account.trim())) throw new InputError('Indica la red y la cuenta.');
  const { timezone } = ctx.config;
  let from = reportDay(query.from);
  let to = reportDay(query.to);
  if (!from && !to && query.item === undefined) {
    to = localClock(ctx.now(), timezone).date;
    const days = ctx.store.getPlanning(profile).performance_days;
    from = new Date(Date.parse(`${to}T00:00:00Z`) - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  }
  if (from && to && from > to) throw new InputError('La fecha inicial debe ser anterior o igual a la final.');

  const rows = ctx.store.resultPublications(profile, query.item);
  const perNetwork = await Promise.all(NETWORKS.filter(network => !query.network || query.network === network).map(async (network: Network) => {
    const posts = rows.filter(row => row.network === network && (!query.account || row.account === query.account || row.account === null));
    const channel = ctx.store.getChannel(profile, network);
    const reading = channel && (!query.account || query.account === channel.accountId)
      && posts.some(row => row.account === null || row.account === channel.accountId)
      ? await readSource(ctx, channel) : null;
    const entries = new Map(reading?.data?.media.map(entry => [entry.permalink, entry]));
    const inaccessible = new Set(reading?.data?.inaccessible);
    const sources = new Map<string | null, { publications: ResultPublication[]; ranked: Parameters<typeof rankPerformance>[0] }>();
    for (const row of posts) {
      const { item, permalink } = row;
      const canMatch = reading && (row.account === null || row.account === channel?.accountId);
      const media = canMatch && permalink ? entries.get(permalink) : undefined;
      const account = row.account ?? (media ? channel?.accountId ?? null : null);
      if (query.account && query.account !== account) continue;
      const isCurrent = channel && account === channel.accountId;
      const reason = account !== null && (!isCurrent || reading?.unavailable)
        ? 'account-unavailable'
        : canMatch && permalink && inaccessible.has(permalink) ? 'post-unavailable' : null;
      // LinkedIn devuelve la fecha registrada por la aplicación. Instagram entrega su propia fecha.
      const networkDate = network === 'instagram' && media?.timestamp ? Date.parse(media.timestamp) : NaN;
      const dateSource = Number.isFinite(networkDate) ? 'network' : row.publishedAt ? 'publication' : item.scheduled_at ? 'schedule' : 'history';
      const published = dateSource === 'network' ? new Date(networkDate) : new Date(row.publishedAt ?? item.scheduled_at ?? row.updatedAt);
      const day = localClock(published, timezone).date;
      if ((from && day < from) || (to && day > to)) continue;
      const metrics = metricCounts(reason ? undefined : media);
      const available = Object.values(metrics).some(value => value !== null);
      const measured = available ? media?.measuredAt ?? reading?.data?.fetchedAt : undefined;
      const classification = Object.fromEntries(PERFORMANCE_DIMENSIONS.map(key => [key, item[key] || null])) as ResultPublication['classification'];
      const publication: ResultPublication = {
        item: item.id, title: item.title, permalink, classification, dateSource, publishedAt: published.toISOString(),
        measuredAt: measured === undefined ? null : new Date(measured).toISOString(),
        status: reason ? 'inaccessible' : available ? 'available' : 'missing', reason, metrics,
        conversions: item.conversions, conversionSource: item.conversions === null ? null : 'manual',
      };
      const source = sources.get(account) ?? { publications: [], ranked: [] };
      source.publications.push(publication);
      if (media && metrics.reach !== null && metrics.saved !== null && metrics.shares !== null) source.ranked.push({ item, metrics: media });
      sources.set(account, source);
    }
    return [...sources].map(([account, source]) => ({
      network, account, username: channel && account === channel.accountId ? channel.username : null,
      warning: channel && account === channel.accountId ? reading?.warning ?? '' : '',
      publications: source.publications.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
      summary: summarize(source.publications),
      groups: groupResults(source.publications),
      ranking: rankPerformance(source.ranked).map(({ id, rate, permalink }) => ({ item: id, rate, permalink })),
    }));
  }));
  return { profile, period: { from, to, timezone }, sources: perNetwork.flat() };
}

export type ResultsReport = Awaited<ReturnType<typeof readResults>>;

/** Lo publicado y medido en la semana en una cuenta, con el cálculo del rendimiento reciente. */
function accountText(performance: Performance, network: Network): string {
  const { reach, saved, shares } = performance.totals;
  const link = (piece: RankedPiece) => rankedLine(piece, `[${piece.title}](${piece.permalink})`);
  // LinkedIn no informa guardados: su tasa usa solo los compartidos.
  const saves = network !== 'linkedin';
  return [
    performance.warning && `> ${performance.warning}`,
    '### Resumen',
    [
      `- Piezas publicadas con métricas: ${performance.pieces}`,
      `- Publicadas sin métricas: ${performance.unmeasured}`,
      `- Alcance: ${reach}`,
      ...(saves ? [`- Guardados: ${saved}`] : []),
      `- Compartidos: ${shares}`,
      `- ${saves ? 'Guardados + compartidos' : 'Compartidos'} sobre alcance: ${percent(reach ? (saved + shares) / reach : 0)}`,
      `- ${conversionsSummary(performance)}`,
    ].join('\n'),
    `### Mejores\n${performance.best.map(link).join('\n') || 'Ninguna pieza con alcance.'}`,
    `### Peores\n${performance.worst.map(link).join('\n') || 'Ninguna: las piezas de la semana caben todas entre las mejores.'}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

type ReportContext = Pick<Context, 'store' | 'workspace' | 'networks' | 'now' | 'config' | 'log'>;

/** La planificación del perfil: lo que publicó en el periodo y lo que tiene programado para los días siguientes. */
function planningText(ctx: ReportContext, profile: string, days: number): string {
  const { timezone } = ctx.config;
  const now = ctx.now().getTime();
  const own = ctx.store.listItems().filter((item) => item.profile_id === profile);
  const at = (item: Item) => Date.parse(item.finished_at ?? item.scheduled_at ?? '');
  const published = own.filter((item) => item.status === 'publicada' && at(item) >= now - days * DAY_MS && at(item) <= now);
  const next = own.filter((item) => item.status !== 'publicada' && item.scheduled_at && Date.parse(item.scheduled_at) > now && Date.parse(item.scheduled_at) <= now + days * DAY_MS);
  const line = (item: Item) => {
    const clock = localClock(new Date(item.scheduled_at as string), timezone);
    return `- ${clock.date} ${clock.time} · ${item.format} · ${item.title}`;
  };
  return [
    '## Planificación',
    `- Piezas por semana que pide: ${ctx.store.getPlanning(profile).pieces}\n- Publicadas en estos ${days} días: ${published.length}`,
    `### Programadas para los próximos ${days} días\n${next.map(line).join('\n') || 'Ninguna.'}`,
  ].join('\n\n');
}

/**
 * El informe de un perfil: los últimos `report_days` días de su planificación en cada una de sus cuentas conectadas. Lo
 * guarda en su carpeta, un archivo por día de generación. Devuelve las cuentas que no se pudieron leer.
 */
async function profileReport(ctx: ReportContext, profile: Profile): Promise<string[]> {
  const { date: to } = localClock(ctx.now(), ctx.config.timezone);
  const days = ctx.store.getPlanning(profile.id).report_days;
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
  const failed: string[] = [];
  const accounts: string[] = [];
  for (const channel of ctx.store.listChannels(profile.id).filter((candidate) => isConnected(candidate, ctx.now()))) {
    accounts.push(`## ${NETWORK_LABEL[channel.network]} · @${channel.username}`);
    try {
      const insights = await channels.insights(ctx, channel);
      if (insights.warning) accounts.push(`> ${insights.warning}`);
      accounts.push(accountText(channels.performance(ctx, channel, insights, days), channel.network));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      ctx.log.warn('informe.cuenta', `No se leyó la analítica de ${channel.profile_id}/${channel.network}: ${reason}`);
      accounts.push(`> No se pudo leer la analítica de esta cuenta: ${reason}`);
      // Una cuenta que la red desconectó no se arregla reintentando.
      if (!(error instanceof ChannelDisconnected)) failed.push(`${profile.name} en ${NETWORK_LABEL[channel.network]}: ${reason}`);
    }
  }
  if (!accounts.length) accounts.push(`> ${profile.name} no tiene cuentas conectadas: no hay métricas de la semana. Conéctalas en la pestaña Canales del perfil.`);
  const body = [`# Informe semanal de ${profile.name}`, `Semana del ${from} al ${to}.`, ...accounts, planningText(ctx, profile.id, days)].join('\n\n');
  ctx.workspace.profile(profile.id).write('informes', `${to}.md`, `${body}\n`, 'informe');
  facts.measured(ctx, profile.id, await readResults(ctx, profile.id));
  return failed;
}

/**
 * Genera el informe semanal de cada perfil con lo suyo. Una cuenta que no se puede leer queda anotada en su informe y no
 * detiene a los demás; al final la ejecución falla para que la cola la reintente.
 */
export async function weeklyReport(ctx: ReportContext): Promise<void> {
  const failed: string[] = [];
  for (const profile of ctx.store.listProfiles()) failed.push(...(await profileReport(ctx, profile)));
  if (failed.length) throw new Error(`No se leyó la analítica de ${failed.join('; ')}`);
}
