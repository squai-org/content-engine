import { type ResearchView, usd } from '../api.ts';
import { spent } from '../writing.ts';
import { Enlace } from './Enlace.tsx';
import './Fuentes.css';
import { Icono, IconoEstado } from './Icono.tsx';

type Source = ResearchView['sources'][number];

const ICON = { leida: <IconoEstado name="exito" />, inaccesible: <IconoEstado name="advertencia" />, pendiente: <Icono name="reloj" /> };
const TONE = { leida: 'exito', inaccesible: 'advertencia', pendiente: 'neutra' };

const lineOf = ({ status, cut, reason }: Source) =>
  status === 'inaccesible' ? `No se pudo leer. ${reason}` : status === 'pendiente' ? 'Pendiente' : cut ? 'Leída en parte: es muy larga' : 'Leída';

/** Las fuentes de una investigación con lista, cuáles faltan, y lo que le queda por gastar. */
export function Fuentes({ research: { sources, budget } }: { research: ResearchView }) {
  const read = sources.filter(({ status }) => status === 'leida').length;
  const { limit_usd, left_usd, held_usd, over_usd, seconds, limit_seconds, attempts, limit_attempts } = budget;
  return (
    <section className="sq-fuentes" aria-label="Fuentes">
      <p className="etiqueta">{`Fuentes: ${read} de ${sources.length} leídas`}</p>
      <ul>
        {sources.map((source) => (
          <li key={source.url}>
            <span className={`sq-fuentes-estado sq-tono-${TONE[source.status]}`}>{ICON[source.status]}</span>
            <span className="sq-fuentes-datos">
              <Enlace href={source.url}>{source.title || source.url.replace(/^https?:\/\//, '')}</Enlace>
              <span className="nota">{lineOf(source)}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="cuerpo">{`Saldo estimado: ${usd(left_usd)} de ${usd(limit_usd)}`}</p>
      <p className="nota">
        {[
          `Lleva ${spent(Math.round(seconds))} de ${spent(Math.round(limit_seconds))} y ${attempts} de ${limit_attempts} pasos.`,
          held_usd > 0 && `Incluye ${usd(held_usd)} reservados de una llamada cuyo gasto no se conoce.`,
          over_usd > 0 && `La última llamada pudo pasarse ${usd(over_usd)}.`,
          'Es una estimación, no una factura.',
        ].filter(Boolean).join(' ')}
      </p>
    </section>
  );
}
