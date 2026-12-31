import type { CheckOrigin, CheckStatus, CopyReport, MediaReport, ReviewCheck } from '../../server/domain.ts';
import { Insignia, type Tono } from './Insignia.tsx';
import './Informe.css';

const ASPECT: Record<ReviewCheck['aspect'], string> = { limite: 'Largo', cifras: 'Cifras', tono: 'Tono', archivo: 'Archivo', imagen: 'Imagen', audio: 'Audio', visual: 'Aspecto visual' };
const ORIGIN: Record<CheckOrigin, string> = { servidor: 'Lo midió la app', productor: 'Lo declaró quien lo escribió', juicio: 'Opinión de otra mirada' };
const STATUS: Record<CheckStatus, [string, Tono]> = {
  bloqueo: ['Impide confirmar', 'error'],
  aviso: ['Por revisar', 'advertencia'],
  superada: ['Comprobado', 'exito'],
  'sin-comprobar': ['Sin comprobar', 'neutra'],
  'no-aplica': ['No aplica', 'neutra'],
};

/** Una opinión sin observaciones o una declaración no certifican nada: no llevan la palabra ni el color de lo que se midió. */
const badge = ({ aspect, origin, status }: ReviewCheck): [string, Tono] => {
  if (status !== 'superada' || origin === 'servidor') return STATUS[status];
  return origin === 'juicio' ? ['Sin observaciones', 'neutra'] : aspect === 'imagen' ? ['Observado', 'neutra'] : ['Declarado', 'neutra'];
};
const sourceOf = ({ aspect, origin }: ReviewCheck) =>
  origin !== 'productor' || !['imagen', 'audio', 'visual'].includes(aspect) ? ORIGIN[origin] : aspect === 'imagen' ? 'Lo que recibió quien la produjo' : 'Lo declaró quien la produjo';

/** Lo que se comprobó del texto de un destino o de sus archivos (`media`), quién lo sostiene y qué quedó sin comprobar. */
export function Informe({ report, media = false }: { report: MediaReport & Partial<CopyReport>; media?: boolean }) {
  const title = media ? 'Revisión del archivo' : 'Comprobaciones';
  const documents = report.documents ?? [];
  const [first] = report.checks;
  if (first?.status === 'no-aplica') return <p className="sq-informe-nota nota">Comprobaciones: no aplica. {first.rule}</p>;
  return (
    <section className="sq-informe" aria-label={title}>
      <h4 className="nota">{title}</h4>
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
                {sourceOf(check)}. {check.rule}
              </p>
              {check.action && <p className="nota">{check.action}</p>}
            </li>
          );
        })}
      </ul>
      {documents.length > 0 && (
        <details>
          <summary className="nota">Documentos consultados</summary>
          <ul>
            {documents.map(({ name, version }) => (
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
