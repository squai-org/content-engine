import type { CheckOrigin, CheckStatus, CopyReport, ReviewCheck } from '../../server/domain.ts';
import { Insignia, type Tono } from './Insignia.tsx';
import './Informe.css';

const ASPECT: Record<ReviewCheck['aspect'], string> = { limite: 'Largo', cifras: 'Cifras', tono: 'Tono' };
const ORIGIN: Record<CheckOrigin, string> = { servidor: 'Lo midió la app', productor: 'Lo declaró quien lo escribió', juicio: 'Opinión de otra mirada' };
const STATUS: Record<CheckStatus, [string, Tono]> = {
  bloqueo: ['Impide confirmar', 'error'],
  aviso: ['Por revisar', 'advertencia'],
  superada: ['Comprobado', 'exito'],
  'sin-comprobar': ['Sin comprobar', 'neutra'],
  'no-aplica': ['No aplica', 'neutra'],
};

/** Una opinión sin observaciones no certifica nada: no lleva la palabra ni el color de lo que se midió. */
const badge = ({ origin, status }: ReviewCheck): [string, Tono] => (origin === 'juicio' && status === 'superada' ? ['Sin observaciones', 'neutra'] : STATUS[status]);

/** Lo que se comprobó del texto de un destino, quién lo sostiene y qué quedó sin comprobar. */
export function Informe({ report }: { report: CopyReport }) {
  const [first] = report.checks;
  if (first?.status === 'no-aplica') return <p className="sq-informe-nota nota">Revisión del texto: no aplica. {first.rule}</p>;
  return (
    <section className="sq-informe" aria-label="Revisión del texto">
      <h4 className="nota">Revisión del texto</h4>
      <ul>
        {report.checks.map((check, index) => {
          const [word, tone] = badge(check);
          return (
            <li key={index}>
              <p className="sq-informe-estado">
                <span className="etiqueta">{ASPECT[check.aspect]}</span>
                <Insignia tone={tone}>{word}</Insignia>
              </p>
              {check.evidence && <p className="cuerpo">{check.evidence}</p>}
              <p className="nota">
                {ORIGIN[check.origin]}. {check.rule}
              </p>
              {check.action && <p className="nota">{check.action}</p>}
            </li>
          );
        })}
      </ul>
      {report.documents.length > 0 && (
        <details>
          <summary className="nota">Documentos consultados</summary>
          <ul>
            {report.documents.map(({ name, version }) => (
              <li key={name} className="nota">
                {name} · versión {version.slice(0, 7)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
