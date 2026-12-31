import type { CopyReport, ReviewCheck } from '../../server/domain.ts';
import { Acordeon } from './Acordeon.tsx';
import './Informe.css';

export const ASPECT: Record<ReviewCheck['aspect'], string> = { limite: 'Largo', cifras: 'Cifras', tono: 'Tono', archivo: 'Archivo', imagen: 'Imagen', audio: 'Audio', visual: 'Aspecto visual' };

type Props = {
  /** `name` distingue el destino cuando hay varios. */
  reports: { name?: string; report?: CopyReport }[];
  /** Las cifras de la versión que no tienen respaldo, también las que están en las láminas; null si no hay. */
  figures?: string | null;
};

/** El largo no va aquí: lo cuenta el campo del texto y, si no cabe, lo dice la confirmación. */
const asks = ({ aspect, status, action }: ReviewCheck) => aspect !== 'limite' && status !== 'superada' && !!action;

/** Lo que conviene mirar del texto antes de confirmar, plegado. Si nada pide atención, no ocupa lugar. */
export function Informe({ reports, figures = null }: Props) {
  const points = reports.flatMap(({ name, report }) =>
    (report?.checks ?? []).filter(asks).map(({ aspect, evidence, rule }) => ({ about: [name, ASPECT[aspect]].filter(Boolean).join(' · '), evidence, rule })));
  // Una cifra del texto ya sale con su fuente: no se repite.
  const rest = (figures ?? '').split(', ').filter((figure) => figure && !points.some(({ evidence }) => evidence.includes(`«${figure}»`)));
  if (rest.length) points.push({ about: 'Cifras', evidence: rest.join(', '), rule: 'Sin respaldo en la ficha del servicio ni en las bases.' });
  if (!points.length) return null;
  return (
    <Acordeon title="Por revisar" fact={points.length}>
      <ul className="sq-informe">
        {points.map(({ about, evidence, rule }, index) => (
          <li key={index}>
            <p className="cuerpo">
              <span className="etiqueta">{about}</span> {evidence}
            </p>
            <p className="nota">{rule}</p>
          </li>
        ))}
      </ul>
    </Acordeon>
  );
}
