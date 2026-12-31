import type { Card } from '../api.ts';
import { Boton } from './Boton.tsx';
import { NETWORK_ICON } from './Ficha.tsx';
import './Resultados.css';
import { Mosaico, Tarjeta } from './Tarjeta.tsx';

const NETWORK = { instagram: 'Instagram', linkedin: 'LinkedIn' };
const METRICS = ['likes', 'comments', 'reach', 'saved', 'shares', 'views'] as const;
const NAMES = { likes: 'me gusta', comments: 'comentarios', reach: 'de alcance', saved: 'guardados', shares: 'compartidos', views: 'visualizaciones' };
const LINKEDIN_NAMES: Partial<typeof NAMES> = { likes: 'reacciones', views: 'impresiones' };
const STATUS = { available: '', missing: 'Sin datos de la red.', inaccessible: 'No se pudo leer en la red.' };

type Report = Extract<Card, { type: 'resultados' }>['report'];
type Source = Report['sources'][number];
type Counts = Record<(typeof METRICS)[number], number | null>;

const day = (iso: string, timeZone: string) => new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone });

const nameOf = (network: Source['network'], key: (typeof METRICS)[number]) => (network === 'linkedin' && LINKEDIN_NAMES[key]) || NAMES[key];
const accountOf = ({ network, username, account }: Source) => `${NETWORK[network]} · ${username ? `@${username}` : account ?? 'sin cuenta'}`;
/** Las cifras con dato, cero incluido. */
const spoken = (network: Source['network'], counts: Counts, partial: Partial<Record<(typeof METRICS)[number], string>> = {}) =>
  METRICS.filter((key) => counts[key] !== null).map((key) => `${counts[key]} ${nameOf(network, key)}${partial[key] ?? ''}`).join(' · ');
const totalsOf = ({ summary }: Source) => Object.fromEntries(METRICS.map((key) => [key, summary.metrics[key].total])) as Counts;

/** Las cifras con dato y, aparte, las que no lo tienen. */
function Cifras({ network, counts, partial }: { network: Source['network']; counts: Counts; partial?: Parameters<typeof spoken>[2] }) {
  const known = spoken(network, counts, partial);
  const unknown = METRICS.filter((key) => counts[key] === null);
  return (
    <>
      {known && <p className="cuerpo">{known}</p>}
      {unknown.length > 0 && <p className="nota">Sin dato: {unknown.map((key) => nameOf(network, key).replace(/^de /, '')).join(', ')}.</p>}
    </>
  );
}

/** Lo que se leyó de una cuenta, publicación por publicación. */
function Fuente({ source, timezone, onOpen }: { source: Source; timezone: string; onOpen: (item: string) => void }) {
  const { network, warning, publications, summary } = source;
  const { available, missing, inaccessible } = summary.publications;
  const partial = Object.fromEntries(
    METRICS.filter((key) => summary.metrics[key].measured < publications.length).map((key) => [key, ` (en ${summary.metrics[key].measured} de ${publications.length})`]),
  );
  return (
    <section className="sq-resultados-fuente" aria-label={accountOf(source)}>
      {warning && <p className="nota">{warning}</p>}
      <p className="nota">{`${available} con métricas · ${missing} sin datos · ${inaccessible} inaccesibles. Cifras acumuladas hasta su lectura.`}</p>
      {available > 0 && <Cifras network={network} counts={totalsOf(source)} partial={partial} />}
      <ul>
        {publications.map((publication) => (
          <li key={`${publication.item}-${publication.publishedAt}`}>
            <Boton tone="texto" onClick={() => onOpen(publication.item)}>
              {publication.title}
            </Boton>
            <p className="nota">
              Publicada el {day(publication.publishedAt, timezone)}
              {publication.measuredAt && ` · leída el ${day(publication.measuredAt, timezone)}`}
            </p>
            {publication.status === 'available' ? <Cifras network={network} counts={publication.metrics} /> : <p className="nota">{STATUS[publication.status]}</p>}
            {publication.permalink && (
              <a className="cuerpo" href={publication.permalink} target="_blank" rel="noreferrer">
                Ver publicación
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Lo que se leyó al responder, por cuenta. La sugerencia es solo texto: encargarla se pide en el chat. */
export function Resultados({ card, onOpen }: { card: Extract<Card, { type: 'resultados' }>; onOpen: (item: string) => void }) {
  const { period, sources } = card.report;
  return (
    <Tarjeta
      title="Resultados"
      notes={[`${day(`${period.from}T12:00:00Z`, 'UTC')} – ${day(`${period.to}T12:00:00Z`, 'UTC')}`]}
      items={[
        ...sources.map((source) => {
          const { network, warning, publications } = source;
          const some = publications.length > 0;
          const { available } = source.summary.publications;
          return {
            title: accountOf(source),
            thumb: <Mosaico icon={NETWORK_ICON[network]} />,
            text: some ? spoken(network, totalsOf(source)) || 'Sin datos de la red.' : warning ?? 'Sin publicaciones en el período.',
            // Un total que no las cubre todas lo dice, para no leerse como si las cubriera.
            children: some && available > 0 && available < publications.length && <p className="nota">Con datos de {available} de {publications.length} publicaciones.</p>,
            more: some
              ? {
                  content: (close: () => void) => (
                    <Fuente
                      source={source}
                      timezone={period.timezone}
                      onOpen={(item) => {
                        close();
                        onOpen(item);
                      }}
                    />
                  ),
                }
              : null,
          };
        }),
        ...(card.suggestion ? [{ title: 'Siguiente paso sugerido', thumb: <Mosaico icon="idea" />, text: card.suggestion, children: <p className="nota">No se ha encargado nada. Pídelo en el chat si lo quieres.</p> }] : []),
      ]}
    />
  );
}
