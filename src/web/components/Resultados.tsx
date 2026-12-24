import { useState } from 'react';
import type { Card } from '../api.ts';
import { Boton } from './Boton.tsx';

/** Publicaciones que se ven de cada cuenta antes de pedir el resto. */
const SHOWN = 3;
const NETWORK = { instagram: 'Instagram', linkedin: 'LinkedIn' };
const METRICS = ['likes', 'comments', 'reach', 'saved', 'shares', 'views'] as const;
const NAMES = { likes: 'me gusta', comments: 'comentarios', reach: 'de alcance', saved: 'guardados', shares: 'compartidos', views: 'visualizaciones' };
const LINKEDIN_NAMES: Partial<typeof NAMES> = { likes: 'reacciones', views: 'impresiones' };
const STATUS = { available: '', missing: 'Sin datos de la red.', inaccessible: 'No se pudo leer en la red.' };

type Report = Extract<Card, { type: 'resultados' }>['report'];
type Source = Report['sources'][number];
type Counts = Record<(typeof METRICS)[number], number | null>;

const day = (iso: string, timeZone: string) => new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone });

/** Las cifras con dato, cero incluido, y aparte las que no lo tienen. */
function Cifras({ network, counts, partial = {} }: { network: Source['network']; counts: Counts; partial?: Partial<Record<(typeof METRICS)[number], string>> }) {
  const name = (key: (typeof METRICS)[number]) => (network === 'linkedin' && LINKEDIN_NAMES[key]) || NAMES[key];
  const known = METRICS.filter((key) => counts[key] !== null);
  const unknown = METRICS.filter((key) => counts[key] === null);
  return (
    <>
      {known.length > 0 && <p className="cuerpo">{known.map((key) => `${counts[key]} ${name(key)}${partial[key] ?? ''}`).join(' · ')}</p>}
      {unknown.length > 0 && <p className="nota">Sin dato: {unknown.map((key) => name(key).replace(/^de /, '')).join(', ')}.</p>}
    </>
  );
}

function Fuente({ source, timezone, onOpen }: { source: Source; timezone: string; onOpen: (item: string) => void }) {
  const [all, setAll] = useState(false);
  const { network, account, username, warning, publications, summary } = source;
  const { available, missing, inaccessible } = summary.publications;
  const title = `${NETWORK[network]} · ${username ? `@${username}` : account ?? 'sin cuenta'}`;
  const hidden = publications.length - SHOWN;
  // Un total que no cubre todas las publicaciones lo dice, para no leerse como si las cubriera.
  const totals = Object.fromEntries(METRICS.map((key) => [key, summary.metrics[key].total])) as Counts;
  const partial = Object.fromEntries(
    METRICS.filter((key) => summary.metrics[key].measured < publications.length).map((key) => [key, ` (en ${summary.metrics[key].measured} de ${publications.length})`]),
  );
  return (
    <section className="sq-resultados-fuente" aria-label={title}>
      <h4 className="rotulo">{title}</h4>
      {warning && <p className="nota">{warning}</p>}
      {publications.length === 0 ? (
        <p className="nota">Sin publicaciones en el período.</p>
      ) : (
        <>
          <p className="nota">{`${available} con métricas · ${missing} sin datos · ${inaccessible} inaccesibles`}</p>
          {available > 0 && <Cifras network={network} counts={totals} partial={partial} />}
          <ul>
            {(all ? publications : publications.slice(0, SHOWN)).map((publication) => (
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
          {hidden > 0 && (
            <Boton tone="neutro" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? 'Ver menos' : `Ver ${hidden} más`}
            </Boton>
          )}
        </>
      )}
    </section>
  );
}

/** Lo que se leyó al responder, por cuenta. La sugerencia es solo texto: encargarla se pide en el chat. */
export function Resultados({ card, onOpen }: { card: Extract<Card, { type: 'resultados' }>; onOpen: (item: string) => void }) {
  const { period, sources } = card.report;
  const range = `${day(`${period.from}T12:00:00Z`, 'UTC')} – ${day(`${period.to}T12:00:00Z`, 'UTC')}`;
  return (
    <section className="sq-tarjeta sq-resultados" aria-label="Resultados">
      <h3 className="titulo-3">Resultados</h3>
      <p className="nota">{range} · cifras acumuladas hasta su lectura</p>
      {sources.map((source) => (
        <Fuente key={`${source.network}-${source.account}`} source={source} timezone={period.timezone} onOpen={onOpen} />
      ))}
      {card.suggestion && (
        <section className="sq-resultados-fuente" aria-label="Siguiente paso sugerido">
          <h4 className="rotulo">Siguiente paso sugerido</h4>
          <p className="cuerpo">{card.suggestion}</p>
          <p className="nota">No se ha encargado nada. Pídelo en el chat si lo quieres.</p>
        </section>
      )}
    </section>
  );
}
