import { useCallback, useEffect, useState } from 'react';
import {
  api,
  inProfile,
  conversionsSummary,
  type InsightsView,
  interactionsOf as interactions,
  type MediaInsight,
  PERFORMANCE_DIMENSIONS,
  type PerformanceDimension,
  type RankedPiece,
} from '../api.ts';
import { useCarga } from '../carga.ts';
import { Carga } from '../components/Carga.tsx';
import { Selector } from '../components/Selector.tsx';
import { Icon } from '../ui.tsx';

type Source = { profile_id: string; network: string; username: string };
const query = (source: Source) => new URLSearchParams({ profile: source.profile_id, network: source.network }).toString();

const number = new Intl.NumberFormat('es');
const HOUR_BLOCKS = ['Madrugada', 'Mañana', 'Tarde', 'Noche'];
const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

const DIMENSION_TITLES: Record<PerformanceDimension, { title: string; blank: string }> = {
  hook: { title: 'Gancho', blank: 'Sin gancho' },
  situation: { title: 'Situación', blank: 'Sin situación' },
  pillar: { title: 'Pilar', blank: 'Sin pilar' },
  format: { title: 'Formato', blank: 'Sin formato' },
  cta: { title: 'CTA', blank: 'Sin CTA' },
};

const percent = new Intl.NumberFormat('es', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
const rateOf = (savesShares: number, reach: number) => (reach > 0 ? savesShares / reach : 0);

function RankedList({ title, pieces }: { title: string; pieces: RankedPiece[] }) {
  return (
    <div className="result-card">
      <div className="result-head">
        <b>{title}</b>
      </div>
      {pieces.map((piece) => (
        <a key={piece.id} className="list-main" href={piece.permalink} target="_blank" rel="noreferrer">
          <b>
            {percent.format(piece.rate)} · {piece.title}
          </b>
          <span className="muted">
            {[
              piece.format,
              piece.hook,
              piece.situation,
              piece.pillar,
              piece.cta,
              `${piece.saves_shares} guardados y compartidos`,
              `alcance ${number.format(piece.reach)}`,
              piece.conversions !== null && `${piece.conversions} conversiones`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </a>
      ))}
      {!pieces.length && <p className="empty">Ninguna pieza para mostrar.</p>}
    </div>
  );
}

function bestMoment(media: MediaInsight[]): string {
  const totals = new Map<string, { sum: number; count: number }>();
  for (const entry of media) {
    const date = new Date(entry.timestamp);
    const key = `${DAYS[date.getDay()]} · ${HOUR_BLOCKS[Math.floor(date.getHours() / 6)]}`;
    const current = totals.get(key) ?? { sum: 0, count: 0 };
    totals.set(key, { sum: current.sum + interactions(entry), count: current.count + 1 });
  }
  const [best] = [...totals.entries()].sort((a, b) => b[1].sum / b[1].count - a[1].sum / a[1].count);
  return best ? best[0] : 'Sin datos';
}

/** Los informes semanales del perfil: el último abierto y los anteriores a un clic. */
function Reports({ profile }: { profile: string }) {
  const list = useCallback(
    async () => (await api<string[]>(inProfile('/files/informes', profile))).filter((name) => name.endsWith('.md')).sort().reverse(),
    [profile],
  );
  const { value: names, error, retry } = useCarga(list);
  const [chosen, setOpen] = useState('');
  const open = chosen || names?.[0] || '';
  const read = useCallback(
    async () => (open ? (await api<{ content: string }>(inProfile(`/files/informes/${open}`, profile))).content : ''),
    [open, profile],
  );
  const report = useCarga(read);

  return (
    <div className="list-section">
      <h2>Informes semanales</h2>
      {!names && <Carga label="Cargando los informes" error={error} onRetry={retry} shape="texto" />}
      {names && !names.length && <p className="empty">Aún no hay informes. El primero sale con la automatización Informe semanal.</p>}
      {names && names.length > 1 && (
        <Selector label="Informe" value={open} options={names.map((name) => ({ value: name, label: name.replace(/\.md$/, '') }))} onChange={setOpen} />
      )}
      {open && report.value === null && <Carga label="Cargando el informe" error={report.error} onRetry={report.retry} shape="texto" rows={6} />}
      {open && report.value !== null && <pre className="prose">{report.value}</pre>}
    </div>
  );
}

export function Analytics({ profile }: { profile: string }) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [selected, setSelected] = useState('');
  const connected = !!selected;
  const source = sources?.find(source => query(source) === selected);
  const linkedin = source?.network === 'linkedin';
  /** Los informes son los del perfil de la cuenta que se mira. */
  const shown = source?.profile_id ?? profile;
  const loadSources = () => {
    setError('');
    api<Source[]>('/insights/channels').then(list => {
      setSources(list);
      const first = list.find(source => source.profile_id === profile) ?? list[0];
      if (first) setSelected(query(first));
    }).catch(error => setError(error.message));
  };
  useEffect(loadSources, []);
  const [data, setData] = useState<InsightsView | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    setError('');
    try {
      setData(await api<InsightsView>(`/insights?${selected}${refresh ? '&refresh=1' : ''}`));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setLoading(false);
    }
  }, [selected]);

  useEffect(() => {
    if (connected) load(false);
  }, [connected, load]);

  const media = data?.media ?? [];
  const reach = media.reduce((sum, entry) => sum + (entry.reach ?? 0), 0);
  const total = media.reduce((sum, entry) => sum + interactions(entry), 0);
  const ranked = [...media].sort((a, b) => interactions(b) - interactions(a));
  const top = Math.max(1, ...ranked.map(interactions));

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Analítica</h1>
        {connected && (
          <Selector
            label="Canal"
            value={selected}
            disabled={loading}
            options={(sources ?? []).map((source) => ({ value: query(source), label: `${source.profile_id} · ${source.network} · ${source.username}` }))}
            onChange={(channel) => {
              setData(null);
              setSelected(channel);
            }}
          />
        )}
        <div className="spacer" />
        {data && (
          <span className="muted">
            Actualizado {new Date(data.fetchedAt).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
        <button type="button" disabled={!connected || loading} onClick={() => load(true)}>
          <Icon name="refresh" size={14} />
          Actualizar
        </button>
      </header>
      <div className="scroll">
        <Reports key={shown} profile={shown} />
        {sources?.length === 0 && <p className="empty">Conecta una cuenta en la pestaña Canales de su perfil para ver cómo rinden las publicaciones.</p>}
        {data && error && <p className="banner error">{error}</p>}
        {data?.warning && <p className="banner">{data.warning}</p>}
        {!data && sources?.length !== 0 && (
          <Carga label="Consultando métricas" error={error} onRetry={connected ? () => load(false) : loadSources} shape="tarjetas" rows={4} />
        )}
        {data && (
          <>
            <div className="tiles">
              <div className="tile" style={{ '--tone': 'var(--pink)' } as React.CSSProperties}>
                <Icon name="users" size={18} />
                <b>{number.format(linkedin ? data.mediaCount : data.followers)}</b>
                <span>{linkedin ? 'Publicaciones de ' : 'Seguidores de @'}{data.username}</span>
              </div>
              <div className="tile" style={{ '--tone': 'var(--blue)' } as React.CSSProperties}>
                <Icon name="eye" size={18} />
                <b>{number.format(reach)}</b>
                <span>Alcance, últimas {media.length} publicaciones</span>
              </div>
              <div className="tile" style={{ '--tone': 'var(--red)' } as React.CSSProperties}>
                <Icon name="heart" size={18} />
                <b>{number.format(total)}</b>
                <span>Interacciones</span>
              </div>
              <div className="tile" style={{ '--tone': 'var(--green)' } as React.CSSProperties}>
                <Icon name="clock" size={18} />
                <b>{bestMoment(media)}</b>
                <span>Mejor momento hasta ahora</span>
              </div>
            </div>
            <div className="list-section">
              <h2>Rendimiento reciente</h2>
              <p className="muted">
                Lo mismo que lee el planner: piezas publicadas en los últimos {data.performance.days} días
                ({data.performance.pieces}), ordenadas por {linkedin ? 'compartidos' : '(guardados + compartidos)'} / alcance.{' '}
                {conversionsSummary(data.performance)}
              </p>
              {data.performance.warning && <p className="banner">{data.performance.warning}</p>}
              <div className="results">
                <RankedList title="Mejores" pieces={data.performance.best} />
                <RankedList title="Peores" pieces={data.performance.worst} />
                {PERFORMANCE_DIMENSIONS.map((dimension) => {
                  const groups = data.performance.groups[dimension];
                  // Lo que ninguna pieza de este tiempo lleva anotado no se compara.
                  if (dimension !== 'format' && !groups.some(({ value }) => value)) return null;
                  const best = Math.max(0, ...groups.map((group) => rateOf(group.saves_shares, group.reach))) || 1;
                  return (
                    <div key={dimension} className="result-card">
                      <div className="result-head">
                        <b>{DIMENSION_TITLES[dimension].title}</b>
                      </div>
                      {groups.map((group) => {
                        const rate = rateOf(group.saves_shares, group.reach);
                        return (
                          <div key={group.value} className="list-main">
                            <b>{group.value || DIMENSION_TITLES[dimension].blank}</b>
                            <span className="muted">
                              {percent.format(rate)} · {group.pieces} {group.pieces === 1 ? 'pieza' : 'piezas'} · alcance{' '}
                              {number.format(group.reach)}
                              {group.conversions !== null && ` · ${group.conversions} conversiones`}
                            </span>
                            <span className="meter">
                              <i style={{ width: `${(rate / best) * 100}%` }} />
                            </span>
                          </div>
                        );
                      })}
                      {!groups.length && <p className="empty">Aún no hay piezas publicadas con métricas.</p>}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="list-section">
              <h2>Publicaciones por interacciones</h2>
              <div className="list">
                {ranked.map((entry) => (
                  <a key={entry.id} className="list-row" href={entry.permalink} target="_blank" rel="noreferrer">
                    {entry.thumbnail ? (
                      <img className="thumb" src={entry.thumbnail} alt="" loading="lazy" />
                    ) : (
                      <span className="thumb blank" />
                    )}
                    <span className="list-main">
                      <b>{entry.caption.split('\n')[0] || 'Sin texto'}</b>
                      <span className="muted">
                        {new Date(entry.timestamp).toLocaleDateString('es', { day: 'numeric', month: 'short' })} ·{' '}
                        {linkedin && entry.views !== null && `${entry.views} impresiones · `}{entry.likes} {linkedin ? 'reacciones' : 'me gusta'} · {entry.comments} comentarios
                        {entry.saved !== null && ` · ${entry.saved} guardados`}
                        {entry.shares !== null && ` · ${entry.shares} compartidos`}
                        {entry.reach !== null && ` · alcance ${number.format(entry.reach)}`}
                      </span>
                      <span className="meter">
                        <i style={{ width: `${(interactions(entry) / top) * 100}%` }} />
                      </span>
                    </span>
                    <b className="score">{number.format(interactions(entry))}</b>
                  </a>
                ))}
                {!ranked.length && <p className="empty">La cuenta aún no tiene publicaciones.</p>}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
